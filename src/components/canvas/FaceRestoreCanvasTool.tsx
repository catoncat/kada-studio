"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Brush,
  Check,
  Eraser,
  Eye,
  FolderUp,
  Move,
  RotateCcw,
  Trash2,
  Undo2,
  Upload,
  UserCheck,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  getActiveRevIndex,
  getActiveRevision,
  type DeliverableCard,
} from "@/types/kada";
import { useKadaStore } from "@/store/kada-store";
import {
  DccButton,
  DccCheckbox,
  PanelSection,
  ScrubSlider,
  SegmentedControl,
  collectImageFilesFromDataTransfer,
} from "@/components/ui/dcc-primitives";
import {
  DEFAULT_FACE_RESTORE_PARAMS,
  buildEdgeMapCanvas,
  compositeFaceRestore,
  paintEdgeAwareBrushStroke,
  type EngineImageMime,
  type FaceRestoreParams,
  type LabDeltaSummary,
} from "@/lib/engines";
import { fileToDataUrl } from "@/lib/idb";

type FaceInteractTool = "brush" | "erase" | "move";

const PREVIEW_MAX_DIM = 960;
const MAX_UNDO_STEPS = 15;

export interface FaceRestoreCanvasToolProps {
  card: DeliverableCard;
  zoom: "fit" | 1 | 1.5 | 2;
  canvasBgHex: string;
  onExit: () => void;
}

function loadImgElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (!src.startsWith("data:") && !src.startsWith("blob:")) {
      img.crossOrigin = "anonymous";
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("加载图像失败"));
    img.src = src;
  });
}

function checkMaskHasStrokes(canvas: HTMLCanvasElement | null): boolean {
  if (!canvas || canvas.width <= 0 || canvas.height <= 0) return false;
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 3; i < data.length; i += 16) {
    if (data[i] > 2) return true;
  }
  return false;
}

