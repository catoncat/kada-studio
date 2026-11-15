"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import JSZip from "jszip";
import {
  Archive,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Crop,
  Download,
  Eye,
  Flag,
  FolderOpen,
  Grid2x2,
  Layers,
  Maximize2,
  Palette,
  Plus,
  SplitSquareHorizontal,
  Trash2,
  Upload,
  UserCheck,
  Wand2,
} from "lucide-react";
import { toast } from "sonner";
import {
  CANVAS_BG_HEX,
  type CanvasToolMode,
  type CanvasViewMode,
  type DeliverableCard,
  type OutputFormatOption,
  type RawPhotoItem,
  type ThemeIntentMode,
} from "@/types/kada";
import { useKadaStore } from "@/store/kada-store";
import {
  DccButton,
  DccSelect,
  EmptyDropZone,
  SegmentedControl,
  collectImageFilesFromDataTransfer,
} from "@/components/ui/dcc-primitives";
import { computeSafeCanvasSize } from "@/lib/engines/_shared";
import { triggerBrowserDownload, fileToDataUrl } from "@/lib/idb";
import { FaceRestoreCanvasTool } from "./FaceRestoreCanvasTool";
import { LocalInpaintCanvasTool } from "./LocalInpaintCanvasTool";
import { AspectCropCanvasTool } from "./AspectCropCanvasTool";
import { SaveAsThemeDialog } from "./SaveAsThemeDialog";

export interface StagePreviewOverride {
  url: string;
  title: string;
  subtitle?: string;
  badge?: string;
  tabLabel?: string;
  rawPhoto?: RawPhotoItem;
  relatedDeliverableId?: string | null;
  relatedDeliverableCount?: number;
}

export interface StudioReviewStageProps {
  emptyHint?: string;
  extraToolbarRight?: React.ReactNode;
  bottomTray?: React.ReactNode;
  stagePreviewOverride?: StagePreviewOverride | null;
  hideExternalImportButton?: boolean;
}

type StageUnifiedMode = "preview" | "loupe" | "grid";

type ZoomLevel = "fit" | 1 | 1.5 | 2;
type GridColsOption = "auto" | "2" | "3" | "4";
type CompareLayoutMode = "split" | "side-by-side";

const VALID_THEME_INTENTS = new Set<ThemeIntentMode>([
  "smart-blend",
  "one-click",
  "light-color-match",
  "color-match",
]);

function sanitizeExportBaseName(raw: string): string {
  const cleaned = raw
    .replace(/\.[a-zA-Z0-9]+$/, "")
    .replace(/[\\/:*?"<>|]+/g, "_")
    .trim();
  return cleaned || "KADA_Deliverable";
}

async function convertUrlToFormatBlob(
  srcUrl: string,
  format: OutputFormatOption
): Promise<Blob> {
  const mime =
    format === "jpg"
      ? "image/jpeg"
      : format === "webp"
        ? "image/webp"
        : "image/png";

  if (srcUrl.startsWith(`data:${mime};`)) {
    const res = await fetch(srcUrl);
    return await res.blob();
  }

  return new Promise<Blob>((resolve, reject) => {
    const img = new Image();
    if (!srcUrl.startsWith("data:") && !srcUrl.startsWith("blob:")) {
      img.crossOrigin = "anonymous";
    }
    img.onload = () => {
      const natW = Math.max(1, img.naturalWidth || img.width || 1024);
      const natH = Math.max(1, img.naturalHeight || img.height || 1024);
      const { width: w, height: h } = computeSafeCanvasSize(natW, natH, 4096);
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("Canvas 初始化失败"));
        return;
      }
      if (format === "jpg") {
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, w, h);
      }
      ctx.drawImage(img, 0, 0, w, h);
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error("编码导出文件失败"));
        },
        mime,
        0.95
      );
    };
    img.onerror = () => reject(new Error("加载导出图像失败"));
    img.src = srcUrl;
  });
}

