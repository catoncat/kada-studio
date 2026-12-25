"use client";

import { JobRetryAction } from "@/components/canvas/JobRetryAction";
import { AutoSaveFolderHint } from "@/components/shell/AutoSaveFolderHint";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import JSZip from "jszip";
import { toast } from "sonner";
import {
  Check,
  Columns2,
  FolderDown,
  FolderInput,
  Grid3X3,
  ImagePlus,
  Images,
  Maximize2,
  Move,
  Plus,
  RefreshCw,
  RotateCcw,
  Scissors,
  Trash2,
  X,
  ZoomIn,
} from "lucide-react";
import {
  DccButton,
  DccCheckbox,
  DeliverablePickerModal,
  EmptyDropZone,
  PanelSection,
  ScrubSlider,
  SegmentedControl,
  type PickedDeliverableItem,
} from "@/components/ui/dcc-primitives";
import { ImageOutputControls, type ImageOutputValue } from "@/components/ui/ImageOutputControls";
import { pickSizeForTier, resolutionTierForSize, sizesForRatio } from "@/lib/image-output";
import {
  useKadaStore,
  type CreateDeliverableInput,
  type GenerationBatchTask,
} from "@/store/kada-store";
import {
  detectImageGrid,
  insertDividerInLargestGap,
  sliceImageByGrid,
  type DividerLine,
  type EngineImageMime,
  type GridDetectionResult,
  type GridSlice,
} from "@/lib/engines";
import {
  convertImageUrlToFormatBlob,
  createKadaId,
  fileToRawPhotoItem,
  formatAutoSaveFolderPath,
  formatAutoSaveSubdirLabel,
  loadToolOutputPrefs,
  readImageDimensions,
  resolveAutoSaveSubdirs,
  saveDataUrlToDirectory,
  saveToolOutputPrefs,
} from "@/lib/idb";
import {
  discardUnusedSaveTarget,
  generateVerifiedZipBlob,
  pickSaveTarget,
  writeBlobToSaveTarget,
} from "@/lib/export-save";
import { resolveImageModelForSpec } from "@/lib/model-routing";
import {
  hasOpenOverlay,
  isEditableEventTarget,
  isSelectAllShortcut,
  useListMultiSelect,
  useModifierLabels,
} from "@/lib/multi-select";
import {
  getDeliveryRevIndex,
  getDeliveryRevision,
  type AssetSourceKind,
  type DeliverableCard,
  type RawPhotoItem,
  type RedrawStrengthTier,
  type TaskScope,
} from "@/types/kada";

type SubToolMode = "upscale" | "crop";
type UpscaleScaleTier = "2x" | "4x";
type UpscaleZoomMode = "fit" | "100" | "200";
type ExportFormatChoice = "png" | "jpg";
type GridLayoutChoice = "auto" | "2x2" | "2x3" | "3x2" | "3x3" | "4x4";
type DoubleClickAxis = "horizontal" | "vertical";

interface UpscaleQueueItem {
  id: string;
  title: string;
  sourceName: string;
  sourceUrl: string;
  width: number;
  height: number;
  sourceKind?: AssetSourceKind;
  targetDeliverableId?: string;
  parentRevId?: string;
  jobId?: string;
  manualCompletedUrl?: string;
  manualCompletedWidth?: number;
  manualCompletedHeight?: number;
}

const GRID_LAYOUT_OPTIONS: {
  id: GridLayoutChoice;
  label: string;
  forced?: [number, number];
}[] = [
  { id: "auto", label: "自动识别" },
  { id: "2x2", label: "2×2", forced: [2, 2] },
  { id: "2x3", label: "2×3", forced: [2, 3] },
  { id: "3x2", label: "3×2", forced: [3, 2] },
  { id: "3x3", label: "3×3", forced: [3, 3] },
  { id: "4x4", label: "4×4", forced: [4, 4] },
];

const UPSCALE_STRENGTH_OPTIONS: {
  value: RedrawStrengthTier;
  label: string;
}[] = [
  { value: "soft", label: "柔和" },
  { value: "standard", label: "标准" },
  { value: "strong", label: "增强" },
];

