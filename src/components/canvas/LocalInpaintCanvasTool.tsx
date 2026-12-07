"use client";

import React, {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowUpRight,
  Brush,
  Circle,
  Play,
  Plus,
  Square,
  Trash2,
  Undo2,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  getActiveRevision,
  type DeliverableCard,
  type LocalEditAnnotateTool,
  type LocalEditMarkItem,
} from "@/types/kada";
import { useKadaStore } from "@/store/kada-store";
import {
  DccButton,
  DccSelect,
  PanelSection,
  ScrubSlider,
  SegmentedControl,
} from "@/components/ui/dcc-primitives";
import { ImageOutputControls, type ImageOutputValue } from "@/components/ui/ImageOutputControls";
import { resolutionTierForSize } from "@/lib/image-output";
import {
  LOCAL_EDIT_MARK_PALETTE,
  buildLocalEditStructuredPrompt,
} from "@/lib/prompt-compiler";
import { executeKadaGenerate } from "@/lib/ai-client";
import { releaseCanvas } from "@/lib/image-memory";
import {
  buildRegionPrompt,
  composeRegionEdit,
  prepareRegionEdit,
} from "@/lib/engines/region-edit";
import {
  notifyGenerationComplete,
  unlockNotifyAudio,
} from "@/lib/workbench-notify";
import {
  createKadaId,
  fileToDataUrl,
  loadToolOutputPrefs,
  readImageDimensions,
  saveToolOutputPrefs,
} from "@/lib/idb";

interface AnnotationStroke {
  id: string;
  markIndex: number; // 1..6
  tool: LocalEditAnnotateTool;
  points: { x: number; y: number }[]; // normalized [0..1]
  brushWidthRatio: number;
}

interface LocalRefAsset {
  id: string;
  name: string;
  dataUrl: string;
}

const QUICK_REPAIR_SNIPPETS = [
  "修复手部与手指解剖结构，自然五指",
  "消除背景穿帮杂物与路人，无痕补齐环境",
  "整理凌乱碎发边缘，保持发丝自然光泽",
  "修复眼部神态与高光眼神光，瞳孔自然对称",
  "自然抚平礼服褶皱并提升面料肌理",
];

function getPaletteForIndex(index: number): { hex: string; name: string } {
  return (
    LOCAL_EDIT_MARK_PALETTE[(index - 1) % LOCAL_EDIT_MARK_PALETTE.length] ?? {
      hex: "#EF4444",
      name: "红色",
    }
  );
}