export function StudioReviewStage(
  props: StudioReviewStageProps
): React.JSX.Element {
  const {
    emptyHint,
    extraToolbarRight,
    bottomTray,
    stagePreviewOverride = null,
    hideExternalImportButton = false,
  } = props;

  const {
    orderName,
    activeWorkspace,
    stageSourceMode,
    setStageSourceMode,
    deliverables,
    activeDeliverable,
    activeDeliverableId,
    setActiveDeliverableId,
    selectedDeliverableIds,
    setSelectedDeliverableIds,
    toggleSelectDeliverable,
    starredOnly,
    setStarredOnly,
    toggleStarDeliverable,
    canvasViewMode,
    setCanvasViewMode,
    canvasToolMode,
    setCanvasToolMode,
    setActiveRevision,
    addDeliverable,
    removeDeliverable,
    importExternalToDeliverables,
    resolveOriginFaceUrl,
    sendToLosslessColor,
    sendToUpscale,
    rawPool,
    isLoadingSampleOrder,
    loadSampleStudioOrder,
    settings,
  } = useKadaStore();

  const [zoom, setZoom] = useState<ZoomLevel>("fit");
  const [gridCols, setGridCols] = useState<GridColsOption>("auto");
  const [compareLayout, setCompareLayout] =
    useState<CompareLayoutMode>("split");
  const [splitPct, setSplitPct] = useState<number>(50);
  const [holdingCompareBase, setHoldingCompareBase] = useState<boolean>(false);
  const [customCompareUrls, setCustomCompareUrls] = useState<
    Record<string, string>
  >({});
  const [saveThemeOpen, setSaveThemeOpen] = useState<boolean>(false);
  const [exportingZip, setExportingZip] = useState<boolean>(false);
  const [stageDragOver, setStageDragOver] = useState<boolean>(false);

  const importInputRef = useRef<HTMLInputElement>(null);
  const compareBaseInputRef = useRef<HTMLInputElement>(null);
  const splitStageRef = useRef<HTMLDivElement>(null);
  const isDraggingSplitRef = useRef<boolean>(false);
  const leftCompareScrollRef = useRef<HTMLDivElement>(null);
  const rightCompareScrollRef = useRef<HTMLDivElement>(null);
  const syncingCompareScrollRef = useRef<boolean>(false);
  const viewScrollRef = useRef<HTMLDivElement>(null);
  const panDragRef = useRef<{
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
  } | null>(null);

  const canvasBgHex = CANVAS_BG_HEX[settings.canvasBg] ?? "#131315";
  const isLightCanvas = settings.canvasBg === "light";

  const showingStagePreviewOverride = Boolean(
    stagePreviewOverride &&
      (deliverables.length === 0 || stageSourceMode === "preview")
  );

  const starredCount = useMemo(
    () => deliverables.filter((d) => d.starred).length,
    [deliverables]
  );

  const visibleDeliverables = useMemo(
    () => (starredOnly ? deliverables.filter((d) => d.starred) : deliverables),
    [deliverables, starredOnly]
  );

  const effectiveActiveCard: DeliverableCard | null = useMemo(() => {
    if (
      activeDeliverable &&
      (!starredOnly || activeDeliverable.starred)
    ) {
      return activeDeliverable;
    }
    return visibleDeliverables[0] ?? null;
  }, [activeDeliverable, starredOnly, visibleDeliverables]);

  // Keep store activeDeliverableId synchronized if current active card was filtered out
  useEffect(() => {
    if (
      effectiveActiveCard &&
      effectiveActiveCard.id !== activeDeliverableId
    ) {
      setActiveDeliverableId(effectiveActiveCard.id);
    }
  }, [effectiveActiveCard, activeDeliverableId, setActiveDeliverableId]);

  const activeIndexInVisible = useMemo(() => {
    if (!effectiveActiveCard) return -1;
    return visibleDeliverables.findIndex(
      (d) => d.id === effectiveActiveCard.id
    );
  }, [effectiveActiveCard, visibleDeliverables]);

  const activeRev = useMemo(() => {
    if (!effectiveActiveCard) return null;
    return (
      effectiveActiveCard.revisions[effectiveActiveCard.activeRevIndex] ??
      effectiveActiveCard.revisions[0] ??
      null
    );
  }, [effectiveActiveCard]);

  // Pipeline target cards: checked items -> starred items (when in grid or starredOnly) -> active loupe item
  const pipelineTargetCards = useMemo(() => {
    if (selectedDeliverableIds.length > 0) {
      const idSet = new Set(selectedDeliverableIds);
      const checked = deliverables.filter((d) => idSet.has(d.id));
      if (checked.length > 0) return checked;
    }
    if (canvasViewMode === "loupe" && effectiveActiveCard) {
      return [effectiveActiveCard];
    }
    const starred = deliverables.filter((d) => d.starred);
    if (starred.length > 0) return starred;
    if (effectiveActiveCard) return [effectiveActiveCard];
    return [];
  }, [
    selectedDeliverableIds,
    deliverables,
    canvasViewMode,
    effectiveActiveCard,
  ]);

  const zipTargetCards = useMemo(() => {
    if (selectedDeliverableIds.length > 0) {
      const idSet = new Set(selectedDeliverableIds);
      const checked = deliverables.filter((d) => idSet.has(d.id));
      if (checked.length > 0) return checked;
    }
    if (starredOnly) {
      return visibleDeliverables;
    }
    const starred = deliverables.filter((d) => d.starred);
    if (starred.length > 1) return starred;
    return visibleDeliverables;
  }, [selectedDeliverableIds, deliverables, starredOnly, visibleDeliverables]);

  // Step prev/next frame in loupe view/compare modes via ArrowLeft / ArrowRight
  const stepDeliverable = useCallback(
    (delta: -1 | 1) => {
      if (visibleDeliverables.length <= 1 || activeIndexInVisible < 0) return;
      const nextIdx =
        (activeIndexInVisible + delta + visibleDeliverables.length) %
        visibleDeliverables.length;
      const nextCard = visibleDeliverables[nextIdx];
      if (nextCard) {
        setActiveDeliverableId(nextCard.id);
      }
    },
    [visibleDeliverables, activeIndexInVisible, setActiveDeliverableId]
  );

  useEffect(() => {
    if (
      showingStagePreviewOverride ||
      canvasViewMode !== "loupe" ||
      (canvasToolMode !== "view" && canvasToolMode !== "compare")
    ) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        saveThemeOpen ||
        document.querySelector('[role="dialog"], [data-kada-overlay="true"]')
      ) {
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        stepDeliverable(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        stepDeliverable(1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    showingStagePreviewOverride,
    canvasViewMode,
    canvasToolMode,
    saveThemeOpen,
    stepDeliverable,
  ]);

  const handleSwitchViewMode = (mode: CanvasViewMode) => {
    setCanvasViewMode(mode);
    if (mode === "grid" && canvasToolMode !== "view") {
      setCanvasToolMode("view");
    }
  };

  const handleImportExternalFiles = async (files: File[]) => {
    if (files.length === 0) return;
    const imported = await importExternalToDeliverables(files);
    if (imported.length > 0) {
      toast.success(`已导入 ${imported.length} 张照片进入精修画布`);
    }
  };

  const handleSendRawToStage = (raw: RawPhotoItem) => {
    addDeliverable({
      title: raw.name.replace(/\.[a-zA-Z0-9]+$/, ""),
      sourceName: raw.name,
      sourceWorkspace: activeWorkspace,
      dataUrl: raw.dataUrl,
      width: raw.width,
      height: raw.height,
      stage: "e1-gen",
      label: "原片直修",
      originRawId: raw.id,
      originFaceUrl: raw.dataUrl,
      compareBaseUrl: raw.dataUrl,
      recipe: {
        workspace: activeWorkspace,
        mode: "external-import",
      },
    });
    setCanvasViewMode("loupe");
    toast.success(`已将「${raw.name}」送入精修画布`);
  };

  const handleSingleDownload = async (card: DeliverableCard) => {
    const rev = card.revisions[card.activeRevIndex] ?? card.revisions[0];
    if (!rev?.dataUrl) return;
    try {
      const blob = await convertUrlToFormatBlob(
        rev.dataUrl,
        settings.outputFormat
      );
      const blobUrl = URL.createObjectURL(blob);
      const filename = `${sanitizeExportBaseName(card.title)}_v${
        card.activeRevIndex + 1
      }.${settings.outputFormat}`;
      triggerBrowserDownload(blobUrl, filename);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 3000);
    } catch {
      triggerBrowserDownload(
        rev.dataUrl,
        `${sanitizeExportBaseName(card.title)}.png`
      );
    }
  };

  const handleExportZip = async () => {
    if (zipTargetCards.length === 0 || exportingZip) return;
    setExportingZip(true);
    try {
      const zip = new JSZip();
      const usedNames = new Set<string>();

      for (let i = 0; i < zipTargetCards.length; i++) {
        const card = zipTargetCards[i];
        const rev = card.revisions[card.activeRevIndex] ?? card.revisions[0];
        if (!rev?.dataUrl) continue;

        let base = `${String(i + 1).padStart(2, "0")}_${sanitizeExportBaseName(
          card.title
        )}_v${card.activeRevIndex + 1}`;
        if (usedNames.has(base)) {
          base = `${base}_${i + 1}`;
        }
        usedNames.add(base);

        const blob = await convertUrlToFormatBlob(
          rev.dataUrl,
          settings.outputFormat
        );
        zip.file(`${base}.${settings.outputFormat}`, blob);
      }

      const content = await zip.generateAsync({ type: "blob" });
      const url = URL.createObjectURL(content);
      triggerBrowserDownload(
        url,
        `${sanitizeExportBaseName(orderName)}_${zipTargetCards.length}P.zip`
      );
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast.success(`已打包导出 ${zipTargetCards.length} 张成片`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "ZIP 打包失败");
    } finally {
      setExportingZip(false);
    }
  };

  // Resolve comparison base image for `compare` tool
  const resolvedCompareInfo = useMemo(() => {
    if (!effectiveActiveCard || !activeRev) {
      return { url: "", label: "无对比底图", identicalSingleImport: false };
    }
    const customUrl = customCompareUrls[effectiveActiveCard.id];
    if (customUrl) {
      return {
        url: customUrl,
        label: "自定义对比底图",
        identicalSingleImport: false,
      };
    }

    const originFace = resolveOriginFaceUrl(effectiveActiveCard);
    const baseCandidate =
      effectiveActiveCard.compareBaseUrl ||
      originFace ||
      (effectiveActiveCard.revisions.length > 1
        ? effectiveActiveCard.revisions[0].dataUrl
        : "");

    const isExternalSingleUnedited =
      effectiveActiveCard.revisions.length === 1 &&
      activeRev.recipe.mode === "external-import" &&
      baseCandidate === activeRev.dataUrl;

    const label =
      effectiveActiveCard.sourceWorkspace === "replicate" &&
      effectiveActiveCard.compareBaseUrl &&
      effectiveActiveCard.compareBaseUrl !== originFace
        ? "目标参考样片"
        : isExternalSingleUnedited
          ? "待指定原片"
          : "v0 原片基准";

    return {
      url: baseCandidate,
      label,
      identicalSingleImport: isExternalSingleUnedited,
    };
  }, [effectiveActiveCard, activeRev, customCompareUrls, resolveOriginFaceUrl]);

  const updateSplitFromClientX = useCallback((clientX: number) => {
    const el = splitStageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = Math.min(
      100,
      Math.max(0, ((clientX - rect.left) / rect.width) * 100)
    );
    setSplitPct(pct);
  }, []);

  const syncSideBySideScroll = (from: "left" | "right") => {
    if (syncingCompareScrollRef.current) return;
    const src =
      from === "left"
        ? leftCompareScrollRef.current
        : rightCompareScrollRef.current;
    const dst =
      from === "left"
        ? rightCompareScrollRef.current
        : leftCompareScrollRef.current;
    if (!src || !dst) return;
    syncingCompareScrollRef.current = true;
    dst.scrollLeft = src.scrollLeft;
    dst.scrollTop = src.scrollTop;
    window.requestAnimationFrame(() => {
      syncingCompareScrollRef.current = false;
    });
  };

  const handleUploadCustomCompareBase = async (files: File[]) => {
    const file = files[0];
    if (!file || !effectiveActiveCard) return;
    try {
      const dataUrl = await fileToDataUrl(file);
      setCustomCompareUrls((prev) => ({
        ...prev,
        [effectiveActiveCard.id]: dataUrl,
      }));
      toast.success("已载入对比底图");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "读取对比底图失败");
    }
  };

  const gridColumnClass = useMemo(() => {
    switch (gridCols) {
      case "2":
        return "grid-cols-2";
      case "3":
        return "grid-cols-2 md:grid-cols-3";
      case "4":
        return "grid-cols-2 md:grid-cols-3 xl:grid-cols-4";
      default:
        return "grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4";
    }
  }, [gridCols]);

  const themeSaveSourceCard =
    effectiveActiveCard ?? pipelineTargetCards[0] ?? null;
  const themeSaveRev = themeSaveSourceCard
    ? themeSaveSourceCard.revisions[themeSaveSourceCard.activeRevIndex] ??
      themeSaveSourceCard.revisions[0]
    : null;
  const themeSaveGenRev = useMemo(() => {
    if (!themeSaveSourceCard || themeSaveSourceCard.revisions.length === 0) {
      return null;
    }
    const startIdx = Math.min(
      themeSaveSourceCard.activeRevIndex,
      themeSaveSourceCard.revisions.length - 1
    );
    for (let i = startIdx; i >= 0; i--) {
      const rev = themeSaveSourceCard.revisions[i];
      if (rev && VALID_THEME_INTENTS.has(rev.recipe.mode as ThemeIntentMode)) {
        return rev;
      }
    }
    return themeSaveSourceCard.revisions[0] ?? null;
  }, [themeSaveSourceCard]);
  const themeSaveDefaultIntent = VALID_THEME_INTENTS.has(
    (themeSaveGenRev?.recipe.mode ?? "") as ThemeIntentMode
  )
    ? (themeSaveGenRev?.recipe.mode as ThemeIntentMode)
    : undefined;

  return (
    <div className="flex flex-1 min-w-0 min-h-0 flex-col overflow-hidden bg-[#131315] text-[#E4E4E8]">
      {/* Hidden File Inputs */}
      <input
        ref={importInputRef}
        type="file"
        accept="image/*"
        multiple
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length > 0) void handleImportExternalFiles(files);
        }}
        className="sr-only"
      />
      <input
        ref={compareBaseInputRef}
        type="file"
        accept="image/*"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length > 0) void handleUploadCustomCompareBase(files);
        }}
        className="sr-only"
      />

      {/* 1. Top 30px Native Canvas Toolbar */}
      <div className="flex h-[30px] shrink-0 items-center justify-between gap-2 overflow-x-auto border-b border-[#0B0B0C] bg-[#18181A] px-2">
        {/* Left: Unified Stage Mode Switcher + Pick Flag Filter + Optional External Import */}
        <div className="flex shrink-0 items-center gap-1.5">
          {deliverables.length > 0 ? (
            <SegmentedControl<StageUnifiedMode>
              size="xs"
              value={showingStagePreviewOverride ? "preview" : canvasViewMode}
              onChange={(mode) => {
                if (mode === "preview") {
                  setStageSourceMode("preview");
                } else {
                  handleSwitchViewMode(mode);
                }
              }}
              options={[
                ...(stagePreviewOverride
                  ? [
                      {
                        value: "preview" as const,
                        label: stagePreviewOverride.tabLabel || "当前原片",
                        icon: <Eye className="h-3 w-3" />,
                        title: "查看当前选中的原片/样片",
                      },
                    ]
                  : []),
                {
                  value: "loupe" as const,
                  label: "单张精修 E",
                  icon: <Maximize2 className="h-3 w-3" />,
                  title: "切换单张暗房精修视口 (E)",
                },
                {
                  value: "grid" as const,
                  label: "成片墙 G",
                  icon: <Grid2x2 className="h-3 w-3" />,
                  count: visibleDeliverables.length,
                  title: "切换成片网格墙 (G)",
                },
              ]}
            />
          ) : stagePreviewOverride ? (
            <span className="inline-flex h-[22px] items-center gap-1.5 rounded-[2px] border border-[#2C2C31] bg-[#141416] px-2 text-[11px] font-medium text-[#E4E4E8]">
              <Eye className="h-3 w-3 text-[#C89352]" />
              <span>{stagePreviewOverride.tabLabel || "当前原片"}</span>
            </span>
          ) : null}

          {deliverables.length > 0 && !showingStagePreviewOverride && (
            <button
              type="button"
              onClick={() => setStarredOnly(!starredOnly)}
              title="仅显示已标记精选旗标的成片"
              className={`inline-flex h-[22px] items-center gap-1 rounded-[2px] border px-2 text-[11px] transition-colors ${
                starredOnly
                  ? "border-[#C89352] bg-[#26211B] text-[#F0D0A8]"
                  : "border-[#262629] bg-[#111113] text-[#9E9EA6] hover:border-[#38383E] hover:text-[#DCDCE0]"
              }`}
            >
              <Flag
                className={`h-3 w-3 ${
                  starredOnly ? "fill-[#C89352] text-[#C89352]" : ""
                }`}
              />
              <span>仅旗标 ({starredCount})</span>
            </button>
          )}

          {!hideExternalImportButton && !bottomTray && (
            <DccButton
              variant="secondary"
              size="xs"
              onClick={() => importInputRef.current?.click()}
              icon={<Plus className="h-3 w-3" />}
              title="直接导入外部照片进入画布擦回真脸、局部重绘或比例精裁"
            >
              导入精修
            </DccButton>
          )}
        </div>

        {/* Center: Connected In-Place Rescue Operator Strip + Zoom (Active in Loupe with Deliverable) */}
        {!showingStagePreviewOverride &&
          canvasViewMode === "loupe" &&
          effectiveActiveCard && (
          <div className="flex shrink-0 items-center gap-1.5">
            <SegmentedControl<CanvasToolMode>
              size="xs"
              value={canvasToolMode}
              onChange={setCanvasToolMode}
              options={[
                { value: "view", label: "浏览 V", title: "常规检视模式" },
                {
                  value: "compare",
                  label: "对比 \\",
                  icon: <SplitSquareHorizontal className="h-3 w-3" />,
                  title: "原片/样片拉线与双联对比 (\\)",
                },
                {
                  value: "face-restore",
                  label: "擦回真脸 F",
                  icon: <UserCheck className="h-3 w-3" />,
                  title: "对齐 v0 真脸原片高低频擦回真实五官 (F)",
                },
                {
                  value: "inpaint",
                  label: "局部重绘 I",
                  icon: <Wand2 className="h-3 w-3" />,
                  title: "多色编号圈选局部瑕疵定向重绘 (I)",
                },
                {
                  value: "crop",
                  label: "比例精裁 C",
                  icon: <Crop className="h-3 w-3" />,
                  title: "九宫格三分构图线比例精裁 (C)",
                },
              ]}
            />

            {canvasToolMode !== "crop" && (
              <DccSelect
                value={String(zoom)}
                onChange={(v) =>
                  setZoom(v === "fit" ? "fit" : (Number(v) as 1 | 1.5 | 2))
                }
                ariaLabel="画布缩放倍率"
                className="w-[74px] [&_select]:h-[22px]"
                options={[
                  { value: "fit", label: "适应" },
                  { value: "1", label: "100%" },
                  { value: "1.5", label: "150%" },
                  { value: "2", label: "200%" },
                ]}
              />
            )}
          </div>
        )}

        {/* Right: Pipeline Relay Actions + Export + Extra Slot */}
        <div className="flex shrink-0 items-center gap-1">
          {showingStagePreviewOverride && stagePreviewOverride?.rawPhoto && (
            <DccButton
              variant="secondary"
              size="xs"
              onClick={() => handleSendRawToStage(stagePreviewOverride.rawPhoto!)}
              icon={<Wand2 className="h-3 w-3 text-[#C89352]" />}
              title="不跑生成，直接将该原片送入单张精修（局部重绘 / 比例精裁 / 无损调色）"
            >
              直修原片
            </DccButton>
          )}
          {!showingStagePreviewOverride && pipelineTargetCards.length > 0 && (
            <>
              <DccButton
                variant="secondary"
                size="xs"
                onClick={() =>
                  sendToLosslessColor(pipelineTargetCards.map((c) => c.id))
                }
                icon={<Palette className="h-3 w-3 text-[#C89352]" />}
                title="将所选/当前成片送往「4. 无损调色」做本地像素级统色"
              >
                送无损调色
                {pipelineTargetCards.length > 1
                  ? ` (${pipelineTargetCards.length})`
                  : ""}
              </DccButton>

              <DccButton
                variant="secondary"
                size="xs"
                onClick={() =>
                  sendToUpscale(pipelineTargetCards.map((c) => c.id))
                }
                title="将所选/当前成片送往「5. 超清切图」做 2x/4K 超清重绘"
              >
                送超清重绘
                {pipelineTargetCards.length > 1
                  ? ` (${pipelineTargetCards.length})`
                  : ""}
              </DccButton>

              <DccButton
                variant="secondary"
                size="xs"
                onClick={() => setSaveThemeOpen(true)}
                icon={<Layers className="h-3 w-3" />}
                title="将当前成片的参考图与配方提示词沉淀至门店自建主题库"
              >
                存为门店主题
              </DccButton>

              {effectiveActiveCard && (
                <DccButton
                  variant="secondary"
                  size="xs"
                  onClick={() => void handleSingleDownload(effectiveActiveCard)}
                  icon={<Download className="h-3 w-3" />}
                  title={`下载当前生效版本 (${settings.outputFormat.toUpperCase()})`}
                >
                  下载
                </DccButton>
              )}

              {zipTargetCards.length > 1 && (
                <DccButton
                  variant="secondary"
                  size="xs"
                  loading={exportingZip}
                  onClick={() => void handleExportZip()}
                  icon={<Archive className="h-3 w-3" />}
                  title="批量打包下载成片 ZIP"
                >
                  ZIP ({zipTargetCards.length})
                </DccButton>
              )}
            </>
          )}
          {extraToolbarRight}
        </div>
      </div>

      {/* 2. Main Stage Body */}
      <div
        onDragEnter={(e) => {
          if (
            canvasToolMode === "face-restore" ||
            canvasToolMode === "inpaint" ||
            canvasToolMode === "crop"
          ) {
            return;
          }
          e.preventDefault();
          setStageDragOver(true);
        }}
        onDragOver={(e) => {
          if (
            canvasToolMode === "face-restore" ||
            canvasToolMode === "inpaint" ||
            canvasToolMode === "crop"
          ) {
            return;
          }
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) {
            setStageDragOver(false);
          }
        }}
        onDrop={async (e) => {
          if (
            canvasToolMode === "face-restore" ||
            canvasToolMode === "inpaint" ||
            canvasToolMode === "crop"
          ) {
            return;
          }
          e.preventDefault();
          setStageDragOver(false);
          const files = await collectImageFilesFromDataTransfer(e.dataTransfer);
          if (files.length > 0) {
            if (
              canvasViewMode === "loupe" &&
              canvasToolMode === "compare" &&
              effectiveActiveCard
            ) {
              await handleUploadCustomCompareBase(files);
            } else {
              await handleImportExternalFiles(files);
            }
          }
        }}
        className="relative flex flex-1 min-h-0 flex-col overflow-hidden"
      >
        {stageDragOver && deliverables.length > 0 && (
          <div className="pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded-[2px] border border-dashed border-[#C89352] bg-[#131315]/80 text-[12px] font-medium text-[#F0D0A8]">
            {canvasViewMode === "loupe" && canvasToolMode === "compare"
              ? "松开鼠标：设为当前对比底图"
              : "松开鼠标：导入外部照片至审片光桌精修"}
          </div>
        )}

        {/* CASE A0: Contextual Stage Preview Override (from current workspace selection) */}
        {showingStagePreviewOverride && stagePreviewOverride ? (
          <div
            style={{ backgroundColor: canvasBgHex }}
            className="relative flex flex-1 min-h-0 flex-col items-center justify-center overflow-hidden p-4"
          >
            <div className="dcc-mono pointer-events-none absolute left-3 top-3 z-10 inline-flex max-w-[65%] items-center gap-1.5 truncate rounded-[2px] border border-[#C89352]/40 bg-[#111113]/85 px-2 py-0.5 text-[10px] text-[#F0D0A8]">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#C89352]" />
              <span className="truncate">
                {stagePreviewOverride.badge ||
                  stagePreviewOverride.tabLabel ||
                  "当前原片"}{" "}
                · {stagePreviewOverride.title}
              </span>
            </div>

            {stagePreviewOverride.relatedDeliverableId &&
              (stagePreviewOverride.relatedDeliverableCount ?? 0) > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveDeliverableId(
                      stagePreviewOverride.relatedDeliverableId!
                    );
                    setCanvasViewMode("loupe");
                  }}
                  className="absolute right-3 top-3 z-10 inline-flex items-center gap-1 rounded-[2px] border border-[#C89352]/50 bg-[#181512]/90 px-2 py-0.5 text-[11px] font-medium text-[#F0D0A8] shadow-md transition-colors hover:border-[#C89352] hover:bg-[#241E18]"
                >
                  <span>
                    查看已出成片 ({stagePreviewOverride.relatedDeliverableCount})
                  </span>
                  <ChevronRight className="h-3 w-3" />
                </button>
              )}

            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={stagePreviewOverride.url}
              alt={stagePreviewOverride.title}
              draggable={false}
              className={`max-h-full max-w-full object-contain select-none ${
                isLightCanvas
                  ? "shadow-[0_6px_24px_rgba(0,0,0,0.18)]"
                  : "shadow-[0_8px_32px_rgba(0,0,0,0.48)]"
              }`}
            />
          </div>
        ) : deliverables.length === 0 && rawPool.length > 0 ? (
          /* CASE A1: No Deliverables yet, but Raw Pool has photos -> High-res Darkroom Preview */
          <div
            style={{ backgroundColor: canvasBgHex }}
            className="relative flex flex-1 min-h-0 flex-col items-center justify-center overflow-hidden p-4"
          >
            <div className="dcc-mono pointer-events-none absolute left-3 top-3 z-10 inline-flex max-w-[75%] items-center gap-1.5 truncate rounded-[2px] border border-[#C89352]/40 bg-[#111113]/85 px-2 py-0.5 text-[10px] text-[#F0D0A8]">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#C89352]" />
              <span className="truncate">
                当前客片 · {rawPool[0].name}
                {rawPool[0].width > 0 && rawPool[0].height > 0
                  ? ` (${rawPool[0].width}×${rawPool[0].height})`
                  : ""}
              </span>
            </div>

            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={rawPool[0].dataUrl}
              alt={rawPool[0].name}
              draggable={false}
              className={`max-h-full max-w-full object-contain select-none ${
                isLightCanvas
                  ? "shadow-[0_6px_24px_rgba(0,0,0,0.18)]"
                  : "shadow-[0_8px_32px_rgba(0,0,0,0.48)]"
              }`}
            />
          </div>
        ) : deliverables.length === 0 ? (
          /* CASE A2: True Zero-Data Empty State */
          <div
            style={{ backgroundColor: canvasBgHex }}
            className="flex flex-1 min-h-0 items-center justify-center overflow-y-auto p-4"
          >
            <div className="w-full max-w-[440px] rounded-[2px] border border-[#262629] bg-[#18181A] p-4 shadow-xl space-y-3">
              <div className="space-y-1 text-center">
                <div className="text-[12px] font-medium text-[#E4E4E8]">
                  中央审片光桌与原位非破坏性精修台
                </div>
                <div className="text-[11px] leading-[1.45] text-[#8E8E96]">
                  {emptyHint ||
                    "导入客片开始生图，或直接拖入已有照片进入画布精修"}
                </div>
              </div>

              <div className="flex items-center justify-center gap-2">
                <DccButton
                  variant="accent"
                  size="sm"
                  loading={isLoadingSampleOrder}
                  onClick={async () => {
                    const res = await loadSampleStudioOrder();
                    toast.success(
                      `已载入演示客单（${res.rawPool.length} 张客片 + 三视图档案）`
                    );
                  }}
                  icon={<FolderOpen className="h-3.5 w-3.5" />}
                >
                  载入演示客单
                </DccButton>
              </div>

              <EmptyDropZone
                compact
                onFiles={(files) => void handleImportExternalFiles(files)}
                title="拖入外部照片直接进入精修画布"
                subtitle="支持 JPG · PNG · WebP 批量拖入，免跑生图直调四大算子"
              />
            </div>
          </div>
        ) : visibleDeliverables.length === 0 ? (
          /* CASE B: Pick Flag Filter Active with 0 Flagged Items */
          <div
            style={{ backgroundColor: canvasBgHex }}
            className="flex flex-1 min-h-0 flex-col items-center justify-center gap-2 p-4"
          >
            <span className="text-[12px] text-[#8E8E96]">
              当前暂无精选旗标成片（全部成片共 {deliverables.length} 张）
            </span>
            <DccButton
              variant="secondary"
              size="sm"
              onClick={() => setStarredOnly(false)}
            >
              显示全部成片 ({deliverables.length})
            </DccButton>
          </div>
        ) : canvasViewMode === "grid" ? (
          /* CASE C: Darkroom Culling Grid Wall */
          <div className="flex flex-1 min-h-0 flex-col overflow-hidden">
            {/* Grid Sub-header */}
            <div className="flex h-[26px] shrink-0 items-center justify-between gap-2 border-b border-[#0B0B0C] bg-[#161618] px-2.5 text-[11px]">
              <div className="flex items-center gap-2">
                <span className="text-[#8E8E96]">
                  共 {visibleDeliverables.length} 张成片
                  {selectedDeliverableIds.length > 0
                    ? ` · 已勾选 ${selectedDeliverableIds.length} 张`
                    : " · 双击卡片进入单张精修"}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (
                      selectedDeliverableIds.length ===
                      visibleDeliverables.length
                    ) {
                      setSelectedDeliverableIds([]);
                    } else {
                      setSelectedDeliverableIds(
                        visibleDeliverables.map((d) => d.id)
                      );
                    }
                  }}
                  className="text-[#9E9EA6] hover:text-[#E4E4E8]"
                >
                  {selectedDeliverableIds.length === visibleDeliverables.length
                    ? "取消全选"
                    : "全选当前"}
                </button>
                {selectedDeliverableIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedDeliverableIds([])}
                    className="text-[#7E7E86] hover:text-[#DCDCE0]"
                  >
                    清空勾选
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-[#7E7E86]">网格列数</span>
                <SegmentedControl<GridColsOption>
                  size="xs"
                  value={gridCols}
                  onChange={setGridCols}
                  options={[
                    { value: "auto", label: "自适应" },
                    { value: "2", label: "2列" },
                    { value: "3", label: "3列" },
                    { value: "4", label: "4列" },
                  ]}
                />
              </div>
            </div>

            {/* Cards Grid */}
            <div
              style={{ backgroundColor: canvasBgHex }}
              className="flex-1 min-h-0 overflow-y-auto p-3"
            >
              <div className={`grid ${gridColumnClass} gap-2.5`}>
                {visibleDeliverables.map((card, idx) => {
                  const rev =
                    card.revisions[card.activeRevIndex] ?? card.revisions[0];
                  const isFocused = effectiveActiveCard?.id === card.id;
                  const isChecked = selectedDeliverableIds.includes(card.id);

                  return (
                    <div
                      key={card.id}
                      onClick={() => setActiveDeliverableId(card.id)}
                      onDoubleClick={() => {
                        setActiveDeliverableId(card.id);
                        setCanvasViewMode("loupe");
                      }}
                      className={`group relative flex flex-col overflow-hidden rounded-[2px] border bg-[#18181B] transition-colors cursor-pointer ${
                        isFocused
                          ? "border-[#C89352] shadow-[0_0_0_1px_rgba(200,147,82,0.35)]"
                          : isChecked
                            ? "border-[#7E7E86]"
                            : "border-[#262629] hover:border-[#3A3A40]"
                      }`}
                    >
                      {/* Thumbnail Frame */}
                      <div
                        style={{ backgroundColor: canvasBgHex }}
                        className="relative aspect-[3/4] w-full overflow-hidden"
                      >
                        {rev?.dataUrl && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={rev.dataUrl}
                            alt={card.title}
                            loading="lazy"
                            draggable={false}
                            className="h-full w-full object-contain select-none"
                          />
                        )}

                        {/* Top-Left Square Checkbox */}
                        <button
                          type="button"
                          aria-label={`勾选 ${card.title}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleSelectDeliverable(card.id);
                          }}
                          className={`absolute left-1.5 top-1.5 flex h-[16px] w-[16px] items-center justify-center rounded-[2px] border transition-colors ${
                            isChecked
                              ? "border-[#C89352] bg-[#C89352] text-[#111113]"
                              : "border-[#38383E] bg-[#111113]/85 text-transparent opacity-80 group-hover:opacity-100 hover:border-[#686870]"
                          }`}
                        >
                          <Check className="h-3 w-3" strokeWidth={3} />
                        </button>

                        {/* Top-Right Pick Flag & Quick Delete */}
                        <div className="absolute right-1.5 top-1.5 flex items-center gap-1">
                          <button
                            type="button"
                            aria-label={`删除 ${card.title}`}
                            title="移除该成片"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeDeliverable(card.id);
                            }}
                            className="hidden group-hover:inline-flex h-[18px] w-[18px] items-center justify-center rounded-[2px] border border-[#2C2C32] bg-[#111113]/85 text-[#8E8E96] hover:border-[#613034] hover:text-[#F0A0A4]"
                          >
                            <Trash2 className="h-2.5 w-2.5" />
                          </button>

                          <button
                            type="button"
                            aria-label={`旗标 ${card.title}`}
                            title={card.starred ? "取消精选旗标" : "标记精选旗标"}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleStarDeliverable(card.id);
                            }}
                            className={`inline-flex h-[18px] w-[18px] items-center justify-center rounded-[2px] border transition-colors ${
                              card.starred
                                ? "border-[#C89352] bg-[#26211B]/95 text-[#C89352]"
                                : "border-[#2C2C32] bg-[#111113]/85 text-[#7E7E86] opacity-80 group-hover:opacity-100 hover:text-[#E4E4E8]"
                            }`}
                          >
                            <Flag
                              className={`h-2.5 w-2.5 ${
                                card.starred ? "fill-[#C89352]" : ""
                              }`}
                            />
                          </button>
                        </div>

                        {/* Bottom-Left Index Number */}
                        <span className="dcc-mono pointer-events-none absolute bottom-1.5 left-1.5 rounded-[2px] border border-[#262629] bg-[#111113]/85 px-1 py-[1px] text-[10px] text-[#9E9EA6]">
                          {String(idx + 1).padStart(2, "0")}
                        </span>
                      </div>

                      {/* Card Footer Metadata */}
                      <div className="flex h-[26px] items-center justify-between gap-1.5 border-t border-[#222226] bg-[#161618] px-2">
                        <span className="min-w-0 flex-1 truncate text-[11px] text-[#DCDCE0]">
                          {card.title}
                        </span>
                        <span
                          className={`dcc-mono shrink-0 rounded-[2px] border px-1 py-[1px] text-[10px] leading-none ${
                            card.revisions.length > 1
                              ? "border-[#C89352]/50 bg-[#26211B] text-[#F0D0A8]"
                              : "border-[#262629] bg-[#111113] text-[#8E8E96]"
                          }`}
                        >
                          v{card.activeRevIndex + 1} · {rev?.label || "初片"}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        ) : effectiveActiveCard && activeRev ? (
          /* CASE D: Single Darkroom Loupe + Non-Destructive Revision Bar + 4 Operators */
          <div className="flex flex-1 min-h-0 flex-col overflow-hidden">
            {/* Non-Destructive Revision History Bar */}
            <div className="flex h-[28px] shrink-0 items-center justify-between gap-2 overflow-x-auto border-b border-[#0B0B0C] bg-[#161618] px-2.5">
              {/* Left: Prev/Next Frame + Active Title + Star */}
              <div className="flex shrink-0 items-center gap-1.5">
                <div className="inline-flex items-center rounded-[2px] border border-[#262629] bg-[#111113]">
                  <button
                    type="button"
                    disabled={visibleDeliverables.length <= 1}
                    onClick={() => stepDeliverable(-1)}
                    title="上一张 (←)"
                    className="flex h-[20px] w-[20px] items-center justify-center text-[#9E9EA6] hover:bg-[#222226] hover:text-[#E4E4E8] disabled:opacity-35"
                  >
                    <ChevronLeft className="h-3 w-3" />
                  </button>
                  <span className="dcc-mono px-1.5 text-[10px] text-[#B4B4BC]">
                    {activeIndexInVisible + 1}/{visibleDeliverables.length}
                  </span>
                  <button
                    type="button"
                    disabled={visibleDeliverables.length <= 1}
                    onClick={() => stepDeliverable(1)}
                    title="下一张 (→)"
                    className="flex h-[20px] w-[20px] items-center justify-center text-[#9E9EA6] hover:bg-[#222226] hover:text-[#E4E4E8] disabled:opacity-35"
                  >
                    <ChevronRight className="h-3 w-3" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => toggleStarDeliverable(effectiveActiveCard.id)}
                  title={
                    effectiveActiveCard.starred ? "取消精选旗标" : "标记精选旗标"
                  }
                  className={`inline-flex h-[20px] w-[20px] items-center justify-center rounded-[2px] border transition-colors ${
                    effectiveActiveCard.starred
                      ? "border-[#C89352] bg-[#26211B] text-[#C89352]"
                      : "border-[#262629] bg-[#111113] text-[#7E7E86] hover:text-[#E4E4E8]"
                  }`}
                >
                  <Flag
                    className={`h-3 w-3 ${
                      effectiveActiveCard.starred ? "fill-[#C89352]" : ""
                    }`}
                  />
                </button>

                <span className="max-w-[200px] truncate text-[11px] font-medium text-[#DCDCE0]">
                  {effectiveActiveCard.title}
                </span>

                {activeRev.width && activeRev.height ? (
                  <span className="dcc-mono text-[10px] text-[#6E6E76]">
                    {activeRev.width}×{activeRev.height}
                  </span>
                ) : null}
              </div>

              {/* Right: Lossless Non-Destructive Revision Stack */}
              <div className="flex shrink-0 items-center gap-1">
                <span className="text-[10px] text-[#7E7E86]">版本栈:</span>
                {effectiveActiveCard.revisions.map((rev, idx) => {
                  const isCurrent = idx === effectiveActiveCard.activeRevIndex;
                  return (
                    <React.Fragment key={rev.revId}>
                      {idx > 0 && (
                        <span className="text-[10px] text-[#52525B]">→</span>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setActiveRevision(effectiveActiveCard.id, idx)
                        }
                        title={`无损回溯至 v${idx + 1} · ${rev.label}`}
                        className={`dcc-mono inline-flex h-[20px] items-center gap-1 rounded-[2px] border px-1.5 text-[10px] transition-colors ${
                          isCurrent
                            ? "border-[#C89352] bg-[#26211B] text-[#F0D0A8]"
                            : "border-[#262629] bg-[#111113] text-[#8E8E96] hover:border-[#3A3A40] hover:text-[#E4E4E8]"
                        }`}
                      >
                        <span>v{idx + 1}</span>
                        <span>{rev.label}</span>
                      </button>
                    </React.Fragment>
                  );
                })}
              </div>
            </div>

            {/* Active Operator Body */}
            {canvasToolMode === "face-restore" ? (
              <FaceRestoreCanvasTool
                key={`${effectiveActiveCard.id}-${effectiveActiveCard.activeRevIndex}`}
                card={effectiveActiveCard}
                zoom={zoom}
                canvasBgHex={canvasBgHex}
                onExit={() => setCanvasToolMode("view")}
              />
            ) : canvasToolMode === "inpaint" ? (
              <LocalInpaintCanvasTool
                key={`${effectiveActiveCard.id}-${effectiveActiveCard.activeRevIndex}`}
                card={effectiveActiveCard}
                zoom={zoom}
                canvasBgHex={canvasBgHex}
                onExit={() => setCanvasToolMode("view")}
              />
            ) : canvasToolMode === "crop" ? (
              <AspectCropCanvasTool
                key={`${effectiveActiveCard.id}-${effectiveActiveCard.activeRevIndex}`}
                card={effectiveActiveCard}
                canvasBgHex={canvasBgHex}
                onExit={() => setCanvasToolMode("view")}
              />
            ) : canvasToolMode === "compare" ? (
              /* Operator: Split / Side-by-Side Comparison */
              <div className="flex flex-1 min-h-0 flex-col overflow-hidden">
                <div className="flex h-[28px] shrink-0 items-center justify-between gap-2 border-b border-[#0B0B0C] bg-[#161618] px-2.5">
                  <div className="flex items-center gap-2">
                    <SegmentedControl<CompareLayoutMode>
                      size="xs"
                      value={compareLayout}
                      onChange={setCompareLayout}
                      options={[
                        {
                          value: "split",
                          label: "竖向拉线分割",
                          icon: <SplitSquareHorizontal className="h-3 w-3" />,
                        },
                        {
                          value: "side-by-side",
                          label: "左右双联对比",
                          icon: <Columns2 className="h-3 w-3" />,
                        },
                      ]}
                    />

                    {resolvedCompareInfo.url && (
                      <button
                        type="button"
                        onPointerDown={() => setHoldingCompareBase(true)}
                        onPointerUp={() => setHoldingCompareBase(false)}
                        onPointerLeave={() => setHoldingCompareBase(false)}
                        onPointerCancel={() => setHoldingCompareBase(false)}
                        className={`inline-flex h-[20px] items-center gap-1 rounded-[2px] border px-2 text-[11px] transition-colors ${
                          holdingCompareBase
                            ? "border-[#C89352] bg-[#26211B] text-[#F0D0A8]"
                            : "border-[#262629] bg-[#111113] text-[#9E9EA6] hover:text-[#E4E4E8]"
                        }`}
                      >
                        <Eye className="h-3 w-3" />
                        <span>
                          {holdingCompareBase ? "正在查看底图" : "按住看底图"}
                        </span>
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 text-[11px]">
                    <span className="text-[#7E7E86]">
                      对比底图: {resolvedCompareInfo.label}
                    </span>
                    <DccButton
                      variant="secondary"
                      size="xs"
                      onClick={() => compareBaseInputRef.current?.click()}
                      icon={<Upload className="h-3 w-3" />}
                    >
                      指定对比底图
                    </DccButton>
                    {customCompareUrls[effectiveActiveCard.id] && (
                      <button
                        type="button"
                        onClick={() =>
                          setCustomCompareUrls((prev) => {
                            const next = { ...prev };
                            delete next[effectiveActiveCard.id];
                            return next;
                          })
                        }
                        className="text-[10px] text-[#8E8E96] hover:text-[#C89352]"
                      >
                        恢复默认底图
                      </button>
                    )}
                  </div>
                </div>

                {/* Compare Viewport */}
                {!resolvedCompareInfo.url ||
                resolvedCompareInfo.identicalSingleImport ? (
                  <div
                    style={{ backgroundColor: canvasBgHex }}
                    className="relative flex flex-1 min-h-0 flex-col items-center justify-center gap-3 p-4"
                  >
                    <div className="flex max-w-[520px] flex-wrap items-center justify-between gap-2 rounded-[2px] border border-[#2E2E34] bg-[#18181A] px-3 py-2 text-[11px]">
                      <span className="text-[#B4B4BC]">
                        当前成片暂无不同的原片对比基准，可点选或拖入一张原图进行前后对比
                      </span>
                      <div className="flex items-center gap-1.5">
                        <DccButton
                          variant="accent"
                          size="xs"
                          onClick={() => compareBaseInputRef.current?.click()}
                          icon={<Upload className="h-3 w-3" />}
                        >
                          选择对比底图
                        </DccButton>
                        {rawPool.slice(0, 4).map((raw) => (
                          <button
                            key={raw.id}
                            type="button"
                            title={`使用客片 ${raw.name} 作为对比底图`}
                            onClick={() =>
                              setCustomCompareUrls((prev) => ({
                                ...prev,
                                [effectiveActiveCard.id]: raw.dataUrl,
                              }))
                            }
                            className="h-6 w-6 overflow-hidden rounded-[2px] border border-[#2C2C32] hover:border-[#C89352]"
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

                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={activeRev.dataUrl}
                      alt={effectiveActiveCard.title}
                      draggable={false}
                      className="max-h-[calc(100%-64px)] max-w-full object-contain shadow-[0_8px_32px_rgba(0,0,0,0.45)] select-none"
                    />
                  </div>
                ) : compareLayout === "split" ? (
                  <div
                    style={{ backgroundColor: canvasBgHex }}
                    className="relative flex flex-1 min-h-0 overflow-auto p-3"
                  >
                    <div
                      ref={splitStageRef}
                      onPointerDown={(e) => {
                        isDraggingSplitRef.current = true;
                        e.currentTarget.setPointerCapture(e.pointerId);
                        updateSplitFromClientX(e.clientX);
                      }}
                      onPointerMove={(e) => {
                        if (isDraggingSplitRef.current) {
                          updateSplitFromClientX(e.clientX);
                        }
                      }}
                      onPointerUp={(e) => {
                        isDraggingSplitRef.current = false;
                        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                          e.currentTarget.releasePointerCapture(e.pointerId);
                        }
                      }}
                      onPointerCancel={() => {
                        isDraggingSplitRef.current = false;
                      }}
                      style={
                        zoom === "fit"
                          ? { width: "100%", height: "100%" }
                          : {
                              width: `${zoom * 100}%`,
                              height: `${zoom * 100}%`,
                              minWidth: `${zoom * 100}%`,
                              minHeight: `${zoom * 100}%`,
                            }
                      }
                      className="relative m-auto cursor-ew-resize select-none touch-none"
                    >
                      {/* Right / Full Underlayer: Active Revision (or Base when holding) */}
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={
                          holdingCompareBase
                            ? resolvedCompareInfo.url
                            : activeRev.dataUrl
                        }
                        alt={effectiveActiveCard.title}
                        draggable={false}
                        className="h-full w-full object-contain select-none pointer-events-none"
                      />

                      {/* Left Clipped Layer: Compare Base */}
                      {!holdingCompareBase && (
                        <div
                          style={{
                            clipPath: `inset(0 ${100 - splitPct}% 0 0)`,
                          }}
                          className="pointer-events-none absolute inset-0"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={resolvedCompareInfo.url}
                            alt="对比底图"
                            draggable={false}
                            className="h-full w-full object-contain select-none"
                          />
                        </div>
                      )}

                      {/* Crisp 1px Vertical Divider Line & Square Handle */}
                      {!holdingCompareBase && (
                        <div
                          style={{ left: `${splitPct}%` }}
                          className="pointer-events-none absolute top-0 bottom-0 w-[1px] -translate-x-1/2 bg-[#C89352] shadow-[0_0_0_1px_rgba(0,0,0,0.5)]"
                        >
                          <div className="absolute left-1/2 top-1/2 flex h-6 w-3.5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-[2px] border border-[#C89352] bg-[#18181A] text-[#E4E4E8]">
                            <div className="h-2.5 w-[1px] bg-[#C89352]" />
                          </div>
                        </div>
                      )}

                      {/* Corner Rectangular Labels */}
                      <div className="dcc-mono pointer-events-none absolute left-2 top-2 rounded-[2px] border border-[#262629] bg-[#111113]/85 px-1.5 py-[1px] text-[10px] text-[#B4B4BC]">
                        {resolvedCompareInfo.label}
                      </div>
                      <div className="dcc-mono pointer-events-none absolute right-2 top-2 rounded-[2px] border border-[#C89352]/60 bg-[#111113]/85 px-1.5 py-[1px] text-[10px] text-[#F0D0A8]">
                        v{effectiveActiveCard.activeRevIndex + 1} ·{" "}
                        {activeRev.label}
                      </div>
                    </div>
                  </div>
                ) : (
                  /* Side-by-Side Synchronized Dual Viewport */
                  <div
                    style={{ backgroundColor: canvasBgHex }}
                    className="grid flex-1 min-h-0 grid-cols-2 divide-x divide-[#0B0B0C] overflow-hidden"
                  >
                    <div
                      ref={leftCompareScrollRef}
                      onScroll={() => syncSideBySideScroll("left")}
                      className="relative h-full w-full overflow-auto p-3"
                    >
                      <div
                        style={
                          zoom === "fit"
                            ? { width: "100%", height: "100%" }
                            : {
                                width: `${zoom * 100}%`,
                                height: `${zoom * 100}%`,
                              }
                        }
                        className="flex items-center justify-center"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={resolvedCompareInfo.url}
                          alt="对比底图"
                          draggable={false}
                          className="h-full w-full object-contain select-none"
                        />
                      </div>
                      <div className="dcc-mono pointer-events-none sticky left-2 top-2 inline-block rounded-[2px] border border-[#262629] bg-[#111113]/85 px-1.5 py-[1px] text-[10px] text-[#B4B4BC]">
                        {resolvedCompareInfo.label}
                      </div>
                    </div>

                    <div
                      ref={rightCompareScrollRef}
                      onScroll={() => syncSideBySideScroll("right")}
                      className="relative h-full w-full overflow-auto p-3"
                    >
                      <div
                        style={
                          zoom === "fit"
                            ? { width: "100%", height: "100%" }
                            : {
                                width: `${zoom * 100}%`,
                                height: `${zoom * 100}%`,
                              }
                        }
                        className="flex items-center justify-center"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={
                            holdingCompareBase
                              ? resolvedCompareInfo.url
                              : activeRev.dataUrl
                          }
                          alt={effectiveActiveCard.title}
                          draggable={false}
                          className="h-full w-full object-contain select-none"
                        />
                      </div>
                      <div className="dcc-mono pointer-events-none sticky left-2 top-2 inline-block rounded-[2px] border border-[#C89352]/60 bg-[#111113]/85 px-1.5 py-[1px] text-[10px] text-[#F0D0A8]">
                        v{effectiveActiveCard.activeRevIndex + 1} ·{" "}
                        {activeRev.label}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              /* Standard Loupe View (`view`) */
              <div
                ref={viewScrollRef}
                style={{ backgroundColor: canvasBgHex }}
                onPointerDown={(e) => {
                  if (zoom === "fit" || !viewScrollRef.current) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  panDragRef.current = {
                    startX: e.clientX,
                    startY: e.clientY,
                    scrollLeft: viewScrollRef.current.scrollLeft,
                    scrollTop: viewScrollRef.current.scrollTop,
                  };
                }}
                onPointerMove={(e) => {
                  const p = panDragRef.current;
                  const el = viewScrollRef.current;
                  if (!p || !el) return;
                  el.scrollLeft = p.scrollLeft - (e.clientX - p.startX);
                  el.scrollTop = p.scrollTop - (e.clientY - p.startY);
                }}
                onPointerUp={(e) => {
                  if (panDragRef.current) {
                    panDragRef.current = null;
                    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                      e.currentTarget.releasePointerCapture(e.pointerId);
                    }
                  }
                }}
                className={`relative flex flex-1 min-h-0 overflow-auto p-3 ${
                  zoom !== "fit" ? "cursor-grab active:cursor-grabbing" : ""
                }`}
              >
                <div
                  style={
                    zoom === "fit"
                      ? { width: "100%", height: "100%" }
                      : {
                          width: `${zoom * 100}%`,
                          height: `${zoom * 100}%`,
                          minWidth: `${zoom * 100}%`,
                          minHeight: `${zoom * 100}%`,
                        }
                  }
                  className="m-auto flex items-center justify-center"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={activeRev.dataUrl}
                    alt={effectiveActiveCard.title}
                    draggable={false}
                    className={`max-h-full max-w-full object-contain select-none ${
                      isLightCanvas
                        ? "shadow-[0_6px_24px_rgba(0,0,0,0.18)]"
                        : "shadow-[0_8px_32px_rgba(0,0,0,0.48)]"
                    }`}
                    style={
                      zoom !== "fit"
                        ? { width: "100%", height: "100%" }
                        : undefined
                    }
                  />
                </div>
              </div>
            )}
          </div>
        ) : null}
      </div>

      {/* 3. Bottom Fixed Tray OR 72px Deliverables Filmstrip */}
      {bottomTray ? (
        <div className="shrink-0">{bottomTray}</div>
      ) : !showingStagePreviewOverride &&
        deliverables.length > 0 &&
        canvasViewMode === "loupe" ? (
        <div className="flex h-[72px] shrink-0 items-center gap-1.5 overflow-x-auto border-t border-[#0B0B0C] bg-[#151517] px-2.5 py-1.5">
          {visibleDeliverables.map((card, idx) => {
            const rev =
              card.revisions[card.activeRevIndex] ?? card.revisions[0];
            const isSelected = effectiveActiveCard?.id === card.id;
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => setActiveDeliverableId(card.id)}
                title={`${card.title} (v${card.activeRevIndex + 1} · ${
                  rev?.label || "初片"
                })`}
                className={`group relative flex h-[56px] w-[52px] shrink-0 items-center justify-center overflow-hidden rounded-[2px] border bg-[#111113] transition-colors ${
                  isSelected
                    ? "border-[#C89352] shadow-[0_0_0_1px_rgba(200,147,82,0.4)]"
                    : "border-[#262629] opacity-80 hover:border-[#3E3E46] hover:opacity-100"
                }`}
              >
                {rev?.dataUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={rev.dataUrl}
                    alt={card.title}
                    loading="lazy"
                    draggable={false}
                    className="h-full w-full object-cover select-none"
                  />
                )}
                <span className="dcc-mono absolute bottom-0.5 left-0.5 rounded-[1px] bg-[#0E0E10]/85 px-1 text-[9px] leading-[12px] text-[#C8C8D0]">
                  {String(idx + 1).padStart(2, "0")}
                </span>
                {card.revisions.length > 1 && (
                  <span className="dcc-mono absolute right-0.5 bottom-0.5 rounded-[1px] bg-[#26211B]/95 px-0.5 text-[9px] leading-[12px] text-[#C89352]">
                    v{card.activeRevIndex + 1}
                  </span>
                )}
                {card.starred && (
                  <Flag className="absolute right-0.5 top-0.5 h-2.5 w-2.5 fill-[#C89352] text-[#C89352]" />
                )}
              </button>
            );
          })}
        </div>
      ) : null}

      {/* 4. Save As Studio Theme Modal */}
      <SaveAsThemeDialog
        open={saveThemeOpen}
        onClose={() => setSaveThemeOpen(false)}
        defaultCoverUrl={themeSaveRev?.dataUrl}
        defaultReferenceUrl={
          themeSaveGenRev?.recipe.referenceUrl ||
          themeSaveRev?.recipe.referenceUrl ||
          themeSaveRev?.dataUrl
        }
        defaultPrompt={
          themeSaveGenRev?.recipe.prompt ?? themeSaveRev?.recipe.prompt
        }
        defaultIntentMode={themeSaveDefaultIntent}
      />
    </div>
  );
}
