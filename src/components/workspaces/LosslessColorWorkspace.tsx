"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import JSZip from "jszip";
import { toast } from "sonner";
import {
  Check,
  Columns2,
  Droplets,
  FolderDown,
  FolderOutput,
  Grid2x2,
  ImagePlus,
  Images,
  Layers,
  Palette,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Upload,
} from "lucide-react";
import {
  DccButton,
  DccCheckbox,
  DccSelect,
  DeliverablePickerModal,
  EmptyDropZone,
  PanelSection,
  ScrubSlider,
  SegmentedControl,
  collectImageFilesFromDataTransfer,
  type PickedDeliverableItem,
} from "@/components/ui/dcc-primitives";
import { useKadaStore } from "@/store/kada-store";
import {
  COLOR_ALGORITHMS,
  DEFAULT_COLOR_PARAMS,
  applyColorTransfer,
  sampleReferenceLabStats,
  type ColorAlgorithm,
  type ColorTransferParams,
  type EngineImageMime,
} from "@/lib/engines";
import { AutoSaveFolderHint } from "@/components/shell/AutoSaveFolderHint";
import {
  LOSSY_EXPORT_QUALITY,
  createKadaId,
  fileToRawPhotoItem,
  formatAutoSaveFolderPath,
  formatAutoSaveSubdirLabel,
  resolveAutoSaveSubdirs,
  saveDataUrlToDirectory,
  triggerBrowserDownload,
  urlToRawPhotoItem,
} from "@/lib/idb";
import { promoteImageUrlToObjectUrl } from "@/lib/image-memory";
import {
  SAMPLE_STUDIO_ASSETS,
  getDeliveryRevIndex,
  getDeliveryRevision,
  type DeliverableCard,
  type DeliverableRevision,
  type OutputFormatOption,
  type RawPhotoItem,
} from "@/types/kada";

type QueueSourceTab = "deliverables" | "standalone";
type ColorViewMode = "compare" | "grid";
type GradedHandlingMode = "regrade" | "stack";

interface QueueEntry {
  id: string;
  title: string;
  sourceName: string;
  url: string;
  baseSourceUrl: string;
  width: number;
  height: number;
  deliverable?: DeliverableCard;
  deliveryRevIndex?: number;
  deliveryRev?: DeliverableRevision;
  isColorGraded?: boolean;
}

function resolveUngradedBaseRevision(
  card: DeliverableCard,
  upToIndex?: number
) {
  const maxIdx = Math.max(
    0,
    Math.min(
      card.revisions.length - 1,
      upToIndex ?? getDeliveryRevIndex(card)
    )
  );
  for (let i = maxIdx; i >= 0; i--) {
    const candidate = card.revisions[i];
    if (candidate?.dataUrl && candidate.stage !== "e3-lossless-color") {
      return candidate;
    }
  }
  return card.revisions[0] ?? null;
}

interface GradedPreviewEntry {
  dataUrl: string;
  width: number;
  height: number;
  elapsedMs: number;
  signature: string;
}

interface ReferenceLabReadout {
  url: string;
  lMean: number;
  aMean: number;
  bMean: number;
}

const ALGORITHM_LABELS: Record<ColorAlgorithm, { title: string; subtitle: string }> = {
  reinhard: { title: "Reinhard 均值方差", subtitle: "Lab 均值/标准差传递" },
  histogram: { title: "Lab 直方图", subtitle: "Lab 平滑 CDF 映射" },
  curve: { title: "L* 亮度曲线", subtitle: "仅 L* 通道 CDF 映射" },
  ycbcr: { title: "YCbCr 肤色迁移", subtitle: "肤色友好色度迁移" },
};

const MAX_STANDALONE_ITEMS = 50;

function formatToMime(format: OutputFormatOption): EngineImageMime {
  if (format === "jpg") return "image/jpeg";
  if (format === "webp") return "image/webp";
  return "image/png";
}

