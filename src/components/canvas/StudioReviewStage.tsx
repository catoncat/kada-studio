"use client";

import { GenerationBatchBoard } from "./GenerationBatchBoard";
import { unfinishedBatchJobs } from "@/lib/generation-jobs";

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
  CopyPlus,
  Crop,
  Download,
  Eye,
  Flag,
  FolderOutput,
  Grid2x2,
  Layers,
  Maximize2,
  Palette,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  SplitSquareHorizontal,
  Star,
  Trash2,
  Type,
  UserCheck,
  Wand2,
} from "lucide-react";
import { toast } from "sonner";
import {
  CANVAS_BG_HEX,
  getActiveRevIndex,
  getActiveRevision,
  getDeliveryRevIndex,
  getDeliveryRevision,
  type CanvasToolMode,
  type CanvasViewMode,
  type DeliverableCard,
  type RawPhotoItem,
  type ThemeIntentMode,
} from "@/types/kada";
import { useKadaStore } from "@/store/kada-store";
import { formatModelDisplayName } from "@/lib/model-routing";
import {
  DccButton,
  DccContextMenu,
  DccSelect,
  EmptyDropZone,
  SegmentedControl,
  extractDroppedPayload,
  isFileDragTransfer,
  type DccContextMenuEntry,
} from "@/components/ui/dcc-primitives";
import { useResolvedImageUrl } from "@/lib/image-memory";
import {
  convertImageUrlToFormatBlob,
  formatAutoSaveFolderPath,
  formatAutoSaveSubdirLabel,
  triggerBrowserDownload,
  fileToDataUrl,
} from "@/lib/idb";
import {
  discardUnusedSaveTarget,
  generateVerifiedZipBlob,
  pickSaveTarget,
  saveUrlWithSavePicker,
  writeBlobToSaveTarget,
} from "@/lib/export-save";
import {
  hasOpenOverlay,
  isEditableEventTarget,
  isSelectAllShortcut,
  useListMultiSelect,
  useModifierLabels,
} from "@/lib/multi-select";
import { ThumbnailImg } from "@/components/ui/ThumbnailImg";
import {
  CompareCanvasTool,
  type CompareBaseSelection,
} from "./CompareCanvasTool";
import { FaceRestoreCanvasTool } from "./FaceRestoreCanvasTool";
import { LocalInpaintCanvasTool } from "./LocalInpaintCanvasTool";
import { AspectCropCanvasTool } from "./AspectCropCanvasTool";
import { SaveAsThemeDialog } from "./SaveAsThemeDialog";
import {
  LayoutDesignEditModal,
  type LayoutDesignEditMode,
} from "./LayoutDesignEditModals";

export interface StagePreviewOverride {
  url: string;
  title: string;
  subtitle?: string;
  badge?: string;
  tabLabel?: string;
  rawPhoto?: RawPhotoItem;
  relatedDeliverableId?: string | null;
  relatedDeliverableIds?: string[];
  relatedDeliverableCount?: number;
}

export interface SplitDropZoneConfig {
  label: string;
  hint: string;
  onDrop: (files: File[]) => Promise<void> | void;
}

export interface StudioReviewStageProps {
  emptyHint?: string;
  extraToolbarRight?: React.ReactNode;
  bottomTray?: React.ReactNode;
  stagePreviewOverride?: StagePreviewOverride | null;
  hideExternalImportButton?: boolean;
  disableRawPoolFallback?: boolean;
  forceEmptyIntakeView?: boolean;
  customEmptyView?: React.ReactNode;
  onDropFilesOverride?: (
    files: File[],
    dirHandle?: FileSystemDirectoryHandle | null
  ) => Promise<void> | void;
  dropIntentLabel?: string;
  splitDropZones?: {
    left: SplitDropZoneConfig;
    right: SplitDropZoneConfig;
  };
}

type StageUnifiedMode = "preview" | "loupe" | "grid";

type ZoomLevel = "fit" | 1 | 1.5 | 2;
type GridColsOption = "auto" | "2" | "3" | "4";

type StageContextMenuState =
  | {
      kind: "deliverable";
      x: number;
      y: number;
      source: "loupe" | "grid";
      cards: DeliverableCard[];
      revIndex: number;
    }
  | {
      kind: "raw-preview";
      x: number;
      y: number;
      raw: RawPhotoItem;
      relatedDeliverableId?: string | null;
      relatedDeliverableCount: number;
    }
  | {
      kind: "revision-pill";
      x: number;
      y: number;
      card: DeliverableCard;
      revIndex: number;
    };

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

function formatExportFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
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
    disableRawPoolFallback = false,
    forceEmptyIntakeView = false,
    customEmptyView,
    onDropFilesOverride,
    dropIntentLabel,
    splitDropZones,
  } = props;

  const {
    orderName,
    activeWorkspace,
    stageSourceMode,
    setStageSourceMode,
    deliverables: orderDeliverables,
    scratchDeliverables,
    activeDeliverableScope,
    setActiveDeliverableScope,
    promoteScratchToOrder,
    activeDeliverable,
    activeDeliverableId,
    setActiveDeliverableId,
    selectedDeliverableIds,
    setSelectedDeliverableIds,
    starredOnly,
    setStarredOnly,
    toggleStarDeliverable,
    canvasViewMode,
    setCanvasViewMode,
    canvasToolMode,
    setCanvasToolMode,
    setActiveRevision,
    setDeliveryRevision,
    deleteDeliverableRevision,
    branchDeliverableFromRevision,
    addDeliverable,
    removeDeliverable,
    removeDeliverables,
    importExternalToDeliverables,
    resolveOriginFaceUrl,
    resolveRawFullUrl,
    resolveDeliverableRevUrl,
    openOrderFolder,
    continueInThemeFromDeliverables,
    sendToCreativeLab,
    sendToReplicateSample,
    sendToLosslessColor,
    setLosslessColorReference,
    sendToUpscale,
    sendToGridCrop,
    assignRawToIdentity,
    rawPool,
    directoryPickerSupported,
    outputDirHandle,
    outputDirPermission,
    saveDeliverableCardsToDirectory,
    settings,
    managedModels,
    regenerateDeliverable,
    jobs,
  } = useKadaStore();
  const deliverables =
    activeDeliverableScope === "scratch"
      ? scratchDeliverables
      : orderDeliverables;
  const batchJobs = useMemo(() => unfinishedBatchJobs(jobs, activeWorkspace), [jobs, activeWorkspace]);

  const [zoom, setZoom] = useState<ZoomLevel>("fit");
  const [gridCols, setGridCols] = useState<GridColsOption>("auto");
  const [compareAlignEditing, setCompareAlignEditing] = useState<boolean>(false);
  const [compareSelectionByCard, setCompareSelectionByCard] = useState<
    Record<string, CompareBaseSelection>
  >({});
  const [previewCompareTargetId, setPreviewCompareTargetId] = useState<
    string | null
  >(null);
  const [saveThemeContext, setSaveThemeContext] = useState<{
    card: DeliverableCard | null;
    revIndex?: number;
  } | null>(null);
  const [designEditState, setDesignEditState] = useState<{
    mode: LayoutDesignEditMode;
    card: DeliverableCard;
  } | null>(null);
  const [contextMenu, setContextMenu] =
    useState<StageContextMenuState | null>(null);
  const [exportingZip, setExportingZip] = useState<boolean>(false);
  const [savingToDir, setSavingToDir] = useState<boolean>(false);
  const [zipProgress, setZipProgress] = useState<{ done: number; total: number } | null>(null);
  const [stageDragOver, setStageDragOver] = useState<boolean>(false);
  const [splitHoverSide, setSplitHoverSide] = useState<"left" | "right">("left");
  const stageDragDepthRef = useRef<number>(0);
  const stageRootRef = useRef<HTMLDivElement>(null);
  const modLabels = useModifierLabels();

  const resolvedPreviewUrl = useResolvedImageUrl(
    stagePreviewOverride?.rawPhoto?.id,
    stagePreviewOverride?.url,
    resolveRawFullUrl,
    Boolean(stagePreviewOverride?.rawPhoto?.hasFileHandle)
  );

  const stageDropDisabled =
    canvasToolMode === "face-restore" ||
    canvasToolMode === "inpaint" ||
    canvasToolMode === "crop";

  const clearStageDragOver = useCallback(() => {
    stageDragDepthRef.current = 0;
    setStageDragOver(false);
  }, []);

  useEffect(() => {
    if (!stageDragOver) return;
    const handleReset = () => clearStageDragOver();
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        clearStageDragOver();
      }
    };
    window.addEventListener("drop", handleReset, true);
    window.addEventListener("dragend", handleReset, true);
    window.addEventListener("blur", handleReset);
    window.addEventListener("pointerdown", handleReset, true);
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("drop", handleReset, true);
      window.removeEventListener("dragend", handleReset, true);
      window.removeEventListener("blur", handleReset);
      window.removeEventListener("pointerdown", handleReset, true);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [stageDragOver, clearStageDragOver]);

  const importInputRef = useRef<HTMLInputElement>(null);
  const compareBaseInputRef = useRef<HTMLInputElement>(null);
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
      ((deliverables.length === 0 && batchJobs.length === 0) || stageSourceMode === "preview")
  );

  const previewRelatedDeliverables = useMemo(() => {
    if (!stagePreviewOverride) return [];
    const ids = stagePreviewOverride.relatedDeliverableIds?.length
      ? stagePreviewOverride.relatedDeliverableIds
      : stagePreviewOverride.relatedDeliverableId
        ? [stagePreviewOverride.relatedDeliverableId]
        : [];
    if (ids.length === 0) return [];
    const byId = new Map(deliverables.map((d) => [d.id, d]));
    return ids
      .map((id) => byId.get(id))
      .filter((card): card is DeliverableCard => Boolean(card));
  }, [deliverables, stagePreviewOverride]);

  const previewCompareIdx = useMemo(() => {
    if (previewRelatedDeliverables.length === 0) return -1;
    if (previewCompareTargetId) {
      const idx = previewRelatedDeliverables.findIndex(
        (d) => d.id === previewCompareTargetId
      );
      if (idx >= 0) return idx;
    }
    return 0;
  }, [previewRelatedDeliverables, previewCompareTargetId]);

  const previewCompareCard =
    previewCompareIdx >= 0
      ? (previewRelatedDeliverables[previewCompareIdx] ?? null)
      : null;
  const previewCompareRevIdx = previewCompareCard
    ? getDeliveryRevIndex(previewCompareCard)
    : 0;
  const previewCompareRev = previewCompareCard
    ? getDeliveryRevision(previewCompareCard)
    : null;
  const canComparePreview = Boolean(
    showingStagePreviewOverride &&
      stagePreviewOverride &&
      previewCompareCard &&
      previewCompareRev
  );
  const isPreviewComparing = canComparePreview && canvasToolMode === "compare";

  const stepPreviewDeliverable = useCallback(
    (delta: -1 | 1) => {
      if (previewRelatedDeliverables.length <= 1 || previewCompareIdx < 0) {
        return;
      }
      const nextIdx =
        (previewCompareIdx + delta + previewRelatedDeliverables.length) %
        previewRelatedDeliverables.length;
      const nextCard = previewRelatedDeliverables[nextIdx];
      if (nextCard) {
        setPreviewCompareTargetId(nextCard.id);
      }
    },
    [previewCompareIdx, previewRelatedDeliverables]
  );

  const openPreviewDeliverableInLoupe = useCallback(
    (deliverableId: string) => {
      setActiveDeliverableId(deliverableId);
      setCanvasToolMode("view");
      setCanvasViewMode("loupe");
    },
    [setActiveDeliverableId, setCanvasToolMode, setCanvasViewMode]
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

  const activeRevIdx = effectiveActiveCard
    ? getActiveRevIndex(effectiveActiveCard)
    : 0;
  const activeRev = getActiveRevision(effectiveActiveCard);
  const resolveActiveRevAsync = useCallback(
    async (_id?: string, fallback?: string) => {
      const fb = fallback ?? "";
      if (!activeRev) return fb;
      if (activeRev.dataUrl) return activeRev.dataUrl;
      if (activeRev.diskSaved) {
        const full = await resolveDeliverableRevUrl(activeRev);
        if (full) return full;
      }
      return fb;
    },
    [activeRev, resolveDeliverableRevUrl]
  );
  const resolvedActiveRevUrl = useResolvedImageUrl(
    activeRev && !activeRev.dataUrl && activeRev.diskSaved
      ? activeRev.revId
      : undefined,
    activeRev?.dataUrl || activeRev?.thumbDataUrl || "",
    resolveActiveRevAsync,
    Boolean(activeRev && !activeRev.dataUrl && activeRev.diskSaved)
  );
  const deliveryRevIdx = effectiveActiveCard
    ? getDeliveryRevIndex(effectiveActiveCard)
    : 0;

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

  const visibleDeliverableIds = useMemo(
    () => visibleDeliverables.map((d) => d.id),
    [visibleDeliverables]
  );

  const deliverableMultiSelect = useListMultiSelect({
    orderedIds: visibleDeliverableIds,
    selectedIds: selectedDeliverableIds,
    onChange: setSelectedDeliverableIds,
    fallbackAnchorId: effectiveActiveCard?.id ?? null,
    plainClickBehavior: "focus-only",
  });

  const handleToggleAllVisible = useCallback(() => {
    const visibleIds = visibleDeliverables.map((d) => d.id);
    if (visibleIds.length === 0) return;
    const selectedSet = new Set(selectedDeliverableIds);
    const allSelected = visibleIds.every((id) => selectedSet.has(id));
    if (allSelected) {
      deliverableMultiSelect.setAnchor(null, []);
      setSelectedDeliverableIds([]);
    } else {
      deliverableMultiSelect.setAnchor(visibleIds[0] ?? null, visibleIds);
      setSelectedDeliverableIds(visibleIds);
    }
  }, [
    visibleDeliverables,
    selectedDeliverableIds,
    setSelectedDeliverableIds,
    deliverableMultiSelect,
  ]);

  const selectedDeliverableCards = useMemo(() => {
    if (selectedDeliverableIds.length === 0) return [];
    const idSet = new Set(selectedDeliverableIds);
    return deliverables.filter((card) => idSet.has(card.id));
  }, [deliverables, selectedDeliverableIds]);

  const handleDeleteSelectedDeliverables = useCallback(() => {
    const targets = selectedDeliverableCards;
    if (targets.length === 0) return;
    removeDeliverables(targets.map((card) => card.id));
    toast.success(`已删除所选 ${targets.length} 张成片`);
  }, [removeDeliverables, selectedDeliverableCards]);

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
      (canvasToolMode !== "view" && canvasToolMode !== "compare")
    ) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      // Skip hidden StudioReviewStage instances from inactive visited workspaces
      if (!stageRootRef.current || stageRootRef.current.offsetParent === null) {
        return;
      }
      if (
        isEditableEventTarget(e.target) ||
        Boolean(saveThemeContext) ||
        Boolean(contextMenu) ||
        hasOpenOverlay()
      ) {
        return;
      }
      if (isSelectAllShortcut(e) && visibleDeliverables.length > 0) {
        e.preventDefault();
        deliverableMultiSelect.selectAll();
        return;
      }
      if (e.key === "Escape" && selectedDeliverableIds.length > 0) {
        e.preventDefault();
        deliverableMultiSelect.setAnchor(effectiveActiveCard?.id ?? null, []);
        setSelectedDeliverableIds([]);
        return;
      }
      if (canvasViewMode === "loupe" && !compareAlignEditing) {
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          stepDeliverable(-1);
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          stepDeliverable(1);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    showingStagePreviewOverride,
    canvasViewMode,
    canvasToolMode,
    compareAlignEditing,
    saveThemeContext,
    contextMenu,
    stepDeliverable,
    visibleDeliverables,
    selectedDeliverableIds.length,
    setSelectedDeliverableIds,
    deliverableMultiSelect,
    effectiveActiveCard?.id,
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

  const handleSendRawToStage = useCallback(
    (raw: RawPhotoItem) => {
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
    },
    [addDeliverable, activeWorkspace, setCanvasViewMode]
  );

  const handleSingleDownload = useCallback(
    async (card: DeliverableCard, explicitRevIndex?: number) => {
      const revIdx =
        explicitRevIndex !== undefined
          ? Math.max(0, Math.min(card.revisions.length - 1, explicitRevIndex))
          : getDeliveryRevIndex(card);
      const rev = card.revisions[revIdx] ?? getDeliveryRevision(card);
      if (!rev) return;
      const suggestedFilename = `${sanitizeExportBaseName(card.title)}_v${
        revIdx + 1
      }.${settings.outputFormat}`;
      const target = await pickSaveTarget(suggestedFilename, {
        askLocation: settings.askExportLocation,
      });
      if (target.status === "cancelled") return;
      const revUrl = rev.dataUrl
        ? rev.dataUrl
        : rev.diskSaved
          ? await resolveDeliverableRevUrl(rev)
          : rev.thumbDataUrl || "";
      if (!revUrl) {
        await discardUnusedSaveTarget(target);
        return;
      }
      try {
        const blob = await convertImageUrlToFormatBlob(
          revUrl,
          settings.outputFormat
        );
        const saved = await writeBlobToSaveTarget(target, blob);
        const specParts = [
          settings.outputFormat.toUpperCase(),
          rev.width && rev.height ? `${rev.width}×${rev.height}` : "",
          formatExportFileSize(blob.size),
        ].filter(Boolean);
        toast.success(`已导出 ${saved.filename}（${specParts.join(" · ")}）`);
      } catch {
        await discardUnusedSaveTarget(target);
        triggerBrowserDownload(
          revUrl,
          `${sanitizeExportBaseName(card.title)}.png`
        );
      }
    },
    [settings.outputFormat, settings.askExportLocation, resolveDeliverableRevUrl]
  );

  const exportCardsAsZip = useCallback(
    async (cards: DeliverableCard[]) => {
      if (cards.length === 0 || exportingZip) return;
      const suggestedFilename = `${sanitizeExportBaseName(orderName)}_${cards.length}P.zip`;
      const target = await pickSaveTarget(suggestedFilename, {
        askLocation: settings.askExportLocation,
      });
      if (target.status === "cancelled") return;
      setExportingZip(true);
      setZipProgress({ done: 0, total: cards.length });
      try {
        const zip = new JSZip();
        const usedNames = new Set<string>();
        let addedCount = 0;

        for (let i = 0; i < cards.length; i++) {
          const card = cards[i];
          const deliveryIdx = getDeliveryRevIndex(card);
          const rev = getDeliveryRevision(card);
          if (!rev) continue;
          const revUrl = rev.dataUrl
            ? rev.dataUrl
            : rev.diskSaved
              ? await resolveDeliverableRevUrl(rev)
              : rev.thumbDataUrl || "";
          if (!revUrl) continue;

          let base = `${String(i + 1).padStart(2, "0")}_${sanitizeExportBaseName(
            card.title
          )}_v${deliveryIdx + 1}`;
          if (usedNames.has(base)) {
            base = `${base}_${i + 1}`;
          }
          usedNames.add(base);

          const blob = await convertImageUrlToFormatBlob(
            revUrl,
            settings.outputFormat
          );
          const bytes = new Uint8Array(await blob.arrayBuffer());
          if (bytes.byteLength === 0) continue;
          zip.file(`${base}.${settings.outputFormat}`, bytes, {
            compression: "STORE",
          });
          addedCount += 1;
          setZipProgress({ done: i + 1, total: cards.length });
        }

        if (addedCount === 0) {
          throw new Error("未找到可导出的成片图像");
        }

        const content = await generateVerifiedZipBlob(zip);
        await writeBlobToSaveTarget(target, content);
        const sizeLabel = formatExportFileSize(content.size);
        toast.success(
          `已打包导出 ${addedCount} 张成片 (${settings.outputFormat.toUpperCase()}${
            sizeLabel ? ` · ${sizeLabel}` : ""
          })`
        );
      } catch (err) {
        await discardUnusedSaveTarget(target);
        toast.error(err instanceof Error ? err.message : "ZIP 打包失败");
      } finally {
        setExportingZip(false);
        setZipProgress(null);
      }
    },
    [
      exportingZip,
      orderName,
      settings.outputFormat,
      settings.askExportLocation,
      resolveDeliverableRevUrl,
    ]
  );

  const handleExportZip = () => exportCardsAsZip(zipTargetCards);

  const handleSaveToLocalDirectory = useCallback(async () => {
    const targets =
      selectedDeliverableIds.length > 0
        ? zipTargetCards
        : canvasViewMode === "loupe" && effectiveActiveCard
          ? [effectiveActiveCard]
          : zipTargetCards;
    if (targets.length === 0 || savingToDir) return;
    setSavingToDir(true);
    try {
      const revMap =
        canvasViewMode === "loupe" &&
        selectedDeliverableIds.length === 0 &&
        effectiveActiveCard
          ? { [effectiveActiveCard.id]: activeRevIdx }
          : undefined;
      await saveDeliverableCardsToDirectory(targets, revMap);
    } finally {
      setSavingToDir(false);
    }
  }, [
    selectedDeliverableIds.length,
    zipTargetCards,
    canvasViewMode,
    effectiveActiveCard,
    savingToDir,
    activeRevIdx,
    saveDeliverableCardsToDirectory,
  ]);

  const originRawUrlForActiveCard = useMemo(() => {
    if (!effectiveActiveCard) return "";
    const linkedRaw = effectiveActiveCard.originRawId
      ? rawPool.find((r) => r.id === effectiveActiveCard.originRawId)
      : undefined;
    return linkedRaw?.dataUrl || resolveOriginFaceUrl(effectiveActiveCard) || "";
  }, [effectiveActiveCard, rawPool, resolveOriginFaceUrl]);

  // Direct-input baseline for the active revision (strict 4-step fallback)
  const directInputCompareInfo = useMemo(() => {
    if (!effectiveActiveCard || !activeRev) {
      return { url: "", label: "无对比底图", identicalSingleImport: false };
    }
    const originFace = resolveOriginFaceUrl(effectiveActiveCard);
    const parentIdx = activeRev.parentRevId
      ? effectiveActiveCard.revisions.findIndex(
          (r) => r.revId === activeRev.parentRevId
        )
      : -1;
    const parentRev =
      parentIdx >= 0 ? effectiveActiveCard.revisions[parentIdx] : undefined;

    if (activeRev.inputDataUrl) {
      let label = "本步输入底图";
      if (parentRev) {
        label = `本步输入 (v${parentIdx + 1} · ${parentRev.label})`;
      } else if (
        activeRevIdx === 0 &&
        (effectiveActiveCard.sourceWorkspace !== "replicate" ||
          activeRev.inputDataUrl === originRawUrlForActiveCard)
      ) {
        label = "本步输入 (实拍原片)";
      }
      return {
        url: activeRev.inputDataUrl,
        label,
        identicalSingleImport: false,
      };
    }

    if (parentRev) {
      return {
        url: parentRev.dataUrl,
        label: `本步输入 (v${parentIdx + 1} · ${parentRev.label})`,
        identicalSingleImport: false,
      };
    }

    if (activeRevIdx > 0) {
      const prevRev = effectiveActiveCard.revisions[activeRevIdx - 1];
      if (prevRev) {
        return {
          url: prevRev.dataUrl,
          label: `上一版 v${activeRevIdx} · ${prevRev.label}`,
          identicalSingleImport: false,
        };
      }
    }

    const baseCandidate =
      effectiveActiveCard.compareBaseUrl || originFace || "";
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
          : "实拍原片 (v0)";

    return {
      url: baseCandidate,
      label,
      identicalSingleImport: isExternalSingleUnedited,
    };
  }, [
    effectiveActiveCard,
    activeRev,
    activeRevIdx,
    originRawUrlForActiveCard,
    resolveOriginFaceUrl,
  ]);

  // Resolve active comparison base image according to per-card selection
  const resolvedCompareInfo = useMemo(() => {
    if (!effectiveActiveCard || !activeRev) {
      return {
        url: "",
        label: "无对比底图",
        identicalSingleImport: false,
        activeMode: "direct-input" as const,
        revIndex: -1,
      };
    }

    const sel: CompareBaseSelection = compareSelectionByCard[
      effectiveActiveCard.id
    ] ?? { mode: "direct-input" };

    if (sel.mode === "custom") {
      return {
        url: sel.url,
        label: sel.label || "自定义对比底图",
        identicalSingleImport: false,
        activeMode: "custom" as const,
        revIndex: -1,
      };
    }

    if (sel.mode === "origin-raw" && originRawUrlForActiveCard) {
      const isExternalSingleUnedited =
        effectiveActiveCard.revisions.length === 1 &&
        activeRev.recipe.mode === "external-import" &&
        originRawUrlForActiveCard === activeRev.dataUrl;
      return {
        url: originRawUrlForActiveCard,
        label: "实拍原片 (v0)",
        identicalSingleImport: isExternalSingleUnedited,
        activeMode: "origin-raw" as const,
        revIndex: -1,
      };
    }

    if (
      sel.mode === "rev" &&
      sel.revIndex !== activeRevIdx &&
      effectiveActiveCard.revisions[sel.revIndex]
    ) {
      const targetRev = effectiveActiveCard.revisions[sel.revIndex];
      return {
        url: targetRev.dataUrl,
        label: `v${sel.revIndex + 1} · ${targetRev.label}`,
        identicalSingleImport: false,
        activeMode: "rev" as const,
        revIndex: sel.revIndex,
      };
    }

    return {
      ...directInputCompareInfo,
      activeMode: "direct-input" as const,
      revIndex: -1,
    };
  }, [
    effectiveActiveCard,
    activeRev,
    activeRevIdx,
    compareSelectionByCard,
    originRawUrlForActiveCard,
    directInputCompareInfo,
  ]);

  const handleUploadCustomCompareBase = async (files: File[]) => {
    const file = files[0];
    if (!file || !effectiveActiveCard) return;
    try {
      const dataUrl = await fileToDataUrl(file);
      setCompareSelectionByCard((prev) => ({
        ...prev,
        [effectiveActiveCard.id]: {
          mode: "custom",
          url: dataUrl,
          label: "自定义对比底图",
        },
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
    saveThemeContext?.card ?? effectiveActiveCard ?? pipelineTargetCards[0] ?? null;
  const themeSaveRevIdx = themeSaveSourceCard
    ? Math.max(
        0,
        Math.min(
          themeSaveSourceCard.revisions.length - 1,
          saveThemeContext?.revIndex ?? getActiveRevIndex(themeSaveSourceCard)
        )
      )
    : 0;
  const themeSaveRev = themeSaveSourceCard
    ? themeSaveSourceCard.revisions[themeSaveRevIdx] ??
      getActiveRevision(themeSaveSourceCard)
    : null;
  const themeSaveGenRev = useMemo(() => {
    if (!themeSaveSourceCard || themeSaveSourceCard.revisions.length === 0) {
      return null;
    }
    for (let i = themeSaveRevIdx; i >= 0; i--) {
      const rev = themeSaveSourceCard.revisions[i];
      if (rev && VALID_THEME_INTENTS.has(rev.recipe.mode as ThemeIntentMode)) {
        return rev;
      }
    }
    return themeSaveSourceCard.revisions[0] ?? null;
  }, [themeSaveSourceCard, themeSaveRevIdx]);
  const themeSaveDefaultIntent = VALID_THEME_INTENTS.has(
    (themeSaveGenRev?.recipe.mode ?? "") as ThemeIntentMode
  )
    ? (themeSaveGenRev?.recipe.mode as ThemeIntentMode)
    : undefined;

  const contextMenuViewData = useMemo<{
    header: string;
    headerSub?: string;
    items: DccContextMenuEntry[];
  } | null>(() => {
    if (!contextMenu) return null;

    if (contextMenu.kind === "deliverable") {
      const { cards, source, revIndex } = contextMenu;
      if (cards.length === 0) return null;
      const isSingle = cards.length === 1;
      const primaryCard = cards[0];
      const ids = cards.map((c) => c.id);
      const primaryRev = isSingle
        ? (primaryCard.revisions[revIndex] ?? getDeliveryRevision(primaryCard))
        : null;
      const resolvedSingleRevIdx = isSingle
        ? Math.max(0, Math.min(primaryCard.revisions.length - 1, revIndex))
        : 0;

      const refItems = cards
        .map((c) => {
          const r = isSingle
            ? (c.revisions[resolvedSingleRevIdx] ?? getDeliveryRevision(c))
            : getDeliveryRevision(c);
          return {
            name: isSingle
              ? `${c.title}_v${resolvedSingleRevIdx + 1}`
              : c.title,
            dataUrl: r?.dataUrl || "",
          };
        })
        .filter((x) => Boolean(x.dataUrl));

      const allStarred = cards.every((c) => c.starred);

      const sendChildren: DccContextMenuEntry[] = [
        {
          id: "send-creative-main",
          label: "自由创作 · 作为主图",
          onSelect: () =>
            sendToCreativeLab({
              role: "main",
              deliverableIds: ids,
              preferredRevIndex: isSingle ? resolvedSingleRevIdx : undefined,
            }),
        },
        {
          id: "send-creative-ref",
          label: "自由创作 · 作为参考图",
          disabled: refItems.length === 0,
          onSelect: () =>
            sendToCreativeLab({
              role: "reference",
              items: refItems,
            }),
        },
        { type: "separator", id: "sep-send-1" },
        {
          id: "send-replicate-sample",
          label: "锁脸复刻 · 作为参考样片",
          onSelect: () => {
            if (isSingle && primaryRev?.dataUrl) {
              sendToReplicateSample([
                {
                  name: primaryCard.title,
                  dataUrl: primaryRev.dataUrl,
                  width: primaryRev.width,
                  height: primaryRev.height,
                  originDeliverableId: primaryCard.id,
                },
              ]);
            } else {
              sendToReplicateSample(ids);
            }
          },
        },
        { type: "separator", id: "sep-send-2" },
        {
          id: "send-color-queue",
          label: "无损调色 · 加入队列",
          onSelect: () => sendToLosslessColor(ids),
        },
        ...(isSingle && primaryRev?.dataUrl
          ? [
              {
                id: "send-color-ref",
                label: "设为无损调色参考色标",
                onSelect: () =>
                  setLosslessColorReference({
                    name: primaryCard.title,
                    dataUrl: primaryRev.dataUrl,
                  }),
              } satisfies DccContextMenuEntry,
            ]
          : []),
        { type: "separator", id: "sep-send-3" },
        {
          id: "send-upscale",
          label: "超清放大",
          onSelect: () => sendToUpscale(ids),
        },
        ...(isSingle && primaryRev?.dataUrl
          ? [
              {
                id: "send-grid-crop",
                label: "九宫格切图",
                onSelect: () =>
                  sendToGridCrop({
                    name: primaryCard.title,
                    dataUrl: primaryRev.dataUrl,
                    originDeliverableId: primaryCard.id,
                    originRawId: primaryCard.originRawId,
                    originFaceUrl: resolveOriginFaceUrl(primaryCard),
                  }),
              } satisfies DccContextMenuEntry,
            ]
          : []),
      ];

      const items: DccContextMenuEntry[] = [
        {
          id: "theme-continue",
          label: isSingle ? "以此图继续" : `批量以此继续 (${cards.length}张)`,
          icon: <Sparkles className="h-3 w-3 text-[#C89352]" />,
          children: [
            {
              id: "cont-light",
              label: "AI 追光",
              onSelect: () =>
                continueInThemeFromDeliverables(
                  ids,
                  "light-color-match",
                  "continue",
                  isSingle ? resolvedSingleRevIdx : undefined
                ),
            },
            {
              id: "cont-color",
              label: "AI 影调",
              onSelect: () =>
                continueInThemeFromDeliverables(
                  ids,
                  "color-match",
                  "continue",
                  isSingle ? resolvedSingleRevIdx : undefined
                ),
            },
            {
              id: "cont-blend",
              label: "智能溶图",
              onSelect: () =>
                continueInThemeFromDeliverables(
                  ids,
                  "smart-blend",
                  "continue",
                  isSingle ? resolvedSingleRevIdx : undefined
                ),
            },
            {
              id: "cont-one-click",
              label: "一键同款",
              onSelect: () =>
                continueInThemeFromDeliverables(
                  ids,
                  "one-click",
                  "continue",
                  isSingle ? resolvedSingleRevIdx : undefined
                ),
            },
          ],
        },
        {
          id: "theme-redo",
          label: "用原片换方案重做",
          icon: <Wand2 className="h-3 w-3" />,
          onSelect: () =>
            continueInThemeFromDeliverables(
              ids,
              undefined,
              "redo-upstream",
              isSingle ? 0 : undefined
            ),
        },
        {
          id: "send-other",
          label: "送往其他模块",
          icon: <Send className="h-3 w-3" />,
          children: sendChildren,
        },
      ];

      if (source === "loupe" && isSingle) {
        items.push(
          {
            id: "branch-new",
            label: "另存为新成片",
            icon: <CopyPlus className="h-3 w-3" />,
            onSelect: () =>
              branchDeliverableFromRevision(primaryCard.id, resolvedSingleRevIdx),
          },
          {
            id: "save-theme",
            label: "存为门店主题...",
            icon: <Layers className="h-3 w-3" />,
            onSelect: () =>
              setSaveThemeContext({
                card: primaryCard,
                revIndex: resolvedSingleRevIdx,
              }),
          },
          {
            id: "download-current",
            label: "下载当前画面",
            icon: <Download className="h-3 w-3" />,
            onSelect: () =>
              void handleSingleDownload(primaryCard, resolvedSingleRevIdx),
          }
        );
      } else {
        const exportChildren: DccContextMenuEntry[] = isSingle
          ? [
              {
                id: "grid-branch-new",
                label: "另存为新成片",
                onSelect: () =>
                  branchDeliverableFromRevision(
                    primaryCard.id,
                    resolvedSingleRevIdx
                  ),
              },
              {
                id: "grid-save-theme",
                label: "存为门店主题...",
                onSelect: () =>
                  setSaveThemeContext({
                    card: primaryCard,
                    revIndex: resolvedSingleRevIdx,
                  }),
              },
              {
                id: "grid-download",
                label: "下载此成片",
                onSelect: () =>
                  void handleSingleDownload(primaryCard, resolvedSingleRevIdx),
              },
            ]
          : [
              {
                id: "grid-zip",
                label: `打包导出 ZIP (${cards.length}张)`,
                onSelect: () => void exportCardsAsZip(cards),
              },
            ];

        items.push(
          {
            id: "grid-save-export",
            label: "保存与导出",
            icon: <Download className="h-3 w-3" />,
            children: exportChildren,
          },
          {
            id: "grid-star",
            label: isSingle
              ? primaryCard.starred
                ? "取消精选旗标"
                : "标记精选旗标"
              : allStarred
                ? "取消所选精选旗标"
                : "全部标记精选旗标",
            icon: <Flag className="h-3 w-3" />,
            onSelect: () => {
              if (isSingle) {
                toggleStarDeliverable(primaryCard.id);
              } else {
                const targetStar = !allStarred;
                for (const c of cards) {
                  if (c.starred !== targetStar) {
                    toggleStarDeliverable(c.id);
                  }
                }
              }
            },
          },
          { type: "separator", id: "sep-grid-del" },
          {
            id: "grid-delete",
            label: isSingle ? "删除成片" : `删除所选 ${cards.length} 张成片`,
            icon: <Trash2 className="h-3 w-3" />,
            danger: true,
            onSelect: () => {
              removeDeliverables(cards.map((card) => card.id));
            },
          }
        );
      }

      return {
        header: isSingle
          ? `${primaryCard.title} · v${resolvedSingleRevIdx + 1}`
          : `已选 ${cards.length} 张成片`,
        headerSub: isSingle
          ? primaryRev?.label || undefined
          : "批量操作仅保留多张通用动作",
        items,
      };
    }

    if (contextMenu.kind === "raw-preview") {
      const { raw, relatedDeliverableId, relatedDeliverableCount } =
        contextMenu;
      return {
        header: `客片原图 · ${raw.name}`,
        items: [
          {
            id: "raw-view-rel",
            label: `查看关联成片 (${relatedDeliverableCount}张)`,
            icon: <Eye className="h-3 w-3" />,
            disabled: relatedDeliverableCount === 0 || !relatedDeliverableId,
            onSelect: () => {
              if (!relatedDeliverableId) return;
              setActiveDeliverableId(relatedDeliverableId);
              setStageSourceMode("deliverables");
              setCanvasViewMode("loupe");
            },
          },
          {
            id: "raw-stage",
            label: "直接进入精修",
            icon: <Wand2 className="h-3 w-3 text-[#C89352]" />,
            onSelect: () => handleSendRawToStage(raw),
          },
          {
            id: "raw-creative",
            label: "送入自由创作",
            icon: <Send className="h-3 w-3" />,
            onSelect: () =>
              sendToCreativeLab({ role: "raw-main", rawIds: [raw.id] }),
          },
          {
            id: "raw-identity",
            label: "设为三视图锚点",
            icon: <UserCheck className="h-3 w-3" />,
            children: [
              {
                id: "id-face",
                label: "正脸锚点",
                onSelect: () => assignRawToIdentity(raw.id, "face"),
              },
              {
                id: "id-full",
                label: "全身锚点",
                onSelect: () => assignRawToIdentity(raw.id, "full"),
              },
              {
                id: "id-side",
                label: "侧脸锚点",
                onSelect: () => assignRawToIdentity(raw.id, "side"),
              },
            ],
          },
          {
            id: "raw-download",
            label: "下载原片",
            icon: <Download className="h-3 w-3" />,
            onSelect: () =>
              void saveUrlWithSavePicker(raw.dataUrl, raw.name, {
                askLocation: settings.askExportLocation,
              }),
          },
        ],
      };
    }

    // revision-pill
    const { card, revIndex } = contextMenu;
    const rev = card.revisions[revIndex];
    if (!rev) return null;
    const cardActiveIdx = getActiveRevIndex(card);
    const cardDeliveryIdx = getDeliveryRevIndex(card);
    const isDelivery = revIndex === cardDeliveryIdx;

    return {
      header: `v${revIndex + 1} · ${rev.label}${isDelivery ? " ★ 交付版" : ""}`,
      items: [
        {
          id: "rev-compare",
          label: "与当前画面对比",
          shortcut: "\\",
          icon: <SplitSquareHorizontal className="h-3 w-3" />,
          onSelect: () => {
            setCompareSelectionByCard((prev) => ({
              ...prev,
              [card.id]:
                revIndex !== cardActiveIdx
                  ? { mode: "rev", revIndex }
                  : { mode: "direct-input" },
            }));
            setCanvasToolMode("compare");
          },
        },
        {
          id: "rev-branch",
          label: "从这一版另存新成片",
          icon: <CopyPlus className="h-3 w-3" />,
          onSelect: () => branchDeliverableFromRevision(card.id, revIndex),
        },
        {
          id: "rev-set-delivery",
          label: "设为交付版本 ★",
          checked: isDelivery,
          icon: <Star className="h-3 w-3 text-[#C89352]" />,
          onSelect: () => setDeliveryRevision(card.id, revIndex),
        },
        {
          id: "rev-download",
          label: "单独下载此版本",
          icon: <Download className="h-3 w-3" />,
          onSelect: () => void handleSingleDownload(card, revIndex),
        },
        { type: "separator", id: "sep-rev-del" },
        {
          id: "rev-delete",
          label: "删除此版本",
          icon: <Trash2 className="h-3 w-3" />,
          danger: true,
          disabled: card.revisions.length < 2,
          onSelect: () => {
            deleteDeliverableRevision(card.id, revIndex);
          },
        },
      ],
    };
  }, [
    contextMenu,
    sendToCreativeLab,
    sendToReplicateSample,
    sendToLosslessColor,
    setLosslessColorReference,
    sendToUpscale,
    sendToGridCrop,
    resolveOriginFaceUrl,
    continueInThemeFromDeliverables,
    branchDeliverableFromRevision,
    toggleStarDeliverable,
    removeDeliverables,
    setActiveDeliverableId,
    setStageSourceMode,
    setCanvasViewMode,
    assignRawToIdentity,
    setCanvasToolMode,
    setDeliveryRevision,
    deleteDeliverableRevision,
    handleSendRawToStage,
    handleSingleDownload,
    exportCardsAsZip,
    settings.askExportLocation,
  ]);

  return (
    <div
      ref={stageRootRef}
      className="flex flex-1 min-w-0 min-h-0 flex-col overflow-hidden bg-[#131315] text-[#E4E4E8]"
    >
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
      <div className="flex h-[30px] shrink-0 items-center justify-between gap-2 border-b border-[#0B0B0C] bg-[#18181A] px-2">
        {/* Scrollable Left + Center Tool Controls */}
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto">
        {/* Left: Unified Stage Mode Switcher + Pick Flag Filter + Optional External Import */}
        <div className="flex shrink-0 items-center gap-1.5">
          {deliverables.length > 0 && !forceEmptyIntakeView ? (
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
          ) : stagePreviewOverride && !forceEmptyIntakeView ? (
            <span className="inline-flex h-[22px] items-center gap-1.5 rounded-[2px] border border-[#2C2C31] bg-[#141416] px-2 text-[11px] font-medium text-[#E4E4E8]">
              <Eye className="h-3 w-3 text-[#C89352]" />
              <span>{stagePreviewOverride.tabLabel || "当前原片"}</span>
            </span>
          ) : null}

          {scratchDeliverables.length > 0 && !forceEmptyIntakeView && (
            <SegmentedControl<"order" | "scratch">
              size="xs"
              value={activeDeliverableScope}
              onChange={(scope) => {
                setActiveDeliverableScope(scope);
                setSelectedDeliverableIds([]);
                const list =
                  scope === "scratch" ? scratchDeliverables : orderDeliverables;
                setActiveDeliverableId(list[0]?.id ?? null);
                setStageSourceMode("deliverables");
              }}
              options={[
                {
                  value: "order",
                  label: `本单 (${orderDeliverables.length})`,
                  title: "当前客单成片（会写入客单目录）",
                },
                {
                  value: "scratch",
                  label: `临时快修 (${scratchDeliverables.length})`,
                  title: "外部散图临时快修成片（不会混入客单批量导出）",
                },
              ]}
            />
          )}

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

        {/* Center: Preview Inline Compare Toggle (when raw/sample already has deliverables) */}
        {canComparePreview && (
          <div className="flex shrink-0 items-center gap-1.5">
            <SegmentedControl<"view" | "compare">
              size="xs"
              value={isPreviewComparing ? "compare" : "view"}
              onChange={(mode) => setCanvasToolMode(mode)}
              options={[
                {
                  value: "view",
                  label: "原片 V",
                  icon: <Eye className="h-3 w-3" />,
                  title: "仅查看当前原片 (V)",
                },
                {
                  value: "compare",
                  label: "对比 \\",
                  icon: <SplitSquareHorizontal className="h-3 w-3" />,
                  title: "在当前画布直接对比原片与已出成片 (\\)",
                },
              ]}
            />

            {isPreviewComparing && (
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

        {/* Center: Connected In-Place Precision Retouch Toolbar + Zoom (Active in Loupe with Deliverable) */}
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

        {/* Secondary Pipeline Relay Actions (inside scrollable zone) */}
        {!showingStagePreviewOverride && pipelineTargetCards.length > 0 && (
          <div className="flex shrink-0 items-center gap-1">
            <DccButton
              variant="secondary"
              size="xs"
              onClick={() =>
                sendToLosslessColor(pipelineTargetCards.map((c) => c.id))
              }
              icon={<Palette className="h-3 w-3 text-[#C89352]" />}
              title="将所选/当前成片送往「4. 无损调色」做本地像素级统色"
            >
              送调色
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
              送超清
              {pipelineTargetCards.length > 1
                ? ` (${pipelineTargetCards.length})`
                : ""}
            </DccButton>

            <DccButton
              variant="secondary"
              size="xs"
              onClick={() => {
                const source =
                  effectiveActiveCard ?? pipelineTargetCards[0] ?? null;
                setSaveThemeContext({
                  card: source,
                  revIndex: source
                    ? canvasViewMode === "loupe"
                      ? getActiveRevIndex(source)
                      : getDeliveryRevIndex(source)
                    : undefined,
                });
              }}
              icon={<Layers className="h-3 w-3" />}
              title="将当前成片的参考图与配方提示词沉淀至门店自建主题库"
            >
              存主题
            </DccButton>

            {effectiveActiveCard && (
              <DccButton
                variant="secondary"
                size="xs"
                onClick={() => void regenerateDeliverable(effectiveActiveCard.id)}
                icon={<RefreshCw className="h-3 w-3 text-[#C89352]" />}
                title="按当前成片的同一套参数重新生成一张，结果追加为新版本，不覆盖旧版"
              >
                再来一张
              </DccButton>
            )}
          </div>
        )}
        </div>

        {/* Pinned Right: Primary Export & Batch Download Actions (never clipped off-screen) */}
        <div className="flex shrink-0 items-center gap-1 border-l border-[#262629] pl-1.5">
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
              {effectiveActiveCard && (
                <DccButton
                  variant="secondary"
                  size="xs"
                  onClick={() =>
                    void handleSingleDownload(
                      effectiveActiveCard,
                      canvasViewMode === "loupe"
                        ? activeRevIdx
                        : deliveryRevIdx
                    )
                  }
                  icon={<Download className="h-3 w-3" />}
                  title={`下载${
                    canvasViewMode === "loupe"
                      ? `当前查看版 v${activeRevIdx + 1}`
                      : `★ 交付版 v${deliveryRevIdx + 1}`
                  } (${settings.outputFormat.toUpperCase()})`}
                >
                  下载
                </DccButton>
              )}

              {activeDeliverableScope === "scratch" && outputDirHandle && (
                <DccButton
                  variant="accent"
                  size="xs"
                  onClick={() =>
                    void promoteScratchToOrder(
                      zipTargetCards.map((c) => c.id)
                    )
                  }
                  icon={<FolderOutput className="h-3 w-3" />}
                  title={`将当前临时快修成片归入「${orderName || outputDirHandle.name}」并存入「特效」`}
                >
                  归入本单并存特效
                </DccButton>
              )}

              {(activeDeliverableScope === "order" && (outputDirHandle || directoryPickerSupported)) && (() => {
                const subdirLabel = formatAutoSaveSubdirLabel(
                  settings.autoSaveSubfolderMode,
                  orderName,
                  activeWorkspace
                );
                const shortFolder = subdirLabel || "当前目录";
                const needsAuth =
                  Boolean(outputDirHandle) &&
                  (outputDirPermission === "prompt" ||
                    outputDirPermission === "denied");
                const targetPath = outputDirHandle
                  ? formatAutoSaveFolderPath(
                      outputDirHandle.name,
                      settings.autoSaveSubfolderMode,
                      orderName,
                      activeWorkspace
                    )
                  : "";
                const countSuffix =
                  selectedDeliverableIds.length > 0
                    ? ` (${zipTargetCards.length})`
                    : "";
                return (
                  <DccButton
                    variant="secondary"
                    size="xs"
                    loading={savingToDir}
                    onClick={() => void handleSaveToLocalDirectory()}
                    icon={
                      <FolderOutput
                        className={`h-3 w-3 ${
                          outputDirHandle && !needsAuth
                            ? "text-[#7DD6A4]"
                            : "text-[#C89352]"
                        }`}
                      />
                    }
                    title={
                      outputDirHandle
                        ? needsAuth
                          ? `授权并写入「${targetPath}」`
                          : `直接写入「${targetPath}」`
                        : `选择原图或输出文件夹，将成片存入里面的「${shortFolder}」`
                    }
                  >
                    {outputDirHandle
                      ? needsAuth
                        ? `授权存「${shortFolder}」${countSuffix}`
                        : `存入「${shortFolder}」${countSuffix}`
                      : `选目录存「${shortFolder}」${countSuffix}`}
                  </DccButton>
                );
              })()}

              {(zipTargetCards.length > 1 || selectedDeliverableIds.length > 0) && (
                <DccButton
                  variant={selectedDeliverableIds.length > 0 ? "accent" : "secondary"}
                  size="xs"
                  loading={exportingZip}
                  onClick={() => void handleExportZip()}
                  icon={<Archive className="h-3 w-3" />}
                  title={
                    selectedDeliverableIds.length > 0
                      ? `打包下载已勾选的 ${zipTargetCards.length} 张成片 (ZIP)`
                      : `一键打包下载全部 ${zipTargetCards.length} 张成片 (ZIP)`
                  }
                >
                  {zipProgress
                    ? `打包 ${zipProgress.done}/${zipProgress.total}`
                    : selectedDeliverableIds.length > 0
                      ? `打包已选 (${zipTargetCards.length})`
                      : `打包下载 (${zipTargetCards.length})`}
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
          if (stageDropDisabled || !isFileDragTransfer(e.dataTransfer)) {
            return;
          }
          e.preventDefault();
          stageDragDepthRef.current += 1;
          setStageDragOver(true);
        }}
        onDragOver={(e) => {
          if (stageDropDisabled || !isFileDragTransfer(e.dataTransfer)) {
            return;
          }
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          if (!stageDragOver) {
            setStageDragOver(true);
          }
          if (splitDropZones) {
            const rect = e.currentTarget.getBoundingClientRect();
            const side = e.clientX - rect.left < rect.width / 2 ? "left" : "right";
            if (side !== splitHoverSide) setSplitHoverSide(side);
          }
        }}
        onDragLeave={(e) => {
          const nextTarget = e.relatedTarget as Node | null;
          if (nextTarget && e.currentTarget.contains(nextTarget)) {
            stageDragDepthRef.current = Math.max(
              0,
              stageDragDepthRef.current - 1
            );
            return;
          }
          clearStageDragOver();
        }}
        onDrop={async (e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const dropSide = e.clientX - rect.left < rect.width / 2 ? "left" : "right";
          clearStageDragOver();
          if (stageDropDisabled || !isFileDragTransfer(e.dataTransfer)) {
            return;
          }
          e.preventDefault();
          const allowDirMount =
            !outputDirHandle && !onDropFilesOverride && !splitDropZones;
          const payload = await extractDroppedPayload(e.dataTransfer, {
            requestDirReadWrite: allowDirMount,
          });
          if (allowDirMount && payload.dirHandle) {
            await openOrderFolder(payload.dirHandle);
            return;
          }
          if (splitDropZones && payload.files.length > 0) {
            await (dropSide === "left"
              ? splitDropZones.left.onDrop(payload.files)
              : splitDropZones.right.onDrop(payload.files));
            return;
          }
          if (onDropFilesOverride) {
            if (payload.files.length > 0 || payload.dirHandle) {
              await onDropFilesOverride(payload.files, payload.dirHandle);
            }
            return;
          }
          if (payload.files.length > 0) {
            if (
              !showingStagePreviewOverride &&
              canvasViewMode === "loupe" &&
              canvasToolMode === "compare" &&
              effectiveActiveCard
            ) {
              await handleUploadCustomCompareBase(payload.files);
            } else {
              await handleImportExternalFiles(payload.files);
            }
          }
        }}
        className="relative flex flex-1 min-h-0 flex-col overflow-hidden"
      >
        {stageDragOver && !stageDropDisabled && (
          splitDropZones ? (
            <div className="pointer-events-none absolute inset-2 z-30 grid grid-cols-2 gap-2">
              <div
                className={`flex flex-col items-center justify-center rounded-[3px] border-2 border-dashed p-4 text-center transition-colors ${
                  splitHoverSide === "left"
                    ? "border-[#C89352] bg-[#1A1612]/90 text-[#F4CE98]"
                    : "border-[#383840] bg-[#131315]/80 text-[#9E9EA6]"
                }`}
              >
                <div className="text-[13px] font-medium">{splitDropZones.left.label}</div>
                <div className="mt-1 text-[11px] opacity-80">{splitDropZones.left.hint}</div>
              </div>
              <div
                className={`flex flex-col items-center justify-center rounded-[3px] border-2 border-dashed p-4 text-center transition-colors ${
                  splitHoverSide === "right"
                    ? "border-[#C89352] bg-[#1A1612]/90 text-[#F4CE98]"
                    : "border-[#383840] bg-[#131315]/80 text-[#9E9EA6]"
                }`}
              >
                <div className="text-[13px] font-medium">{splitDropZones.right.label}</div>
                <div className="mt-1 text-[11px] opacity-80">{splitDropZones.right.hint}</div>
              </div>
            </div>
          ) : (
            <div className="pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded-[2px] border border-dashed border-[#C89352] bg-[#131315]/84 text-[12px] font-medium text-[#F0D0A8]">
              {dropIntentLabel
                ? dropIntentLabel
                : !showingStagePreviewOverride &&
                    canvasViewMode === "loupe" &&
                    canvasToolMode === "compare"
                  ? "松开鼠标：设为当前对比底图"
                  : !outputDirHandle
                    ? "松开鼠标：拖入文件夹绑定客单，或导入散图到临时快修"
                    : "松开鼠标：导入照片至临时快修画布"}
            </div>
          )
        )}

        {/* CASE A-FORCE: Workspace explicitly requires input intake before showing any unrelated deliverables */}
        {forceEmptyIntakeView && customEmptyView && !(canvasViewMode === "grid" && batchJobs.length > 0) ? (
          <div
            style={{ backgroundColor: canvasBgHex }}
            className="flex flex-1 min-h-0 flex-col overflow-hidden"
          >
            {customEmptyView}
          </div>
        ) : canvasViewMode === "grid" && !showingStagePreviewOverride && batchJobs.length > 0 ? (
          <GenerationBatchBoard jobs={batchJobs} />
        ) : showingStagePreviewOverride && stagePreviewOverride ? (
          isPreviewComparing && previewCompareCard && previewCompareRev ? (
            <div
              data-testid="preview-inline-compare"
              className="flex flex-1 min-h-0 flex-col overflow-hidden"
            >
              <CompareCanvasTool
                card={previewCompareCard}
                activeRev={previewCompareRev}
                activeRevIdx={previewCompareRevIdx}
                zoom={zoom}
                canvasBgHex={canvasBgHex}
                resolvedCompareInfo={{
                  url: stagePreviewOverride.url,
                  label: `${
                    stagePreviewOverride.badge ||
                    stagePreviewOverride.tabLabel ||
                    "原片"
                  } · ${stagePreviewOverride.title}`,
                  identicalSingleImport: false,
                  activeMode: "origin-raw",
                  revIndex: -1,
                }}
                directInputLabel={stagePreviewOverride.title}
                originRawUrl={stagePreviewOverride.url}
                rawPool={rawPool}
                onSelectCompareBase={() => {}}
                onClickUploadCustomBase={() => {}}
                onOpenContextMenu={(x, y) => {
                  if (!stagePreviewOverride.rawPhoto) return;
                  setContextMenu({
                    kind: "raw-preview",
                    x,
                    y,
                    raw: stagePreviewOverride.rawPhoto,
                    relatedDeliverableId: previewCompareCard.id,
                    relatedDeliverableCount:
                      stagePreviewOverride.relatedDeliverableCount ??
                      previewRelatedDeliverables.length,
                  });
                }}
                onAlignModeChange={setCompareAlignEditing}
                rightControls={
                  <>
                    {previewRelatedDeliverables.length > 1 && (
                      <div className="inline-flex items-center rounded-[2px] border border-[#262629] bg-[#111113]">
                        <button
                          type="button"
                          onClick={() => stepPreviewDeliverable(-1)}
                          title="上一张关联成片"
                          aria-label="上一张关联成片"
                          className="flex h-[20px] w-[20px] items-center justify-center text-[#9E9EA6] hover:bg-[#222226] hover:text-[#E4E4E8]"
                        >
                          <ChevronLeft className="h-3 w-3" />
                        </button>
                        <span
                          data-testid="preview-compare-counter"
                          className="dcc-mono px-1.5 text-[10px] text-[#B4B4BC]"
                        >
                          {previewCompareIdx + 1}/
                          {previewRelatedDeliverables.length}
                        </span>
                        <button
                          type="button"
                          onClick={() => stepPreviewDeliverable(1)}
                          title="下一张关联成片"
                          aria-label="下一张关联成片"
                          className="flex h-[20px] w-[20px] items-center justify-center text-[#9E9EA6] hover:bg-[#222226] hover:text-[#E4E4E8]"
                        >
                          <ChevronRight className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                    <span
                      title={previewCompareCard.title}
                      className="max-w-[150px] truncate text-[10px] text-[#B4B4BC]"
                    >
                      {previewCompareCard.title}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        openPreviewDeliverableInLoupe(previewCompareCard.id)
                      }
                      className="inline-flex h-[20px] items-center gap-1 rounded-[2px] border border-[#C89352]/50 bg-[#181512]/90 px-2 text-[10px] font-medium text-[#F0D0A8] transition-colors hover:border-[#C89352] hover:bg-[#241E18]"
                    >
                      <span>
                        查看已出成片 (
                        {stagePreviewOverride.relatedDeliverableCount ??
                          previewRelatedDeliverables.length}
                        )
                      </span>
                      <ChevronRight className="h-3 w-3" />
                    </button>
                  </>
                }
              />
            </div>
          ) : (
            <div
              style={{ backgroundColor: canvasBgHex }}
              onContextMenu={(e) => {
                if (!stagePreviewOverride.rawPhoto) return;
                e.preventDefault();
                setContextMenu({
                  kind: "raw-preview",
                  x: e.clientX,
                  y: e.clientY,
                  raw: stagePreviewOverride.rawPhoto,
                  relatedDeliverableId: stagePreviewOverride.relatedDeliverableId,
                  relatedDeliverableCount:
                    stagePreviewOverride.relatedDeliverableCount ?? 0,
                });
              }}
              className="relative flex flex-1 min-h-0 flex-col items-center justify-center overflow-hidden p-4"
            >
              <div className="dcc-mono pointer-events-none absolute left-3 top-3 z-10 inline-flex max-w-[55%] items-center gap-1.5 truncate rounded-[2px] border border-[#C89352]/40 bg-[#111113]/85 px-2 py-0.5 text-[10px] text-[#F0D0A8]">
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
                  <div className="absolute right-3 top-3 z-10 flex items-center gap-1.5">
                    {canComparePreview && (
                      <button
                        type="button"
                        data-testid="preview-open-compare-btn"
                        onClick={() => setCanvasToolMode("compare")}
                        title="在当前画布直接对比原片与已出成片 (\\)"
                        className="inline-flex items-center gap-1 rounded-[2px] border border-[#34343B] bg-[#161619]/92 px-2 py-0.5 text-[11px] font-medium text-[#E4E4E8] shadow-md transition-colors hover:border-[#C89352] hover:text-[#F0D0A8]"
                      >
                        <SplitSquareHorizontal className="h-3 w-3 text-[#C89352]" />
                        <span>对比成片 \</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        openPreviewDeliverableInLoupe(
                          previewCompareCard?.id ??
                            stagePreviewOverride.relatedDeliverableId!
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-[2px] border border-[#C89352]/50 bg-[#181512]/90 px-2 py-0.5 text-[11px] font-medium text-[#F0D0A8] shadow-md transition-colors hover:border-[#C89352] hover:bg-[#241E18]"
                    >
                      <span>
                        查看已出成片 (
                        {stagePreviewOverride.relatedDeliverableCount})
                      </span>
                      <ChevronRight className="h-3 w-3" />
                    </button>
                  </div>
                )}

              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={resolvedPreviewUrl || stagePreviewOverride.url}
                alt={stagePreviewOverride.title}
                draggable={false}
                className={`max-h-full max-w-full object-contain select-none ${
                  isLightCanvas
                    ? "shadow-[0_6px_24px_rgba(0,0,0,0.18)]"
                    : "shadow-[0_8px_32px_rgba(0,0,0,0.48)]"
                }`}
              />
            </div>
          )
        ) : deliverables.length === 0 && rawPool.length > 0 && !disableRawPoolFallback ? (
          /* CASE A1: No Deliverables yet, but Raw Pool has photos -> High-res Darkroom Preview */
          <div
            style={{ backgroundColor: canvasBgHex }}
            onContextMenu={(e) => {
              const firstRaw = rawPool[0];
              if (!firstRaw) return;
              e.preventDefault();
              setContextMenu({
                kind: "raw-preview",
                x: e.clientX,
                y: e.clientY,
                raw: firstRaw,
                relatedDeliverableId: null,
                relatedDeliverableCount: 0,
              });
            }}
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

              <EmptyDropZone
                compact
                onFiles={(files) =>
                  onDropFilesOverride
                    ? void onDropFilesOverride(files)
                    : void handleImportExternalFiles(files)
                }
                title={
                  onDropFilesOverride
                    ? dropIntentLabel || "拖入照片开始处理"
                    : "拖入外部照片进入临时快修画布"
                }
                subtitle="支持 JPG · PNG · WebP 批量拖入"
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
                    : ` · Shift 连选 · ${modLabels.primaryClick}多选 · ${modLabels.selectAll} 全选`}
                </span>
                <button
                  type="button"
                  onClick={handleToggleAllVisible}
                  className="text-[#9E9EA6] hover:text-[#E4E4E8]"
                >
                  {visibleDeliverables.length > 0 &&
                  visibleDeliverables.every((d) => selectedDeliverableIds.includes(d.id))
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
                {selectedDeliverableCards.length > 0 && (
                  <DccButton
                    size="xs"
                    variant="danger"
                    data-testid="deliverable-delete-selected"
                    icon={<Trash2 className="h-3 w-3" />}
                    onClick={handleDeleteSelectedDeliverables}
                  >
                    删除所选 ({selectedDeliverableCards.length})
                  </DccButton>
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
                  const deliveryIdx = getDeliveryRevIndex(card);
                  const rev = getDeliveryRevision(card);
                  const isFocused = effectiveActiveCard?.id === card.id;
                  const isChecked = selectedDeliverableIds.includes(card.id);

                  return (
                    <div
                      key={card.id}
                      data-testid={`deliverable-grid-card-${idx}`}
                      data-checked={isChecked ? "true" : "false"}
                      onClick={(e) => {
                        setActiveDeliverableId(card.id);
                        deliverableMultiSelect.handleItemClick(card.id, e);
                      }}
                      onDoubleClick={() => {
                        setActiveDeliverableId(card.id);
                        setCanvasViewMode("loupe");
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        const isMulti =
                          selectedDeliverableIds.includes(card.id) &&
                          selectedDeliverableIds.length >= 2;
                        if (isMulti) {
                          const idSet = new Set(selectedDeliverableIds);
                          const checkedCards = deliverables.filter((d) =>
                            idSet.has(d.id)
                          );
                          setContextMenu({
                            kind: "deliverable",
                            x: e.clientX,
                            y: e.clientY,
                            source: "grid",
                            cards:
                              checkedCards.length >= 2 ? checkedCards : [card],
                            revIndex: deliveryIdx,
                          });
                        } else {
                          setActiveDeliverableId(card.id);
                          setContextMenu({
                            kind: "deliverable",
                            x: e.clientX,
                            y: e.clientY,
                            source: "grid",
                            cards: [card],
                            revIndex: deliveryIdx,
                          });
                        }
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
                          <ThumbnailImg
                            src={rev.dataUrl}
                            maxSide={420}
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
                          title={`点击勾选（Shift 连选、${modLabels.primaryClick}切换）`}
                          onClick={(e) => {
                            e.stopPropagation();
                            deliverableMultiSelect.handleCheckboxClick(card.id, e);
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
                          ★ v{deliveryIdx + 1} · {rev?.label || "初片"}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        ) : effectiveActiveCard && activeRev ? (
          /* CASE D: Single Darkroom Loupe + Non-Destructive Revision Bar + 4 Retouch Tools */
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

                {(() => {
                  const activeModelLabel = formatModelDisplayName(activeRev.recipe.modelId, managedModels);
                  return activeModelLabel ? (
                    <span
                      className="dcc-mono max-w-[180px] truncate rounded-[2px] border border-[#262629] bg-[#111113] px-1.5 py-[1px] text-[10px] text-[#9E9EA6]"
                      title={`实际使用模型：${activeModelLabel}`}
                    >
                      {activeModelLabel}
                    </span>
                  ) : null;
                })()}
              </div>

              {/* Right: Quick Copy/Palette Revise + Lossless Non-Destructive Revision Stack */}
              <div className="flex shrink-0 items-center gap-1.5">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      setDesignEditState({
                        mode: "copy",
                        card: effectiveActiveCard,
                      })
                    }
                    title="定向替换成品中的主标题、副标题或落款文案，保留人物与版式"
                    className="inline-flex h-[20px] items-center gap-1 rounded-[2px] border border-[#352E23] bg-[#211D17] px-1.5 text-[10px] text-[#E6C792] hover:border-[#C89352] hover:bg-[#2A241B] transition-colors"
                  >
                    <Type className="h-2.5 w-2.5 text-[#C89352]" />
                    <span>改文案</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDesignEditState({
                        mode: "palette",
                        card: effectiveActiveCard,
                      })
                    }
                    title="定向调整背景底色与装饰配色氛围，保留人物与文案"
                    className="inline-flex h-[20px] items-center gap-1 rounded-[2px] border border-[#352E23] bg-[#211D17] px-1.5 text-[10px] text-[#E6C792] hover:border-[#C89352] hover:bg-[#2A241B] transition-colors"
                  >
                    <Palette className="h-2.5 w-2.5 text-[#C89352]" />
                    <span>调配色</span>
                  </button>
                </div>
                <span className="h-3 w-[1px] bg-[#2A2A2E]" />
                <span className="text-[10px] text-[#7E7E86]">版本栈:</span>
                {effectiveActiveCard.revisions.map((rev, idx) => {
                  const isCurrent = idx === activeRevIdx;
                  const isDelivery = idx === deliveryRevIdx;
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
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setContextMenu({
                            kind: "revision-pill",
                            x: e.clientX,
                            y: e.clientY,
                            card: effectiveActiveCard,
                            revIndex: idx,
                          });
                        }}
                        title={`点击查看 v${idx + 1} · ${rev.label}${
                          isDelivery ? "（当前 ★ 交付版）" : ""
                        } · 右键更多操作`}
                        className={`dcc-mono inline-flex h-[20px] items-center gap-1 rounded-[2px] border px-1.5 text-[10px] transition-colors ${
                          isCurrent
                            ? "border-[#C89352] bg-[#26211B] text-[#F0D0A8]"
                            : "border-[#262629] bg-[#111113] text-[#8E8E96] hover:border-[#3A3A40] hover:text-[#E4E4E8]"
                        }`}
                      >
                        {isDelivery && (
                          <span
                            title="当前交付版本 ★"
                            className="text-[#E8A84C] leading-none"
                          >
                            ★
                          </span>
                        )}
                        <span>v{idx + 1}</span>
                        <span>{rev.label}</span>
                      </button>
                    </React.Fragment>
                  );
                })}
                {activeRevIdx !== deliveryRevIdx && (
                  <button
                    type="button"
                    onClick={() =>
                      setDeliveryRevision(effectiveActiveCard.id, activeRevIdx)
                    }
                    title={`将当前查看的 v${activeRevIdx + 1} 设为成片墙与导出的 ★ 交付版本`}
                    className="ml-0.5 inline-flex h-[20px] items-center gap-1 rounded-[2px] border border-[#C89352]/65 bg-[#26211B] px-1.5 text-[10px] font-medium text-[#F0D0A8] hover:border-[#C89352] hover:bg-[#332A20] transition-colors"
                  >
                    <span>设为交付版 ★</span>
                  </button>
                )}
              </div>
            </div>

            {/* Active Tool Body */}
            {canvasToolMode === "face-restore" ? (
              <FaceRestoreCanvasTool
                key={`${effectiveActiveCard.id}-${activeRevIdx}`}
                card={effectiveActiveCard}
                zoom={zoom}
                canvasBgHex={canvasBgHex}
                onExit={() => setCanvasToolMode("view")}
              />
            ) : canvasToolMode === "inpaint" ? (
              <LocalInpaintCanvasTool
                key={`${effectiveActiveCard.id}-${activeRevIdx}`}
                card={effectiveActiveCard}
                zoom={zoom}
                canvasBgHex={canvasBgHex}
                onExit={() => setCanvasToolMode("view")}
              />
            ) : canvasToolMode === "crop" ? (
              <AspectCropCanvasTool
                key={`${effectiveActiveCard.id}-${activeRevIdx}`}
                card={effectiveActiveCard}
                canvasBgHex={canvasBgHex}
                onExit={() => setCanvasToolMode("view")}
              />
            ) : canvasToolMode === "compare" ? (
              /* Tool: Split / Side-by-Side Comparison with Registration & Quick Align */
              <CompareCanvasTool
                card={effectiveActiveCard}
                activeRev={activeRev}
                activeRevIdx={activeRevIdx}
                zoom={zoom}
                canvasBgHex={canvasBgHex}
                resolvedCompareInfo={resolvedCompareInfo}
                directInputLabel={directInputCompareInfo.label}
                originRawUrl={originRawUrlForActiveCard}
                rawPool={rawPool}
                onSelectCompareBase={(sel) =>
                  setCompareSelectionByCard((prev) => ({
                    ...prev,
                    [effectiveActiveCard.id]: sel,
                  }))
                }
                onClickUploadCustomBase={() => compareBaseInputRef.current?.click()}
                onOpenContextMenu={(x, y) =>
                  setContextMenu({
                    kind: "deliverable",
                    x,
                    y,
                    source: "loupe",
                    cards: [effectiveActiveCard],
                    revIndex: activeRevIdx,
                  })
                }
                onAlignModeChange={setCompareAlignEditing}
              />
            ) : (
              /* Standard Loupe View (`view`) */
              <div
                ref={viewScrollRef}
                style={{ backgroundColor: canvasBgHex }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setContextMenu({
                    kind: "deliverable",
                    x: e.clientX,
                    y: e.clientY,
                    source: "loupe",
                    cards: [effectiveActiveCard],
                    revIndex: activeRevIdx,
                  });
                }}
                onPointerDown={(e) => {
                  if (e.button !== 0 || zoom === "fit" || !viewScrollRef.current) return;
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
                    src={resolvedActiveRevUrl || activeRev.dataUrl || activeRev.thumbDataUrl || ""}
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
        <div className="flex h-[74px] shrink-0 items-center gap-1.5 border-t border-[#0B0B0C] bg-[#151517] px-2.5 py-1.5">
          {/* Filmstrip Multi-Select Controls */}
          <div className="flex shrink-0 flex-col items-stretch justify-center gap-1 border-r border-[#242428] pr-2">
            <button
              type="button"
              onClick={handleToggleAllVisible}
              title={`一键全选/取消全选当前成片（支持 Shift 连选、${modLabels.primaryClick}多选、${modLabels.selectAll} 全选）`}
              className={`rounded-[2px] border px-1.5 py-[2px] text-[10px] leading-tight transition-colors ${
                visibleDeliverables.length > 0 &&
                visibleDeliverables.every((d) => selectedDeliverableIds.includes(d.id))
                  ? "border-[#C89352] bg-[#26211B] text-[#F0D0A8]"
                  : "border-[#2A2A30] bg-[#1A1A1E] text-[#B4B4BC] hover:border-[#42424A] hover:text-[#ECECF0]"
              }`}
            >
              {visibleDeliverables.length > 0 &&
              visibleDeliverables.every((d) => selectedDeliverableIds.includes(d.id))
                ? "取消全选"
                : "全选"}
            </button>
            <div className="flex items-center justify-between gap-1 text-[9px] text-[#8E8E96]">
              <span className="dcc-mono">
                {selectedDeliverableIds.length > 0
                  ? `已选 ${selectedDeliverableIds.length}/${visibleDeliverables.length}`
                  : `Shift连选`}
              </span>
              {selectedDeliverableIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedDeliverableIds([])}
                  className="text-[#9E9EA6] hover:text-[#F0D0A8]"
                  title="清空勾选 (Esc)"
                >
                  清空
                </button>
              )}
            </div>
          </div>

          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-0.5">
          {visibleDeliverables.map((card, idx) => {
            const deliveryIdx = getDeliveryRevIndex(card);
            const rev = getDeliveryRevision(card);
            const isSelected = effectiveActiveCard?.id === card.id;
            const isChecked = selectedDeliverableIds.includes(card.id);
            return (
              <div
                key={card.id}
                role="button"
                tabIndex={0}
                data-testid={`deliverable-strip-card-${idx}`}
                data-checked={isChecked ? "true" : "false"}
                onClick={(e) => {
                  setActiveDeliverableId(card.id);
                  deliverableMultiSelect.handleItemClick(card.id, e);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setActiveDeliverableId(card.id);
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  const isMulti =
                    selectedDeliverableIds.includes(card.id) &&
                    selectedDeliverableIds.length >= 2;
                  if (isMulti) {
                    const idSet = new Set(selectedDeliverableIds);
                    const checkedCards = deliverables.filter((d) =>
                      idSet.has(d.id)
                    );
                    setContextMenu({
                      kind: "deliverable",
                      x: e.clientX,
                      y: e.clientY,
                      source: "grid",
                      cards: checkedCards.length >= 2 ? checkedCards : [card],
                      revIndex: deliveryIdx,
                    });
                  } else {
                    setActiveDeliverableId(card.id);
                    setContextMenu({
                      kind: "deliverable",
                      x: e.clientX,
                      y: e.clientY,
                      source: "grid",
                      cards: [card],
                      revIndex: deliveryIdx,
                    });
                  }
                }}
                title={`${card.title} (★ v${deliveryIdx + 1} · ${
                  rev?.label || "初片"
                }) · 点击查看，Shift 连选，${modLabels.primaryClick}多选`}
                className={`group relative flex h-[56px] w-[52px] shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-[2px] border bg-[#111113] transition-colors ${
                  isSelected
                    ? "border-[#C89352] shadow-[0_0_0_1px_rgba(200,147,82,0.45)]"
                    : isChecked
                      ? "border-[#C89352]/80 opacity-100"
                      : "border-[#262629] opacity-85 hover:border-[#3E3E46] hover:opacity-100"
                }`}
              >
                {rev?.dataUrl && (
                  <ThumbnailImg
                    src={rev.dataUrl}
                    maxSide={180}
                    alt={card.title}
                    loading="lazy"
                    draggable={false}
                    className="h-full w-full object-cover select-none"
                  />
                )}
                <button
                  type="button"
                  aria-label={`勾选 ${card.title}`}
                  title={`勾选/取消（Shift 连选、${modLabels.primaryClick}多选）`}
                  onClick={(e) => {
                    e.stopPropagation();
                    deliverableMultiSelect.handleCheckboxClick(card.id, e);
                  }}
                  className={`absolute left-0.5 top-0.5 flex h-[14px] w-[14px] items-center justify-center rounded-[2px] border transition-opacity ${
                    isChecked
                      ? "border-[#C89352] bg-[#C89352] text-[#111113] opacity-100"
                      : "border-[#4A4A52] bg-[#111113]/85 text-transparent opacity-0 group-hover:opacity-100 hover:border-[#C89352]"
                  }`}
                >
                  <Check className="h-2.5 w-2.5" strokeWidth={3} />
                </button>
                <span className="dcc-mono pointer-events-none absolute bottom-0.5 left-0.5 rounded-[1px] bg-[#0E0E10]/85 px-1 text-[9px] leading-[12px] text-[#C8C8D0]">
                  {String(idx + 1).padStart(2, "0")}
                </span>
                {card.revisions.length > 1 && (
                  <span className="dcc-mono pointer-events-none absolute right-0.5 bottom-0.5 rounded-[1px] bg-[#26211B]/95 px-0.5 text-[9px] leading-[12px] text-[#C89352]">
                    ★v{deliveryIdx + 1}
                  </span>
                )}
                {card.starred && (
                  <Flag className="pointer-events-none absolute right-0.5 top-0.5 h-2.5 w-2.5 fill-[#C89352] text-[#C89352]" />
                )}
              </div>
            );
          })}
          </div>
        </div>
      ) : null}

      {/* 4. Context Menu (Canvas / Grid / Raw Preview / Version Pills) */}
      <DccContextMenu
        open={Boolean(contextMenu && contextMenuViewData)}
        x={contextMenu?.x ?? 0}
        y={contextMenu?.y ?? 0}
        header={contextMenuViewData?.header}
        headerSub={contextMenuViewData?.headerSub}
        items={contextMenuViewData?.items ?? []}
        onClose={() => setContextMenu(null)}
      />

      {/* 5. Save As Studio Theme Modal */}
      <SaveAsThemeDialog
        open={Boolean(saveThemeContext)}
        onClose={() => setSaveThemeContext(null)}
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
        sourceCard={saveThemeContext?.card ?? null}
        sourceRevIndex={saveThemeContext?.revIndex}
      />
      {/* 6. Focused Copy / Background Palette Edit Modal */}
      <LayoutDesignEditModal
        open={Boolean(designEditState)}
        mode={designEditState?.mode ?? "copy"}
        card={designEditState?.card ?? null}
        onClose={() => setDesignEditState(null)}
      />
    </div>
  );
}