function clampNorm(val: number): number {
  return Math.max(0.02, Math.min(0.98, val));
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const commaIdx = dataUrl.indexOf(",");
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function deliverableToUpscaleItem(
  card: DeliverableCard,
  explicitRevIndex?: number
): UpscaleQueueItem | null {
  const deliveryIdx =
    typeof explicitRevIndex === "number" &&
    explicitRevIndex >= 0 &&
    explicitRevIndex < card.revisions.length
      ? explicitRevIndex
      : getDeliveryRevIndex(card);
  const rev = card.revisions[deliveryIdx] || card.revisions[0];
  if (!rev || (!rev.dataUrl && !rev.diskSaved && !rev.thumbDataUrl)) return null;

  // Walk backwards from deliveryIdx to find the nearest non-upscale source revision
  let baseRev = rev;
  if (rev.stage === "e1-upscale") {
    for (let i = deliveryIdx - 1; i >= 0; i--) {
      const candidate = card.revisions[i];
      if (
        candidate &&
        (candidate.dataUrl || candidate.diskSaved || candidate.thumbDataUrl) &&
        candidate.stage !== "e1-upscale"
      ) {
        baseRev = candidate;
        break;
      }
    }
    if (
      baseRev === rev &&
      deliveryIdx > 0 &&
      card.revisions[deliveryIdx - 1]?.dataUrl
    ) {
      baseRev = card.revisions[deliveryIdx - 1];
    }
  }

  return {
    id: `deliv:${card.id}`,
    title: card.title,
    sourceName: card.sourceName,
    sourceUrl: baseRev.dataUrl || baseRev.thumbDataUrl || "",
    width: baseRev.width || rev.width || 0,
    height: baseRev.height || rev.height || 0,
    sourceKind: card.scope === "scratch" ? "external" : "order",
    targetDeliverableId: card.id,
    parentRevId: baseRev.revId,
  };
}

export function UpscaleAndCropWorkspace(): React.JSX.Element {
  const {
    accountId,
    orderSessionId,
    orderName,
    settings,
    managedModels,
    deliverables,
    jobs,
    outputDirHandle,
    ensureOrderWritePermission,
    resolveDeliverableRevUrl,
    setActiveWorkspace,
    addRawPhotos,
    addDeliverablesBatch,
    enqueueGenerationBatch,
    resolveOriginFaceUrl,
    pendingUpscaleDeliverableIds,
    clearPendingUpscaleDeliverables,
    pendingGridCropSource,
    clearPendingGridCropSource,
  } = useKadaStore();

  const [assignScratchToOrder, setAssignScratchToOrder] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const [subTool, setSubTool] = useState<SubToolMode>("upscale");
  const [upscalePickerOpen, setUpscalePickerOpen] = useState(false);
  const [cropPickerOpen, setCropPickerOpen] = useState(false);

  /* ======================================================================== */
  /* SUB-TOOL A: 超清重绘 (E1 Generative Upscale)                           */
  /* ======================================================================== */
  const [upscaleItems, setUpscaleItems] = useState<UpscaleQueueItem[]>(() =>
    deliverables
      .map((d) => deliverableToUpscaleItem(d))
      .filter((x): x is UpscaleQueueItem => x !== null)
  );
  const [activeUpscaleId, setActiveUpscaleId] = useState<string | null>(() =>
    deliverables[0] ? `deliv:${deliverables[0].id}` : null
  );

  // Honest discrete parameters only (NO fake sliders!)
  const [outputSpec, setOutputSpecState] = useState<ImageOutputValue>(() =>
    loadToolOutputPrefs<ImageOutputValue>(accountId, "upscale", {
      ratio: "auto",
      resolution: "4K",
    })
  );
  const scaleTier: UpscaleScaleTier =
    (resolutionTierForSize(outputSpec.imageOutputSize) ?? outputSpec.resolution) === "2K"
      ? "2x"
      : "4x";
  const updateOutputSpec = useCallback(
    (next: ImageOutputValue) => {
      setOutputSpecState(next);
      saveToolOutputPrefs(accountId, "upscale", next);
    },
    [accountId]
  );
  const setScaleTier = useCallback(
    (tier: UpscaleScaleTier) => {
      const nextResolution = tier === "4x" ? "4K" : "2K";
      const model = resolveImageModelForSpec({
        requestedModelId: settings.imageModelId,
        resolution: nextResolution,
        ratio: outputSpec.ratio,
        models: managedModels,
      });
      const nextSize =
        outputSpec.ratio !== "auto" && model?.outputSizes?.length
          ? pickSizeForTier(sizesForRatio(model.outputSizes, outputSpec.ratio), nextResolution)
          : undefined;
      updateOutputSpec({
        ratio: outputSpec.ratio,
        imageOutputSize: nextSize,
        resolution: nextResolution,
      });
    },
    [managedModels, outputSpec.ratio, settings.imageModelId, updateOutputSpec]
  );
  const [redrawStrength, setRedrawStrength] =
    useState<RedrawStrengthTier>("standard");
  const [keepFaceFidelity, setKeepFaceFidelity] = useState(true);
  const [enhanceTexture, setEnhanceTexture] = useState(true);
  const [upscaleFormat, setUpscaleFormat] = useState<ExportFormatChoice>(
    settings.outputFormat === "png" ? "png" : "jpg"
  );

  // Viewport inspection state
  const [zoomMode, setZoomMode] = useState<UpscaleZoomMode>("fit");
  const [splitPct, setSplitPct] = useState<number>(50);
  const [panOffset, setPanOffset] = useState<{ x: number; y: number }>({
    x: 0,
    y: 0,
  });
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [isExportingUpscaleZip, setIsExportingUpscaleZip] = useState(false);

  const panStartRef = useRef<{
    clientX: number;
    clientY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const upscaleStageRef = useRef<HTMLDivElement>(null);
  const upscaleFileInputRef = useRef<HTMLInputElement>(null);

  // Auto-consume cross-workspace relay `pendingUpscaleDeliverableIds`
  useEffect(() => {
    if (pendingUpscaleDeliverableIds.length === 0) return;
    const matched = pendingUpscaleDeliverableIds
      .map((id) => deliverables.find((d) => d.id === id))
      .filter((d): d is DeliverableCard => Boolean(d))
      .map((d) => deliverableToUpscaleItem(d))
      .filter((item): item is UpscaleQueueItem => item !== null);

    const timer = window.setTimeout(() => {
      setSubTool("upscale");
      if (matched.length > 0) {
        setUpscaleItems((prev) => {
          const matchedIds = new Set(matched.map((m) => m.id));
          const remaining = prev.filter((p) => !matchedIds.has(p.id));
          return [...matched, ...remaining];
        });
        setActiveUpscaleId(matched[0].id);
        setPanOffset({ x: 0, y: 0 });
        toast.success(`已承接 ${matched.length} 张成片进入超清重绘台`);
      }
      clearPendingUpscaleDeliverables();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [pendingUpscaleDeliverableIds, deliverables, clearPendingUpscaleDeliverables]);

  // Resolve real-time status & upscaled output per queue item
  const resolvedUpscaleItems = useMemo(() => {
    return upscaleItems.map((item) => {
      const linkedCard = item.targetDeliverableId
        ? deliverables.find((d) => d.id === item.targetDeliverableId)
        : undefined;
      const latestRev = linkedCard
        ? (getDeliveryRevision(linkedCard) ?? undefined)
        : undefined;
      const job = item.jobId
        ? jobs.find((j) => j.id === item.jobId)
        : undefined;
      const jobResultCard =
        !linkedCard && job?.deliverableId
          ? deliverables.find((d) => d.id === job.deliverableId)
          : undefined;
      const jobResultRev = jobResultCard?.revisions[0];

      const upscaledUrl =
        item.manualCompletedUrl ||
        jobResultRev?.dataUrl ||
        (latestRev?.stage === "e1-upscale" ? latestRev.dataUrl : undefined);
      const upscaledWidth =
        item.manualCompletedWidth ||
        jobResultRev?.width ||
        (latestRev?.stage === "e1-upscale" ? latestRev.width : undefined);
      const upscaledHeight =
        item.manualCompletedHeight ||
        jobResultRev?.height ||
        (latestRev?.stage === "e1-upscale" ? latestRev.height : undefined);

      const status = job?.status ?? (upscaledUrl ? "completed" : "idle");

      return {
        ...item,
        upscaledUrl,
        upscaledWidth,
        upscaledHeight,
        status,
        error: job?.error,
      };
    });
  }, [upscaleItems, deliverables, jobs]);

  const activeUpscaleItem = useMemo(
    () =>
      resolvedUpscaleItems.find((i) => i.id === activeUpscaleId) ??
      resolvedUpscaleItems[0] ??
      null,
    [resolvedUpscaleItems, activeUpscaleId]
  );

  const handleSelectUpscaleItem = useCallback((id: string) => {
    setActiveUpscaleId(id);
    setPanOffset({ x: 0, y: 0 });
  }, []);

  const handleChangeZoomMode = useCallback((nextMode: UpscaleZoomMode) => {
    setZoomMode(nextMode);
    setPanOffset({ x: 0, y: 0 });
  }, []);

  const handleAddUpscaleFiles = useCallback(async (files: File[]) => {
    if (files.length === 0) return;
    const rawItems = (
      await Promise.all(files.map((f) => fileToRawPhotoItem(f).catch(() => null)))
    ).filter((x): x is RawPhotoItem => x !== null);
    if (rawItems.length === 0) return;

    const added: UpscaleQueueItem[] = rawItems.map((r) => ({
      id: createKadaId("up"),
      title: r.name.replace(/\.[a-zA-Z0-9]+$/, ""),
      sourceName: r.name,
      sourceUrl: r.dataUrl,
      width: r.width,
      height: r.height,
      sourceKind: "external",
    }));

    setUpscaleItems((prev) => [...prev, ...added]);
    setActiveUpscaleId((curr) => curr ?? added[0].id);
    toast.success(`已添加 ${added.length} 张待超清原图`);
  }, []);

  const mergeUpscaleQueueItems = useCallback((mapped: UpscaleQueueItem[]) => {
    setUpscaleItems((prev) => {
      const byId = new Map(prev.map((p) => [p.id, p]));
      for (const m of mapped) {
        const existing = byId.get(m.id);
        if (!existing) {
          byId.set(m.id, m);
        } else {
          const sourceChanged = existing.sourceUrl !== m.sourceUrl;
          byId.set(m.id, {
            ...existing,
            title: m.title,
            sourceName: m.sourceName,
            sourceUrl: m.sourceUrl,
            width: m.width,
            height: m.height,
            targetDeliverableId: m.targetDeliverableId,
            parentRevId: m.parentRevId,
            ...(sourceChanged
              ? {
                  jobId: undefined,
                  manualCompletedUrl: undefined,
                  manualCompletedWidth: undefined,
                  manualCompletedHeight: undefined,
                }
              : {}),
          });
        }
      }
      return Array.from(byId.values());
    });
  }, []);

  const handleSyncDeliverablesToUpscale = useCallback(() => {
    const mapped = deliverables
      .map((d) => deliverableToUpscaleItem(d))
      .filter((x): x is UpscaleQueueItem => x !== null);
    if (mapped.length === 0) {
      toast.info("当前暂无已生成成片");
      return;
    }
    mergeUpscaleQueueItems(mapped);
    setActiveUpscaleId((curr) => curr ?? mapped[0].id);
    toast.success(`已同步 ${mapped.length} 张成片`);
  }, [deliverables, mergeUpscaleQueueItems]);

  const handlePickUpscaleDeliverables = useCallback(
    (picked: PickedDeliverableItem[]) => {
      const mapped = picked
        .map((p) => deliverableToUpscaleItem(p.card, p.revIndex))
        .filter((x): x is UpscaleQueueItem => x !== null);
      if (mapped.length === 0) return;
      mergeUpscaleQueueItems(mapped);
      setActiveUpscaleId(mapped[0].id);
      setPanOffset({ x: 0, y: 0 });
      toast.success(`已加入 ${mapped.length} 张成片至待超清队列`);
    },
    [mergeUpscaleQueueItems]
  );

  const handleRemoveUpscaleItem = useCallback((id: string) => {
    setUpscaleItems((prev) => {
      const next = prev.filter((item) => item.id !== id);
      setActiveUpscaleId((curr) =>
        curr === id ? (next[0]?.id ?? null) : curr
      );
      return next;
    });
  }, []);

  const isAnyUpscaleProcessing = resolvedUpscaleItems.some(
    (i) => i.status === "queued" || i.status === "processing"
  );

  const pendingUpscaleTargets = useMemo(() => {
    const notDone = resolvedUpscaleItems.filter(
      (i) => i.status !== "completed" && i.status !== "processing" && i.status !== "queued"
    );
    return notDone.length > 0 ? notDone : resolvedUpscaleItems;
  }, [resolvedUpscaleItems]);

  const upscaleTaskScope: TaskScope =
    outputDirHandle &&
    (pendingUpscaleTargets.some((i) => i.sourceKind === "order") ||
      assignScratchToOrder)
      ? "order"
      : "scratch";

  const handleRunBatchUpscale = useCallback(async () => {
    if (resolvedUpscaleItems.length === 0) {
      toast.warning("请先导入待超清原图或成片");
      return;
    }

    const targets = pendingUpscaleTargets;
    const selectedSize = outputSpec.ratio !== "auto" ? outputSpec.imageOutputSize : undefined;
    const resolution =
      resolutionTierForSize(selectedSize) ??
      outputSpec.resolution ??
      (scaleTier === "4x" ? "4K" : "2K");
    const scaleLabel = resolution === "4K" ? "4x · 4K" : "2x · 2K";
    const strengthLabel =
      redrawStrength === "soft"
        ? "柔和"
        : redrawStrength === "strong"
          ? "增强"
          : "标准";

    const jobAssignments = targets.map((item) => ({
      item,
      jobId: createKadaId("job-upscale"),
    }));

    setUpscaleItems((prev) =>
      prev.map((entry) => {
        const found = jobAssignments.find((a) => a.item.id === entry.id);
        return found ? { ...entry, jobId: found.jobId } : entry;
      })
    );

    const resolvedSourceUrls = await Promise.all(
      jobAssignments.map(async ({ item }) => {
        if (!item.targetDeliverableId) return item.sourceUrl;
        const card = deliverables.find((d) => d.id === item.targetDeliverableId);
        const rev = card?.revisions.find((r) => r.revId === item.parentRevId);
        if (rev && !rev.dataUrl && rev.diskSaved) {
          const full = await resolveDeliverableRevUrl(rev);
          if (full) return full;
        }
        return item.sourceUrl;
      })
    );

    const tasks: GenerationBatchTask[] = jobAssignments.map(
      ({ item, jobId }, idx) => {
        const sourceUrl = resolvedSourceUrls[idx] || item.sourceUrl;
        return {
          id: jobId,
          title: `${item.title} (${scaleLabel})`,
          sourceName: item.sourceName,
          workspace: "upscale-crop",
          mode: "high-definition-redraw",
          scope: upscaleTaskScope,
          targetDeliverableId: item.targetDeliverableId,
          stage: "e1-upscale",
          revisionLabel: `超清重绘 ${scaleLabel} · ${strengthLabel}`,
          compareBaseUrl: sourceUrl,
          inputDataUrl: sourceUrl,
          parentRevId: item.parentRevId,
          payload: {
            mode: "high-definition-redraw",
            sourceDataUrl: sourceUrl,
            scale: scaleTier,
            redrawStrength,
            keepFaceFidelity,
            enhanceTexture,
            ratio: outputSpec.ratio,
            size: selectedSize,
            resolution,
            modelId: settings.imageModelId,
          },
          recipe: {
            workspace: "upscale-crop",
            mode: "high-definition-redraw",
            modelId: settings.imageModelId,
            ratio: outputSpec.ratio,
            resolution,
          },
        };
      }
    );

    toast.info(`已提交 ${tasks.length} 张超清重绘任务（${scaleLabel}）`);
    const produced = await enqueueGenerationBatch(tasks);
    if (produced.length > 0) {
      setUpscaleItems((prev) =>
        prev.map((entry) => {
          const matchCard = entry.targetDeliverableId
            ? produced.find((c) => c.id === entry.targetDeliverableId)
            : undefined;
          const rev = matchCard?.revisions[matchCard.revisions.length - 1];
          if (rev?.dataUrl && rev.stage === "e1-upscale") {
            return {
              ...entry,
              manualCompletedUrl: rev.dataUrl,
              manualCompletedWidth: rev.width,
              manualCompletedHeight: rev.height,
            };
          }
          return entry;
        })
      );
      toast.success(`超清重绘完成：${produced.length} 张已更新至成片墙`);
    }
  }, [
    resolvedUpscaleItems,
    pendingUpscaleTargets,
    scaleTier,
    redrawStrength,
    keepFaceFidelity,
    enhanceTexture,
    outputSpec,
    settings.imageModelId,
    enqueueGenerationBatch,
    deliverables,
    resolveDeliverableRevUrl,
    upscaleTaskScope,
  ]);

  const completedUpscaleItems = useMemo(
    () => resolvedUpscaleItems.filter((i) => Boolean(i.upscaledUrl)),
    [resolvedUpscaleItems]
  );

  const handleExportUpscaleZip = useCallback(async () => {
    const exportList =
      completedUpscaleItems.length > 0
        ? completedUpscaleItems
        : resolvedUpscaleItems;
    if (exportList.length === 0) {
      toast.warning("暂无可导出的图像");
      return;
    }

    const suggestedFilename = `${orderName || "KADA"}_超清重绘_${exportList.length}P.zip`;
    const target = await pickSaveTarget(suggestedFilename, {
      askLocation: settings.askExportLocation,
    });
    if (target.status === "cancelled") return;

    setIsExportingUpscaleZip(true);
    try {
      const zip = new JSZip();
      const usedNames = new Set<string>();
      for (let i = 0; i < exportList.length; i++) {
        const item = exportList[i];
        const url = item.upscaledUrl || item.sourceUrl;
        const fileBlob = await convertImageUrlToFormatBlob(url, upscaleFormat);
        const fileBytes = new Uint8Array(await fileBlob.arrayBuffer());
        const safeBase =
          item.title.replace(/[\\/:*?"<>|]+/g, "_") || `upscale_${i + 1}`;
        const suffix = item.upscaledUrl ? `_${scaleTier}` : "_原图";
        let fileName = `${safeBase}${suffix}.${upscaleFormat}`;
        if (usedNames.has(fileName)) {
          fileName = `${safeBase}_${i + 1}${suffix}.${upscaleFormat}`;
        }
        usedNames.add(fileName);
        zip.file(fileName, fileBytes, { compression: "STORE" });
      }

      const blob = await generateVerifiedZipBlob(zip);
      await writeBlobToSaveTarget(target, blob);
      toast.success(`已打包下载 ${exportList.length} 张成片 ZIP`);
    } catch (err) {
      await discardUnusedSaveTarget(target);
      toast.error(err instanceof Error ? err.message : "打包导出 ZIP 失败");
    } finally {
      setIsExportingUpscaleZip(false);
    }
  }, [
    completedUpscaleItems,
    resolvedUpscaleItems,
    upscaleFormat,
    scaleTier,
    orderName,
    settings.askExportLocation,
  ]);

  // Split handle & zoom pan handlers
  const updateSplitFromClientX = useCallback((clientX: number) => {
    const stage = upscaleStageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplitPct(Math.max(2, Math.min(98, Math.round(pct * 10) / 10)));
  }, []);

  const handleUpscaleStagePointerDown = (
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    if (!activeUpscaleItem) return;
    if (zoomMode !== "fit" && e.button === 0) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      setIsPanning(true);
      panStartRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        origX: panOffset.x,
        origY: panOffset.y,
      };
      return;
    }
    if (activeUpscaleItem.upscaledUrl) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      setIsDraggingSplit(true);
      updateSplitFromClientX(e.clientX);
    }
  };

  const handleUpscaleStagePointerMove = (
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    if (isDraggingSplit) {
      updateSplitFromClientX(e.clientX);
      return;
    }
    if (isPanning && panStartRef.current) {
      const dx = e.clientX - panStartRef.current.clientX;
      const dy = e.clientY - panStartRef.current.clientY;
      setPanOffset({
        x: panStartRef.current.origX + dx,
        y: panStartRef.current.origY + dy,
      });
    }
  };

  const handleUpscaleStagePointerUp = (
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    if (isDraggingSplit || isPanning) {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      setIsDraggingSplit(false);
      setIsPanning(false);
      panStartRef.current = null;
    }
  };

  const handleDividerHandlePointerDown = (
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDraggingSplit(true);
    updateSplitFromClientX(e.clientX);
  };

  const handleDividerHandlePointerMove = (
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    if (!isDraggingSplit) return;
    e.stopPropagation();
    updateSplitFromClientX(e.clientX);
  };

  const handleDividerHandlePointerUp = (
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    if (!isDraggingSplit) return;
    e.stopPropagation();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setIsDraggingSplit(false);
  };

  /* ======================================================================== */
  /* SUB-TOOL B: 宫格切图 (E3 Grid Detect & Slice)                             */
  /* ======================================================================== */
  const [gridSourceUrl, setGridSourceUrl] = useState<string>("");
  const [gridSourceName, setGridSourceName] = useState<string>("");
  const [gridOriginMeta, setGridOriginMeta] = useState<{
    originDeliverableId?: string;
    originRawId?: string;
    originFaceUrl?: string;
    sourceKind?: AssetSourceKind;
  } | null>(null);
  const [layoutChoice, setLayoutChoice] = useState<GridLayoutChoice>("auto");
  const [sensitivity, setSensitivity] = useState<number>(56);
  const [trimPx, setTrimPx] = useState<number>(1);
  const [trimOuterBorder, setTrimOuterBorder] = useState<boolean>(true);
  const [cropFormat, setCropFormat] = useState<ExportFormatChoice>(
    settings.outputFormat === "png" ? "png" : "jpg"
  );
  const [doubleClickAxis, setDoubleClickAxis] =
    useState<DoubleClickAxis>("horizontal");

  const [detection, setDetection] = useState<GridDetectionResult | null>(null);
  const [slices, setSlices] = useState<GridSlice[]>([]);
  const [slicedSignature, setSlicedSignature] = useState<string>("");
  const [selectedSliceIds, setSelectedSliceIds] = useState<string[]>([]);
  const [selectedDivider, setSelectedDivider] = useState<{
    axis: "h" | "v";
    index: number;
  } | null>(null);

  const [prevSessionId, setPrevSessionId] = useState(orderSessionId);
  if (prevSessionId !== orderSessionId) {
    setPrevSessionId(orderSessionId);
    setAssignScratchToOrder(false);
    setUpscaleItems((prev) =>
      prev.filter((item) => item.sourceKind === "external")
    );
    if (gridOriginMeta?.sourceKind === "order") {
      setGridSourceUrl("");
      setGridSourceName("");
      setDetection(null);
      setSlices([]);
      setSlicedSignature("");
      setSelectedSliceIds([]);
      setSelectedDivider(null);
      setGridOriginMeta(null);
    }
  }
  const [draggingDivider, setDraggingDivider] = useState<{
    axis: "h" | "v";
    index: number;
  } | null>(null);

  const [isDetectingGrid, setIsDetectingGrid] = useState(false);
  const [isSlicingGrid, setIsSlicingGrid] = useState(false);
  const [isCreatingDeliverables, setIsCreatingDeliverables] = useState(false);
  const [isSendingToPool, setIsSendingToPool] = useState(false);
  const [isExportingSlicesZip, setIsExportingSlicesZip] = useState(false);

  const cropOverlayRef = useRef<HTMLDivElement>(null);
  const cropFileInputRef = useRef<HTMLInputElement>(null);
  const detectSeqRef = useRef(0);
  const detectionRef = useRef<GridDetectionResult | null>(null);
  const lastDraggedPosRef = useRef<number | null>(null);

  // Auto-consume cross-workspace relay `pendingGridCropSource`
  useEffect(() => {
    if (!pendingGridCropSource) return;
    const payload = pendingGridCropSource;
    const timer = window.setTimeout(() => {
      setSubTool("crop");
      detectSeqRef.current += 1;
      setDetection(null);
      setSlices([]);
      setSlicedSignature("");
      setSelectedSliceIds([]);
      setSelectedDivider(null);
      setGridSourceUrl(payload.dataUrl);
      setGridSourceName(payload.name);
      setGridOriginMeta({
        originDeliverableId: payload.originDeliverableId,
        originRawId: payload.originRawId,
        originFaceUrl: payload.originFaceUrl,
        sourceKind: "order",
      });
      setLayoutChoice("auto");
      toast.success(`已载入「${payload.name}」进入宫格切图`);
      clearPendingGridCropSource();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [pendingGridCropSource, clearPendingGridCropSource]);

  useEffect(() => {
    detectionRef.current = detection;
  }, [detection]);

  const sliceSignature = useMemo(() => {
    if (!gridSourceUrl || !detection) return "";
    return JSON.stringify({
      url: gridSourceUrl,
      h: detection.hDividers.map((d) => d.pos),
      v: detection.vDividers.map((d) => d.pos),
      trimPx,
      trimOuterBorder,
      cropFormat,
    });
  }, [gridSourceUrl, detection, trimPx, trimOuterBorder, cropFormat]);

  const isSlicesStale =
    !sliceSignature || slicedSignature !== sliceSignature;
  const isSlicingOrStale =
    isDetectingGrid ||
    isSlicingGrid ||
    Boolean(draggingDivider) ||
    isSlicesStale;

  const runGridDetection = useCallback(
    async (
      url: string,
      layout: GridLayoutChoice,
      sensPct: number
    ): Promise<void> => {
      if (!url) return;
      const seq = ++detectSeqRef.current;
      setIsDetectingGrid(true);
      try {
        const option = GRID_LAYOUT_OPTIONS.find((o) => o.id === layout);
        const result = await detectImageGrid(
          url,
          option?.forced,
          sensPct / 100
        );
        if (seq !== detectSeqRef.current) return;
        detectionRef.current = result;
        setDetection(result);
        setTrimPx(result.suggestedTrimPx);
        setTrimOuterBorder(result.hasOuterBorder);
        setSelectedDivider(null);
      } catch (err) {
        if (seq !== detectSeqRef.current) return;
        toast.error(err instanceof Error ? err.message : "宫格分割线检测失败");
      } finally {
        if (seq === detectSeqRef.current) {
          setIsDetectingGrid(false);
        }
      }
    },
    []
  );

  // Re-run detection when source, layoutChoice, or sensitivity changes
  useEffect(() => {
    if (!gridSourceUrl) return;
    const timer = window.setTimeout(() => {
      void runGridDetection(gridSourceUrl, layoutChoice, sensitivity);
    }, 80);
    return () => window.clearTimeout(timer);
  }, [gridSourceUrl, layoutChoice, sensitivity, runGridDetection]);

  // Re-slice whenever detection dividers, trimPx, trimOuterBorder, or cropFormat change
  useEffect(() => {
    if (!gridSourceUrl || !detection || draggingDivider || !sliceSignature) {
      return;
    }
    let cancelled = false;
    const targetSignature = sliceSignature;
    const timer = window.setTimeout(async () => {
      setIsSlicingGrid(true);
      try {
        const mime: EngineImageMime =
          cropFormat === "jpg" ? "image/jpeg" : "image/png";
        const generated = await sliceImageByGrid(
          gridSourceUrl,
          detection,
          trimPx,
          trimOuterBorder,
          mime
        );
        if (cancelled) return;
        setSlices(generated);
        setSlicedSignature(targetSignature);
        setSelectedSliceIds(generated.map((s) => s.id));
      } catch (err) {
        if (!cancelled) {
          toast.error(err instanceof Error ? err.message : "切片生成失败");
        }
      } finally {
        if (!cancelled) setIsSlicingGrid(false);
      }
    }, 90);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    gridSourceUrl,
    detection,
    trimPx,
    trimOuterBorder,
    cropFormat,
    draggingDivider,
    sliceSignature,
  ]);

  const handleLoadGridFile = useCallback(async (file: File) => {
    try {
      const raw = await fileToRawPhotoItem(file);
      detectSeqRef.current += 1;
      setDetection(null);
      setSlices([]);
      setSlicedSignature("");
      setSelectedSliceIds([]);
      setSelectedDivider(null);
      setGridOriginMeta({ sourceKind: "external" });
      setGridSourceUrl(raw.dataUrl);
      setGridSourceName(raw.name);
      setLayoutChoice("auto");
      toast.success(`已载入宫格原图：${raw.name}`);
    } catch {
      toast.error("读取宫格原图失败");
    }
  }, []);

  const handlePickCropDeliverable = useCallback(
    (picked: PickedDeliverableItem[]) => {
      const first = picked[0];
      if (!first) return;
      const { card, revision } = first;
      detectSeqRef.current += 1;
      setDetection(null);
      setSlices([]);
      setSlicedSignature("");
      setSelectedSliceIds([]);
      setSelectedDivider(null);
      setGridSourceUrl(revision.dataUrl);
      setGridSourceName(card.title || card.sourceName);
      setGridOriginMeta({
        originDeliverableId: card.id,
        originRawId: card.originRawId,
        originFaceUrl: resolveOriginFaceUrl(card),
        sourceKind: card.scope === "scratch" ? "external" : "order",
      });
      setLayoutChoice("auto");
      toast.success(`已载入「${card.title || card.sourceName}」进入宫格切图`);
    },
    [resolveOriginFaceUrl]
  );

  const handleChangeCropFormat = useCallback((nextFormat: ExportFormatChoice) => {
    setCropFormat(nextFormat);
    setSlices([]);
    setSlicedSignature("");
    setSelectedSliceIds([]);
    setIsSlicingGrid(true);
  }, []);

  // Dragging interactive divider lines
  const updateDividerFromPointer = useCallback(
    (clientX: number, clientY: number, axis: "h" | "v", index: number) => {
      const box = cropOverlayRef.current?.getBoundingClientRect();
      if (!box || box.width <= 0 || box.height <= 0) return;

      const rawNorm =
        axis === "h"
          ? (clientY - box.top) / box.height
          : (clientX - box.left) / box.width;
      const nextPos = clampNorm(rawNorm);
      lastDraggedPosRef.current = nextPos;

      setDetection((prev) => {
        if (!prev) return prev;
        if (axis === "h") {
          const nextH = prev.hDividers.map((d, i) =>
            i === index ? { ...d, pos: nextPos } : d
          );
          const next = { ...prev, hDividers: nextH };
          detectionRef.current = next;
          return next;
        }
        const nextV = prev.vDividers.map((d, i) =>
          i === index ? { ...d, pos: nextPos } : d
        );
        const next = { ...prev, vDividers: nextV };
        detectionRef.current = next;
        return next;
      });
    },
    []
  );

  const handleDividerPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    axis: "h" | "v",
    index: number
  ) => {
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    lastDraggedPosRef.current = null;
    setSelectedDivider({ axis, index });
    setDraggingDivider({ axis, index });
    updateDividerFromPointer(e.clientX, e.clientY, axis, index);
  };

  const handleDividerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingDivider) return;
    e.stopPropagation();
    updateDividerFromPointer(
      e.clientX,
      e.clientY,
      draggingDivider.axis,
      draggingDivider.index
    );
  };

  const handleDividerPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingDivider) return;
    e.stopPropagation();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const { axis, index } = draggingDivider;
    const finalPos = lastDraggedPosRef.current;
    lastDraggedPosRef.current = null;

    const currentDet = detectionRef.current ?? detection;
    if (currentDet) {
      const targetList =
        axis === "h" ? currentDet.hDividers : currentDet.vDividers;
      const draggedLine = targetList[index];
      const updatedLine = draggedLine
        ? finalPos !== null
          ? { ...draggedLine, pos: finalPos }
          : draggedLine
        : null;
      const nextList = updatedLine
        ? targetList.map((d, i) => (i === index ? updatedLine : d))
        : targetList;
      const sortedAxisList = [...nextList].sort((a, b) => a.pos - b.pos);
      const sortedOtherList =
        axis === "h"
          ? [...currentDet.vDividers].sort((a, b) => a.pos - b.pos)
          : [...currentDet.hDividers].sort((a, b) => a.pos - b.pos);
      const nextDet: GridDetectionResult =
        axis === "h"
          ? {
              ...currentDet,
              rows: sortedAxisList.length + 1,
              cols: sortedOtherList.length + 1,
              hDividers: sortedAxisList,
              vDividers: sortedOtherList,
            }
          : {
              ...currentDet,
              rows: sortedOtherList.length + 1,
              cols: sortedAxisList.length + 1,
              hDividers: sortedOtherList,
              vDividers: sortedAxisList,
            };
      detectionRef.current = nextDet;
      setDetection(nextDet);
      if (updatedLine) {
        const newIndex = sortedAxisList.indexOf(updatedLine);
        if (newIndex >= 0) {
          setSelectedDivider({ axis, index: newIndex });
        }
      }
    }
    setDraggingDivider(null);
  };

  const handleDeleteDivider = useCallback((axis: "h" | "v", index: number) => {
    setDetection((prev) => {
      if (!prev) return prev;
      if (axis === "h") {
        const nextH = prev.hDividers.filter((_, i) => i !== index);
        return { ...prev, rows: nextH.length + 1, hDividers: nextH };
      }
      const nextV = prev.vDividers.filter((_, i) => i !== index);
      return { ...prev, cols: nextV.length + 1, vDividers: nextV };
    });
    setSelectedDivider(null);
  }, []);

  const handleAddDividerAtLargestGap = useCallback((axis: "h" | "v") => {
    setDetection((prev) => {
      if (!prev) return prev;
      if (axis === "h") {
        const nextH = insertDividerInLargestGap(prev.hDividers);
        return { ...prev, rows: nextH.length + 1, hDividers: nextH };
      }
      const nextV = insertDividerInLargestGap(prev.vDividers);
      return { ...prev, cols: nextV.length + 1, vDividers: nextV };
    });
  }, []);

  const handleCanvasDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!detection || !cropOverlayRef.current) return;
    const rect = cropOverlayRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const nx = clampNorm((e.clientX - rect.left) / rect.width);
    const ny = clampNorm((e.clientY - rect.top) / rect.height);
    const axis: "h" | "v" = e.shiftKey
      ? doubleClickAxis === "horizontal"
        ? "v"
        : "h"
      : doubleClickAxis === "horizontal"
        ? "h"
        : "v";

    const newLine: DividerLine = {
      pos: axis === "h" ? ny : nx,
      halfPx: 0,
      confidence: 1,
    };

    setDetection((prev) => {
      if (!prev) return prev;
      if (axis === "h") {
        const nextH = [...prev.hDividers, newLine].sort((a, b) => a.pos - b.pos);
        return { ...prev, rows: nextH.length + 1, hDividers: nextH };
      }
      const nextV = [...prev.vDividers, newLine].sort((a, b) => a.pos - b.pos);
      return { ...prev, cols: nextV.length + 1, vDividers: nextV };
    });
    toast.success(axis === "h" ? "已新增一条横切线" : "已新增一条纵切线");
  };

  // Delete selected divider via Delete/Backspace when in crop mode
  useEffect(() => {
    if (subTool !== "crop" || !selectedDivider) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        !rootRef.current ||
        rootRef.current.offsetParent === null ||
        document.querySelector('[role="dialog"], [data-kada-overlay="true"], [data-shipbox-root="true"][data-sheet-open]')
      ) {
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        handleDeleteDivider(selectedDivider.axis, selectedDivider.index);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [subTool, selectedDivider, handleDeleteDivider]);

  const modLabels = useModifierLabels();
  const sliceIds = useMemo(() => slices.map((s) => s.id), [slices]);
  const sliceMultiSelect = useListMultiSelect({
    orderedIds: sliceIds,
    selectedIds: selectedSliceIds,
    onChange: setSelectedSliceIds,
    plainClickBehavior: "toggle",
  });

  useEffect(() => {
    if (subTool !== "crop" || sliceIds.length === 0) return;
    const onSelectAllKeyDown = (e: KeyboardEvent) => {
      if (
        !rootRef.current ||
        rootRef.current.offsetParent === null ||
        hasOpenOverlay() ||
        isEditableEventTarget(e.target)
      ) {
        return;
      }
      if (isSelectAllShortcut(e)) {
        e.preventDefault();
        sliceMultiSelect.selectAll();
      }
    };
    window.addEventListener("keydown", onSelectAllKeyDown);
    return () => window.removeEventListener("keydown", onSelectAllKeyDown);
  }, [subTool, sliceIds.length, sliceMultiSelect]);

  const selectedSlices = useMemo(() => {
    const idSet = new Set(selectedSliceIds);
    return slices.filter((s) => idSet.has(s.id));
  }, [slices, selectedSliceIds]);

  const handleCreateSlicesAsDeliverables = useCallback(async () => {
    if (isSlicingOrStale || selectedSlices.length === 0) {
      if (selectedSlices.length === 0) toast.warning("请至少勾选 1 张切片");
      return;
    }
    setIsCreatingDeliverables(true);
    try {
      const baseName =
        gridSourceName.replace(/\.[a-zA-Z0-9]+$/, "") || "宫格切片";
      const inputs: CreateDeliverableInput[] = await Promise.all(
        selectedSlices.map(async (s, idx) => {
          const dims =
            s.width > 0 && s.height > 0
              ? { width: s.width, height: s.height }
              : await readImageDimensions(s.dataUrl);
          return {
            title: `${baseName}_切片${idx + 1}_R${s.row}C${s.col}`,
            sourceName: `${baseName}_R${s.row}C${s.col}.${cropFormat}`,
            sourceWorkspace: "upscale-crop",
            dataUrl: s.dataUrl,
            width: dims.width,
            height: dims.height,
            stage: "e3-crop",
            label: `宫格切图 R${s.row}C${s.col}`,
            originRawId: gridOriginMeta?.originRawId,
            originFaceUrl: gridOriginMeta?.originFaceUrl,
            compareBaseUrl: gridSourceUrl,
            inputDataUrl: gridSourceUrl,
            recipe: {
              workspace: "upscale-crop",
              mode: "grid-crop",
              ratio: "auto",
            },
          };
        })
      );
      const created = addDeliverablesBatch(inputs);
      if (created.length > 0) {
        toast.success(`已将 ${created.length} 张宫格单图收入成片墙`, {
          action: {
            label: "去成片墙精修",
            onClick: () => setActiveWorkspace("theme"),
          },
        });
      }
    } catch {
      toast.error("新建独立成片失败");
    } finally {
      setIsCreatingDeliverables(false);
    }
  }, [
    isSlicingOrStale,
    selectedSlices,
    gridSourceName,
    cropFormat,
    gridOriginMeta,
    gridSourceUrl,
    addDeliverablesBatch,
    setActiveWorkspace,
  ]);

  const handleSendSlicesToRawPool = useCallback(async () => {
    if (isSlicingOrStale || selectedSlices.length === 0) {
      if (selectedSlices.length === 0) toast.warning("请至少勾选 1 张切片");
      return;
    }
    setIsSendingToPool(true);
    try {
      const baseName =
        gridSourceName.replace(/\.[a-zA-Z0-9]+$/, "") || "宫格切片";
      const items: RawPhotoItem[] = await Promise.all(
        selectedSlices.map(async (s) => {
          const dims =
            s.width > 0 && s.height > 0
              ? { width: s.width, height: s.height }
              : await readImageDimensions(s.dataUrl);
          return {
            id: createKadaId("raw"),
            name: `${baseName}_R${s.row}C${s.col}.${cropFormat}`,
            dataUrl: s.dataUrl,
            width: dims.width,
            height: dims.height,
            createdAt: Date.now(),
          };
        })
      );
      await addRawPhotos(items);
      toast.success(`已将 ${items.length} 张切片转入客片池`);
    } catch {
      toast.error("转入客片池失败");
    } finally {
      setIsSendingToPool(false);
    }
  }, [
    isSlicingOrStale,
    selectedSlices,
    gridSourceName,
    cropFormat,
    addRawPhotos,
  ]);

  const cropTaskScope: TaskScope =
    outputDirHandle &&
    (gridOriginMeta?.sourceKind === "order" || assignScratchToOrder)
      ? "order"
      : "scratch";

  const handleExportSlicesZip = useCallback(async () => {
    if (isSlicingOrStale || selectedSlices.length === 0) {
      if (selectedSlices.length === 0) toast.warning("请至少勾选 1 张切片");
      return;
    }

    const baseName =
      gridSourceName
        .replace(/\.[a-zA-Z0-9]+$/, "")
        .replace(/[\\/:*?"<>|]+/g, "_") || "grid";
    const suggestedZipName = `${baseName}_宫格切片_${selectedSlices.length}张.zip`;

    let writeToDir = Boolean(outputDirHandle) && cropTaskScope === "order";
    let zipSaveTarget: Awaited<ReturnType<typeof pickSaveTarget>> | null = null;
    if (writeToDir && outputDirHandle) {
      const granted = await ensureOrderWritePermission();
      if (!granted) {
        toast.warning("文件夹写入未授权，改为打包下载 ZIP");
        writeToDir = false;
      }
    } else {
      zipSaveTarget = await pickSaveTarget(suggestedZipName, {
        askLocation: settings.askExportLocation,
      });
      if (zipSaveTarget.status === "cancelled") return;
    }

    setIsExportingSlicesZip(true);
    try {
      if (writeToDir && outputDirHandle) {
        const subdirs = resolveAutoSaveSubdirs(
          settings.autoSaveSubfolderMode,
          orderName,
          "upscale-crop"
        );
        let savedCount = 0;
        let lastFolder = formatAutoSaveFolderPath(
          outputDirHandle.name,
          settings.autoSaveSubfolderMode,
          orderName,
          "upscale-crop"
        );
        for (let i = 0; i < selectedSlices.length; i++) {
          const s = selectedSlices[i];
          const res = await saveDataUrlToDirectory(
            outputDirHandle,
            s.dataUrl,
            `${baseName}_R${s.row}_C${s.col}`,
            cropFormat,
            {
              subdirs,
              avoidOverwrite: true,
              requestPermissionIfNeeded: false,
            }
          );
          if (res.ok) {
            savedCount += 1;
            if (res.relativePath) {
              lastFolder = res.relativePath.split("/").slice(0, -1).join("/");
            }
          }
        }
        if (savedCount > 0) {
          toast.success(`已将 ${savedCount} 张宫格切片存入「${lastFolder}」`);
          return;
        }
        toast.warning("文件夹写入未成功，改为打包下载 ZIP");
      }

      const zip = new JSZip();
      for (const s of selectedSlices) {
        zip.file(
          `${baseName}_R${s.row}_C${s.col}.${cropFormat}`,
          dataUrlToUint8Array(s.dataUrl)
        );
      }
      const blob = await generateVerifiedZipBlob(zip);
      await writeBlobToSaveTarget(
        zipSaveTarget ?? { status: "download", filename: suggestedZipName },
        blob
      );
      toast.success(`已打包下载 ${selectedSlices.length} 张宫格切片`);
    } catch {
      await discardUnusedSaveTarget(zipSaveTarget);
      toast.error("导出宫格切片失败");
    } finally {
      setIsExportingSlicesZip(false);
    }
  }, [
    isSlicingOrStale,
    selectedSlices,
    gridSourceName,
    cropFormat,
    outputDirHandle,
    cropTaskScope,
    ensureOrderWritePermission,
    settings.autoSaveSubfolderMode,
    settings.askExportLocation,
    orderName,
  ]);

  // Sorted divider index lookup for UI labels
  const sortedHPositions = useMemo(
    () =>
      detection
        ? [...detection.hDividers].sort((a, b) => a.pos - b.pos)
        : [],
    [detection]
  );
  const sortedVPositions = useMemo(
    () =>
      detection
        ? [...detection.vDividers].sort((a, b) => a.pos - b.pos)
        : [],
    [detection]
  );

  // Outer trim overlay percentages (for preview shading)
  const outerInsetPct = useMemo(() => {
    if (!detection) return { top: 0, bottom: 0, left: 0, right: 0 };
    const W = Math.max(1, detection.imageWidth);
    const H = Math.max(1, detection.imageHeight);
    if (!trimOuterBorder) {
      return { top: 0, bottom: 0, left: 0, right: 0 };
    }
    return {
      top: ((detection.outerInsets.top + trimPx) / H) * 100,
      bottom: ((detection.outerInsets.bottom + trimPx) / H) * 100,
      left: ((detection.outerInsets.left + trimPx) / W) * 100,
      right: ((detection.outerInsets.right + trimPx) / W) * 100,
    };
  }, [detection, trimOuterBorder, trimPx]);

  /* ======================================================================== */
  /* RENDER                                                                   */
  /* ======================================================================== */
  return (
    <div
      ref={rootRef}
      className="flex h-full w-full flex-col overflow-hidden bg-[#131315] text-[#E4E4E8]"
    >
      {/* Top Flush Sub-tool Switcher Bar */}
      <header className="flex h-[34px] shrink-0 items-center justify-between border-b border-[#0B0B0C] bg-[#18181A] px-3 gap-3">
        <div className="flex items-center gap-3">
          <SegmentedControl<SubToolMode>
            size="sm"
            value={subTool}
            onChange={setSubTool}
            options={[
              {
                value: "upscale",
                label: "超清重绘 (2x / 4K)",
                icon: <ZoomIn className="h-3 w-3" />,
                count:
                  resolvedUpscaleItems.length > 0
                    ? resolvedUpscaleItems.length
                    : undefined,
              },
              {
                value: "crop",
                label: "宫格切图",
                icon: <Scissors className="h-3 w-3" />,
                count: slices.length > 0 ? slices.length : undefined,
              },
            ]}
          />

          <span className="hidden md:inline text-[11px] text-[#7E7E86]">
            {subTool === "upscale"
              ? "E1 生成式超清纹理重建 · 仅提供诚实离散档位"
              : "E3 本地几何边缘检测与互动式切线切片"}
          </span>
        </div>

        {subTool === "upscale" ? (
          <div className="flex items-center gap-2">
            <SegmentedControl<UpscaleZoomMode>
              size="xs"
              value={zoomMode}
              onChange={handleChangeZoomMode}
              options={[
                { value: "fit", label: "适应" },
                { value: "100", label: "100%" },
                { value: "200", label: "200%" },
              ]}
            />
            {zoomMode !== "fit" && (panOffset.x !== 0 || panOffset.y !== 0) && (
              <DccButton
                size="xs"
                variant="ghost"
                icon={<RotateCcw className="h-3 w-3" />}
                onClick={() => setPanOffset({ x: 0, y: 0 })}
              >
                复位视角
              </DccButton>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-1.5">
            {detection && (
              <>
                <DccButton
                  size="xs"
                  variant="secondary"
                  icon={<Plus className="h-3 w-3" />}
                  onClick={() => handleAddDividerAtLargestGap("h")}
                >
                  + 横线
                </DccButton>
                <DccButton
                  size="xs"
                  variant="secondary"
                  icon={<Plus className="h-3 w-3" />}
                  onClick={() => handleAddDividerAtLargestGap("v")}
                >
                  + 纵线
                </DccButton>
                <SegmentedControl<DoubleClickAxis>
                  size="xs"
                  value={doubleClickAxis}
                  onChange={setDoubleClickAxis}
                  options={[
                    { value: "horizontal", label: "双击加横线" },
                    { value: "vertical", label: "双击加纵线" },
                  ]}
                />
                {selectedDivider && (
                  <DccButton
                    size="xs"
                    variant="danger"
                    icon={<Trash2 className="h-3 w-3" />}
                    onClick={() =>
                      handleDeleteDivider(
                        selectedDivider.axis,
                        selectedDivider.index
                      )
                    }
                  >
                    删切线
                  </DccButton>
                )}
              </>
            )}
          </div>
        )}
      </header>

      {/* Main 3-Column Body */}
      {subTool === "upscale" ? (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* UPSCALE LEFT COLUMN (268px) */}
          <aside className="flex w-[268px] shrink-0 flex-col overflow-hidden border-r border-[#0B0B0C] bg-[#1B1B1D]">
            <div className="flex-1 overflow-y-auto">
              <PanelSection
                title="待超清队列"
                badge={resolvedUpscaleItems.length}
                rightAction={
                  <div className="flex items-center gap-1.5">
                    {deliverables.length > 0 && (
                      <button
                        type="button"
                        onClick={handleSyncDeliverablesToUpscale}
                        className="text-[10px] text-[#C89352] hover:text-[#D4A162]"
                        title="同步全部成片到队列"
                      >
                        同步全部({deliverables.length})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => upscaleFileInputRef.current?.click()}
                      className="text-[10px] text-[#9E9EA6] hover:text-[#E4E4E8]"
                    >
                      +本地图
                    </button>
                  </div>
                }
              >
                <input
                  ref={upscaleFileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="sr-only"
                  onChange={(e) => {
                    const files = Array.from(e.target.files ?? []);
                    if (files.length > 0) void handleAddUpscaleFiles(files);
                    e.target.value = "";
                  }}
                />

                <EmptyDropZone
                  compact
                  title="拖入待超清原图"
                  subtitle="支持批量多选或直接接力成片"
                  icon={<ImagePlus className="h-3.5 w-3.5" />}
                  onFiles={handleAddUpscaleFiles}
                />

                <div className="space-y-1.5">
                  <DccButton
                    size="xs"
                    variant="secondary"
                    disabled={deliverables.length === 0}
                    icon={<Images className="h-3 w-3 text-[#C89352]" />}
                    className="w-full"
                    onClick={() => setUpscalePickerOpen(true)}
                  >
                    从成片中选择{deliverables.length > 0 ? ` (${deliverables.length})` : ""}
                  </DccButton>
                </div>

                {resolvedUpscaleItems.length > 0 && (
                  <div className="space-y-1 pt-1">
                    {resolvedUpscaleItems.map((item) => {
                      const isActive = item.id === activeUpscaleItem?.id;
                      const statusLabel =
                        item.status === "completed"
                          ? "已完成"
                          : item.status === "processing"
                            ? "重绘中"
                            : item.status === "queued"
                              ? "排队中"
                              : item.status === "failed"
                                ? "失败"
                                : "待重绘";
                      const statusClass =
                        item.status === "completed"
                          ? "text-[#78C291] bg-[#1D3224] border-[#2C5238]"
                          : item.status === "processing" ||
                              item.status === "queued"
                            ? "text-[#C89352] bg-[#2C2418] border-[#524024]"
                            : item.status === "failed"
                              ? "text-[#F0A0A4] bg-[#361D1F] border-[#613034]"
                              : "text-[#8E8E96] bg-[#18181A] border-[#262629]";

                      return (
                        <div
                          key={item.id}
                          role="button"
                          tabIndex={0}
                          onClick={() => handleSelectUpscaleItem(item.id)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              handleSelectUpscaleItem(item.id);
                            }
                          }}
                          className={`group flex items-center gap-2 rounded-[2px] border p-1.5 transition-colors cursor-pointer ${
                            isActive
                              ? "border-[#C89352] bg-[#242428]"
                              : "border-[#262629] bg-[#151517] hover:border-[#36363B] hover:bg-[#1E1E22]"
                          }`}
                        >
                          <div className="h-10 w-10 shrink-0 overflow-hidden rounded-[2px] border border-[#262629] bg-[#111113]">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={item.upscaledUrl || item.sourceUrl}
                              alt={item.title}
                              className="h-full w-full object-cover"
                            />
                          </div>
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center justify-between gap-1">
                              <span className="truncate text-[11px] font-medium text-[#E4E4E8]">
                                {item.title}
                              </span>
                              <span
                                className={`shrink-0 rounded-[2px] border px-1 py-[1px] text-[9px] leading-none ${statusClass}`}
                              >
                                {statusLabel}
                              </span>
                            </div>
                            <div className="dcc-mono truncate text-[10px] text-[#7E7E86]">
                              {item.width > 0
                                ? `${item.width}×${item.height}`
                                : "未知尺寸"}
                              {item.upscaledWidth && item.upscaledHeight
                                ? ` → ${item.upscaledWidth}×${item.upscaledHeight}`
                                : ""}
                            </div>
                            {item.status === "failed" && item.jobId && (
                              <div className="mt-1" onClick={(event) => event.stopPropagation()}><JobRetryAction jobId={item.jobId} /></div>
                            )}
                            {item.targetDeliverableId && (
                              <div className="text-[9px] text-[#C89352]">
                                关联成片 · 自动追加新版本
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            title="移除此项"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemoveUpscaleItem(item.id);
                            }}
                            className="opacity-0 group-hover:opacity-100 rounded-[2px] p-1 text-[#7E7E86] hover:bg-[#361D1F] hover:text-[#F0A0A4] transition-all"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </PanelSection>
            </div>
          </aside>

          {/* UPSCALE CENTER VIEWPORT */}
          <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-[#131315]">
            {!activeUpscaleItem ? (
              <div className="flex h-full w-full items-center justify-center p-6">
                <div className="w-full max-w-[440px] space-y-3">
                  <EmptyDropZone
                    title="拖入需要 2x / 4K 超清重绘的照片"
                    subtitle="支持 100% / 200% 毛孔与织物细节放大拉线对比"
                    hint="或从成片墙右键 / 点击「送超清重绘」自动接力"
                    onFiles={handleAddUpscaleFiles}
                  />
                  {deliverables.length > 0 && (
                    <div className="flex justify-center">
                      <DccButton
                        size="md"
                        variant="secondary"
                        icon={<Images className="h-3.5 w-3.5 text-[#C89352]" />}
                        onClick={() => setUpscalePickerOpen(true)}
                      >
                        从成片中选择 ({deliverables.length})
                      </DccButton>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="relative flex h-full w-full flex-col overflow-hidden">
                {/* Info Strip */}
                <div className="flex h-[26px] shrink-0 items-center justify-between border-b border-[#222226] bg-[#151517] px-3 text-[11px]">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="truncate font-medium text-[#DCDCE0]">
                      {activeUpscaleItem.title}
                    </span>
                    <span className="dcc-mono text-[10px] text-[#7E7E86]">
                      原图 {activeUpscaleItem.width}×{activeUpscaleItem.height}
                      {activeUpscaleItem.upscaledWidth &&
                      activeUpscaleItem.upscaledHeight
                        ? ` → 超清 ${activeUpscaleItem.upscaledWidth}×${activeUpscaleItem.upscaledHeight}`
                        : ""}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 text-[10px] text-[#8E8E96]">
                    {zoomMode !== "fit" && (
                      <span className="inline-flex items-center gap-1 text-[#C89352]">
                        <Move className="h-3 w-3" />
                        拖拽画面平移检视毛孔织物 ({zoomMode}%)
                      </span>
                    )}
                    {activeUpscaleItem.upscaledUrl && (
                      <span className="dcc-mono">
                        拉线 {Math.round(splitPct)}%
                      </span>
                    )}
                  </div>
                </div>

                {/* High-Magnification Split Comparison Stage */}
                <div
                  ref={upscaleStageRef}
                  onPointerDown={handleUpscaleStagePointerDown}
                  onPointerMove={handleUpscaleStagePointerMove}
                  onPointerUp={handleUpscaleStagePointerUp}
                  onPointerCancel={handleUpscaleStagePointerUp}
                  className={`relative flex-1 overflow-hidden select-none touch-none ${
                    zoomMode !== "fit"
                      ? isPanning
                        ? "cursor-grabbing"
                        : "cursor-grab"
                      : activeUpscaleItem.upscaledUrl
                        ? "cursor-ew-resize"
                        : "cursor-default"
                  }`}
                >
                  {/* Layer 1: Original (Before) */}
                  <div className="absolute inset-0 flex items-center justify-center p-4">
                    <div
                      className="flex items-center justify-center"
                      style={{
                        transform: `translate(${panOffset.x}px, ${panOffset.y}px)`,
                      }}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={activeUpscaleItem.sourceUrl}
                        alt={`${activeUpscaleItem.title} 原图`}
                        className="pointer-events-none select-none shadow-2xl"
                        style={
                          zoomMode === "fit"
                            ? {
                                maxWidth: "100%",
                                maxHeight: "calc(100vh - 140px)",
                                objectFit: "contain",
                              }
                            : {
                                width: `${
                                  (activeUpscaleItem.width || 900) *
                                  (zoomMode === "200" ? 2 : 1)
                                }px`,
                                height: `${
                                  (activeUpscaleItem.height || 1200) *
                                  (zoomMode === "200" ? 2 : 1)
                                }px`,
                                maxWidth: "none",
                                maxHeight: "none",
                              }
                        }
                      />
                    </div>
                  </div>

                  {/* Layer 2: Upscaled (After, clipped along splitPct) */}
                  {activeUpscaleItem.upscaledUrl && (
                    <div
                      className="pointer-events-none absolute inset-0 flex items-center justify-center p-4"
                      style={{ clipPath: `inset(0 0 0 ${splitPct}%)` }}
                    >
                      <div
                        className="flex items-center justify-center"
                        style={{
                          transform: `translate(${panOffset.x}px, ${panOffset.y}px)`,
                        }}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={activeUpscaleItem.upscaledUrl}
                          alt={`${activeUpscaleItem.title} 超清重绘`}
                          className="pointer-events-none select-none shadow-2xl"
                          style={
                            zoomMode === "fit"
                              ? {
                                  maxWidth: "100%",
                                  maxHeight: "calc(100vh - 140px)",
                                  objectFit: "contain",
                                }
                              : {
                                  width: `${
                                    (activeUpscaleItem.width || 900) *
                                    (zoomMode === "200" ? 2 : 1)
                                  }px`,
                                  height: `${
                                    (activeUpscaleItem.height || 1200) *
                                    (zoomMode === "200" ? 2 : 1)
                                  }px`,
                                  maxWidth: "none",
                                  maxHeight: "none",
                                }
                          }
                        />
                      </div>
                    </div>
                  )}

                  {/* Corner Badges */}
                  <div className="pointer-events-none absolute top-3 left-3 rounded-[2px] border border-[#262629] bg-[#111113]/90 px-2 py-0.5 text-[10px] text-[#DCDCE0]">
                    原图 ({zoomMode === "fit" ? "适应" : `${zoomMode}%`})
                  </div>

                  <div className="pointer-events-none absolute top-3 right-3 rounded-[2px] border border-[#262629] bg-[#111113]/90 px-2 py-0.5 text-[10px] text-[#C89352]">
                    {activeUpscaleItem.upscaledUrl
                      ? `超清重绘 (${scaleTier === "4x" ? "4K" : "2K"})`
                      : activeUpscaleItem.status === "processing"
                        ? "AI 重绘中…"
                        : activeUpscaleItem.error
                          ? `失败：${activeUpscaleItem.error}`
                          : "待执行超清重绘"}
                  </div>

                  {/* Interactive Vertical Split Divider */}
                  {activeUpscaleItem.upscaledUrl && (
                    <div
                      onPointerDown={handleDividerHandlePointerDown}
                      onPointerMove={handleDividerHandlePointerMove}
                      onPointerUp={handleDividerHandlePointerUp}
                      onPointerCancel={handleDividerHandlePointerUp}
                      className="absolute inset-y-0 z-20 w-[14px] -translate-x-1/2 cursor-ew-resize flex items-center justify-center"
                      style={{ left: `${splitPct}%` }}
                    >
                      <div className="h-full w-[1px] bg-[#E4E4E8]/90 shadow-[0_0_8px_rgba(0,0,0,0.85)]" />
                      <div className="absolute top-1/2 -translate-y-1/2 flex h-7 w-5 items-center justify-center rounded-[2px] border border-[#C89352] bg-[#18181A]/95 text-[#C89352] shadow-md">
                        <Columns2 className="h-3 w-3" />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </main>

          {/* UPSCALE RIGHT INSPECTOR (276px) — Honest Discrete Tiers Only */}
          <aside className="flex w-[276px] shrink-0 flex-col overflow-hidden border-l border-[#0B0B0C] bg-[#1B1B1D]">
            <div className="flex-1 overflow-y-auto">
              <PanelSection title="超清倍率与重建档位" badge="E1 离散档位">
                <div className="space-y-1.5">
                  <span className="block text-[11px] text-[#B4B4BC]">
                    目标倍率
                  </span>
                  <SegmentedControl<UpscaleScaleTier>
                    fullWidth
                    size="sm"
                    value={scaleTier}
                    onChange={setScaleTier}
                    options={[
                      { value: "2x", label: "2x · 2K" },
                      { value: "4x", label: "4x · 4K" },
                    ]}
                  />
                </div>

                <div className="pt-1">
                  <ImageOutputControls value={outputSpec} onChange={updateOutputSpec} />
                </div>

                <div className="space-y-1.5 pt-1">
                  <span className="block text-[11px] text-[#B4B4BC]">
                    细节重建强度
                  </span>
                  <SegmentedControl<RedrawStrengthTier>
                    fullWidth
                    size="sm"
                    value={redrawStrength}
                    onChange={setRedrawStrength}
                    options={UPSCALE_STRENGTH_OPTIONS}
                  />
                  <p className="text-[10px] leading-[14px] text-[#7E7E86]">
                    {redrawStrength === "soft"
                      ? "轻度消除噪点与压缩块，最大程度保留原图过渡。"
                      : redrawStrength === "strong"
                        ? "高密度重构皮肤毛孔、发丝边缘与高定织物纹理。"
                        : "均衡修复模糊与低清伪影，自然恢复人像肌理。"}
                  </p>
                </div>

                <div className="space-y-2 pt-1">
                  <DccCheckbox
                    checked={keepFaceFidelity}
                    onChange={setKeepFaceFidelity}
                    label="严格保持五官骨相"
                    description="锁定面部比例与神态不发生整容式漂移"
                  />
                  <DccCheckbox
                    checked={enhanceTexture}
                    onChange={setEnhanceTexture}
                    label="强化皮肤与服装肌理"
                    description="还原真实毛孔、睫毛与面料纤维质感"
                  />
                </div>
              </PanelSection>

              <PanelSection title="导出格式">
                <div className="space-y-1.5">
                  <SegmentedControl<ExportFormatChoice>
                    fullWidth
                    size="sm"
                    value={upscaleFormat}
                    onChange={setUpscaleFormat}
                    options={[
                      { value: "jpg", label: "JPG 高清" },
                      { value: "png", label: "PNG 无损" },
                    ]}
                  />
                </div>
              </PanelSection>
            </div>

            <div className="shrink-0 space-y-2 border-t border-[#0B0B0C] bg-[#151517] p-2.5">
              <AutoSaveFolderHint
                workspace="upscale-crop"
                taskScope={upscaleTaskScope}
                hasInput={pendingUpscaleTargets.length > 0}
                assignToOrder={assignScratchToOrder}
                onToggleAssignToOrder={
                  outputDirHandle &&
                  !pendingUpscaleTargets.some((i) => i.sourceKind === "order")
                    ? () => setAssignScratchToOrder((v) => !v)
                    : undefined
                }
              />
              <DccButton
                size="md"
                variant="accent"
                className="w-full"
                loading={isAnyUpscaleProcessing}
                disabled={resolvedUpscaleItems.length === 0}
                icon={<Maximize2 className="h-3.5 w-3.5" />}
                onClick={() => void handleRunBatchUpscale()}
              >
                批量超清重绘 ({pendingUpscaleTargets.length})
              </DccButton>
              <DccButton
                size="md"
                variant="secondary"
                className="w-full"
                loading={isExportingUpscaleZip}
                disabled={resolvedUpscaleItems.length === 0}
                icon={<FolderDown className="h-3.5 w-3.5" />}
                onClick={() => void handleExportUpscaleZip()}
              >
                打包导出 ZIP ({completedUpscaleItems.length || resolvedUpscaleItems.length})
              </DccButton>
            </div>
          </aside>
        </div>
      ) : (
        /* ================================================================== */
        /* SUB-TOOL B: 宫格切图 (E3 Interactive Grid Crop)                    */
        /* ================================================================== */
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* CROP LEFT COLUMN (268px) */}
          <aside className="flex w-[268px] shrink-0 flex-col overflow-hidden border-r border-[#0B0B0C] bg-[#1B1B1D]">
            <div className="flex-1 overflow-y-auto">
              <PanelSection
                title="宫格原图导入"
                badge={
                  detection ? `${detection.rows}×${detection.cols}` : undefined
                }
                rightAction={
                  gridSourceUrl && (
                    <button
                      type="button"
                      onClick={() =>
                        void runGridDetection(
                          gridSourceUrl,
                          layoutChoice,
                          sensitivity
                        )
                      }
                      className="inline-flex items-center gap-1 text-[10px] text-[#9E9EA6] hover:text-[#C89352]"
                    >
                      <RefreshCw className="h-2.5 w-2.5" />
                      重检
                    </button>
                  )
                }
              >
                <input
                  ref={cropFileInputRef}
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleLoadGridFile(f);
                    e.target.value = "";
                  }}
                />

                <EmptyDropZone
                  compact
                  multiple={false}
                  title="拖入拼图 / 分镜宫格图"
                  subtitle="自动识别 2×2 ~ 5×5 分割线"
                  icon={<Grid3X3 className="h-3.5 w-3.5" />}
                  onFiles={(files) => {
                    if (files[0]) void handleLoadGridFile(files[0]);
                  }}
                />

                <div className="space-y-1.5">
                  <DccButton
                    size="xs"
                    variant="secondary"
                    disabled={deliverables.length === 0}
                    icon={<Images className="h-3 w-3 text-[#C89352]" />}
                    className="w-full"
                    onClick={() => setCropPickerOpen(true)}
                  >
                    从成片中选择{deliverables.length > 0 ? ` (${deliverables.length})` : ""}
                  </DccButton>
                </div>

                {gridSourceUrl && detection && (
                  <div className="rounded-[2px] border border-[#262629] bg-[#111113] px-2 py-1.5 space-y-0.5">
                    <div className="truncate text-[11px] font-medium text-[#E4E4E8]">
                      {gridSourceName || "当前宫格原图"}
                    </div>
                    <div className="dcc-mono flex items-center justify-between text-[10px] text-[#7E7E86]">
                      <span>
                        {detection.imageWidth}×{detection.imageHeight}px
                      </span>
                      <span className="text-[#C89352]">
                        置信度 {Math.round(detection.confidence * 100)}%
                      </span>
                    </div>
                  </div>
                )}
              </PanelSection>

              <PanelSection
                title="检测切片列表"
                badge={`${selectedSliceIds.length}/${slices.length}`}
                rightAction={
                  slices.length > 0 && (
                    <div className="flex items-center gap-1.5 text-[10px]">
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedSliceIds(slices.map((s) => s.id))
                        }
                        className="text-[#9E9EA6] hover:text-[#E4E4E8]"
                      >
                        全选
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const cur = new Set(selectedSliceIds);
                          setSelectedSliceIds(
                            slices
                              .filter((s) => !cur.has(s.id))
                              .map((s) => s.id)
                          );
                        }}
                        className="text-[#9E9EA6] hover:text-[#E4E4E8]"
                      >
                        反选
                      </button>
                    </div>
                  )
                }
              >
                {slices.length === 0 ? (
                  <div className="rounded-[2px] border border-[#262629] bg-[#111113] p-2.5 text-center text-[11px] text-[#7E7E86]">
                    {isDetectingGrid || isSlicingGrid
                      ? "正在检测宫格分割线并切片…"
                      : "载入宫格图后自动列出全部独立切片"}
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-1.5">
                    {slices.map((slice) => {
                      const checked = selectedSliceIds.includes(slice.id);
                      return (
                        <button
                          key={slice.id}
                          type="button"
                          title={`勾选/取消（支持 Shift 连选、${modLabels.selectAll} 全选）`}
                          onClick={(e) => sliceMultiSelect.handleItemClick(slice.id, e)}
                          className={`group relative overflow-hidden rounded-[2px] border text-left transition-colors ${
                            checked
                              ? "border-[#C89352] bg-[#242428]"
                              : "border-[#262629] bg-[#151517] opacity-60 hover:opacity-90"
                          }`}
                        >
                          <div className="relative aspect-square w-full overflow-hidden bg-[#111113]">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={slice.dataUrl}
                              alt={`R${slice.row}C${slice.col}`}
                              className="h-full w-full object-cover"
                            />
                            <span
                              className={`absolute top-1 right-1 flex h-3.5 w-3.5 items-center justify-center rounded-[2px] border ${
                                checked
                                  ? "border-[#C89352] bg-[#C89352] text-[#111113]"
                                  : "border-[#46464D] bg-black/70 text-transparent"
                              }`}
                            >
                              <Check className="h-2.5 w-2.5" strokeWidth={3} />
                            </span>
                          </div>
                          <div className="dcc-mono flex items-center justify-between px-1 py-0.5 text-[9px] text-[#B4B4BC]">
                            <span>
                              {slice.row}-{slice.col}
                            </span>
                            <span className="text-[#7E7E86]">
                              {slice.width}×{slice.height}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </PanelSection>
            </div>
          </aside>

          {/* CROP CENTER INTERACTIVE DIVIDER CANVAS */}
          <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-[#131315]">
            {!gridSourceUrl ? (
              <div className="flex h-full w-full items-center justify-center p-6">
                <div className="w-full max-w-[440px] space-y-3">
                  <EmptyDropZone
                    multiple={false}
                    title="拖入九宫格 / 四宫格 / 多格拼图"
                    subtitle="支持拖拽横纵切线微调、双击新增切线、剥离外白边"
                    hint="切好的单图可直接新建为独立成片收入成片墙，或转入客片池"
                    onFiles={(files) => {
                      if (files[0]) void handleLoadGridFile(files[0]);
                    }}
                  />
                  {deliverables.length > 0 && (
                    <div className="flex justify-center">
                      <DccButton
                        size="md"
                        variant="secondary"
                        icon={<Images className="h-3.5 w-3.5 text-[#C89352]" />}
                        onClick={() => setCropPickerOpen(true)}
                      >
                        从成片中选择 ({deliverables.length})
                      </DccButton>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex h-full w-full flex-col overflow-hidden">
                <div className="flex h-[26px] shrink-0 items-center justify-between border-b border-[#222226] bg-[#151517] px-3 text-[10px] text-[#8E8E96]">
                  <span>
                    拖拽任意切线微调 · 双击空白新增切线（Shift 切换横纵轴）·
                    点选切线后按 Delete 或点 × 删除
                  </span>
                  <span className="dcc-mono text-[#C89352]">
                    {isDetectingGrid
                      ? "检测中…"
                      : isSlicingOrStale
                        ? "切片中…"
                        : detection
                          ? `${detection.rows} 行 × ${detection.cols} 列 (${slices.length} 格)`
                          : ""}
                  </span>
                </div>

                <div className="flex flex-1 items-center justify-center overflow-hidden p-5">
                  <div
                    ref={cropOverlayRef}
                    onDoubleClick={handleCanvasDoubleClick}
                    className="relative inline-flex items-center justify-center overflow-hidden rounded-[2px] border border-[#262629] bg-[#0B0B0C] select-none shadow-2xl"
                  >
                    {/* Source Grid Image */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={gridSourceUrl}
                      alt={gridSourceName || "宫格原图"}
                      className="block max-h-[calc(100vh-140px)] max-w-full object-contain pointer-events-none select-none"
                    />

                    {/* Outer Margin Crop Shading */}
                    {detection && (
                      <>
                        {outerInsetPct.top > 0 && (
                          <div
                            className="pointer-events-none absolute inset-x-0 top-0 bg-black/55 border-b border-dashed border-[#C89352]/70"
                            style={{ height: `${outerInsetPct.top}%` }}
                          />
                        )}
                        {outerInsetPct.bottom > 0 && (
                          <div
                            className="pointer-events-none absolute inset-x-0 bottom-0 bg-black/55 border-t border-dashed border-[#C89352]/70"
                            style={{ height: `${outerInsetPct.bottom}%` }}
                          />
                        )}
                        {outerInsetPct.left > 0 && (
                          <div
                            className="pointer-events-none absolute inset-y-0 left-0 bg-black/55 border-r border-dashed border-[#C89352]/70"
                            style={{ width: `${outerInsetPct.left}%` }}
                          />
                        )}
                        {outerInsetPct.right > 0 && (
                          <div
                            className="pointer-events-none absolute inset-y-0 right-0 bg-black/55 border-l border-dashed border-[#C89352]/70"
                            style={{ width: `${outerInsetPct.right}%` }}
                          />
                        )}
                      </>
                    )}

                    {/* Cell Index Badges */}
                    {detection &&
                      (() => {
                        const yBounds = [
                          outerInsetPct.top / 100,
                          ...sortedHPositions.map((d) => d.pos),
                          1 - outerInsetPct.bottom / 100,
                        ];
                        const xBounds = [
                          outerInsetPct.left / 100,
                          ...sortedVPositions.map((d) => d.pos),
                          1 - outerInsetPct.right / 100,
                        ];
                        const cells: React.ReactNode[] = [];
                        let num = 1;
                        for (let r = 0; r < yBounds.length - 1; r++) {
                          for (let c = 0; c < xBounds.length - 1; c++) {
                            const cellLeft = xBounds[c];
                            const cellTop = yBounds[r];
                            cells.push(
                              <div
                                key={`cell-${r}-${c}`}
                                className="pointer-events-none absolute rounded-[2px] border border-[#2E2E34] bg-[#111113]/85 px-1 py-0 font-mono text-[10px] text-[#DCDCE0]"
                                style={{
                                  left: `calc(${cellLeft * 100}% + 6px)`,
                                  top: `calc(${cellTop * 100}% + 6px)`,
                                }}
                              >
                                #{num++}
                              </div>
                            );
                          }
                        }
                        return cells;
                      })()}

                    {/* Interactive Horizontal Dividers */}
                    {detection?.hDividers.map((div, idx) => {
                      const isSelected =
                        selectedDivider?.axis === "h" &&
                        selectedDivider.index === idx;
                      const gutterPct =
                        ((div.halfPx + trimPx) * 2 /
                          Math.max(1, detection.imageHeight)) *
                        100;
                      const contentCenterLeftPct =
                        outerInsetPct.left +
                        (100 - outerInsetPct.left - outerInsetPct.right) / 2;
                      return (
                        <div
                          key={`h-div-${idx}`}
                          onPointerDown={(e) =>
                            handleDividerPointerDown(e, "h", idx)
                          }
                          onPointerMove={handleDividerPointerMove}
                          onPointerUp={handleDividerPointerUp}
                          onPointerCancel={handleDividerPointerUp}
                          onDoubleClick={(e) => e.stopPropagation()}
                          className="group/line absolute inset-x-0 z-10 h-[14px] -translate-y-1/2 cursor-ns-resize flex items-center touch-none"
                          style={{ top: `${div.pos * 100}%` }}
                        >
                          {gutterPct > 0.2 && (
                            <div
                              className="pointer-events-none absolute bg-[#C89352]/20"
                              style={{
                                left: `${outerInsetPct.left}%`,
                                right: `${outerInsetPct.right}%`,
                                height: `${Math.max(2, gutterPct)}%`,
                              }}
                            />
                          )}
                          {outerInsetPct.left > 0 && (
                            <div
                              className="pointer-events-none absolute left-0 border-t border-dashed border-[#38BDF8]/25"
                              style={{ width: `${outerInsetPct.left}%` }}
                            />
                          )}
                          {outerInsetPct.right > 0 && (
                            <div
                              className="pointer-events-none absolute right-0 border-t border-dashed border-[#38BDF8]/25"
                              style={{ width: `${outerInsetPct.right}%` }}
                            />
                          )}
                          <div
                            className={`absolute transition-colors ${
                              isSelected
                                ? "h-[2px] bg-[#C89352] shadow-[0_0_6px_rgba(200,147,82,0.85)]"
                                : "h-[1.5px] bg-[#38BDF8] group-hover/line:bg-[#C89352]"
                            }`}
                            style={{
                              left: `${outerInsetPct.left}%`,
                              right: `${outerInsetPct.right}%`,
                            }}
                          />
                          <div
                            className={`dcc-mono absolute -translate-x-1/2 flex items-center gap-1 rounded-[2px] border px-1.5 py-[1px] text-[9px] shadow-md ${
                              isSelected
                                ? "border-[#C89352] bg-[#18181A] text-[#C89352]"
                                : "border-[#36363B] bg-[#18181A]/95 text-[#DCDCE0]"
                            }`}
                            style={{ left: `${contentCenterLeftPct}%` }}
                          >
                            <span>H{idx + 1}</span>
                            <button
                              type="button"
                              title="删除此横切线"
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteDivider("h", idx);
                              }}
                              className="hover:text-[#F0A0A4]"
                            >
                              <X className="h-2.5 w-2.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}

                    {/* Interactive Vertical Dividers */}
                    {detection?.vDividers.map((div, idx) => {
                      const isSelected =
                        selectedDivider?.axis === "v" &&
                        selectedDivider.index === idx;
                      const gutterPct =
                        ((div.halfPx + trimPx) * 2 /
                          Math.max(1, detection.imageWidth)) *
                        100;
                      const contentCenterTopPct =
                        outerInsetPct.top +
                        (100 - outerInsetPct.top - outerInsetPct.bottom) / 2;
                      return (
                        <div
                          key={`v-div-${idx}`}
                          onPointerDown={(e) =>
                            handleDividerPointerDown(e, "v", idx)
                          }
                          onPointerMove={handleDividerPointerMove}
                          onPointerUp={handleDividerPointerUp}
                          onPointerCancel={handleDividerPointerUp}
                          onDoubleClick={(e) => e.stopPropagation()}
                          className="group/line absolute inset-y-0 z-10 w-[14px] -translate-x-1/2 cursor-ew-resize flex justify-center touch-none"
                          style={{ left: `${div.pos * 100}%` }}
                        >
                          {gutterPct > 0.2 && (
                            <div
                              className="pointer-events-none absolute bg-[#C89352]/20"
                              style={{
                                top: `${outerInsetPct.top}%`,
                                bottom: `${outerInsetPct.bottom}%`,
                                width: `${Math.max(2, gutterPct)}%`,
                              }}
                            />
                          )}
                          {outerInsetPct.top > 0 && (
                            <div
                              className="pointer-events-none absolute top-0 border-l border-dashed border-[#38BDF8]/25"
                              style={{ height: `${outerInsetPct.top}%` }}
                            />
                          )}
                          {outerInsetPct.bottom > 0 && (
                            <div
                              className="pointer-events-none absolute bottom-0 border-l border-dashed border-[#38BDF8]/25"
                              style={{ height: `${outerInsetPct.bottom}%` }}
                            />
                          )}
                          <div
                            className={`absolute transition-colors ${
                              isSelected
                                ? "w-[2px] bg-[#C89352] shadow-[0_0_6px_rgba(200,147,82,0.85)]"
                                : "w-[1.5px] bg-[#38BDF8] group-hover/line:bg-[#C89352]"
                            }`}
                            style={{
                              top: `${outerInsetPct.top}%`,
                              bottom: `${outerInsetPct.bottom}%`,
                            }}
                          />
                          <div
                            className={`dcc-mono absolute -translate-y-1/2 flex items-center gap-1 rounded-[2px] border px-1.5 py-[1px] text-[9px] shadow-md ${
                              isSelected
                                ? "border-[#C89352] bg-[#18181A] text-[#C89352]"
                                : "border-[#36363B] bg-[#18181A]/95 text-[#DCDCE0]"
                            }`}
                            style={{ top: `${contentCenterTopPct}%` }}
                          >
                            <span>V{idx + 1}</span>
                            <button
                              type="button"
                              title="删除此纵切线"
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteDivider("v", idx);
                              }}
                              className="hover:text-[#F0A0A4]"
                            >
                              <X className="h-2.5 w-2.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </main>

          {/* CROP RIGHT INSPECTOR (276px) — Real E3 Geometry Parameters */}
          <aside className="flex w-[276px] shrink-0 flex-col overflow-hidden border-l border-[#0B0B0C] bg-[#1B1B1D]">
            <div className="flex-1 overflow-y-auto">
              <PanelSection title="网格布局检测" badge="E3 几何参数">
                <div className="space-y-1.5">
                  <span className="block text-[11px] text-[#B4B4BC]">
                    布局模式
                  </span>
                  <div className="grid grid-cols-3 gap-1">
                    {GRID_LAYOUT_OPTIONS.map((opt) => {
                      const active = layoutChoice === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setLayoutChoice(opt.id)}
                          className={`h-[24px] rounded-[2px] border text-[11px] font-medium transition-colors ${
                            active
                              ? "border-[#C89352] bg-[#242428] text-[#C89352]"
                              : "border-[#262629] bg-[#151517] text-[#9E9EA6] hover:border-[#36363B] hover:text-[#E4E4E8]"
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="pt-1">
                  <ScrubSlider
                    label="检测灵敏度"
                    value={sensitivity}
                    min={10}
                    max={90}
                    step={1}
                    defaultValue={56}
                    unit="%"
                    onChange={setSensitivity}
                  />
                </div>
              </PanelSection>

              <PanelSection title="边缘裁切与去白边">
                <ScrubSlider
                  label="内缩去白边"
                  value={trimPx}
                  min={0}
                  max={40}
                  step={1}
                  defaultValue={detection?.suggestedTrimPx ?? 1}
                  unit="px"
                  onChange={setTrimPx}
                />

                <DccCheckbox
                  checked={trimOuterBorder}
                  onChange={setTrimOuterBorder}
                  label="自动剥离纯色外边框"
                  description={
                    detection?.hasOuterBorder
                      ? `已检测到外框（上${detection.outerInsets.top} 下${detection.outerInsets.bottom} 左${detection.outerInsets.left} 右${detection.outerInsets.right}px）`
                      : "剥离拼图最外侧纯白/纯黑装饰边框"
                  }
                />

                <div className="space-y-1.5 pt-1">
                  <span className="block text-[11px] text-[#B4B4BC]">
                    切片导出格式
                  </span>
                  <SegmentedControl<ExportFormatChoice>
                    fullWidth
                    size="sm"
                    value={cropFormat}
                    onChange={handleChangeCropFormat}
                    options={[
                      { value: "jpg", label: "JPG 高清" },
                      { value: "png", label: "PNG 无损" },
                    ]}
                  />
                </div>
              </PanelSection>
            </div>

            <div className="shrink-0 space-y-2 border-t border-[#0B0B0C] bg-[#151517] p-2.5">
              <AutoSaveFolderHint
                workspace="upscale-crop"
                taskScope={cropTaskScope}
                hasInput={Boolean(gridSourceUrl)}
                assignToOrder={assignScratchToOrder}
                onToggleAssignToOrder={
                  outputDirHandle && gridOriginMeta?.sourceKind !== "order"
                    ? () => setAssignScratchToOrder((v) => !v)
                    : undefined
                }
              />
              <DccButton
                size="md"
                variant="accent"
                className="w-full"
                loading={isCreatingDeliverables}
                disabled={
                  selectedSlices.length === 0 ||
                  isSlicingOrStale ||
                  isSendingToPool ||
                  isExportingSlicesZip
                }
                icon={<ImagePlus className="h-3.5 w-3.5" />}
                onClick={() => void handleCreateSlicesAsDeliverables()}
              >
                新建为独立成片 ({selectedSlices.length})
              </DccButton>
              <div className="grid grid-cols-2 gap-1.5">
                <DccButton
                  size="sm"
                  variant="secondary"
                  className="w-full"
                  loading={isSendingToPool}
                  disabled={
                    selectedSlices.length === 0 ||
                    isSlicingOrStale ||
                    isCreatingDeliverables ||
                    isExportingSlicesZip
                  }
                  icon={<FolderInput className="h-3 w-3" />}
                  onClick={() => void handleSendSlicesToRawPool()}
                >
                  转入客片池 ({selectedSlices.length})
                </DccButton>
                <DccButton
                  size="sm"
                  variant="secondary"
                  className="w-full"
                  loading={isExportingSlicesZip}
                  disabled={
                    selectedSlices.length === 0 ||
                    isSlicingOrStale ||
                    isCreatingDeliverables ||
                    isSendingToPool
                  }
                  icon={<FolderDown className="h-3 w-3" />}
                  title={
                    outputDirHandle
                      ? `直接存入「${formatAutoSaveFolderPath(outputDirHandle.name, settings.autoSaveSubfolderMode, orderName, "upscale-crop")}」`
                      : "未选文件夹，将打包下载 ZIP"
                  }
                  onClick={() => void handleExportSlicesZip()}
                >
                  {outputDirHandle
                    ? `存入「${formatAutoSaveSubdirLabel(settings.autoSaveSubfolderMode, orderName, "upscale-crop") || "目录"}」(${selectedSlices.length})`
                    : `下载 ZIP (${selectedSlices.length})`}
                </DccButton>
              </div>
            </div>
          </aside>
        </div>
      )}

      <DeliverablePickerModal
        open={upscalePickerOpen}
        onClose={() => setUpscalePickerOpen(false)}
        multiple
        title="选择待超清放大的成片"
        onConfirm={handlePickUpscaleDeliverables}
      />

      <DeliverablePickerModal
        open={cropPickerOpen}
        onClose={() => setCropPickerOpen(false)}
        title="选择待切分的宫格成片"
        onConfirm={handlePickCropDeliverable}
      />
    </div>
  );
}