function buildParamsSignature(
  referenceUrl: string,
  params: ColorTransferParams
): string {
  return [
    referenceUrl,
    params.algorithm,
    params.intensity,
    params.protectSubject ? 1 : 0,
    params.protectionStrength,
    params.highlights,
    params.shadows,
    params.temperature,
    params.saturation,
  ].join("|");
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

function formatSigned(val: number): string {
  const fixed = val.toFixed(1);
  return val >= 0 ? `+${fixed}` : fixed;
}

export function LosslessColorWorkspace(): React.JSX.Element {
  const {
    orderName,
    settings,
    deliverables,
    activeDeliverableId,
    setActiveDeliverableId,
    appendDeliverableRevision,
    replaceDeliverableRevision,
    pendingColorDeliverableIds,
    clearPendingColorDeliverables,
    pendingColorReference,
    clearPendingColorReference,
    outputDirHandle,
    resolveSaveDirHandle,
  } = useKadaStore();

  const [queueSource, setQueueSource] = useState<QueueSourceTab>(() =>
    deliverables.length > 0 ? "deliverables" : "standalone"
  );
  const [viewMode, setViewMode] = useState<ColorViewMode>("compare");

  const [standaloneItems, setStandaloneItems] = useState<RawPhotoItem[]>([]);
  const [activeStandaloneId, setActiveStandaloneId] = useState<string | null>(
    null
  );
  const [relayedIds, setRelayedIds] = useState<string[]>([]);

  const [referenceUrl, setReferenceUrl] = useState<string>("");
  const [referenceName, setReferenceName] = useState<string>("");
  const [sampledRefLab, setSampledRefLab] = useState<ReferenceLabReadout | null>(
    null
  );
  const [refSampleErrorUrl, setRefSampleErrorUrl] = useState<string | null>(
    null
  );

  const [params, setParams] = useState<ColorTransferParams>(DEFAULT_COLOR_PARAMS);
  const [gradedHandlingMode, setGradedHandlingMode] =
    useState<GradedHandlingMode>("regrade");
  const [refPickerOpen, setRefPickerOpen] = useState(false);
  const [queuePickerOpen, setQueuePickerOpen] = useState(false);
  const [splitPct, setSplitPct] = useState<number>(50);
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);

  const [previewsById, setPreviewsById] = useState<
    Record<string, GradedPreviewEntry>
  >({});
  const [isPreviewingActive, setIsPreviewingActive] = useState(false);
  const [isGridRendering, setIsGridRendering] = useState(false);
  const [isCommitting, setIsCommitting] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isLoadingSample, setIsLoadingSample] = useState(false);

  const refInputRef = useRef<HTMLInputElement>(null);
  const standaloneMoreInputRef = useRef<HTMLInputElement>(null);
  const splitStageRef = useRef<HTMLDivElement>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const referenceLab = useMemo(
    () =>
      referenceUrl && sampledRefLab?.url === referenceUrl
        ? sampledRefLab
        : null,
    [referenceUrl, sampledRefLab]
  );

  const isSamplingRef = Boolean(
    referenceUrl &&
      sampledRefLab?.url !== referenceUrl &&
      refSampleErrorUrl !== referenceUrl
  );

  // Consume cross-workspace relay from other modules
  useEffect(() => {
    if (pendingColorDeliverableIds.length === 0) return;
    const validIds = pendingColorDeliverableIds.filter((id) =>
      deliverables.some((d) => d.id === id)
    );
    const timer = window.setTimeout(() => {
      setQueueSource("deliverables");
      if (validIds.length > 0) {
        setRelayedIds(validIds);
        setActiveDeliverableId(validIds[0]);
        toast.success(`已承接 ${validIds.length} 张成片进入无损调色台`);
      } else if (deliverables.length > 0) {
        setActiveDeliverableId(deliverables[0].id);
      }
      clearPendingColorDeliverables();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [
    pendingColorDeliverableIds,
    deliverables,
    setActiveDeliverableId,
    clearPendingColorDeliverables,
  ]);

  // Consume cross-workspace reference swatch relay `pendingColorReference`
  useEffect(() => {
    if (!pendingColorReference) return;
    const payload = pendingColorReference;
    const timer = window.setTimeout(() => {
      clearPendingColorReference();
      void (async () => {
        let resolvedUrl = payload.dataUrl;
        if (resolvedUrl && !resolvedUrl.startsWith("data:")) {
          try {
            const portable = await urlToRawPhotoItem(resolvedUrl, payload.name);
            resolvedUrl = portable.dataUrl;
          } catch {
            // Fallback to original URL
          }
        }
        if (!isMountedRef.current || !resolvedUrl) return;
        setReferenceUrl(resolvedUrl);
        setReferenceName(payload.name);
        toast.success(`已将「${payload.name}」设为无损调色参考色标`);
      })();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [pendingColorReference, clearPendingColorReference]);

  // Build unified active queue entries (defaulting to ★ delivery revision)
  const queueEntries = useMemo<QueueEntry[]>(() => {
    if (queueSource === "deliverables") {
      return deliverables
        .map((card): QueueEntry | null => {
          const deliveryIdx = getDeliveryRevIndex(card);
          const rev = getDeliveryRevision(card);
          if (!rev?.dataUrl) return null;
          const isColorGraded = rev.stage === "e3-lossless-color";
          const baseSourceUrl = !isColorGraded
            ? rev.dataUrl
            : gradedHandlingMode === "regrade"
              ? rev.inputDataUrl ||
                resolveUngradedBaseRevision(card, deliveryIdx)?.dataUrl ||
                rev.dataUrl
              : rev.dataUrl;
          return {
            id: card.id,
            title: card.title,
            sourceName: card.sourceName,
            url: rev.dataUrl,
            baseSourceUrl,
            width: rev.width || 0,
            height: rev.height || 0,
            deliverable: card,
            deliveryRevIndex: deliveryIdx,
            deliveryRev: rev,
            isColorGraded,
          };
        })
        .filter((item): item is QueueEntry => item !== null);
    }
    return standaloneItems.map((item) => ({
      id: item.id,
      title: item.name.replace(/\.[a-zA-Z0-9]+$/, ""),
      sourceName: item.name,
      url: item.dataUrl,
      baseSourceUrl: item.dataUrl,
      width: item.width,
      height: item.height,
    }));
  }, [queueSource, deliverables, standaloneItems, gradedHandlingMode]);

  const activeItemId =
    queueSource === "deliverables"
      ? activeDeliverableId &&
        queueEntries.some((entry) => entry.id === activeDeliverableId)
        ? activeDeliverableId
        : (queueEntries[0]?.id ?? null)
      : activeStandaloneId &&
          queueEntries.some((entry) => entry.id === activeStandaloneId)
        ? activeStandaloneId
        : (queueEntries[0]?.id ?? null);

  const activeEntry = useMemo(
    () => queueEntries.find((entry) => entry.id === activeItemId) ?? null,
    [queueEntries, activeItemId]
  );

  const selectQueueItem = useCallback(
    (id: string) => {
      if (queueSource === "deliverables") {
        setActiveDeliverableId(id);
      } else {
        setActiveStandaloneId(id);
      }
    },
    [queueSource, setActiveDeliverableId]
  );

  // Sample real CIE L*a*b* mean statistics whenever reference swatch changes
  useEffect(() => {
    if (!referenceUrl) return;
    let cancelled = false;
    sampleReferenceLabStats(referenceUrl)
      .then((stats) => {
        if (!cancelled) {
          setSampledRefLab({ url: referenceUrl, ...stats });
          setRefSampleErrorUrl(null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRefSampleErrorUrl(referenceUrl);
          toast.error("色标参考图 Lab 解析失败");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [referenceUrl]);

  // Coalescing real-time maxDim=960 preview loop for active entry in compare mode
  const latestPreviewReqRef = useRef<{
    entryId: string;
    url: string;
    refUrl: string;
    params: ColorTransferParams;
    signature: string;
  } | null>(null);
  const inFlightPreviewRef = useRef(false);
  const pendingPreviewRef = useRef(false);
  const previewSeqRef = useRef(0);

  const paramsSignature = useMemo(
    () => buildParamsSignature(referenceUrl, params),
    [referenceUrl, params]
  );

  const flushPreviewQueue = useCallback(() => {
    const runNext = async () => {
      if (inFlightPreviewRef.current) {
        pendingPreviewRef.current = true;
        return;
      }
      const req = latestPreviewReqRef.current;
      if (!req || !req.url || !req.refUrl) return;

      inFlightPreviewRef.current = true;
      setIsPreviewingActive(true);
      const seq = ++previewSeqRef.current;

      try {
        const res = await applyColorTransfer(
          req.url,
          req.refUrl,
          req.params,
          {
            maxDim: 960,
            outputMime: "image/jpeg",
            outputQuality: 0.9,
          }
        );
        const current = latestPreviewReqRef.current;
        if (current && current.entryId === req.entryId) {
          setPreviewsById((prev) => ({
            ...prev,
            [req.entryId]: {
              dataUrl: res.dataUrl,
              width: res.width,
              height: res.height,
              elapsedMs: res.elapsedMs,
              signature: req.signature,
            },
          }));
        }
      } catch {
        // Ignore transient abort/decode errors during rapid scrub
      } finally {
        inFlightPreviewRef.current = false;
        if (pendingPreviewRef.current) {
          pendingPreviewRef.current = false;
          void runNext();
        } else if (seq === previewSeqRef.current) {
          setIsPreviewingActive(false);
        }
      }
    };
    void runNext();
  }, []);

  useEffect(() => {
    if (!activeEntry || !referenceUrl) {
      latestPreviewReqRef.current = null;
      return;
    }
    latestPreviewReqRef.current = {
      entryId: activeEntry.id,
      url: activeEntry.baseSourceUrl,
      refUrl: referenceUrl,
      params,
      signature: paramsSignature,
    };

    const timer = window.setTimeout(() => {
      flushPreviewQueue();
    }, 32);

    return () => {
      window.clearTimeout(timer);
    };
  }, [activeEntry, referenceUrl, params, paramsSignature, flushPreviewQueue]);

  // Progressive batch preview update when in Cross-Page Review Grid mode
  useEffect(() => {
    if (viewMode !== "grid" || !referenceUrl || queueEntries.length === 0) {
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setIsGridRendering(true);
      try {
        for (const entry of queueEntries) {
          if (cancelled) break;
          const res = await applyColorTransfer(
            entry.baseSourceUrl,
            referenceUrl,
            params,
            {
              maxDim: 560,
              outputMime: "image/jpeg",
              outputQuality: 0.9,
            }
          );
          if (cancelled) break;
          setPreviewsById((prev) => ({
            ...prev,
            [entry.id]: {
              dataUrl: res.dataUrl,
              width: res.width,
              height: res.height,
              elapsedMs: res.elapsedMs,
              signature: paramsSignature,
            },
          }));
          // Yield to paint between cards
          await new Promise((r) => window.setTimeout(r, 0));
        }
      } finally {
        if (!cancelled) setIsGridRendering(false);
      }
    }, 90);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [viewMode, referenceUrl, queueEntries, params, paramsSignature]);

  // Reference swatch loaders
  const handleLoadReferenceFile = useCallback(async (file: File) => {
    try {
      const item = await fileToRawPhotoItem(file);
      setReferenceUrl(item.dataUrl);
      setReferenceName(item.name);
      toast.success(`已载入色标参考：${item.name}`);
    } catch {
      toast.error("读取色标参考图失败");
    }
  }, []);

  const handleLoadWarmSampleRef = useCallback(async () => {
    try {
      const refItem = await urlToRawPhotoItem(
        SAMPLE_STUDIO_ASSETS.warmCinemaSample.url,
        SAMPLE_STUDIO_ASSETS.warmCinemaSample.name
      );
      setReferenceUrl(refItem.dataUrl);
      setReferenceName(refItem.name);
      toast.success("已载入暖阳电影感测试色标");
    } catch {
      toast.error("加载测试色标失败");
    }
  }, []);

  const handleLoadTestSamples = useCallback(async () => {
    setIsLoadingSample(true);
    try {
      const [princessItem, hanfuItem, boyItem, childItem, refItem] =
        await Promise.all([
          urlToRawPhotoItem(
            SAMPLE_STUDIO_ASSETS.girlPrincess.url,
            SAMPLE_STUDIO_ASSETS.girlPrincess.name
          ),
          urlToRawPhotoItem(
            SAMPLE_STUDIO_ASSETS.girlHanfu.url,
            SAMPLE_STUDIO_ASSETS.girlHanfu.name
          ),
          urlToRawPhotoItem(
            SAMPLE_STUDIO_ASSETS.boyGuofeng.url,
            SAMPLE_STUDIO_ASSETS.boyGuofeng.name
          ),
          urlToRawPhotoItem(
            SAMPLE_STUDIO_ASSETS.childSeated.url,
            SAMPLE_STUDIO_ASSETS.childSeated.name
          ),
          urlToRawPhotoItem(
            SAMPLE_STUDIO_ASSETS.warmCinemaSample.url,
            SAMPLE_STUDIO_ASSETS.warmCinemaSample.name
          ),
        ]);
      const sampleItems = [princessItem, hanfuItem, boyItem, childItem];
      const sampleNames = new Set(sampleItems.map((item) => item.name));
      setQueueSource("standalone");
      setStandaloneItems((prev) => {
        const filtered = prev.filter((p) => !sampleNames.has(p.name));
        return [...sampleItems, ...filtered].slice(0, MAX_STANDALONE_ITEMS);
      });
      setActiveStandaloneId(princessItem.id);
      setReferenceUrl(refItem.dataUrl);
      setReferenceName(refItem.name);
      toast.success("已载入 4 张儿童摄影测试客片与暖阳电影感色标");
    } catch {
      toast.error("载入测试样张失败");
    } finally {
      setIsLoadingSample(false);
    }
  }, []);

  // Standalone queue file intake (1~50 photos)
  const handleAddStandaloneFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      const room = Math.max(0, MAX_STANDALONE_ITEMS - standaloneItems.length);
      if (room === 0) {
        toast.warning(`独立快修队列已达上限 ${MAX_STANDALONE_ITEMS} 张`);
        return;
      }
      const slice = files.slice(0, room);
      if (files.length > room) {
        toast.warning(`最多支持 ${MAX_STANDALONE_ITEMS} 张，已导入前 ${room} 张`);
      }
      const items = (
        await Promise.all(slice.map((f) => fileToRawPhotoItem(f).catch(() => null)))
      ).filter((x): x is RawPhotoItem => x !== null);
      if (items.length === 0) return;

      setQueueSource("standalone");
      setStandaloneItems((prev) =>
        [...prev, ...items].slice(0, MAX_STANDALONE_ITEMS)
      );
      setActiveStandaloneId((curr) => curr ?? items[0].id);
      toast.success(`已加入 ${items.length} 张待统色照片`);
    },
    [standaloneItems.length]
  );

  const handleRemoveStandaloneItem = useCallback((id: string) => {
    setStandaloneItems((prev) => {
      const next = prev.filter((item) => item.id !== id);
      setActiveStandaloneId((curr) =>
        curr === id ? (next[0]?.id ?? null) : curr
      );
      return next;
    });
  }, []);

  // Split line pointer drag
  const updateSplitFromClientX = useCallback((clientX: number) => {
    const el = splitStageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplitPct(Math.max(2, Math.min(98, Math.round(pct * 10) / 10)));
  }, []);

  const handleSplitPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDraggingSplit(true);
    updateSplitFromClientX(e.clientX);
  };

  const handleSplitPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingSplit) return;
    updateSplitFromClientX(e.clientX);
  };

  const handleSplitPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingSplit) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setIsDraggingSplit(false);
  };

  // Write back full-res maxDim=4096 revision(s) to DeliverableCard
  const commitDeliverables = useCallback(
    async (targets: QueueEntry[]) => {
      if (!referenceUrl) {
        toast.warning("请先选择或载入色标参考图");
        return;
      }
      const validTargets = targets.filter((t) => Boolean(t.deliverable));
      if (validTargets.length === 0) return;

      setIsCommitting(true);
      const algoTitle = ALGORITHM_LABELS[params.algorithm].title;
      let regradedCount = 0;
      try {
        for (const item of validTargets) {
          const card = item.deliverable!;
          const deliveryIdx = item.deliveryRevIndex ?? getDeliveryRevIndex(card);
          const currentRev = item.deliveryRev ?? getDeliveryRevision(card);
          const isGraded = currentRev?.stage === "e3-lossless-color";

          const fullRes = await applyColorTransfer(
            item.baseSourceUrl,
            referenceUrl,
            params,
            {
              maxDim: 4096,
              outputMime: "image/png",
            }
          );

          const revPatch = {
            stage: "e3-lossless-color" as const,
            dataUrl: promoteImageUrlToObjectUrl(fullRes.dataUrl),
            width: fullRes.width,
            height: fullRes.height,
            label: `无损调色 (${algoTitle} ${params.intensity}%)`,
            recipe: {
              workspace: "color" as const,
              mode: params.algorithm,
              referenceUrl,
            },
          };

          if (isGraded && gradedHandlingMode === "regrade") {
            regradedCount += 1;
            replaceDeliverableRevision(card.id, deliveryIdx, {
              ...revPatch,
              inputDataUrl: item.baseSourceUrl,
              parentRevId: currentRev?.parentRevId,
            });
          } else {
            appendDeliverableRevision(card.id, {
              ...revPatch,
              inputDataUrl: item.baseSourceUrl,
              parentRevId: currentRev?.revId,
            });
          }
        }
        toast.success(
          validTargets.length === 1
            ? regradedCount === 1
              ? "已更新当前调色版本"
              : "已保存为成片新版本"
            : `已保存 ${validTargets.length} 张全分辨率调色结果至成片墙`
        );
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : "保存成片新版本失败"
        );
      } finally {
        setIsCommitting(false);
      }
    },
    [
      referenceUrl,
      params,
      gradedHandlingMode,
      appendDeliverableRevision,
      replaceDeliverableRevision,
    ]
  );

  const handlePickReferenceDeliverable = useCallback(
    async (picked: PickedDeliverableItem[]) => {
      const first = picked[0];
      if (!first) return;
      let resolvedUrl = first.revision.dataUrl;
      if (!resolvedUrl.startsWith("data:")) {
        try {
          const portable = await urlToRawPhotoItem(
            resolvedUrl,
            first.card.title
          );
          resolvedUrl = portable.dataUrl;
        } catch {
          // Fallback to original URL
        }
      }
      if (!isMountedRef.current) return;
      setReferenceUrl(resolvedUrl);
      setReferenceName(`成片：${first.card.title}`);
      toast.success(`已将「${first.card.title}」设为无损调色参考色标`);
    },
    []
  );

  const handlePickQueueDeliverables = useCallback(
    (picked: PickedDeliverableItem[]) => {
      if (picked.length === 0) return;
      if (queueSource === "standalone") {
        const mapped: RawPhotoItem[] = picked.map((p) => ({
          id: createKadaId("raw"),
          name: p.card.title,
          dataUrl: p.revision.dataUrl,
          width: p.revision.width || 0,
          height: p.revision.height || 0,
          createdAt: Date.now(),
        }));
        setStandaloneItems((prev) =>
          [...prev, ...mapped].slice(0, MAX_STANDALONE_ITEMS)
        );
        setActiveStandaloneId(mapped[0].id);
        toast.success(`已从成片选入 ${mapped.length} 张进入独立快修队列`);
        return;
      }
      const ids = picked.map((p) => p.card.id);
      setRelayedIds(ids);
      setActiveDeliverableId(ids[0]);
      toast.success(`已选定 ${ids.length} 张成片进行无损调色`);
    },
    [queueSource, setActiveDeliverableId]
  );

  // Batch export to local outputDirHandle or ZIP download
  const handleBatchExport = useCallback(
    async (mode: "auto" | "zip" | "dir") => {
      if (queueEntries.length === 0) {
        toast.warning("当前待统色队列为空");
        return;
      }
      if (!referenceUrl) {
        toast.warning("请先选择或载入色标参考图");
        return;
      }

      const hasAnyDir =
        Boolean(outputDirHandle) ||
        queueEntries.some((entry) =>
          Boolean(resolveSaveDirHandle(entry.deliverable?.originRawId))
        );
      const writeToDir = mode === "dir" || (mode === "auto" && hasAnyDir);
      setIsExporting(true);
      const format = settings.outputFormat;
      const mime = formatToMime(format);
      const ext = format;

      try {
        if (writeToDir && hasAnyDir) {
          const subdirs = resolveAutoSaveSubdirs(
            settings.autoSaveSubfolderMode,
            orderName,
            "color"
          );
          let savedCount = 0;
          const savedDirs = new Set<string>();
          let lastFolder = outputDirHandle
            ? formatAutoSaveFolderPath(
                outputDirHandle.name,
                settings.autoSaveSubfolderMode,
                orderName,
                "color"
              )
            : "特效";
          for (let i = 0; i < queueEntries.length; i++) {
            const entry = queueEntries[i];
            const targetDirHandle = resolveSaveDirHandle(
              entry.deliverable?.originRawId
            );
            if (!targetDirHandle) continue;
            const res = await applyColorTransfer(
              entry.baseSourceUrl,
              referenceUrl,
              params,
              {
                maxDim: 4096,
                outputMime: mime,
                outputQuality: LOSSY_EXPORT_QUALITY,
              }
            );
            const saveRes = await saveDataUrlToDirectory(
              targetDirHandle,
              res.dataUrl,
              `${entry.title}_无损调色`,
              format,
              {
                subdirs,
                avoidOverwrite: true,
                requestPermissionIfNeeded: i === 0,
              }
            );
            if (saveRes.ok) {
              savedCount += 1;
              if (saveRes.relativePath) {
                const folder = saveRes.relativePath.split("/").slice(0, -1).join("/");
                savedDirs.add(folder);
                lastFolder = folder;
              }
            }
          }
          if (savedCount > 0) {
            const folderText =
              savedDirs.size > 1
                ? `各自原图文件夹（共 ${savedDirs.size} 处）`
                : `「${lastFolder}」`;
            toast.success(
              `已将 ${savedCount}/${queueEntries.length} 张全分辨率调色成片存入${folderText}`
            );
            return;
          }
          toast.warning("文件夹写入未授权，改为打包下载 ZIP");
        }

        const zip = new JSZip();
        const usedNames = new Set<string>();
        for (let i = 0; i < queueEntries.length; i++) {
          const entry = queueEntries[i];
          const res = await applyColorTransfer(
            entry.baseSourceUrl,
            referenceUrl,
            params,
            {
              maxDim: 4096,
              outputMime: mime,
              outputQuality: LOSSY_EXPORT_QUALITY,
            }
          );
          const safeBase = entry.title.replace(/[\\/:*?"<>|]+/g, "_") || `photo_${i + 1}`;
          let fileName = `${safeBase}_无损调色.${ext}`;
          if (usedNames.has(fileName)) {
            fileName = `${safeBase}_${i + 1}_无损调色.${ext}`;
          }
          usedNames.add(fileName);
          zip.file(fileName, dataUrlToUint8Array(res.dataUrl));
        }

        const blob = await zip.generateAsync({ type: "blob", compression: "STORE" });
        const url = URL.createObjectURL(blob);
        triggerBrowserDownload(
          url,
          `${orderName || "KADA"}_无损调色_${queueEntries.length}P.zip`
        );
        window.setTimeout(() => URL.revokeObjectURL(url), 4000);
        toast.success(`已打包导出 ${queueEntries.length} 张全分辨率调色成片`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "批量导出失败");
      } finally {
        setIsExporting(false);
      }
    },
    [
      queueEntries,
      referenceUrl,
      params,
      outputDirHandle,
      resolveSaveDirHandle,
      settings.outputFormat,
      settings.autoSaveSubfolderMode,
      orderName,
    ]
  );

  const resetZonalParams = useCallback(() => {
    setParams((prev) => ({
      ...prev,
      highlights: 0,
      shadows: 0,
      temperature: 0,
      saturation: 0,
    }));
  }, []);

  const hasZonalChanges =
    params.highlights !== 0 ||
    params.shadows !== 0 ||
    params.temperature !== 0 ||
    params.saturation !== 0;

  const activePreview = activeEntry ? previewsById[activeEntry.id] : undefined;

  return (
    <div className="flex h-full w-full overflow-hidden bg-[#131315] text-[#E4E4E8]">
      {/* ================================================================== */}
      {/* LEFT COLUMN (268px): Source Switch + Reference Swatch + Queue      */}
      {/* ================================================================== */}
      <aside className="flex w-[268px] shrink-0 flex-col overflow-hidden border-r border-[#0B0B0C] bg-[#1B1B1D]">
        <div className="shrink-0 border-b border-[#0B0B0C] bg-[#18181A] p-2">
          <SegmentedControl<QueueSourceTab>
            fullWidth
            size="sm"
            value={queueSource}
            onChange={setQueueSource}
            options={[
              {
                value: "deliverables",
                label: `成片队列 (${deliverables.length})`,
              },
              {
                value: "standalone",
                label: "独立快修队列",
                count:
                  standaloneItems.length > 0
                    ? standaloneItems.length
                    : undefined,
              },
            ]}
          />
        </div>

        <div className="flex-1 overflow-y-auto">
          {/* 1. Reference Swatch & Real CIE Lab Stats */}
          <PanelSection
            title="色标参考图"
            badge={referenceLab ? "Lab 已采样" : "未设定"}
            rightAction={
              <button
                type="button"
                onClick={handleLoadWarmSampleRef}
                className="text-[10px] text-[#C89352] hover:text-[#D4A162] transition-colors"
                title={`载入 ${SAMPLE_STUDIO_ASSETS.warmCinemaSample.url}`}
              >
                暖阳测试色标
              </button>
            }
          >
            <input
              ref={refInputRef}
              type="file"
              accept="image/*"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleLoadReferenceFile(f);
                e.target.value = "";
              }}
            />

            {referenceUrl ? (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "copy";
                }}
                onDrop={async (e) => {
                  e.preventDefault();
                  const files = await collectImageFilesFromDataTransfer(
                    e.dataTransfer
                  );
                  if (files[0]) void handleLoadReferenceFile(files[0]);
                }}
                className="group relative overflow-hidden rounded-[2px] border border-[#262629] bg-[#111113]"
              >
                <div className="relative h-[108px] w-full bg-[#131315]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={referenceUrl}
                    alt={referenceName || "色标参考图"}
                    className="h-full w-full object-cover"
                  />
                  <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/85 via-black/45 to-transparent px-2 py-1.5">
                    <span className="truncate text-[10px] text-[#E4E4E8]">
                      {referenceName || "当前色标参考"}
                    </span>
                    <button
                      type="button"
                      onClick={() => refInputRef.current?.click()}
                      className="shrink-0 rounded-[2px] border border-[#36363B] bg-[#1B1B1D]/90 px-1.5 py-0.5 text-[10px] text-[#DCDCE0] hover:border-[#C89352] hover:text-[#C89352]"
                    >
                      更换
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <EmptyDropZone
                compact
                multiple={false}
                title="拖入色标参考样片"
                subtitle="或点击下方按钮载入"
                icon={<Palette className="h-3.5 w-3.5" />}
                onFiles={(files) => {
                  if (files[0]) void handleLoadReferenceFile(files[0]);
                }}
              />
            )}

            <div className="grid grid-cols-2 gap-1.5">
              <DccButton
                size="xs"
                variant="secondary"
                icon={<Upload className="h-3 w-3" />}
                onClick={() => refInputRef.current?.click()}
              >
                本地上传色标
              </DccButton>
              <DccButton
                size="xs"
                variant="secondary"
                icon={<Droplets className="h-3 w-3 text-[#C89352]" />}
                onClick={handleLoadWarmSampleRef}
              >
                载入暖阳样片
              </DccButton>
              <DccButton
                size="xs"
                variant="secondary"
                className="col-span-2"
                disabled={deliverables.length === 0}
                icon={<Images className="h-3 w-3 text-[#C89352]" />}
                onClick={() => setRefPickerOpen(true)}
              >
                从成片中选择 ({deliverables.length})
              </DccButton>
            </div>

            {queueSource === "deliverables" && !referenceUrl && (
              <DccButton
                size="xs"
                variant="accent"
                icon={<Droplets className="h-3 w-3" />}
                className="w-full"
                onClick={handleLoadWarmSampleRef}
              >
                选用暖阳电影感色标
              </DccButton>
            )}

            {deliverables.length > 0 && (
              <div className="space-y-1">
                <span className="block text-[10px] text-[#7E7E86]">
                  快捷点选已有成片作参考色标
                </span>
                <DccSelect
                  ariaLabel="选择已有成片作参考色标"
                  value=""
                  onChange={(selectedId) => {
                    const card = deliverables.find((d) => d.id === selectedId);
                    const rev = getDeliveryRevision(card);
                    if (card && rev?.dataUrl) {
                      setReferenceUrl(rev.dataUrl);
                      setReferenceName(`成片：${card.title}`);
                      toast.success(`已将「${card.title}」设为统一色标`);
                    }
                  }}
                >
                  <option value="" className="bg-[#1B1B1D] text-[#8E8E96]">
                    选择已有成片作参考色标 ({deliverables.length})...
                  </option>
                  {deliverables.map((d) => (
                    <option
                      key={d.id}
                      value={d.id}
                      className="bg-[#1B1B1D] text-[#E4E4E8]"
                    >
                      {d.title}
                    </option>
                  ))}
                </DccSelect>
              </div>
            )}

            {/* Real CIE Lab Mean Readouts */}
            <div className="rounded-[2px] border border-[#262629] bg-[#111113] px-2 py-1.5">
              <div className="mb-1 flex items-center justify-between text-[10px] text-[#7E7E86]">
                <span>CIE L*a*b* 实测均值</span>
                {isSamplingRef && (
                  <span className="text-[#C89352]">采样中...</span>
                )}
              </div>
              <div className="dcc-mono grid grid-cols-3 gap-1 text-[11px]">
                <div className="rounded-[2px] bg-[#18181A] px-1.5 py-1 text-center">
                  <span className="mr-1 text-[10px] text-[#686870]">L*</span>
                  <span className="text-[#E4E4E8]">
                    {referenceLab ? referenceLab.lMean.toFixed(1) : "--"}
                  </span>
                </div>
                <div className="rounded-[2px] bg-[#18181A] px-1.5 py-1 text-center">
                  <span className="mr-1 text-[10px] text-[#686870]">a*</span>
                  <span className="text-[#E4E4E8]">
                    {referenceLab ? formatSigned(referenceLab.aMean) : "--"}
                  </span>
                </div>
                <div className="rounded-[2px] bg-[#18181A] px-1.5 py-1 text-center">
                  <span className="mr-1 text-[10px] text-[#686870]">b*</span>
                  <span className="text-[#E4E4E8]">
                    {referenceLab ? formatSigned(referenceLab.bMean) : "--"}
                  </span>
                </div>
              </div>
            </div>
          </PanelSection>

          {/* 2. Target Grading Queue */}
          <PanelSection
            title="待统色队列"
            badge={queueEntries.length}
            rightAction={
              <div className="flex items-center gap-1.5">
                {deliverables.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setQueuePickerOpen(true)}
                    className="text-[10px] text-[#C89352] hover:text-[#D4A162]"
                    title="从成片墙多选成片加入或定位至待统色队列"
                  >
                    从成片中选择
                  </button>
                )}
                {queueSource === "standalone" && (
                  <>
                    <button
                      type="button"
                      onClick={() => standaloneMoreInputRef.current?.click()}
                      className="text-[10px] text-[#9E9EA6] hover:text-[#E4E4E8]"
                      title="添加 1~50 张照片"
                    >
                      +加图
                    </button>
                    {standaloneItems.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setStandaloneItems([]);
                          setActiveStandaloneId(null);
                        }}
                        className="text-[10px] text-[#686870] hover:text-[#F0A0A4]"
                      >
                        清空
                      </button>
                    )}
                  </>
                )}
              </div>
            }
          >
            <input
              ref={standaloneMoreInputRef}
              type="file"
              accept="image/*"
              multiple
              className="sr-only"
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                if (files.length > 0) void handleAddStandaloneFiles(files);
                e.target.value = "";
              }}
            />

            {queueSource === "standalone" && (
              <div className="space-y-1.5">
                <EmptyDropZone
                  compact
                  title="拖入 1~50 张照片批量统色"
                  subtitle="支持拖入文件夹或本地多选"
                  icon={<ImagePlus className="h-3.5 w-3.5" />}
                  onFiles={handleAddStandaloneFiles}
                />
                <DccButton
                  size="xs"
                  variant="secondary"
                  loading={isLoadingSample}
                  icon={<SlidersHorizontal className="h-3 w-3 text-[#C89352]" />}
                  className="w-full"
                  onClick={handleLoadTestSamples}
                >
                  载入测试样张（3 张客片 + 暖阳色标）
                </DccButton>
              </div>
            )}

            {queueSource === "deliverables" && queueEntries.length === 0 && (
              <div className="space-y-2 rounded-[2px] border border-[#262629] bg-[#111113] p-2.5 text-center">
                <p className="text-[11px] text-[#8E8E96]">
                  当前暂无已生成成片。可先去生成成片，或直接载入测试样张体验实时统色。
                </p>
                <DccButton
                  size="xs"
                  variant="accent"
                  loading={isLoadingSample}
                  icon={<SlidersHorizontal className="h-3 w-3" />}
                  className="w-full"
                  onClick={handleLoadTestSamples}
                >
                  载入测试样张
                </DccButton>
              </div>
            )}

            {queueEntries.length > 0 && (
              <div className="space-y-1">
                {queueEntries.map((entry) => {
                  const isActive = entry.id === activeItemId;
                  const isRelayed = relayedIds.includes(entry.id);
                  const preview = previewsById[entry.id];
                  return (
                    <div
                      key={entry.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => selectQueueItem(entry.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          selectQueueItem(entry.id);
                        }
                      }}
                      className={`group flex items-center gap-2 rounded-[2px] border p-1.5 transition-colors cursor-pointer ${
                        isActive
                          ? "border-[#C89352] bg-[#242428]"
                          : "border-[#262629] bg-[#151517] hover:border-[#36363B] hover:bg-[#1E1E22]"
                      }`}
                    >
                      <div className="relative h-9 w-9 shrink-0 overflow-hidden rounded-[2px] border border-[#262629] bg-[#111113]">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={preview?.dataUrl || entry.url}
                          alt={entry.title}
                          className="h-full w-full object-cover"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1">
                          <span className="truncate text-[11px] font-medium text-[#E4E4E8]">
                            {entry.title}
                          </span>
                          {isRelayed && (
                            <span className="shrink-0 rounded-[2px] bg-[#C89352]/20 px-1 py-[1px] text-[9px] text-[#C89352]">
                              接力
                            </span>
                          )}
                        </div>
                        <div className="dcc-mono flex items-center justify-between text-[10px] text-[#7E7E86]">
                          <span>
                            {entry.width > 0
                              ? `${entry.width}×${entry.height}`
                              : "原图就绪"}
                          </span>
                          {preview ? (
                            <span className="text-[#C89352]">
                              {preview.elapsedMs}ms
                            </span>
                          ) : (
                            <span>待预览</span>
                          )}
                        </div>
                      </div>
                      {queueSource === "standalone" && (
                        <button
                          type="button"
                          title="移出队列"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemoveStandaloneItem(entry.id);
                          }}
                          className="opacity-0 group-hover:opacity-100 rounded-[2px] p-1 text-[#7E7E86] hover:bg-[#361D1F] hover:text-[#F0A0A4] transition-all"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </PanelSection>
        </div>
      </aside>

      {/* ================================================================== */}
      {/* CENTER CANVAS WELL (#131315): Split Compare / Cross-Page Grid      */}
      {/* ================================================================== */}
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[#131315]">
        {/* Top Canvas Toolbar */}
        <header className="flex h-[34px] shrink-0 items-center justify-between border-b border-[#0B0B0C] bg-[#18181A] px-3 gap-3">
          <div className="flex items-center gap-2">
            <SegmentedControl<ColorViewMode>
              size="xs"
              value={viewMode}
              onChange={setViewMode}
              options={[
                {
                  value: "compare",
                  label: "单张拉线对比",
                  icon: <Columns2 className="h-3 w-3" />,
                },
                {
                  value: "grid",
                  label: "整组跨页审片网格",
                  icon: <Grid2x2 className="h-3 w-3" />,
                  count: queueEntries.length > 0 ? queueEntries.length : undefined,
                },
              ]}
            />
            {viewMode === "compare" && (
              <button
                type="button"
                onClick={() => setSplitPct(50)}
                className="dcc-mono rounded-[2px] border border-[#262629] bg-[#111113] px-1.5 py-0.5 text-[10px] text-[#9E9EA6] hover:border-[#36363B] hover:text-[#E4E4E8]"
                title="点击复位对比线至 50%"
              >
                对比 {Math.round(splitPct)}%
              </button>
            )}
          </div>

          <div className="flex min-w-0 items-center gap-2 text-[11px]">
            {activeEntry && (
              <span className="truncate text-[#9E9EA6]">
                {activeEntry.title}
              </span>
            )}
            <span className="dcc-mono shrink-0 rounded-[2px] border border-[#262629] bg-[#111113] px-1.5 py-0.5 text-[10px] text-[#C89352]">
              {ALGORITHM_LABELS[params.algorithm].title}
            </span>
            {activePreview && (
              <span className="dcc-mono shrink-0 rounded-[2px] border border-[#262629] bg-[#111113] px-1.5 py-0.5 text-[10px] text-[#8E8E96]">
                {activePreview.elapsedMs}ms · 960px 实时
              </span>
            )}
            {(isPreviewingActive || isGridRendering) && (
              <span className="shrink-0 text-[10px] text-[#C89352]">
                计算中…
              </span>
            )}
          </div>
        </header>

        {/* Main Viewport */}
        <div className="relative flex-1 overflow-hidden">
          {queueEntries.length === 0 ? (
            <div className="flex h-full w-full items-center justify-center p-6">
              <div className="w-full max-w-[440px] space-y-3">
                <EmptyDropZone
                  title="拖入待统色照片或文件夹（支持 1~50 张）"
                  subtitle="CIE Lab / YCbCr 本地 12ms 像素级统色，人物肤色与白纱不偏色"
                  hint="也可切换左侧「成片队列」直接对生成成片进行无损统色"
                  onFiles={handleAddStandaloneFiles}
                />
                <div className="flex justify-center">
                  <DccButton
                    size="md"
                    variant="accent"
                    loading={isLoadingSample}
                    icon={<SlidersHorizontal className="h-3.5 w-3.5" />}
                    onClick={handleLoadTestSamples}
                  >
                    载入测试样张（1 秒体验实时无损调色）
                  </DccButton>
                </div>
              </div>
            </div>
          ) : viewMode === "compare" && activeEntry ? (
            <div className="flex h-full w-full items-center justify-center p-4">
              {!referenceUrl && (
                <div className="absolute top-3 left-1/2 z-20 -translate-x-1/2 flex items-center gap-2 rounded-[3px] border border-[#C89352]/40 bg-[#1B1B1D]/95 px-3 py-1.5 shadow-lg">
                  <span className="text-[11px] text-[#E4E4E8]">
                    尚未设置色标参考图，当前显示原片
                  </span>
                  <DccButton
                    size="xs"
                    variant="accent"
                    icon={<Droplets className="h-3 w-3" />}
                    onClick={handleLoadWarmSampleRef}
                  >
                    选用暖阳电影感色标
                  </DccButton>
                </div>
              )}

              <div
                ref={splitStageRef}
                onPointerDown={handleSplitPointerDown}
                onPointerMove={handleSplitPointerMove}
                onPointerUp={handleSplitPointerUp}
                onPointerCancel={handleSplitPointerUp}
                className="relative inline-flex max-h-full max-w-full cursor-ew-resize items-center justify-center overflow-hidden rounded-[2px] border border-[#262629] bg-[#0B0B0C] select-none touch-none shadow-2xl"
              >
                {/* Before (Left) */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={activeEntry.baseSourceUrl}
                  alt={`${activeEntry.title} 原片`}
                  className="block max-h-[calc(100vh-120px)] max-w-full object-contain pointer-events-none select-none"
                />

                {/* After (Right, clipped seamlessly along splitPct) */}
                {referenceUrl && activePreview && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={activePreview.dataUrl}
                    alt={`${activeEntry.title} 调色后`}
                    className="pointer-events-none absolute inset-0 h-full w-full object-contain select-none"
                    style={{ clipPath: `inset(0 0 0 ${splitPct}%)` }}
                  />
                )}

                {/* Corner Labels */}
                <div className="pointer-events-none absolute top-2 left-2 rounded-[2px] border border-[#262629] bg-[#111113]/85 px-2 py-0.5 text-[10px] text-[#DCDCE0]">
                  原片
                </div>
                <div className="pointer-events-none absolute top-2 right-2 rounded-[2px] border border-[#262629] bg-[#111113]/85 px-2 py-0.5 text-[10px] text-[#C89352]">
                  {referenceUrl && activePreview
                    ? `调色后 · ${activePreview.elapsedMs}ms`
                    : "待选择色标"}
                </div>

                {/* Vertical Draggable Divider */}
                {referenceUrl && activePreview && (
                  <div
                    className="pointer-events-none absolute inset-y-0 z-10 w-[1px] bg-[#E4E4E8]/90 shadow-[0_0_8px_rgba(0,0,0,0.8)]"
                    style={{ left: `${splitPct}%` }}
                  >
                    <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 flex h-7 w-5 items-center justify-center rounded-[2px] border border-[#C89352] bg-[#18181A]/95 text-[#C89352] shadow-md">
                      <Columns2 className="h-3 w-3" />
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* Cross-Page Review Grid Mode */
            <div className="h-full w-full overflow-y-auto p-3">
              {!referenceUrl && (
                <div className="mb-3 flex items-center justify-between rounded-[2px] border border-[#C89352]/40 bg-[#1B1B1D] px-3 py-2">
                  <span className="text-[11px] text-[#E4E4E8]">
                    请先载入色标参考图以生成整组跨页调色对比
                  </span>
                  <DccButton
                    size="xs"
                    variant="accent"
                    icon={<Droplets className="h-3 w-3" />}
                    onClick={handleLoadWarmSampleRef}
                  >
                    选用暖阳电影感色标
                  </DccButton>
                </div>
              )}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                {queueEntries.map((entry) => {
                  const preview = previewsById[entry.id];
                  const isActive = entry.id === activeItemId;
                  return (
                    <div
                      key={entry.id}
                      onClick={() => selectQueueItem(entry.id)}
                      onDoubleClick={() => {
                        selectQueueItem(entry.id);
                        setViewMode("compare");
                      }}
                      className={`group cursor-pointer overflow-hidden rounded-[2px] border bg-[#1B1B1D] transition-colors ${
                        isActive
                          ? "border-[#C89352]"
                          : "border-[#262629] hover:border-[#3A3A40]"
                      }`}
                    >
                      <div className="grid grid-cols-2 gap-[1px] bg-[#0B0B0C]">
                        <div className="relative aspect-[4/3] overflow-hidden bg-[#131315]">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={entry.baseSourceUrl}
                            alt={`${entry.title} 原片`}
                            className="h-full w-full object-cover"
                          />
                          <span className="absolute top-1 left-1 rounded-[2px] bg-black/70 px-1 py-[1px] text-[9px] text-[#DCDCE0]">
                            原片
                          </span>
                        </div>
                        <div className="relative aspect-[4/3] overflow-hidden bg-[#131315]">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={preview?.dataUrl || entry.url}
                            alt={`${entry.title} 调色后`}
                            className={`h-full w-full object-cover ${
                              !preview && referenceUrl ? "opacity-60" : ""
                            }`}
                          />
                          <span className="absolute top-1 right-1 rounded-[2px] bg-black/75 px-1 py-[1px] text-[9px] text-[#C89352]">
                            {preview
                              ? `调色 · ${preview.elapsedMs}ms`
                              : referenceUrl
                                ? "渲染中…"
                                : "无色标"}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center justify-between px-2 py-1.5 text-[11px]">
                        <span className="truncate font-medium text-[#DCDCE0]">
                          {entry.title}
                        </span>
                        <span className="dcc-mono shrink-0 text-[10px] text-[#7E7E86]">
                          双击拉线精看
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </main>

      {/* ================================================================== */}
      {/* RIGHT INSPECTOR (276px): 100% Real E3 Math Controls + Actions      */}
      {/* ================================================================== */}
      <aside className="flex w-[276px] shrink-0 flex-col overflow-hidden border-l border-[#0B0B0C] bg-[#1B1B1D]">
        <div className="flex-1 overflow-y-auto">
          {/* Algorithm & Intensity */}
          <PanelSection title="色彩迁移算法" badge="E3 本地数学">
            <div className="grid grid-cols-1 gap-1">
              {COLOR_ALGORITHMS.map((algo) => {
                const selected = params.algorithm === algo.id;
                const display = ALGORITHM_LABELS[algo.id];
                return (
                  <button
                    key={algo.id}
                    type="button"
                    onClick={() =>
                      setParams((prev) => ({ ...prev, algorithm: algo.id }))
                    }
                    className={`flex items-center justify-between rounded-[2px] border px-2 py-1.5 text-left transition-colors ${
                      selected
                        ? "border-[#C89352] bg-[#242428] text-[#E4E4E8]"
                        : "border-[#262629] bg-[#151517] text-[#A4A4AC] hover:border-[#36363B] hover:text-[#E4E4E8]"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="truncate text-[11px] font-medium">
                        {display.title}
                      </div>
                      <div className="truncate text-[10px] text-[#7E7E86]">
                        {display.subtitle}
                      </div>
                    </div>
                    {selected && (
                      <Check className="h-3.5 w-3.5 shrink-0 text-[#C89352]" />
                    )}
                  </button>
                );
              })}
            </div>

            <div className="pt-1">
              <ScrubSlider
                label="迁移总强度"
                value={params.intensity}
                min={0}
                max={100}
                step={1}
                defaultValue={DEFAULT_COLOR_PARAMS.intensity}
                unit="%"
                onChange={(intensity) =>
                  setParams((prev) => ({ ...prev, intensity }))
                }
              />
            </div>
          </PanelSection>

          {/* Subject & Dress Protection */}
          <PanelSection title="主体与礼服保护">
            <DccCheckbox
              checked={params.protectSubject}
              onChange={(protectSubject) =>
                setParams((prev) => ({ ...prev, protectSubject }))
              }
              label="保护人物肤色、白婚纱与纯黑暗部"
              description="基于 YCbCr 肤色椭圆域与高光/黑位中性权重抑制偏色"
            />
            <ScrubSlider
              label="保护权重"
              value={params.protectionStrength}
              min={0}
              max={100}
              step={1}
              defaultValue={DEFAULT_COLOR_PARAMS.protectionStrength}
              unit="%"
              disabled={!params.protectSubject}
              onChange={(protectionStrength) =>
                setParams((prev) => ({ ...prev, protectionStrength }))
              }
            />
          </PanelSection>

          {/* Zonal Grading */}
          <PanelSection
            title="分区微调"
            rightAction={
              <button
                type="button"
                disabled={!hasZonalChanges}
                onClick={resetZonalParams}
                className="inline-flex items-center gap-1 rounded-[2px] px-1 py-0.5 text-[10px] text-[#9E9EA6] hover:bg-[#242428] hover:text-[#C89352] disabled:opacity-40 disabled:pointer-events-none"
              >
                <RotateCcw className="h-2.5 w-2.5" />
                全部复位
              </button>
            }
          >
            <ScrubSlider
              label="高光"
              value={params.highlights}
              min={-50}
              max={50}
              step={1}
              defaultValue={0}
              onChange={(highlights) =>
                setParams((prev) => ({ ...prev, highlights }))
              }
            />
            <ScrubSlider
              label="阴影"
              value={params.shadows}
              min={-50}
              max={50}
              step={1}
              defaultValue={0}
              onChange={(shadows) =>
                setParams((prev) => ({ ...prev, shadows }))
              }
            />
            <ScrubSlider
              label="色温"
              value={params.temperature}
              min={-50}
              max={50}
              step={1}
              defaultValue={0}
              onChange={(temperature) =>
                setParams((prev) => ({ ...prev, temperature }))
              }
            />
            <ScrubSlider
              label="饱和度"
              value={params.saturation}
              min={-50}
              max={50}
              step={1}
              defaultValue={0}
              onChange={(saturation) =>
                setParams((prev) => ({ ...prev, saturation }))
              }
            />
          </PanelSection>
        </div>

        {/* Bottom Primary Action Bar */}
        <div className="shrink-0 space-y-2 border-t border-[#0B0B0C] bg-[#151517] p-2.5">
          <AutoSaveFolderHint workspace="color" />
          <div className="flex items-center justify-between text-[10px] text-[#7E7E86]">
            <span>全分辨率输出上限 4096px</span>
            <span className="dcc-mono uppercase">
              {settings.outputFormat}
            </span>
          </div>

          {queueSource === "deliverables" &&
            activeEntry?.deliverable &&
            (activeEntry.isColorGraded ||
              queueEntries.some((e) => e.isColorGraded)) && (
              <div className="space-y-1 rounded-[2px] border border-[#262629] bg-[#111113] p-1.5">
                <SegmentedControl<GradedHandlingMode>
                  fullWidth
                  size="xs"
                  value={gradedHandlingMode}
                  onChange={setGradedHandlingMode}
                  options={[
                    {
                      value: "regrade",
                      label: "重调当前调色",
                      title: "基于调色前底图原地更新当前版本，不叠脏色彩",
                    },
                    {
                      value: "stack",
                      label: "叠加新一层调色",
                      title: "在当前已调色画面上叠加新一层版本",
                    },
                  ]}
                />
                <div className="text-[10px] leading-[1.35] text-[#7E7E86]">
                  {gradedHandlingMode === "regrade"
                    ? "当前成片已调色：将基于干净底图原地无损更新当前调色版"
                    : "当前成片已调色：将在已调色画面上叠加追加为新版本"}
                </div>
              </div>
            )}

          {queueSource === "deliverables" && activeEntry?.deliverable && (
            <div className="flex gap-1.5">
              <DccButton
                size="md"
                variant="accent"
                className="flex-1"
                loading={isCommitting}
                disabled={!referenceUrl || isExporting}
                icon={<Layers className="h-3.5 w-3.5" />}
                onClick={() => void commitDeliverables([activeEntry])}
              >
                {activeEntry.isColorGraded && gradedHandlingMode === "regrade"
                  ? "更新当前调色版本"
                  : "保存为成片新版本"}
              </DccButton>
              {queueEntries.length > 1 && (
                <DccButton
                  size="md"
                  variant="secondary"
                  loading={isCommitting}
                  disabled={!referenceUrl || isExporting}
                  title="将当前配方全分辨率保存至队列中所有成片"
                  onClick={() => void commitDeliverables(queueEntries)}
                >
                  全部({queueEntries.length})
                </DccButton>
              )}
            </div>
          )}

          <div className="flex gap-1.5">
            {outputDirHandle ? (
              <>
                <DccButton
                  size="md"
                  variant="primary"
                  className="flex-1"
                  loading={isExporting}
                  disabled={!referenceUrl || queueEntries.length === 0 || isCommitting}
                  icon={<FolderOutput className="h-3.5 w-3.5" />}
                  title={`直接存入「${formatAutoSaveFolderPath(outputDirHandle.name, settings.autoSaveSubfolderMode, orderName, "color")}」`}
                  onClick={() => void handleBatchExport("dir")}
                >
                  存入「{formatAutoSaveSubdirLabel(settings.autoSaveSubfolderMode, orderName, "color") || "目录"}」({queueEntries.length})
                </DccButton>
                <DccButton
                  size="md"
                  variant="secondary"
                  loading={isExporting}
                  disabled={!referenceUrl || queueEntries.length === 0 || isCommitting}
                  icon={<FolderDown className="h-3.5 w-3.5" />}
                  title="打包下载全分辨率 ZIP"
                  onClick={() => void handleBatchExport("zip")}
                >
                  ZIP
                </DccButton>
              </>
            ) : (
              <DccButton
                size="md"
                variant={
                  queueSource === "deliverables" && activeEntry?.deliverable
                    ? "secondary"
                    : "accent"
                }
                className="w-full"
                loading={isExporting}
                disabled={!referenceUrl || queueEntries.length === 0 || isCommitting}
                icon={<FolderDown className="h-3.5 w-3.5" />}
                onClick={() => void handleBatchExport("zip")}
              >
                批量导出全部 / 打包 ZIP ({queueEntries.length})
              </DccButton>
            )}
          </div>
        </div>
      </aside>

      <DeliverablePickerModal
        open={refPickerOpen}
        onClose={() => setRefPickerOpen(false)}
        title="选择成片作为参考色标"
        onConfirm={(picked) => void handlePickReferenceDeliverable(picked)}
      />

      <DeliverablePickerModal
        open={queuePickerOpen}
        onClose={() => setQueuePickerOpen(false)}
        multiple
        title="从成片中选择待统色作品"
        onConfirm={handlePickQueueDeliverables}
      />
    </div>
  );
}