function drawStrokesAndBadges(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  strokes: AnnotationStroke[]
) {
  if (strokes.length === 0) return;
  const minSide = Math.min(w, h);

  for (const stroke of strokes) {
    if (stroke.points.length === 0) continue;
    const palette = getPaletteForIndex(stroke.markIndex);
    const lineW = Math.max(2.5, Math.round(minSide * stroke.brushWidthRatio));

    ctx.save();
    ctx.strokeStyle = palette.hex;
    ctx.fillStyle = palette.hex;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth =
      stroke.tool === "brush"
        ? lineW
        : Math.max(2.5, Math.round(minSide * 0.0045));

    if (stroke.tool === "rect" && stroke.points.length >= 2) {
      const p0 = stroke.points[0];
      const p1 = stroke.points[stroke.points.length - 1];
      const rx = Math.min(p0.x, p1.x) * w;
      const ry = Math.min(p0.y, p1.y) * h;
      const rw = Math.abs(p1.x - p0.x) * w;
      const rh = Math.abs(p1.y - p0.y) * h;
      ctx.globalAlpha = 0.16;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.globalAlpha = 0.95;
      ctx.strokeRect(rx, ry, rw, rh);
    } else if (stroke.tool === "circle" && stroke.points.length >= 2) {
      const p0 = stroke.points[0];
      const p1 = stroke.points[stroke.points.length - 1];
      const cx = ((p0.x + p1.x) / 2) * w;
      const cy = ((p0.y + p1.y) / 2) * h;
      const rx = Math.max(4, (Math.abs(p1.x - p0.x) * w) / 2);
      const ry = Math.max(4, (Math.abs(p1.y - p0.y) * h) / 2);
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.globalAlpha = 0.16;
      ctx.fill();
      ctx.globalAlpha = 0.95;
      ctx.stroke();
    } else if (stroke.tool === "arrow" && stroke.points.length >= 2) {
      const p0 = stroke.points[0];
      const p1 = stroke.points[stroke.points.length - 1];
      const x1 = p0.x * w;
      const y1 = p0.y * h;
      const x2 = p1.x * w;
      const y2 = p1.y * h;
      const angle = Math.atan2(y2 - y1, x2 - x1);
      const arrowLineW = Math.max(3, Math.round(minSide * 0.005));
      const headLen = Math.max(14, arrowLineW * 3.2);
      ctx.lineWidth = arrowLineW;
      ctx.globalAlpha = 0.95;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(
        x2 - headLen * Math.cos(angle - Math.PI / 6),
        y2 - headLen * Math.sin(angle - Math.PI / 6)
      );
      ctx.lineTo(
        x2 - headLen * Math.cos(angle + Math.PI / 6),
        y2 - headLen * Math.sin(angle + Math.PI / 6)
      );
      ctx.closePath();
      ctx.fill();
    } else {
      // Brush stroke
      ctx.globalAlpha = 0.56;
      if (stroke.points.length === 1) {
        ctx.beginPath();
        ctx.arc(
          stroke.points[0].x * w,
          stroke.points[0].y * h,
          lineW / 2,
          0,
          Math.PI * 2
        );
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.moveTo(stroke.points[0].x * w, stroke.points[0].y * h);
        for (let i = 1; i < stroke.points.length; i++) {
          ctx.lineTo(stroke.points[i].x * w, stroke.points[i].y * h);
        }
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // Group by markIndex to draw a single crisp numbered badge per mark slot
  const grouped = new Map<number, AnnotationStroke[]>();
  for (const s of strokes) {
    const arr = grouped.get(s.markIndex) ?? [];
    arr.push(s);
    grouped.set(s.markIndex, arr);
  }

  for (const [markIndex, group] of grouped.entries()) {
    const first = group[0];
    if (!first || first.points.length === 0) continue;
    const palette = getPaletteForIndex(markIndex);

    let anchorX = first.points[0].x;
    let anchorY = first.points[0].y;
    if (first.tool === "rect" || first.tool === "circle") {
      const p0 = first.points[0];
      const p1 = first.points[first.points.length - 1];
      anchorX = Math.min(p0.x, p1.x);
      anchorY = Math.min(p0.y, p1.y);
    }

    const badgeR = Math.max(12, Math.round(minSide * 0.019));
    const bx = Math.max(badgeR + 4, Math.min(w - badgeR - 4, anchorX * w));
    const by = Math.max(badgeR + 4, Math.min(h - badgeR - 4, anchorY * h));

    ctx.save();
    ctx.beginPath();
    ctx.arc(bx, by, badgeR + 2, 0, Math.PI * 2);
    ctx.fillStyle = "#111113";
    ctx.fill();

    ctx.beginPath();
    ctx.arc(bx, by, badgeR, 0, Math.PI * 2);
    ctx.fillStyle = palette.hex;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#FFFFFF";
    ctx.stroke();

    ctx.font = `700 ${Math.max(11, Math.round(badgeR * 1.05))}px ui-monospace, system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = "#111113";
    ctx.strokeText(String(markIndex), bx, by + 0.5);
    ctx.fillStyle = "#FFFFFF";
    ctx.fillText(String(markIndex), bx, by + 0.5);
    ctx.restore();
  }
}

export interface LocalInpaintCanvasToolProps {
  card: DeliverableCard;
  zoom: "fit" | 1 | 1.5 | 2;
  canvasBgHex: string;
  onExit: () => void;
}

export function LocalInpaintCanvasTool({
  card,
  zoom,
  canvasBgHex,
  onExit,
}: LocalInpaintCanvasToolProps): React.JSX.Element {
  const {
    accountId,
    appendDeliverableRevision,
    rawPool,
    settings,
  } = useKadaStore();

  const activeRev = getActiveRevision(card);
  const baseImageUrl = activeRev?.dataUrl ?? "";

  const [inpaintMode, setInpaintMode] = useState<"strict-mask" | "multi-mark">(
    () => (card.sourceWorkspace === "layout-studio" ? "strict-mask" : "multi-mark")
  );
  const [strictInstruction, setStrictInstruction] = useState<string>("");
  const [annotateTool, setAnnotateTool] =
    useState<LocalEditAnnotateTool>("brush");
  const [activeSlot, setActiveSlot] = useState<number>(1);
  const [slotCount, setSlotCount] = useState<number>(3);
  const [brushPx, setBrushPx] = useState<number>(24);

  const [strokes, setStrokes] = useState<AnnotationStroke[]>([]);
  const [draftStroke, setDraftStroke] = useState<AnnotationStroke | null>(null);

  const [instructions, setInstructions] = useState<Record<number, string>>({
    1: "",
    2: "",
    3: "",
  });
  const [markRefMap, setMarkRefMap] = useState<Record<number, string>>({});
  const [localRefs, setLocalRefs] = useState<LocalRefAsset[]>([]);
  const [extraNote, setExtraNote] = useState<string>("");

  const [outputSpec, setOutputSpecState] = useState<ImageOutputValue>(() =>
    loadToolOutputPrefs<ImageOutputValue>(accountId, "inpaint", {
      ratio: "auto",
      resolution: settings.resolution,
    })
  );
  const updateOutputSpec = (next: ImageOutputValue) => {
    setOutputSpecState(next);
    saveToolOutputPrefs(accountId, "inpaint", next);
  };

  const [imgSize, setImgSize] = useState<{ w: number; h: number }>({
    w: 900,
    h: 1200,
  });
  const [running, setRunning] = useState<boolean>(false);
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [errorMsg, setErrorMsg] = useState<string>("");

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const baseImgRef = useRef<HTMLImageElement | null>(null);
  const refInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Load clean base image
  useEffect(() => {
    if (!baseImageUrl) return;
    let cancelled = false;
    const img = new Image();
    if (!baseImageUrl.startsWith("data:") && !baseImageUrl.startsWith("blob:")) {
      img.crossOrigin = "anonymous";
    }
    img.onload = () => {
      if (cancelled) return;
      baseImgRef.current = img;
      const natW = Math.max(1, img.naturalWidth || 900);
      const natH = Math.max(1, img.naturalHeight || 1200);
      const scale = Math.min(1, 1280 / Math.max(natW, natH));
      setImgSize({
        w: Math.max(16, Math.round(natW * scale)),
        h: Math.max(16, Math.round(natH * scale)),
      });
    };
    img.src = baseImageUrl;
    return () => {
      cancelled = true;
    };
  }, [baseImageUrl]);

  // Abort in-flight request on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // Elapsed timer while generating
  useEffect(() => {
    if (!running) return;
    const t0 = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - t0) / 1000));
    }, 500);
    return () => window.clearInterval(timer);
  }, [running]);

  // Render preview canvas whenever baseImg, strokes, or draftStroke updates
  const allDisplayStrokes = useMemo(
    () => (draftStroke ? [...strokes, draftStroke] : strokes),
    [strokes, draftStroke]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    const baseImg = baseImgRef.current;
    if (!canvas || !baseImg) return;
    if (canvas.width !== imgSize.w || canvas.height !== imgSize.h) {
      canvas.width = imgSize.w;
      canvas.height = imgSize.h;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, imgSize.w, imgSize.h);
    ctx.drawImage(baseImg, 0, 0, imgSize.w, imgSize.h);
    drawStrokesAndBadges(ctx, imgSize.w, imgSize.h, allDisplayStrokes);
  }, [imgSize, allDisplayStrokes]);

  // Keyboard shortcuts `1`..`6` to switch slot & `⌘Z` to undo
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        setStrokes((prev) => prev.slice(0, -1));
        return;
      }

      const n = Number.parseInt(e.key, 10);
      if (n >= 1 && n <= slotCount) {
        e.preventDefault();
        setActiveSlot(n);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [slotCount]);

  const toNormPoint = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
    const y = Math.min(1, Math.max(0, (clientY - rect.top) / Math.max(1, rect.height)));
    return { x, y };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (running) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = toNormPoint(e.clientX, e.clientY);
    const minSide = Math.max(1, Math.min(imgSize.w, imgSize.h));
    setDraftStroke({
      id: createKadaId("stroke"),
      markIndex: activeSlot,
      tool: annotateTool,
      points: [pt],
      brushWidthRatio: brushPx / minSide,
    });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!draftStroke) return;
    const pt = toNormPoint(e.clientX, e.clientY);
    setDraftStroke((prev) => {
      if (!prev) return null;
      if (prev.tool === "brush") {
        return { ...prev, points: [...prev.points, pt] };
      }
      return { ...prev, points: [prev.points[0], pt] };
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (!draftStroke) return;
    setStrokes((prev) => [...prev, draftStroke]);
    setDraftStroke(null);
  };

  const activeMarkIndices = useMemo(() => {
    const set = new Set<number>();
    for (const s of strokes) set.add(s.markIndex);
    return Array.from(set).sort((a, b) => a - b);
  }, [strokes]);

  const handleUploadLocalRef = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;
    try {
      const added: LocalRefAsset[] = [];
      for (const f of files.slice(0, Math.max(0, 4 - localRefs.length))) {
        const dataUrl = await fileToDataUrl(f);
        added.push({
          id: createKadaId("lref"),
          name: f.name,
          dataUrl,
        });
      }
      if (added.length > 0) {
        setLocalRefs((prev) => [...prev, ...added].slice(0, 4));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "读取局部参考图失败");
    }
  };

  const handleAddSlot = () => {
    if (slotCount >= 6) return;
    const next = slotCount + 1;
    setSlotCount(next);
    setActiveSlot(next);
  };

  const handleClearSlotStrokes = (slotIdx: number) => {
    setStrokes((prev) => prev.filter((s) => s.markIndex !== slotIdx));
  };

  const buildGuideImageDataUrl = (): string => {
    const baseImg = baseImgRef.current;
    if (!baseImg) throw new Error("底图尚未就绪");
    const natW = Math.max(1, baseImg.naturalWidth || imgSize.w);
    const natH = Math.max(1, baseImg.naturalHeight || imgSize.h);
    const scale = Math.min(1, 2048 / Math.max(natW, natH));
    const gw = Math.max(16, Math.round(natW * scale));
    const gh = Math.max(16, Math.round(natH * scale));

    const off = document.createElement("canvas");
    off.width = gw;
    off.height = gh;
    const ctx = off.getContext("2d");
    if (!ctx) throw new Error("合成导航图 Canvas 失败");

    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, gw, gh);
    ctx.drawImage(baseImg, 0, 0, gw, gh);
    drawStrokesAndBadges(ctx, gw, gh, strokes);
    const out = off.toDataURL("image/jpeg", 0.92);
    releaseCanvas(off);
    return out;
  };

  const buildAlphaMaskDataUrl = (): string => {
    const baseImg = baseImgRef.current;
    if (!baseImg) throw new Error("底图尚未就绪");
    const natW = Math.max(1, baseImg.naturalWidth || imgSize.w);
    const natH = Math.max(1, baseImg.naturalHeight || imgSize.h);
    const minSide = Math.min(natW, natH);
    const maskCanvas = document.createElement("canvas");
    maskCanvas.width = natW;
    maskCanvas.height = natH;
    try {
      const ctx = maskCanvas.getContext("2d");
      if (!ctx) throw new Error("生成选区蒙版 Canvas 失败");
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, natW, natH);
      ctx.globalCompositeOperation = "destination-out";
      ctx.fillStyle = "#000000";
      ctx.strokeStyle = "#000000";
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      let paintedCount = 0;
      for (const stroke of strokes) {
        if (stroke.points.length === 0 || stroke.tool === "arrow") continue;
        paintedCount++;
        if (stroke.tool === "rect" && stroke.points.length >= 2) {
          const p0 = stroke.points[0];
          const p1 = stroke.points[stroke.points.length - 1];
          ctx.fillRect(
            Math.min(p0.x, p1.x) * natW,
            Math.min(p0.y, p1.y) * natH,
            Math.abs(p1.x - p0.x) * natW,
            Math.abs(p1.y - p0.y) * natH
          );
        } else if (stroke.tool === "circle" && stroke.points.length >= 2) {
          const p0 = stroke.points[0];
          const p1 = stroke.points[stroke.points.length - 1];
          ctx.beginPath();
          ctx.ellipse(
            ((p0.x + p1.x) / 2) * natW,
            ((p0.y + p1.y) / 2) * natH,
            Math.max(4, (Math.abs(p1.x - p0.x) * natW) / 2),
            Math.max(4, (Math.abs(p1.y - p0.y) * natH) / 2),
            0,
            0,
            Math.PI * 2
          );
          ctx.fill();
        } else {
          const lineW = Math.max(4, Math.round(minSide * stroke.brushWidthRatio));
          ctx.lineWidth = lineW;
          if (stroke.points.length === 1) {
            ctx.beginPath();
            ctx.arc(
              stroke.points[0].x * natW,
              stroke.points[0].y * natH,
              lineW / 2,
              0,
              Math.PI * 2
            );
            ctx.fill();
          } else {
            ctx.beginPath();
            ctx.moveTo(stroke.points[0].x * natW, stroke.points[0].y * natH);
            for (let i = 1; i < stroke.points.length; i++) {
              ctx.lineTo(stroke.points[i].x * natW, stroke.points[i].y * natH);
            }
            ctx.stroke();
          }
        }
      }
      if (paintedCount === 0) {
        throw new Error(
          "严守区外模式请使用画笔涂抹、矩形或圆形完整覆盖需要修改的区域（不支持单独箭头）。"
        );
      }
      ctx.globalCompositeOperation = "source-over";
      return maskCanvas.toDataURL("image/png");
    } finally {
      releaseCanvas(maskCanvas);
    }
  };

  const handleExecuteInpaint = async () => {
    if (!activeRev || !baseImageUrl) return;
    if (activeMarkIndices.length === 0) {
      setErrorMsg("请先在画布上用画笔、矩形或圆形圈出需要局部重绘的部位");
      return;
    }

    if (inpaintMode === "strict-mask") {
      const mergedInstruction = (
        strictInstruction.trim() ||
        activeMarkIndices
          .map((idx) => (instructions[idx] || "").trim())
          .filter(Boolean)
          .join("；")
      ).trim();
      if (!mergedInstruction) {
        setErrorMsg("请写一句具体的局部修改要求（例如：删除右下角小人并用背景自然填补）。");
        return;
      }

      unlockNotifyAudio();
      setElapsedSec(0);
      setRunning(true);
      setErrorMsg("");
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        const maskDataUrl = buildAlphaMaskDataUrl();
        const prepared = await prepareRegionEdit(baseImageUrl, maskDataUrl, {
          signal: controller.signal,
        });
        const regionPrompt = buildRegionPrompt(mergedInstruction, prepared.plan);
        const res = await executeKadaGenerate(
          {
            mode: "region-crop-edit",
            sourceDataUrl: prepared.image,
            prompt: regionPrompt,
            ratio: "auto",
            modelId: settings.imageModelId,
            signal: controller.signal,
          },
          settings
        );
        if (controller.signal.aborted) return;
        if (!res.success || !res.resultUrl) {
          throw new Error(res.error || "局部回贴未返回图像，请检查 AI 网关设置");
        }
        const compositedUrl = await composeRegionEdit(prepared, res.resultUrl, {
          signal: controller.signal,
          featherRadius: 6,
        });
        if (controller.signal.aborted) return;
        appendDeliverableRevision(card.id, {
          stage: "e1-inpaint",
          label: "局部回贴",
          dataUrl: compositedUrl,
          width: prepared.plan.sourceWidth,
          height: prepared.plan.sourceHeight,
          inputDataUrl: activeRev.dataUrl,
          parentRevId: activeRev.revId,
          recipe: {
            workspace: card.sourceWorkspace,
            mode: "region-crop-edit",
            modelId: res.model,
            prompt: res.finalPrompt,
            ratio: "auto",
            resolution: settings.resolution,
          },
        });
        notifyGenerationComplete(accountId, "局部回贴已完成");
        toast.success("已完成局部回贴（未涂抹区域像素 100% 原样保留）");
        onExit();
      } catch (err) {
        if (!controller.signal.aborted) {
          setErrorMsg(
            err instanceof Error ? err.message : "局部回贴请求失败"
          );
        }
      } finally {
        abortRef.current = null;
        setRunning(false);
      }
      return;
    }

    unlockNotifyAudio();
    setElapsedSec(0);
    setRunning(true);
    setErrorMsg("");
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const guideDataUrl = buildGuideImageDataUrl();

      // Determine ordered extra local references actually attached
      const usedRefs: LocalRefAsset[] = [];
      const refIdToIdx = new Map<string, number>();
      for (const idx of activeMarkIndices) {
        const refId = markRefMap[idx];
        if (refId && !refIdToIdx.has(refId)) {
          const found = localRefs.find((r) => r.id === refId);
          if (found) {
            refIdToIdx.set(refId, usedRefs.length);
            usedRefs.push(found);
          }
        }
      }

      const localEditMarks: LocalEditMarkItem[] = activeMarkIndices.map(
        (markIdx) => {
          const palette = getPaletteForIndex(markIdx);
          const firstStroke = strokes.find((s) => s.markIndex === markIdx);
          const refId = markRefMap[markIdx];
          const refIndex =
            refId && refIdToIdx.has(refId) ? refIdToIdx.get(refId) : undefined;
          return {
            index: markIdx,
            colorName: palette.name,
            colorHex: palette.hex,
            tool: firstStroke?.tool ?? "brush",
            instruction:
              (instructions[markIdx] || "").trim() ||
              "对该标注局部进行自然细节修复与光影无痕融合",
            referenceIndex: refIndex,
          };
        }
      );

      const structuredPrompt = buildLocalEditStructuredPrompt(
        localEditMarks,
        usedRefs.map((r) => r.name)
      );
      const finalInputPrompt = extraNote.trim()
        ? `${structuredPrompt}\n补充整体约束：${extraNote.trim()}`
        : structuredPrompt;

      const selectedSize =
        outputSpec.ratio !== "auto" ? outputSpec.imageOutputSize : undefined;
      const effectiveResolution =
        resolutionTierForSize(selectedSize) ??
        outputSpec.resolution ??
        settings.resolution;

      const res = await executeKadaGenerate(
        {
          mode: "image",
          isLocalEdit: true,
          sourceDataUrl: baseImageUrl,
          referenceDataUrls: [
            guideDataUrl,
            ...usedRefs.map((r) => r.dataUrl),
          ],
          sourceLabel:
            "待编辑干净底图（唯一内容、人物五官身份与未标注区域像素基准）",
          referenceLabels: [
            "局部标注导航图（仅用于定位彩色编号标尺、选区轮廓与箭头方向；严禁将图中的数字圆点、线框、色块涂鸦复制到输出图上）",
            ...usedRefs.map((r, i) => `局部参考图${i + 1}（${r.name}）`),
          ],
          localEditMarks,
          prompt: finalInputPrompt,
          ratio: outputSpec.ratio,
          size: selectedSize,
          resolution: effectiveResolution,
          modelId: settings.imageModelId,
          signal: controller.signal,
        },
        settings
      );

      if (!res.success || !res.resultUrl) {
        throw new Error(res.error || "局部重绘未返回图像，请检查 AI 网关设置");
      }

      const dims = await readImageDimensions(res.resultUrl);
      if (controller.signal.aborted) return;
      appendDeliverableRevision(card.id, {
        stage: "e1-inpaint",
        label: "局部重绘",
        dataUrl: res.resultUrl,
        width: dims.width || activeRev.width,
        height: dims.height || activeRev.height,
        inputDataUrl: activeRev.dataUrl,
        parentRevId: activeRev.revId,
        recipe: {
          workspace: card.sourceWorkspace,
          mode: "local-inpaint",
          modelId: res.model,
          prompt: res.finalPrompt,
          ratio: outputSpec.ratio,
          resolution: effectiveResolution,
        },
      });
      toast.success("已完成局部重绘并保存为新修订版本");
      notifyGenerationComplete(accountId, "局部重绘已完成");
      onExit();
    } catch (err) {
      if (!controller.signal.aborted) {
        setErrorMsg(
          err instanceof Error ? err.message : "局部重绘请求失败"
        );
      }
    } finally {
      abortRef.current = null;
      setRunning(false);
    }
  };

  return (
    <div className="flex flex-1 min-h-0 overflow-hidden">
      {/* Center Darkroom Canvas */}
      <div className="flex flex-1 min-w-0 min-h-0 flex-col overflow-hidden">
        {/* Sub-toolbar */}
        <div className="flex h-[28px] shrink-0 items-center justify-between gap-2 border-b border-[#0B0B0C] bg-[#161618] px-2.5">
          <div className="flex items-center gap-2">
            {/* Slot selector #1 / #2 / #3 ... */}
            <div className="inline-flex items-center gap-1">
              {Array.from({ length: slotCount }, (_, idx) => {
                const num = idx + 1;
                const pal = getPaletteForIndex(num);
                const selected = activeSlot === num;
                const hasAny = strokes.some((s) => s.markIndex === num);
                return (
                  <button
                    key={num}
                    type="button"
                    onClick={() => setActiveSlot(num)}
                    title={`切换至标注编号 #${num}（快捷键 ${num}）`}
                    className={`dcc-mono inline-flex h-[20px] items-center gap-1 rounded-[2px] border px-1.5 text-[11px] transition-colors ${
                      selected
                        ? "border-[#E4E4E8] bg-[#28282D] text-[#FFFFFF]"
                        : "border-[#262629] bg-[#111113] text-[#9E9EA6] hover:text-[#E4E4E8]"
                    }`}
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-[1px]"
                      style={{ backgroundColor: pal.hex }}
                    />
                    <span>#{num}</span>
                    {hasAny && (
                      <span className="h-1 w-1 rounded-full bg-[#C89352]" />
                    )}
                  </button>
                );
              })}
              {slotCount < 6 && (
                <button
                  type="button"
                  onClick={handleAddSlot}
                  title="新增编号槽位"
                  className="inline-flex h-[20px] w-[20px] items-center justify-center rounded-[2px] border border-[#262629] bg-[#111113] text-[#8E8E96] hover:border-[#3A3A40] hover:text-[#E4E4E8]"
                >
                  <Plus className="h-3 w-3" />
                </button>
              )}
            </div>

            <div className="h-3.5 w-[1px] bg-[#262629]" />

            <SegmentedControl
              size="xs"
              value={annotateTool}
              onChange={setAnnotateTool}
              options={[
                {
                  value: "brush",
                  label: "画笔",
                  icon: <Brush className="h-3 w-3" />,
                },
                {
                  value: "rect",
                  label: "矩形框",
                  icon: <Square className="h-3 w-3" />,
                },
                {
                  value: "circle",
                  label: "椭圆圈",
                  icon: <Circle className="h-3 w-3" />,
                },
                {
                  value: "arrow",
                  label: "指示箭头",
                  icon: <ArrowUpRight className="h-3 w-3" />,
                },
              ]}
            />
          </div>

          <div className="flex items-center gap-1.5">
            <DccButton
              variant="secondary"
              size="xs"
              disabled={strokes.length === 0 || running}
              onClick={() => setStrokes((prev) => prev.slice(0, -1))}
              icon={<Undo2 className="h-3 w-3" />}
            >
              撤销
            </DccButton>
            <DccButton
              variant="secondary"
              size="xs"
              disabled={strokes.length === 0 || running}
              onClick={() => setStrokes([])}
              icon={<Trash2 className="h-3 w-3" />}
            >
              清空标注
            </DccButton>
          </div>
        </div>

        {/* Viewport */}
        <div
          style={{ backgroundColor: canvasBgHex }}
          className="relative flex flex-1 min-h-0 items-center justify-center overflow-auto p-4"
        >
          <div
            className="relative inline-flex items-center justify-center shadow-[0_8px_32px_rgba(0,0,0,0.45)]"
            style={
              zoom === "fit"
                ? { maxWidth: "100%", maxHeight: "100%" }
                : {
                    width: `${Math.round(imgSize.w * zoom)}px`,
                    height: `${Math.round(imgSize.h * zoom)}px`,
                  }
            }
          >
            <canvas
              ref={canvasRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              style={
                zoom === "fit"
                  ? {
                      maxWidth: "calc(100vw - 580px)",
                      maxHeight: "calc(100vh - 180px)",
                      width: "auto",
                      height: "auto",
                    }
                  : { width: "100%", height: "100%" }
              }
              className="block cursor-crosshair touch-none select-none"
            />
          </div>
        </div>
      </div>

      {/* Right 264px Local Inpaint Control Sidebar */}
      <aside className="flex w-[264px] shrink-0 flex-col border-l border-[#0B0B0C] bg-[#1B1B1D] text-[#E4E4E8]">
        <div className="flex h-[28px] items-center justify-between border-b border-[#0B0B0C] bg-[#18181A] px-2.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#DCDCE0]">
            <Wand2 className="h-3.5 w-3.5 text-[#C89352]" />
            <span>
              {inpaintMode === "strict-mask"
                ? "局部重绘 (严守区外回贴)"
                : "局部重绘 (多编号导航)"}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              abortRef.current?.abort();
              onExit();
            }}
            title="退出局部重绘 (Esc)"
            className="flex h-[20px] w-[20px] items-center justify-center rounded-[2px] text-[#7E7E86] hover:bg-[#26262A] hover:text-[#E4E4E8]"
          >
            <X className="h-3 w-3" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto">
          <PanelSection title="重绘模式" defaultOpen>
            <SegmentedControl<"strict-mask" | "multi-mark">
              fullWidth
              size="xs"
              value={inpaintMode}
              onChange={(mode) => {
                setInpaintMode(mode);
                setErrorMsg("");
                if (mode === "strict-mask" && annotateTool === "arrow") {
                  setAnnotateTool("brush");
                }
              }}
              options={[
                { value: "strict-mask", label: "严守区外(回贴)" },
                { value: "multi-mark", label: "多点标注(整图)" },
              ]}
            />
            <p className="mt-1 text-[10px] leading-relaxed text-[#7E7E86]">
              {inpaintMode === "strict-mask"
                ? "自动裁切小选区并羽化合回原图，未涂抹区域像素 100% 零改动（推荐特色版修单张脸/删小图）。"
                : "发原图+彩色编号导航图给模型整图重绘，支持多处不同指令与局部参考物融合。"}
            </p>
          </PanelSection>

          {annotateTool === "brush" && (
            <PanelSection title="标注笔触粗细" defaultOpen>
              <ScrubSlider
                label="涂抹线宽"
                value={brushPx}
                min={6}
                max={64}
                step={2}
                defaultValue={24}
                unit="px"
                onChange={setBrushPx}
              />
            </PanelSection>
          )}

          {inpaintMode === "strict-mask" ? (
            <PanelSection
              title="选区修改要求"
              badge={strokes.length > 0 ? `${strokes.length} 笔` : "待涂抹"}
              defaultOpen
            >
              <div className="space-y-2">
                <textarea
                  rows={4}
                  value={strictInstruction}
                  onChange={(e) => setStrictInstruction(e.target.value)}
                  placeholder="例如：把右下角孩子的动作改为坐姿，或完整删除涂抹处的小图并用背景自然填补。"
                  className="w-full resize-y rounded-[2px] border border-[#262629] bg-[#0E0E10] p-2 text-[11px] leading-relaxed text-[#E4E4E8] placeholder:text-[#585860] focus:border-[#C89352] focus:outline-none"
                />
                <div className="space-y-1">
                  <span className="block text-[10px] text-[#7E7E86]">
                    点击快捷填入：
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {QUICK_REPAIR_SNIPPETS.map((snippet) => (
                      <button
                        key={snippet}
                        type="button"
                        onClick={() => setStrictInstruction(snippet)}
                        className="rounded-[2px] border border-[#262629] bg-[#131315] px-1.5 py-[2px] text-left text-[10px] text-[#9E9EA6] hover:border-[#3A3A40] hover:text-[#E4E4E8]"
                      >
                        {snippet.slice(0, 10)}
                      </button>
                    ))}
                  </div>
                </div>
                <p className="text-[10px] leading-relaxed text-[#7E7E86]">
                  请完整涂满需要改动的目标；若模型返回透明空洞、画幅漂移或几乎无变化，会自动拦截并保留原版。
                </p>
              </div>
            </PanelSection>
          ) : (
            <>
          {/* Numbered Instructions List */}
          <PanelSection
            title="编号修改指令清单"
            badge={`${activeMarkIndices.length} 处已圈`}
            defaultOpen
          >
            <div className="space-y-2">
              {Array.from({ length: slotCount }, (_, idx) => {
                const num = idx + 1;
                const pal = getPaletteForIndex(num);
                const strokeCount = strokes.filter(
                  (s) => s.markIndex === num
                ).length;
                const isFocusedSlot = activeSlot === num;

                return (
                  <div
                    key={num}
                    onClick={() => setActiveSlot(num)}
                    className={`rounded-[2px] border p-2 transition-colors ${
                      isFocusedSlot
                        ? "border-[#42424A] bg-[#151518]"
                        : "border-[#262629] bg-[#121214]"
                    }`}
                  >
                    <div className="mb-1.5 flex items-center justify-between gap-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          className="dcc-mono inline-flex h-4 min-w-[20px] items-center justify-center rounded-[2px] px-1 text-[10px] font-bold text-white"
                          style={{ backgroundColor: pal.hex }}
                        >
                          #{num}
                        </span>
                        <span className="text-[11px] text-[#B4B4BC]">
                          {pal.name}选区
                        </span>
                        <span className="dcc-mono text-[10px] text-[#6E6E76]">
                          {strokeCount > 0 ? `(${strokeCount}笔)` : "(待圈选)"}
                        </span>
                      </div>

                      {strokeCount > 0 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleClearSlotStrokes(num);
                          }}
                          className="text-[10px] text-[#7E7E86] hover:text-[#F0A0A4]"
                        >
                          清除
                        </button>
                      )}
                    </div>

                    <input
                      type="text"
                      value={instructions[num] ?? ""}
                      onChange={(e) =>
                        setInstructions((prev) => ({
                          ...prev,
                          [num]: e.target.value,
                        }))
                      }
                      placeholder={`#${num} 输入修改指令，如：修复手指结构`}
                      className="h-[24px] w-full rounded-[2px] border border-[#262629] bg-[#0E0E10] px-2 text-[11px] text-[#E4E4E8] placeholder:text-[#585860] focus:border-[#C89352] focus:outline-none"
                    />

                    {localRefs.length > 0 && (
                      <div className="mt-1.5 flex items-center justify-between gap-1.5">
                        <span className="text-[10px] text-[#7E7E86]">
                          绑定参考图
                        </span>
                        <DccSelect
                          value={markRefMap[num] ?? ""}
                          onChange={(val) =>
                            setMarkRefMap((prev) => ({ ...prev, [num]: val }))
                          }
                          className="flex-1"
                          options={[
                            { value: "", label: "不绑定参考图" },
                            ...localRefs.map((r, rIdx) => ({
                              value: r.id,
                              label: `参考图${rIdx + 1}: ${r.name}`,
                            })),
                          ]}
                        />
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Quick Snippets for active slot */}
              <div className="space-y-1 pt-0.5">
                <span className="block text-[10px] text-[#7E7E86]">
                  点击快捷填入 #{activeSlot} 指令：
                </span>
                <div className="flex flex-wrap gap-1">
                  {QUICK_REPAIR_SNIPPETS.map((snippet) => (
                    <button
                      key={snippet}
                      type="button"
                      onClick={() =>
                        setInstructions((prev) => ({
                          ...prev,
                          [activeSlot]: snippet,
                        }))
                      }
                      className="rounded-[2px] border border-[#262629] bg-[#131315] px-1.5 py-[2px] text-left text-[10px] text-[#9E9EA6] hover:border-[#3A3A40] hover:text-[#E4E4E8]"
                    >
                      {snippet.slice(0, 10)}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </PanelSection>

          {/* Optional Local Reference Images */}
          <PanelSection
            title="局部替换参考图 (可选)"
            badge={localRefs.length > 0 ? localRefs.length : undefined}
            defaultOpen={false}
          >
            <input
              ref={refInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={handleUploadLocalRef}
              className="sr-only"
            />
            <div className="flex items-center gap-1.5">
              <DccButton
                variant="secondary"
                size="xs"
                disabled={localRefs.length >= 4}
                onClick={() => refInputRef.current?.click()}
                icon={<Upload className="h-3 w-3" />}
                className="flex-1"
              >
                上传局部参考物
              </DccButton>
            </div>

            {rawPool.length > 0 && localRefs.length < 4 && (
              <div className="space-y-1">
                <span className="block text-[10px] text-[#7E7E86]">
                  从客片池点选引入：
                </span>
                <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
                  {rawPool.slice(0, 8).map((raw) => (
                    <button
                      key={raw.id}
                      type="button"
                      title={`引入 ${raw.name}`}
                      onClick={() => {
                        if (localRefs.some((r) => r.dataUrl === raw.dataUrl)) {
                          return;
                        }
                        setLocalRefs((prev) =>
                          [
                            ...prev,
                            {
                              id: createKadaId("lref"),
                              name: raw.name,
                              dataUrl: raw.dataUrl,
                            },
                          ].slice(0, 4)
                        );
                      }}
                      className="h-7 w-7 shrink-0 overflow-hidden rounded-[2px] border border-[#262629] hover:border-[#C89352]"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={raw.dataUrl}
                        alt={raw.name}
                        className="h-full w-full object-cover"
                      />
                    </button>
                  ))}
                </div>
              </div>
            )}

            {localRefs.length > 0 && (
              <div className="grid grid-cols-2 gap-1.5 pt-1">
                {localRefs.map((ref, idx) => (
                  <div
                    key={ref.id}
                    className="relative overflow-hidden rounded-[2px] border border-[#262629] bg-[#111113] p-1"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={ref.dataUrl}
                      alt={ref.name}
                      className="h-12 w-full rounded-[1px] object-cover"
                    />
                    <div className="mt-1 flex items-center justify-between gap-1">
                      <span className="dcc-mono truncate text-[10px] text-[#9E9EA6]">
                        参{idx + 1}: {ref.name}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setLocalRefs((prev) =>
                            prev.filter((x) => x.id !== ref.id)
                          )
                        }
                        className="text-[#7E7E86] hover:text-[#F0A0A4]"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </PanelSection>

          {/* E1 Generation Specs */}
          <PanelSection title="重绘规格" defaultOpen>
            <div className="space-y-2">
              <ImageOutputControls value={outputSpec} onChange={updateOutputSpec} />

              <div className="space-y-1">
                <label className="block text-[11px] text-[#9E9EA6]">
                  全局补充约束 (可选)
                </label>
                <input
                  type="text"
                  value={extraNote}
                  onChange={(e) => setExtraNote(e.target.value)}
                  placeholder="例如：保持暖调逆光氛围不变"
                  className="h-[24px] w-full rounded-[2px] border border-[#262629] bg-[#111113] px-2 text-[11px] text-[#E4E4E8] placeholder:text-[#585860] focus:border-[#C89352] focus:outline-none"
                />
              </div>
            </div>
          </PanelSection>
            </>
          )}

          {errorMsg && (
            <div className="m-2.5 rounded-[2px] border border-[#613034] bg-[#2A1618] px-2 py-1.5 text-[11px] text-[#F0A0A4]">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center gap-1.5 border-t border-[#0B0B0C] bg-[#18181A] p-2.5">
          {running ? (
            <DccButton
              variant="danger"
              size="sm"
              onClick={() => abortRef.current?.abort()}
              className="w-full"
            >
              取消重绘 ({elapsedSec}s)
            </DccButton>
          ) : (
            <>
              <DccButton variant="secondary" size="sm" onClick={onExit}>
                取消
              </DccButton>
              <DccButton
                variant="primary"
                size="sm"
                onClick={handleExecuteInpaint}
                icon={<Play className="h-3 w-3" />}
                className="flex-1"
              >
                {inpaintMode === "strict-mask" ? "执行局部回贴" : "执行局部重绘"}
              </DccButton>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