export function FaceRestoreCanvasTool({
  card,
  zoom,
  canvasBgHex,
  onExit,
}: FaceRestoreCanvasToolProps): React.JSX.Element {
  const {
    resolveOriginFaceUrl,
    appendDeliverableRevision,
    rawPool,
    identityCard,
    settings,
  } = useKadaStore();

  const activeRevIdx = getActiveRevIndex(card);
  const activeRev = getActiveRevision(card);
  const generatedUrl = activeRev?.dataUrl ?? "";

  const storeOriginFaceUrl = useMemo(
    () => resolveOriginFaceUrl(card),
    [resolveOriginFaceUrl, card]
  );
  const [overrideFaceUrl, setOverrideFaceUrl] = useState<string>("");
  const effectiveOriginFaceUrl = overrideFaceUrl || storeOriginFaceUrl || "";

  // Tool & E3 Parameters
  const [tool, setTool] = useState<FaceInteractTool>("brush");
  const [brushRadius, setBrushRadius] = useState<number>(28);
  const [params, setParams] = useState<FaceRestoreParams>(() => ({
    ...DEFAULT_FACE_RESTORE_PARAMS,
    alignment: { ...DEFAULT_FACE_RESTORE_PARAMS.alignment },
    onionOpacity: 0,
    showMaskOverlay: true,
  }));

  const [holdingOriginalAi, setHoldingOriginalAi] = useState<boolean>(false);
  const [tempDragOnion, setTempDragOnion] = useState<boolean>(false);
  const [hasStrokes, setHasStrokes] = useState<boolean>(false);
  const [undoCount, setUndoCount] = useState<number>(0);
  const [labDelta, setLabDelta] = useState<LabDeltaSummary | null>(null);
  const [previewSize, setPreviewSize] = useState<{ w: number; h: number }>({
    w: 720,
    h: 960,
  });
  const [saving, setSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>("");

  // Cursor visual overlay state
  const [cursorInfo, setCursorInfo] = useState<{
    visible: boolean;
    x: number;
    y: number;
    scaleToCss: number;
  }>({ visible: false, x: 0, y: 0, scaleToCss: 1 });

  const displayCanvasRef = useRef<HTMLCanvasElement>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const edgeMapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const genImgRef = useRef<HTMLImageElement | null>(null);
  const origImgRef = useRef<HTMLImageElement | null>(null);
  const undoStackRef = useRef<ImageData[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isPointerDownRef = useRef<boolean>(false);
  const lastMaskPtRef = useRef<{ x: number; y: number } | null>(null);
  const moveDragStartRef = useRef<{
    clientX: number;
    clientY: number;
    baseOffsetX: number;
    baseOffsetY: number;
    scaleToPreviewX: number;
    scaleToPreviewY: number;
  } | null>(null);

  const rafPendingRef = useRef<number | null>(null);
  const renderSeqRef = useRef<number>(0);

  // Load AI generated base image & initialize preview mask + Sobel edge map
  useEffect(() => {
    if (!generatedUrl) return;
    let cancelled = false;

    loadImgElement(generatedUrl)
      .then((genImg) => {
        if (cancelled) return;
        genImgRef.current = genImg;
        const natW = Math.max(1, genImg.naturalWidth || 800);
        const natH = Math.max(1, genImg.naturalHeight || 1000);
        const scale = Math.min(1, PREVIEW_MAX_DIM / Math.max(natW, natH));
        const pw = Math.max(16, Math.round(natW * scale));
        const ph = Math.max(16, Math.round(natH * scale));

        setPreviewSize({ w: pw, h: ph });

        // Initialize or preserve resized mask canvas
        const prevMask = maskCanvasRef.current;
        const nextMask = document.createElement("canvas");
        nextMask.width = pw;
        nextMask.height = ph;
        if (prevMask && prevMask.width > 0 && prevMask.height > 0) {
          nextMask.getContext("2d")?.drawImage(prevMask, 0, 0, pw, ph);
        }
        maskCanvasRef.current = nextMask;
        undoStackRef.current = [];
        setUndoCount(0);
        setHasStrokes(checkMaskHasStrokes(nextMask));

        // Build Sobel edge map once at preview resolution
        const genBaseCanvas = document.createElement("canvas");
        genBaseCanvas.width = pw;
        genBaseCanvas.height = ph;
        genBaseCanvas.getContext("2d")?.drawImage(genImg, 0, 0, pw, ph);
        edgeMapCanvasRef.current = buildEdgeMapCanvas(genBaseCanvas);

        // Draw initial generated image onto displayCanvas immediately
        const disp = displayCanvasRef.current;
        if (disp) {
          disp.width = pw;
          disp.height = ph;
          disp.getContext("2d")?.drawImage(genImg, 0, 0, pw, ph);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : "加载成片底图失败");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [generatedUrl]);

  // Load original real-face image whenever effectiveOriginFaceUrl changes
  const [origLoadedVer, setOrigLoadedVer] = useState<number>(0);
  useEffect(() => {
    if (!effectiveOriginFaceUrl) {
      origImgRef.current = null;
      return;
    }
    let cancelled = false;
    loadImgElement(effectiveOriginFaceUrl)
      .then((origImg) => {
        if (cancelled) return;
        origImgRef.current = origImg;
        setErrorMsg("");
        setOrigLoadedVer((v) => v + 1);
      })
      .catch(() => {
        if (!cancelled) {
          origImgRef.current = null;
          setErrorMsg("加载真脸原图失败，请重新选择本地真脸照片");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [effectiveOriginFaceUrl]);

  // Fast 60fps throttled preview synthesis
  const scheduleRenderPreview = useCallback(() => {
    if (rafPendingRef.current !== null) return;
    rafPendingRef.current = window.requestAnimationFrame(() => {
      rafPendingRef.current = null;
      const disp = displayCanvasRef.current;
      const genImg = genImgRef.current;
      const origImg = origImgRef.current;
      const maskCanvas = maskCanvasRef.current;
      if (!disp || !genImg) return;

      const pw = previewSize.w;
      const ph = previewSize.h;
      if (disp.width !== pw || disp.height !== ph) {
        disp.width = pw;
        disp.height = ph;
      }

      if (holdingOriginalAi || !origImg || !effectiveOriginFaceUrl || !maskCanvas) {
        const ctx = disp.getContext("2d");
        if (ctx) {
          ctx.clearRect(0, 0, pw, ph);
          ctx.drawImage(genImg, 0, 0, pw, ph);
        }
        return;
      }

      const seq = ++renderSeqRef.current;
      const effectiveOnion = tempDragOnion
        ? Math.max(params.onionOpacity ?? 0, 44)
        : (params.onionOpacity ?? 0);

      void compositeFaceRestore({
        originalUrl: effectiveOriginFaceUrl,
        generatedUrl,
        maskCanvas,
        params: {
          ...params,
          onionOpacity: effectiveOnion,
        },
        coordSpace: { width: pw, height: ph },
        maxDim: PREVIEW_MAX_DIM,
        cachedOrigImg: origImg,
        cachedGenImg: genImg,
        cachedEdgeMap: edgeMapCanvasRef.current,
        targetCanvas: disp,
        skipDataUrl: true,
      }).then((res) => {
        if (seq === renderSeqRef.current) {
          setLabDelta(res.labDelta);
        }
      });
    });
  }, [
    previewSize,
    holdingOriginalAi,
    effectiveOriginFaceUrl,
    tempDragOnion,
    params,
    generatedUrl,
  ]);

  useEffect(() => {
    scheduleRenderPreview();
  }, [scheduleRenderPreview, origLoadedVer]);

  useEffect(() => {
    return () => {
      if (rafPendingRef.current !== null) {
        window.cancelAnimationFrame(rafPendingRef.current);
      }
    };
  }, []);

  // Keyboard shortcuts for brush sizing `[` `]` & tool switching `b` + undo `⌘Z`
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        const mask = maskCanvasRef.current;
        const ctx = mask?.getContext("2d");
        const prev = undoStackRef.current.pop();
        if (mask && ctx && prev) {
          ctx.putImageData(prev, 0, 0);
          setUndoCount(undoStackRef.current.length);
          setHasStrokes(checkMaskHasStrokes(mask));
          scheduleRenderPreview();
        }
        return;
      }

      if (e.key === "[") {
        e.preventDefault();
        setBrushRadius((r) => Math.max(4, r - 4));
      } else if (e.key === "]") {
        e.preventDefault();
        setBrushRadius((r) => Math.min(120, r + 4));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [scheduleRenderPreview]);

  const pushUndoSnapshot = () => {
    const mask = maskCanvasRef.current;
    const ctx = mask?.getContext("2d");
    if (!mask || !ctx) return;
    const snap = ctx.getImageData(0, 0, mask.width, mask.height);
    undoStackRef.current.push(snap);
    if (undoStackRef.current.length > MAX_UNDO_STEPS) {
      undoStackRef.current.shift();
    }
    setUndoCount(undoStackRef.current.length);
  };

  const handleUndo = () => {
    const mask = maskCanvasRef.current;
    const ctx = mask?.getContext("2d");
    const prev = undoStackRef.current.pop();
    if (!mask || !ctx || !prev) return;
    ctx.putImageData(prev, 0, 0);
    setUndoCount(undoStackRef.current.length);
    setHasStrokes(checkMaskHasStrokes(mask));
    scheduleRenderPreview();
  };

  const handleClearMask = () => {
    const mask = maskCanvasRef.current;
    const ctx = mask?.getContext("2d");
    if (!mask || !ctx) return;
    pushUndoSnapshot();
    ctx.clearRect(0, 0, mask.width, mask.height);
    setHasStrokes(false);
    setLabDelta(null);
    scheduleRenderPreview();
  };

  const brushHardness = useMemo(
    () => Math.max(0.15, Math.min(0.88, 1 - (params.feather / 100) * 0.78)),
    [params.feather]
  );

  const clientToMaskPoint = (clientX: number, clientY: number) => {
    const disp = displayCanvasRef.current;
    if (!disp) return { x: 0, y: 0, rectWidth: 1, rectHeight: 1, relX: 0, relY: 0 };
    const rect = disp.getBoundingClientRect();
    const rw = Math.max(1, rect.width);
    const rh = Math.max(1, rect.height);
    const relX = clientX - rect.left;
    const relY = clientY - rect.top;
    return {
      x: (relX / rw) * previewSize.w,
      y: (relY / rh) * previewSize.h,
      rectWidth: rw,
      rectHeight: rh,
      relX,
      relY,
    };
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!effectiveOriginFaceUrl) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    isPointerDownRef.current = true;

    const pt = clientToMaskPoint(e.clientX, e.clientY);
    const effectiveTool: FaceInteractTool = e.altKey ? "move" : tool;

    if (effectiveTool === "move") {
      setTempDragOnion(true);
      moveDragStartRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        baseOffsetX: params.alignment.offsetX,
        baseOffsetY: params.alignment.offsetY,
        scaleToPreviewX: previewSize.w / pt.rectWidth,
        scaleToPreviewY: previewSize.h / pt.rectHeight,
      };
      return;
    }

    const mask = maskCanvasRef.current;
    if (!mask) return;
    pushUndoSnapshot();

    paintEdgeAwareBrushStroke(mask, {
      from: { x: pt.x, y: pt.y },
      to: { x: pt.x, y: pt.y },
      brushSize: brushRadius * 2,
      flow: 88,
      hardness: brushHardness,
      erase: effectiveTool === "erase",
    });
    lastMaskPtRef.current = { x: pt.x, y: pt.y };
    setHasStrokes(checkMaskHasStrokes(mask));
    scheduleRenderPreview();
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = clientToMaskPoint(e.clientX, e.clientY);
    setCursorInfo({
      visible: true,
      x: pt.relX,
      y: pt.relY,
      scaleToCss: pt.rectWidth / Math.max(1, previewSize.w),
    });

    if (!isPointerDownRef.current) return;

    if (moveDragStartRef.current) {
      const m = moveDragStartRef.current;
      const dx = (e.clientX - m.clientX) * m.scaleToPreviewX;
      const dy = (e.clientY - m.clientY) * m.scaleToPreviewY;
      setParams((prev) => ({
        ...prev,
        alignment: {
          ...prev.alignment,
          offsetX: Math.round(
            Math.max(-360, Math.min(360, m.baseOffsetX + dx))
          ),
          offsetY: Math.round(
            Math.max(-360, Math.min(360, m.baseOffsetY + dy))
          ),
        },
      }));
      return;
    }

    const mask = maskCanvasRef.current;
    const prevPt = lastMaskPtRef.current;
    if (!mask || !prevPt) return;

    paintEdgeAwareBrushStroke(mask, {
      from: prevPt,
      to: { x: pt.x, y: pt.y },
      brushSize: brushRadius * 2,
      flow: 88,
      hardness: brushHardness,
      erase: tool === "erase",
    });
    lastMaskPtRef.current = { x: pt.x, y: pt.y };
    setHasStrokes(true);
    scheduleRenderPreview();
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    isPointerDownRef.current = false;
    lastMaskPtRef.current = null;
    if (moveDragStartRef.current) {
      moveDragStartRef.current = null;
      setTempDragOnion(false);
    }
    if (maskCanvasRef.current) {
      setHasStrokes(checkMaskHasStrokes(maskCanvasRef.current));
    }
  };

  const handleUploadFaceFile = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    try {
      const dataUrl = await fileToDataUrl(file);
      setOverrideFaceUrl(dataUrl);
      setErrorMsg("");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "读取真脸原片失败");
    }
  };

  const handleSaveNewRevision = async () => {
    if (!activeRev || !effectiveOriginFaceUrl || !maskCanvasRef.current) {
      setErrorMsg("请先选择真脸底图并在面部区域涂抹擦回蒙版");
      return;
    }
    if (!hasStrokes) {
      setErrorMsg("尚未涂抹任何面部区域，请用画笔在五官区域涂抹后再保存");
      return;
    }

    setSaving(true);
    setErrorMsg("");
    try {
      const outputMime: EngineImageMime =
        settings.outputFormat === "jpg"
          ? "image/jpeg"
          : settings.outputFormat === "webp"
            ? "image/webp"
            : "image/png";

      const fullRes = await compositeFaceRestore({
        originalUrl: effectiveOriginFaceUrl,
        generatedUrl,
        maskCanvas: maskCanvasRef.current,
        params: {
          ...params,
          onionOpacity: 0,
          showMaskOverlay: false,
        },
        coordSpace: { width: previewSize.w, height: previewSize.h },
        maxDim: 4096,
        cachedOrigImg: origImgRef.current ?? undefined,
        cachedGenImg: genImgRef.current ?? undefined,
        outputMime,
      });

      appendDeliverableRevision(card.id, {
        stage: "e3-face-restore",
        label: "擦回真脸",
        dataUrl: fullRes.dataUrl,
        width: fullRes.width,
        height: fullRes.height,
        inputDataUrl: activeRev.dataUrl,
        parentRevId: activeRev.revId,
        recipe: {
          ...activeRev.recipe,
          mode: "e3-face-restore",
        },
      });
      toast.success("已合成全分辨率真脸并压入新修订版本");
      onExit();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "合成真脸失败");
    } finally {
      setSaving(false);
    }
  };

  // 同构历史版本（本卡 >=2 版时供 0 对齐局部细节恢复）
  const cardRevisionFaceItems = useMemo(() => {
    if (card.revisions.length < 2) return [];
    const list: { id: string; shortLabel: string; label: string; dataUrl: string }[] = [];
    card.revisions.forEach((rev, idx) => {
      if (idx === activeRevIdx || !rev.dataUrl) return;
      list.push({
        id: `card-rev-${rev.revId}`,
        shortLabel: `本片 v${idx + 1}`,
        label: `本片 v${idx + 1} · ${rev.label}`,
        dataUrl: rev.dataUrl,
      });
    });
    return list;
  }, [card.revisions, activeRevIdx]);

  // 三视图 + 客片原图池候选面部来源
  const candidateFaceItems = useMemo(() => {
    const list: { id: string; label: string; dataUrl: string }[] = [];
    const idSlots: Array<{ key: "face" | "full" | "side"; label: string }> = [
      { key: "face", label: "身份卡·正脸" },
      { key: "full", label: "身份卡·全身" },
      { key: "side", label: "身份卡·侧脸" },
    ];
    for (const slot of idSlots) {
      const item = identityCard[slot.key];
      if (item?.dataUrl && !list.some((x) => x.dataUrl === item.dataUrl)) {
        list.push({
          id: `id-${slot.key}-${item.id}`,
          label: slot.label,
          dataUrl: item.dataUrl,
        });
      }
    }
    for (const raw of rawPool.slice(0, 12)) {
      if (!list.some((x) => x.dataUrl === raw.dataUrl)) {
        list.push({
          id: raw.id,
          label: raw.name,
          dataUrl: raw.dataUrl,
        });
      }
    }
    return list;
  }, [identityCard, rawPool]);

  const selectedSourceLabel = useMemo(() => {
    if (!overrideFaceUrl) {
      return storeOriginFaceUrl ? "已自动溯源 v0 真脸" : "未绑定真脸原片";
    }
    const matchedRev = cardRevisionFaceItems.find(
      (item) => item.dataUrl === overrideFaceUrl
    );
    if (matchedRev) return `${matchedRev.label}（同构 0 对齐）`;
    const matchedCandidate = candidateFaceItems.find(
      (item) => item.dataUrl === overrideFaceUrl
    );
    if (matchedCandidate) return matchedCandidate.label;
    return "手动指定参考底图";
  }, [overrideFaceUrl, storeOriginFaceUrl, cardRevisionFaceItems, candidateFaceItems]);

  const handleSelectFaceSource = useCallback(
    (dataUrl: string, resetAlignment = false) => {
      setOverrideFaceUrl(dataUrl);
      if (resetAlignment) {
        setParams((p) => ({
          ...p,
          alignment: { offsetX: 0, offsetY: 0, scale: 1, rotation: 0 },
        }));
      }
    },
    []
  );

  const cursorOuterPx = Math.max(8, brushRadius * 2 * cursorInfo.scaleToCss);
  const cursorInnerPx = Math.max(3, cursorOuterPx * brushHardness);

  return (
    <div className="flex flex-1 min-h-0 overflow-hidden">
      {/* Center Darkroom Canvas Area */}
      <div className="flex flex-1 min-w-0 min-h-0 flex-col overflow-hidden">
        {/* Sub-toolbar */}
        <div className="flex h-[28px] shrink-0 items-center justify-between gap-2 border-b border-[#0B0B0C] bg-[#161618] px-2.5">
          <div className="flex items-center gap-2">
            <SegmentedControl
              size="xs"
              value={tool}
              onChange={setTool}
              options={[
                {
                  value: "brush",
                  label: "涂抹擦回",
                  icon: <Brush className="h-3 w-3" />,
                  title: "涂抹区域恢复 v0 真实五官与高频毛孔",
                },
                {
                  value: "erase",
                  label: "橡皮擦",
                  icon: <Eraser className="h-3 w-3" />,
                  title: "擦除多余涂抹区域",
                },
                {
                  value: "move",
                  label: "拖拽对齐",
                  icon: <Move className="h-3 w-3" />,
                  title: "拖拽微调真脸底图位置（或按住 Alt 拖拽）",
                },
              ]}
            />
            <span className="text-[10px] text-[#7E7E86]">
              快捷键：[ / ] 调笔径 · Alt+拖拽移动真脸
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onPointerDown={() => setHoldingOriginalAi(true)}
              onPointerUp={() => setHoldingOriginalAi(false)}
              onPointerLeave={() => setHoldingOriginalAi(false)}
              onPointerCancel={() => setHoldingOriginalAi(false)}
              className={`inline-flex h-[20px] items-center gap-1 rounded-[2px] border px-2 text-[11px] transition-colors ${
                holdingOriginalAi
                  ? "border-[#C89352] bg-[#26211B] text-[#F0D0A8]"
                  : "border-[#262629] bg-[#111113] text-[#A4A4AC] hover:text-[#E4E4E8]"
              }`}
            >
              <Eye className="h-3 w-3" />
              <span>{holdingOriginalAi ? "AI未擦原状" : "按住对比AI初片"}</span>
            </button>

            <DccButton
              variant="secondary"
              size="xs"
              disabled={undoCount === 0}
              onClick={handleUndo}
              icon={<Undo2 className="h-3 w-3" />}
              title="撤销上一笔 (⌘Z)"
            >
              撤销
            </DccButton>
            <DccButton
              variant="secondary"
              size="xs"
              disabled={!hasStrokes}
              onClick={handleClearMask}
              icon={<Trash2 className="h-3 w-3" />}
            >
              清空蒙版
            </DccButton>
          </div>
        </div>

        {/* Viewport */}
        <div
          style={{ backgroundColor: canvasBgHex }}
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
          }}
          onDrop={async (e) => {
            e.preventDefault();
            const files = await collectImageFilesFromDataTransfer(e.dataTransfer);
            if (files.length > 0) await handleUploadFaceFile(files);
          }}
          className="relative flex flex-1 min-h-0 items-center justify-center overflow-auto p-4"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              if (files.length > 0) void handleUploadFaceFile(files);
            }}
            className="sr-only"
          />

          {/* Missing origin face prompt banner (for external imports) */}
          {!effectiveOriginFaceUrl && (
            <div className="absolute top-3 z-20 flex max-w-[560px] flex-col gap-2 rounded-[2px] border border-[#C89352]/70 bg-[#18181A]/95 px-3 py-2.5 shadow-xl">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#F0D0A8]">
                  <UserCheck className="h-3.5 w-3.5 text-[#C89352]" />
                  <span>当前为外部导入成片，请指定一张客户真实人脸原图作为擦回基准</span>
                </div>
                <DccButton
                  variant="accent"
                  size="xs"
                  onClick={() => fileInputRef.current?.click()}
                  icon={<Upload className="h-3 w-3" />}
                >
                  上传真脸底图
                </DccButton>
              </div>
              {(cardRevisionFaceItems.length > 0 || candidateFaceItems.length > 0) && (
                <div className="flex items-center gap-1.5 overflow-x-auto pt-0.5">
                  <span className="shrink-0 text-[10px] text-[#8E8E96]">
                    快速选用：
                  </span>
                  {cardRevisionFaceItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      title={`同构 0 对齐恢复：${item.label}`}
                      onClick={() => handleSelectFaceSource(item.dataUrl, true)}
                      className="flex shrink-0 items-center gap-1 rounded-[2px] border border-[#C89352]/40 bg-[#1B1713] px-1.5 py-0.5 text-[10px] text-[#F0D0A8] hover:border-[#C89352]"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={item.dataUrl}
                        alt={item.label}
                        className="h-5 w-5 rounded-[1px] object-cover"
                      />
                      <span className="shrink-0">{item.shortLabel}</span>
                    </button>
                  ))}
                  {candidateFaceItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelectFaceSource(item.dataUrl)}
                      className="flex shrink-0 items-center gap-1 rounded-[2px] border border-[#2C2C32] bg-[#111113] px-1.5 py-0.5 text-[10px] text-[#DCDCE0] hover:border-[#C89352]"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={item.dataUrl}
                        alt={item.label}
                        className="h-5 w-5 rounded-[1px] object-cover"
                      />
                      <span className="max-w-[84px] truncate">{item.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Canvas wrapper */}
          <div
            className="relative inline-flex items-center justify-center shadow-[0_8px_32px_rgba(0,0,0,0.45)]"
            style={
              zoom === "fit"
                ? { maxWidth: "100%", maxHeight: "100%" }
                : {
                    width: `${Math.round(previewSize.w * zoom)}px`,
                    height: `${Math.round(previewSize.h * zoom)}px`,
                  }
            }
          >
            <canvas
              ref={displayCanvasRef}
              onPointerDown={handleCanvasPointerDown}
              onPointerMove={handleCanvasPointerMove}
              onPointerUp={handleCanvasPointerUp}
              onPointerCancel={handleCanvasPointerUp}
              onPointerLeave={() =>
                setCursorInfo((prev) => ({ ...prev, visible: false }))
              }
              style={
                zoom === "fit"
                  ? {
                      maxWidth: "calc(100vw - 560px)",
                      maxHeight: "calc(100vh - 180px)",
                      width: "auto",
                      height: "auto",
                    }
                  : { width: "100%", height: "100%" }
              }
              className={`block touch-none select-none ${
                !effectiveOriginFaceUrl
                  ? "cursor-default"
                  : tool === "move"
                    ? "cursor-move"
                    : "cursor-none"
              }`}
            />

            {/* Dual-Circle Feathered Brush Reticle */}
            {effectiveOriginFaceUrl &&
              cursorInfo.visible &&
              tool !== "move" && (
                <div
                  style={{
                    left: `${cursorInfo.x}px`,
                    top: `${cursorInfo.y}px`,
                    width: `${cursorOuterPx}px`,
                    height: `${cursorOuterPx}px`,
                  }}
                  className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
                >
                  {/* Outer Feather Boundary Ring */}
                  <div
                    className={`absolute inset-0 rounded-full border ${
                      tool === "erase"
                        ? "border-[#F0A0A4]/90"
                        : "border-white/90 shadow-[0_0_0_1px_rgba(0,0,0,0.65)]"
                    }`}
                  />
                  {/* Inner 100% Core Hardness Ring */}
                  <div
                    style={{
                      width: `${cursorInnerPx}px`,
                      height: `${cursorInnerPx}px`,
                    }}
                    className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-dashed ${
                      tool === "erase"
                        ? "border-[#F0A0A4]/65"
                        : "border-[#C89352]/90"
                    }`}
                  />
                  {/* Center Crosshair */}
                  <div className="absolute left-1/2 top-1/2 h-2 w-[1px] -translate-x-1/2 -translate-y-1/2 bg-[#C89352]" />
                  <div className="absolute left-1/2 top-1/2 h-[1px] w-2 -translate-x-1/2 -translate-y-1/2 bg-[#C89352]" />
                </div>
              )}
          </div>
        </div>
      </div>

      {/* Right 248px Local E3 Math Control Sidebar */}
      <aside className="flex w-[248px] shrink-0 flex-col border-l border-[#0B0B0C] bg-[#1B1B1D] text-[#E4E4E8]">
        <div className="flex h-[26px] shrink-0 items-center justify-between border-b border-[#0B0B0C] bg-[#18181A] px-2.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#DCDCE0]">
            <UserCheck className="h-3.5 w-3.5 text-[#C89352]" />
            <span>擦回真脸 (E3 高低频融合)</span>
          </div>
          <button
            type="button"
            onClick={onExit}
            title="退出擦回真脸 (Esc)"
            className="flex h-[20px] w-[20px] items-center justify-center rounded-[2px] text-[#7E7E86] hover:bg-[#26262A] hover:text-[#E4E4E8]"
          >
            <X className="h-3 w-3" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto pb-5">
          {/* Section 1: True-Face Source & Onion-Skin Alignment */}
          <PanelSection
            title="v0 真脸源与洋葱皮对齐"
            defaultOpen
            className="[&>div:first-child]:h-[24px]"
            bodyClassName="py-1.5 space-y-1.5"
            rightAction={
              <button
                type="button"
                onClick={() =>
                  setParams((p) => ({
                    ...p,
                    onionOpacity: 0,
                    alignment: { ...DEFAULT_FACE_RESTORE_PARAMS.alignment },
                  }))
                }
                title="复位对齐参数"
                className="text-[#7E7E86] hover:text-[#C89352]"
              >
                <RotateCcw className="h-3 w-3" />
              </button>
            }
          >
            <div className="flex items-center gap-2 rounded-[2px] border border-[#262629] bg-[#131315] p-1">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-[2px] border border-[#242428] bg-[#0E0E10]">
                {effectiveOriginFaceUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={effectiveOriginFaceUrl}
                    alt="真脸基准"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <FolderUp className="h-3.5 w-3.5 text-[#686870]" />
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-0.5">
                <div
                  className="truncate text-[11px] leading-[14px] text-[#DCDCE0]"
                  title={selectedSourceLabel}
                >
                  {selectedSourceLabel}
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="rounded-[2px] border border-[#2E2E34] bg-[#202024] px-1.5 py-[1px] text-[10px] text-[#DCDCE0] hover:border-[#42424A]"
                  >
                    本地选图
                  </button>
                  {overrideFaceUrl && storeOriginFaceUrl && (
                    <button
                      type="button"
                      onClick={() => setOverrideFaceUrl("")}
                      className="text-[10px] text-[#8E8E96] hover:text-[#C89352]"
                    >
                      恢复v0
                    </button>
                  )}
                </div>
              </div>
            </div>

            {cardRevisionFaceItems.length > 0 && (
              <div className="space-y-1">
                <div className="text-[10px] text-[#8E8E96]">
                  同构历史版本（0 对齐恢复局部细节）
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {cardRevisionFaceItems.map((item) => {
                    const selected = effectiveOriginFaceUrl === item.dataUrl;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        title={`选用 ${item.label}（自动归零对齐偏移）`}
                        onClick={() => handleSelectFaceSource(item.dataUrl, true)}
                        className={`inline-flex h-[22px] items-center gap-1 rounded-[2px] border px-1.5 text-[10px] transition-colors ${
                          selected
                            ? "border-[#C89352] bg-[#26211B] text-[#F0D0A8]"
                            : "border-[#262629] bg-[#111113] text-[#B4B4BC] hover:border-[#42424A] hover:text-[#E4E4E8]"
                        }`}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={item.dataUrl}
                          alt={item.label}
                          className="h-3.5 w-3.5 rounded-[1px] object-cover"
                        />
                        <span>{item.shortLabel}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {candidateFaceItems.length > 0 && (
              <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
                {candidateFaceItems.map((item) => {
                  const selected = effectiveOriginFaceUrl === item.dataUrl;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      title={`选用 ${item.label}`}
                      onClick={() => handleSelectFaceSource(item.dataUrl)}
                      className={`h-6 w-6 shrink-0 overflow-hidden rounded-[2px] border transition-colors ${
                        selected
                          ? "border-[#C89352]"
                          : "border-[#262629] opacity-75 hover:opacity-100"
                      }`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={item.dataUrl}
                        alt={item.label}
                        className="h-full w-full object-cover"
                      />
                    </button>
                  );
                })}
              </div>
            )}

            <ScrubSlider
              label="洋葱皮半透明预览"
              value={params.onionOpacity ?? 0}
              min={0}
              max={100}
              step={1}
              defaultValue={0}
              unit="%"
              onChange={(val) =>
                setParams((p) => ({ ...p, onionOpacity: val }))
              }
            />
            <ScrubSlider
              label="X 水平偏移"
              value={params.alignment.offsetX}
              min={-240}
              max={240}
              step={1}
              defaultValue={0}
              unit="px"
              onChange={(val) =>
                setParams((p) => ({
                  ...p,
                  alignment: { ...p.alignment, offsetX: val },
                }))
              }
            />
            <ScrubSlider
              label="Y 垂直偏移"
              value={params.alignment.offsetY}
              min={-240}
              max={240}
              step={1}
              defaultValue={0}
              unit="px"
              onChange={(val) =>
                setParams((p) => ({
                  ...p,
                  alignment: { ...p.alignment, offsetY: val },
                }))
              }
            />
            <ScrubSlider
              label="缩放比例"
              value={params.alignment.scale}
              min={0.5}
              max={1.8}
              step={0.01}
              defaultValue={1}
              unit="x"
              onChange={(val) =>
                setParams((p) => ({
                  ...p,
                  alignment: { ...p.alignment, scale: val },
                }))
              }
            />
            <ScrubSlider
              label="旋转角度"
              value={params.alignment.rotation}
              min={-30}
              max={30}
              step={0.5}
              defaultValue={0}
              unit="°"
              onChange={(val) =>
                setParams((p) => ({
                  ...p,
                  alignment: { ...p.alignment, rotation: val },
                }))
              }
            />
          </PanelSection>

          {/* Section 2: Brush & Sobel Edge Feathering */}
          <PanelSection
            title="双圈画笔与边缘保护"
            defaultOpen
            className="[&>div:first-child]:h-[24px]"
            bodyClassName="py-1.5 space-y-1.5"
          >
            <ScrubSlider
              label="画笔半径"
              value={brushRadius}
              min={4}
              max={120}
              step={1}
              defaultValue={28}
              unit="px"
              onChange={setBrushRadius}
            />
            <ScrubSlider
              label="边缘羽化"
              value={params.feather}
              min={0}
              max={100}
              step={1}
              defaultValue={DEFAULT_FACE_RESTORE_PARAMS.feather}
              unit="%"
              onChange={(val) => setParams((p) => ({ ...p, feather: val }))}
            />
            <ScrubSlider
              label="Sobel 边缘保护"
              value={params.edgeProtection}
              min={0}
              max={100}
              step={1}
              defaultValue={DEFAULT_FACE_RESTORE_PARAMS.edgeProtection}
              unit="%"
              onChange={(val) =>
                setParams((p) => ({ ...p, edgeProtection: val }))
              }
            />
            <DccCheckbox
              checked={Boolean(params.showMaskOverlay)}
              onChange={(checked) =>
                setParams((p) => ({ ...p, showMaskOverlay: checked }))
              }
              label="显示蒙版着色范围"
            />
          </PanelSection>

          {/* Section 3: CIE Lab Frequency-Separation Harmonization */}
          <PanelSection
            title="CIE Lab 光色与毛孔融合"
            defaultOpen
            className="[&>div:first-child]:h-[24px]"
            bodyClassName="py-1.5 space-y-1.5"
            badge={
              labDelta
                ? `ΔL ${labDelta.dL >= 0 ? "+" : ""}${labDelta.dL.toFixed(1)}`
                : undefined
            }
          >
            <DccCheckbox
              checked={params.enableAutoLab}
              onChange={(checked) =>
                setParams((p) => ({ ...p, enableAutoLab: checked }))
              }
              label="启用高低频光色自适应融合"
            />
            <ScrubSlider
              label="Lab 光影匹配"
              value={params.autoLightMatch}
              min={0}
              max={100}
              step={1}
              defaultValue={DEFAULT_FACE_RESTORE_PARAMS.autoLightMatch}
              unit="%"
              disabled={!params.enableAutoLab}
              onChange={(val) =>
                setParams((p) => ({ ...p, autoLightMatch: val }))
              }
            />
            <ScrubSlider
              label="Lab 肤色融合"
              value={params.autoColorMatch}
              min={0}
              max={100}
              step={1}
              defaultValue={DEFAULT_FACE_RESTORE_PARAMS.autoColorMatch}
              unit="%"
              disabled={!params.enableAutoLab}
              onChange={(val) =>
                setParams((p) => ({ ...p, autoColorMatch: val }))
              }
            />
            <ScrubSlider
              label="毛孔细节保留"
              value={params.detailPreservation}
              min={0}
              max={100}
              step={1}
              defaultValue={DEFAULT_FACE_RESTORE_PARAMS.detailPreservation}
              unit="%"
              disabled={!params.enableAutoLab}
              onChange={(val) =>
                setParams((p) => ({ ...p, detailPreservation: val }))
              }
            />
          </PanelSection>

          {/* Section 4: Micro Tone & Warmth */}
          <PanelSection
            title="明暗与色温微调"
            defaultOpen={false}
            className="[&>div:first-child]:h-[24px]"
            bodyClassName="py-1.5 space-y-1.5"
          >
            <ScrubSlider
              label="亮度微调"
              value={params.brightness}
              min={-50}
              max={50}
              step={1}
              defaultValue={0}
              onChange={(val) => setParams((p) => ({ ...p, brightness: val }))}
            />
            <ScrubSlider
              label="对比度微调"
              value={params.contrast}
              min={-50}
              max={50}
              step={1}
              defaultValue={0}
              onChange={(val) => setParams((p) => ({ ...p, contrast: val }))}
            />
            <ScrubSlider
              label="色温冷暖"
              value={params.warmth}
              min={-50}
              max={50}
              step={1}
              defaultValue={0}
              onChange={(val) => setParams((p) => ({ ...p, warmth: val }))}
            />
            <ScrubSlider
              label="饱和度微调"
              value={params.saturation}
              min={-50}
              max={50}
              step={1}
              defaultValue={0}
              onChange={(val) => setParams((p) => ({ ...p, saturation: val }))}
            />
          </PanelSection>

          {errorMsg && (
            <div className="m-2.5 rounded-[2px] border border-[#613034] bg-[#2A1618] px-2 py-1.5 text-[11px] text-[#F0A0A4]">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center gap-1.5 border-t border-[#0B0B0C] bg-[#18181A] px-2.5 py-2">
          <DccButton
            variant="secondary"
            size="sm"
            onClick={onExit}
            disabled={saving}
          >
            取消
          </DccButton>
          <DccButton
            variant="accent"
            size="sm"
            loading={saving}
            disabled={!effectiveOriginFaceUrl}
            onClick={handleSaveNewRevision}
            icon={<Check className="h-3.5 w-3.5" />}
            className="flex-1"
          >
            保存为新版本
          </DccButton>
        </div>
      </aside>
    </div>
  );
}
