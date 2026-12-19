"use client";

import { PhotoJobBadge } from "@/components/canvas/GenerationBatchBoard";

import { ImageOutputControls } from "@/components/ui/ImageOutputControls";
import { AutoSaveFolderHint } from "@/components/shell/AutoSaveFolderHint";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Check,
  Database,
  FolderUp,
  Images,
  Layers,
  Play,
  Plus,
  Trash2,
  Upload,
  User,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  SAMPLE_STUDIO_ASSETS,
  type IdentitySlotKey,
  type RawPhotoItem,
  type TaskScope,
} from "@/types/kada";
import { useKadaStore } from "@/store/kada-store";
import { COMMERCIAL_LIBRARIES } from "@/data/commercial-presets";
import {
  createKadaId,
  fileToDataUrl,
  readImageDimensions,
} from "@/lib/idb";
import {
  DccButton,
  DeliverablePickerModal,
  EmptyDropZone,
  PanelSection,
  collectImageFilesFromDataTransfer,
  type PickedDeliverableItem,
} from "@/components/ui/dcc-primitives";
import { StudioReviewStage } from "@/components/canvas/StudioReviewStage";

const MAX_TARGET_SAMPLES = 30;
const IDENTITY_LOCK_STORAGE_KEY = "kada.replicate.identityLock";

type IdentityLockMode = "balanced" | "strict";

const IDENTITY_LOCK_OPTIONS: readonly {
  id: IdentityLockMode;
  label: string;
  desc: string;
}[] = [
  {
    id: "balanced",
    label: "标准",
    desc: "换装换景更自然，人物身份保持一致",
  },
  {
    id: "strict",
    label: "严格锁脸",
    desc: "脸型、发型、年龄感优先贴近本人，样片造型可能减弱",
  },
];

interface TargetSampleItem {
  id: string;
  name: string;
  dataUrl: string;
  width: number;
  height: number;
  originTag: "upload" | "builtin" | "deliverable";
}

interface IdentitySlotDescriptor {
  key: IdentitySlotKey;
  label: string;
  shortLabel: string;
  requirementText: string;
  anchorDesc: string;
  compilerLabel: string;
}

const IDENTITY_SLOTS: IdentitySlotDescriptor[] = [
  {
    key: "face",
    label: "正面脸",
    shortLabel: "正脸",
    requirementText: "必填核心五官锚点",
    anchorDesc: "待上传（核心锚点）",
    compilerLabel:
      "人物正面脸照（核心身份唯一锁脸基准：严格锁定其脸型骨相、眉眼鼻唇间距比例、五官特征、神态气质与年龄感）",
  },
  {
    key: "full",
    label: "全身照",
    shortLabel: "全身",
    requirementText: "身材比例参考",
    anchorDesc: "可选补充",
    compilerLabel:
      "人物正面全身照（优先参考其头身比例、体态骨架、肤色基准及发型发长）",
  },
  {
    key: "side",
    label: "侧面照",
    shortLabel: "侧面",
    requirementText: "下颌与鼻梁轮廓参考",
    anchorDesc: "可选补充",
    compilerLabel:
      "人物侧面照（辅助补全下颌线轮廓、鼻梁高度、颅顶与侧脸立体骨相结构）",
  },
];

const QUICK_DETAIL_CHIPS: string[] = [
  "保留原眼镜",
  "保持微笑神态",
  "亚洲自然妆感",
  "保留耳饰细节",
  "自然皮肤毛孔肌理",
];

interface BuiltinSamplePreset {
  id: string;
  name: string;
  url: string;
}

function getCuratedCommercialSamples(): BuiltinSamplePreset[] {
  const presets: BuiltinSamplePreset[] = [
    {
      id: "builtin-warm-cinema",
      name: SAMPLE_STUDIO_ASSETS.warmCinemaSample.name,
      url: SAMPLE_STUDIO_ASSETS.warmCinemaSample.url,
    },
  ];

  const seenUrls = new Set<string>([SAMPLE_STUDIO_ASSETS.warmCinemaSample.url]);
  const oneClickThemes = COMMERCIAL_LIBRARIES["one-click"]?.themes ?? [];
  const smartBlendThemes = COMMERCIAL_LIBRARIES["smart-blend"]?.themes ?? [];

  for (const theme of [...oneClickThemes, ...smartBlendThemes]) {
    if (presets.length >= 9) break;
    const candidateUrl = theme.variants?.[0]?.imageUrl || theme.coverUrl;
    if (!candidateUrl || seenUrls.has(candidateUrl)) continue;
    seenUrls.add(candidateUrl);
    presets.push({
      id: `builtin-${theme.id}`,
      name: `${theme.name}.jpg`,
      url: candidateUrl,
    });
  }

  return presets;
}

const CURATED_COMMERCIAL_SAMPLES = getCuratedCommercialSamples();

function isImageFileName(file: File): boolean {
  if (file.type.startsWith("image/")) return true;
  return /\.(jpe?g|png|webp|bmp|gif|avif)$/i.test(file.name);
}

function stripExt(name: string): string {
  return name.replace(/\.[a-zA-Z0-9]+$/, "");
}

export function IdentityReplicateWorkspace(): React.JSX.Element {
  const {
    orderSessionId,
    outputDirHandle,
    resolveRawFullUrl,
    identityCard,
    setIdentitySlot,
    assignRawToIdentity,
    rawPool,
    deliverables,
    settings,
    enqueueGenerationBatch,
    jobs,
    setStageSourceMode,
    pendingReplicateSamples,
    clearPendingReplicateSamples,
  } = useKadaStore();

  const [assignScratchToOrder, setAssignScratchToOrder] = useState(false);

  // 模块私有目标样片队列（严格隔离，绝不混入全局 rawPool）
  const [targetSamples, setTargetSamples] = useState<TargetSampleItem[]>([]);

  const [prevSessionId, setPrevSessionId] = useState(orderSessionId);
  if (prevSessionId !== orderSessionId) {
    setPrevSessionId(orderSessionId);
    setAssignScratchToOrder(false);
    setTargetSamples((prev) =>
      prev.filter((item) => item.originTag !== "deliverable")
    );
  }
  const [selectedSampleId, setSelectedSampleId] = useState<string | null>(null);
  const [extraPrompt, setExtraPrompt] = useState<string>("");
  const [identityLock, setIdentityLock] =
    useState<IdentityLockMode>("balanced");

  // 槽位交互状态
  const [pickerSlot, setPickerSlot] = useState<IdentitySlotKey | null>(null);
  const [dragOverSlot, setDragOverSlot] = useState<IdentitySlotKey | null>(null);
  const [isQueueDragOver, setIsQueueDragOver] = useState(false);
  const [showCommercialLibrary, setShowCommercialLibrary] = useState(false);
  const [samplePickerOpen, setSamplePickerOpen] = useState(false);
  const [isSubmittingBatch, setIsSubmittingBatch] = useState(false);
  const [runningSampleId, setRunningSampleId] = useState<string | null>(null);

  const slotFileInputRef = useRef<HTMLInputElement>(null);
  const activeUploadSlotRef = useRef<IdentitySlotKey>("face");
  const sampleFileInputRef = useRef<HTMLInputElement>(null);
  const queueDragDepthRef = useRef(0);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const saved = window.localStorage.getItem(IDENTITY_LOCK_STORAGE_KEY);
        if (saved === "strict") {
          setIdentityLock("strict");
        }
      } catch {
        // Ignore storage access errors
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const handleIdentityLockChange = useCallback((next: IdentityLockMode) => {
    setIdentityLock(next);
    try {
      window.localStorage.setItem(IDENTITY_LOCK_STORAGE_KEY, next);
    } catch {
      // Ignore storage access errors
    }
  }, []);

  // 消费跨模块接力 pendingReplicateSamples（严禁写入 useState 初始值）
  useEffect(() => {
    if (!pendingReplicateSamples) return;
    const payload = pendingReplicateSamples;
    const timer = window.setTimeout(() => {
      clearPendingReplicateSamples();
      void (async () => {
        const prepared = await Promise.all(
          payload.items.map(async (item): Promise<TargetSampleItem | null> => {
            if (!item.dataUrl) return null;
            let width = item.width ?? 0;
            let height = item.height ?? 0;
            if (width <= 0 || height <= 0) {
              const dims = await readImageDimensions(item.dataUrl).catch(() => ({
                width: 0,
                height: 0,
              }));
              width = dims.width;
              height = dims.height;
            }
            return {
              id: createKadaId("sample"),
              name: item.name,
              dataUrl: item.dataUrl,
              width,
              height,
              originTag: "deliverable",
            };
          })
        );
        if (!isMountedRef.current) return;
        const valid = prepared.filter(
          (item): item is TargetSampleItem => item !== null
        );
        if (valid.length === 0) return;

        let addedList: TargetSampleItem[] = [];
        let reachedCap = false;
        setTargetSamples((prev) => {
          const remaining = MAX_TARGET_SAMPLES - prev.length;
          if (remaining <= 0) {
            reachedCap = true;
            return prev;
          }
          const seen = new Set(prev.map((s) => s.dataUrl));
          const deduped = valid.filter((item) => !seen.has(item.dataUrl));
          addedList = deduped.slice(0, remaining);
          return [...prev, ...addedList].slice(0, MAX_TARGET_SAMPLES);
        });

        if (reachedCap) {
          toast.warning(`目标样片队列已达上限 ${MAX_TARGET_SAMPLES} 张`);
        } else if (addedList.length > 0) {
          setSelectedSampleId(addedList[0].id);
          setStageSourceMode("preview");
          toast.success(`已载入 ${addedList.length} 张成片作为复刻参考样片`);
        } else {
          const firstExisting = valid[0];
          setStageSourceMode("preview");
          if (firstExisting) {
            toast.info("所选样片已在队列中");
          }
        }
      })();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [pendingReplicateSamples, clearPendingReplicateSamples, setStageSourceMode]);

  const activeReplicateJobs = useMemo(
    () =>
      jobs.filter(
        (j) =>
          j.workspace === "replicate" &&
          (j.status === "queued" || j.status === "processing")
      ),
    [jobs]
  );

  const hasAnyIdentity = Boolean(
    identityCard.face || identityCard.full || identityCard.side
  );
  const hasSamples = targetSamples.length > 0;
  const isBusy = isSubmittingBatch || runningSampleId !== null;
  const canSubmit = hasAnyIdentity && hasSamples && !isBusy;

  const disabledReason = useMemo(() => {
    if (!hasAnyIdentity && !hasSamples) {
      return "请先传入至少 1 张客户三视图并添加目标样片";
    }
    if (!hasAnyIdentity) {
      return "请至少传入 1 张客户身份图（建议优先上传正面脸）";
    }
    if (!hasSamples) {
      return "请先在左侧添加 1~30 张目标样片";
    }
    return "";
  }, [hasAnyIdentity, hasSamples]);

  // ------------------------------------------------------------------------
  // 客户三视图身份卡槽操作
  // ------------------------------------------------------------------------

  const triggerSlotUpload = useCallback((slot: IdentitySlotKey) => {
    activeUploadSlotRef.current = slot;
    slotFileInputRef.current?.click();
  }, []);

  const handleSlotFileInputChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file || !isImageFileName(file)) return;
      const targetSlot = activeUploadSlotRef.current;
      try {
        await setIdentitySlot(targetSlot, file);
        setPickerSlot(null);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "读取身份照失败");
      }
    },
    [setIdentitySlot]
  );

  const handleSlotDrop = useCallback(
    async (slot: IdentitySlotKey, e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      setDragOverSlot(null);
      const files = await collectImageFilesFromDataTransfer(e.dataTransfer);
      const imageFile = files.find(isImageFileName);
      if (!imageFile) return;
      try {
        await setIdentitySlot(slot, imageFile);
        setPickerSlot(null);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "导入身份照失败");
      }
    },
    [setIdentitySlot]
  );

  const handlePickRawForSlot = useCallback(
    (rawItem: RawPhotoItem) => {
      if (!pickerSlot) return;
      assignRawToIdentity(rawItem.id, pickerSlot);
      setPickerSlot(null);
    },
    [assignRawToIdentity, pickerSlot]
  );

  // ------------------------------------------------------------------------
  // 目标样片队列管理（模块私有，严禁污染 rawPool）
  // ------------------------------------------------------------------------

  const appendSampleFiles = useCallback(
    async (files: File[]) => {
      const imageFiles = files.filter(isImageFileName);
      if (imageFiles.length === 0) return;

      const remaining = MAX_TARGET_SAMPLES - targetSamples.length;
      if (remaining <= 0) {
        toast.warning(`目标样片队列已达上限 ${MAX_TARGET_SAMPLES} 张`);
        return;
      }

      const accepted = imageFiles.slice(0, remaining);
      if (imageFiles.length > remaining) {
        toast.info(
          `队列最多容纳 ${MAX_TARGET_SAMPLES} 张，已截取前 ${remaining} 张导入`
        );
      }

      const prepared = await Promise.all(
        accepted.map(async (file): Promise<TargetSampleItem | null> => {
          try {
            const dataUrl = await fileToDataUrl(file);
            const dims = await readImageDimensions(dataUrl);
            return {
              id: createKadaId("sample"),
              name: file.name,
              dataUrl,
              width: dims.width,
              height: dims.height,
              originTag: "upload",
            };
          } catch {
            return null;
          }
        })
      );

      const validItems = prepared.filter(
        (item): item is TargetSampleItem => item !== null
      );
      if (validItems.length > 0) {
        setTargetSamples((prev) =>
          [...prev, ...validItems].slice(0, MAX_TARGET_SAMPLES)
        );
        setSelectedSampleId(validItems[0].id);
        setStageSourceMode("preview");
      }
    },
    [targetSamples.length, setStageSourceMode]
  );

  const appendBuiltinSamples = useCallback(
    async (presets: BuiltinSamplePreset[], silentIfDuplicate = false) => {
      const existingUrls = new Set(targetSamples.map((s) => s.dataUrl));
      const remaining = MAX_TARGET_SAMPLES - targetSamples.length;
      if (remaining <= 0) {
        if (!silentIfDuplicate) {
          toast.warning(`目标样片队列已达上限 ${MAX_TARGET_SAMPLES} 张`);
        }
        return;
      }

      const candidates = presets
        .filter((p) => !existingUrls.has(p.url))
        .slice(0, remaining);

      if (candidates.length === 0) {
        if (!silentIfDuplicate) {
          toast.info("所选内置测试样片已在队列中");
        }
        return;
      }

      const loaded = await Promise.all(
        candidates.map(async (preset): Promise<TargetSampleItem> => {
          const dims = await readImageDimensions(preset.url);
          return {
            id: createKadaId("sample"),
            name: preset.name,
            dataUrl: preset.url,
            width: dims.width,
            height: dims.height,
            originTag: "builtin",
          };
        })
      );

      setTargetSamples((prev) => {
        const seen = new Set(prev.map((s) => s.dataUrl));
        const deduped = loaded.filter((item) => !seen.has(item.dataUrl));
        return [...prev, ...deduped].slice(0, MAX_TARGET_SAMPLES);
      });
      if (loaded.length > 0) {
        setSelectedSampleId(loaded[0].id);
        setStageSourceMode("preview");
      }
    },
    [targetSamples, setStageSourceMode]
  );

  const handleSampleFileInputChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(e.target.files ?? []);
      e.target.value = "";
      await appendSampleFiles(files);
    },
    [appendSampleFiles]
  );

  const handleQueueDragEnter = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    queueDragDepthRef.current += 1;
    setIsQueueDragOver(true);
  }, []);

  const handleQueueDragOver = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "copy";
  }, []);

  const handleQueueDragLeave = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    queueDragDepthRef.current = Math.max(0, queueDragDepthRef.current - 1);
    if (queueDragDepthRef.current === 0) {
      setIsQueueDragOver(false);
    }
  }, []);

  const handleQueueDrop = useCallback(
    async (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      queueDragDepthRef.current = 0;
      setIsQueueDragOver(false);
      const files = await collectImageFilesFromDataTransfer(e.dataTransfer);
      await appendSampleFiles(files);
    },
    [appendSampleFiles]
  );

  const removeSample = useCallback((id: string) => {
    setTargetSamples((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearSamples = useCallback(() => {
    setTargetSamples([]);
  }, []);

  const handlePickSamplesFromDeliverables = useCallback(
    async (picked: PickedDeliverableItem[]) => {
      if (picked.length === 0) return;
      const prepared = await Promise.all(
        picked.map(async (p): Promise<TargetSampleItem> => {
          let width = p.revision.width ?? 0;
          let height = p.revision.height ?? 0;
          if (width <= 0 || height <= 0) {
            const dims = await readImageDimensions(p.revision.dataUrl).catch(
              () => ({ width: 0, height: 0 })
            );
            width = dims.width;
            height = dims.height;
          }
          return {
            id: createKadaId("sample"),
            name: p.card.title,
            dataUrl: p.revision.dataUrl,
            width,
            height,
            originTag: "deliverable",
          };
        })
      );
      if (!isMountedRef.current) return;

      let addedList: TargetSampleItem[] = [];
      let reachedCap = false;
      setTargetSamples((prev) => {
        const remaining = MAX_TARGET_SAMPLES - prev.length;
        if (remaining <= 0) {
          reachedCap = true;
          return prev;
        }
        const seen = new Set(prev.map((s) => s.dataUrl));
        const deduped = prepared.filter((item) => !seen.has(item.dataUrl));
        addedList = deduped.slice(0, remaining);
        return [...prev, ...addedList].slice(0, MAX_TARGET_SAMPLES);
      });

      if (reachedCap) {
        toast.warning(`目标样片队列已达上限 ${MAX_TARGET_SAMPLES} 张`);
      } else if (addedList.length > 0) {
        setSelectedSampleId(addedList[0].id);
        setStageSourceMode("preview");
        toast.success(`已选入 ${addedList.length} 张成片作为复刻参考样片`);
      } else {
        toast.info("所选成片已在目标样片队列中");
      }
    },
    [setStageSourceMode]
  );

  // ------------------------------------------------------------------------
  // 细节补充快捷词条
  // ------------------------------------------------------------------------

  const handleAppendQuickChip = useCallback((phrase: string) => {
    setExtraPrompt((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return phrase;
      if (trimmed.includes(phrase)) return prev;
      const sep = /[，,。.；;\n]$/.test(trimmed) ? "" : "，";
      return `${trimmed}${sep}${phrase}`;
    });
  }, []);

  // ------------------------------------------------------------------------
  // 锁脸复刻批量/单张提交（严格对齐 buildSampleReplicationPrompt 槽位契约）
  // ------------------------------------------------------------------------

  const hasOrderIdentity = useMemo(
    () =>
      IDENTITY_SLOTS.some(
        (slot) => identityCard[slot.key]?.sourceKind === "order"
      ),
    [identityCard]
  );

  const replicateTaskScope: TaskScope =
    outputDirHandle && (hasOrderIdentity || assignScratchToOrder)
      ? "order"
      : "scratch";

  const submitSamples = useCallback(
    async (samplesToRun: TargetSampleItem[], singleSampleId?: string) => {
      const slotEntries = IDENTITY_SLOTS.map((slot) => ({
        slot,
        item: identityCard[slot.key],
      })).filter(
        (entry): entry is { slot: IdentitySlotDescriptor; item: RawPhotoItem } =>
          Boolean(entry.item?.dataUrl)
      );
      if (slotEntries.length === 0) {
        toast.error("请至少传入 1 张客户三视图身份照");
        return;
      }
      if (samplesToRun.length === 0) {
        toast.error("请先添加至少 1 张目标样片");
        return;
      }

      if (singleSampleId) {
        setRunningSampleId(singleSampleId);
      } else {
        setIsSubmittingBatch(true);
      }

      try {
        const resolvedRefs = await Promise.all(
          slotEntries.map(async ({ slot, item }) => ({
            key: slot.key,
            url: await resolveRawFullUrl(item.id, item.dataUrl),
            label: slot.compilerLabel,
          }))
        );
        const trimmedPrompt = extraPrompt.trim();
        const referenceDataUrls = resolvedRefs.map((r) => r.url);
        const referenceLabels = resolvedRefs.map((r) => r.label);
        // 真脸安全红线：originFaceUrl 严格只取当前客户三视图身份卡，绝不继承样片自带旧人脸
        const originFaceUrl =
          resolvedRefs.find((r) => r.key === "face")?.url ||
          resolvedRefs.find((r) => r.key === "full")?.url ||
          resolvedRefs.find((r) => r.key === "side")?.url;
        const originRawId = identityCard.face?.id;

        const tasks = samplesToRun.map((sample) => ({
          sourceItemId: sample.id,
          title: `锁脸复刻 · ${stripExt(sample.name)}`,
          sourceName: sample.name,
          workspace: "replicate" as const,
          mode: "sample-replication",
          scope: replicateTaskScope,
          originRawId,
          originFaceUrl,
          compareBaseUrl: sample.dataUrl,
          inputDataUrl: sample.dataUrl,
          stage: "e1-gen" as const,
          revisionLabel: "锁脸复刻",
          payload: {
            mode: "sample-replication",
            sourceDataUrl: sample.dataUrl,
            referenceDataUrls,
            referenceLabels,
            identityLock,
            prompt: trimmedPrompt,
            ratio: settings.ratio,
            resolution: settings.resolution,
            modelId: settings.imageModelId,
          },
        }));

        const produced = await enqueueGenerationBatch(tasks);
        if (produced.length === tasks.length) {
          toast.success(`锁脸复刻完成 ${produced.length}/${tasks.length} 张`);
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "锁脸复刻执行异常");
      } finally {
        if (singleSampleId) {
          setRunningSampleId(null);
        } else {
          setIsSubmittingBatch(false);
        }
      }
    },
    [
      enqueueGenerationBatch,
      extraPrompt,
      identityCard,
      identityLock,
      replicateTaskScope,
      resolveRawFullUrl,
      settings.ratio,
      settings.imageModelId,
      settings.resolution,
    ]
  );

  const handleRunSingle = useCallback(
    (sample: TargetSampleItem) => {
      void submitSamples([sample], sample.id);
    },
    [submitSamples]
  );

  const handleRunBatch = useCallback(() => {
    void submitSamples(targetSamples);
  }, [submitSamples, targetSamples]);

  const filledSlotCount = useMemo(
    () => IDENTITY_SLOTS.filter((s) => Boolean(identityCard[s.key])).length,
    [identityCard]
  );

  const activeSampleIndex = useMemo(() => {
    if (targetSamples.length === 0) return -1;
    const idx = targetSamples.findIndex((s) => s.id === selectedSampleId);
    return idx >= 0 ? idx : 0;
  }, [targetSamples, selectedSampleId]);

  const activeSample =
    activeSampleIndex >= 0 ? targetSamples[activeSampleIndex] ?? null : null;

  const activeSampleDeliverables = useMemo(
    () =>
      activeSample
        ? deliverables.filter(
            (d) =>
              d.sourceWorkspace === "replicate" &&
              d.compareBaseUrl === activeSample.dataUrl
          )
        : [],
    [deliverables, activeSample]
  );

  return (
    <div className="flex flex-1 min-h-0 min-w-0 bg-[#131315] text-[#E4E4E8]">
      {/* ================================================================== */}
      {/* 左栏 280px：客户三视图身份卡 + 目标样片队列                          */}
      {/* ================================================================== */}
      <aside className="w-[280px] shrink-0 flex flex-col bg-[#1B1B1D] border-r border-[#0B0B0C] min-h-0">
        <div className="flex-1 min-h-0 overflow-y-auto">
          {/* 1. 客户三视图身份卡 */}
          <PanelSection
            title="客户三视图身份卡"
            badge={`${filledSlotCount}/3`}
          >
            <input
              ref={slotFileInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => void handleSlotFileInputChange(e)}
              className="sr-only"
            />

            <div className="grid grid-cols-3 gap-1.5">
              {IDENTITY_SLOTS.map((slot) => {
                const item = identityCard[slot.key];
                const isDragOver = dragOverSlot === slot.key;
                const isPickerOpen = pickerSlot === slot.key;

                return (
                  <div
                    key={slot.key}
                    onDragEnter={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setDragOverSlot(slot.key);
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      e.dataTransfer.dropEffect = "copy";
                    }}
                    onDragLeave={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setDragOverSlot((curr) =>
                        curr === slot.key ? null : curr
                      );
                    }}
                    onDrop={(e) => void handleSlotDrop(slot.key, e)}
                    className={`flex flex-col rounded-[2px] border bg-[#111113] overflow-hidden transition-colors ${
                      isDragOver
                        ? "border-[#C89352] bg-[#C89352]/[0.08]"
                        : item
                        ? "border-[#323238]"
                        : "border-[#262629]"
                    }`}
                  >
                    {/* 肖像卡槽预览/上传区 */}
                    <div className="relative aspect-[3/4] w-full bg-[#151517] group">
                      {item ? (
                        <>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={item.dataUrl}
                            alt={slot.label}
                            onClick={() => triggerSlotUpload(slot.key)}
                            title={`${slot.label}（${item.name}），点击替换`}
                            className="h-full w-full object-cover cursor-pointer"
                          />
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void setIdentitySlot(slot.key, null);
                            }}
                            title={`清空${slot.label}`}
                            aria-label={`清空${slot.label}`}
                            className="absolute top-1 right-1 h-4 w-4 rounded-[2px] bg-[#111113]/85 border border-[#2C2C30] text-[#B4B4BC] hover:bg-[#361D1F] hover:border-[#613034] hover:text-[#F0A0A4] flex items-center justify-center transition-colors"
                          >
                            <X className="h-2.5 w-2.5" />
                          </button>
                          <span className="absolute bottom-1 left-1 px-1 py-[1px] rounded-[2px] bg-[#111113]/85 text-[9px] text-[#DCDCE0] leading-none">
                            {slot.shortLabel}
                          </span>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => triggerSlotUpload(slot.key)}
                          title={`点击上传或拖入${slot.label}（${slot.requirementText}）`}
                          className="h-full w-full flex flex-col items-center justify-center gap-1 px-1 text-center hover:bg-[#1A1A1E] transition-colors"
                        >
                          <User className="h-4 w-4 text-[#686870]" />
                          <span className="text-[11px] font-medium text-[#C8C8D0] leading-tight">
                            {slot.label}
                          </span>
                          <span className="text-[9px] text-[#7E7E86] leading-tight">
                            {slot.key === "face" ? "必填 · 点击/拖放" : "可选 · 点击/拖放"}
                          </span>
                        </button>
                      )}
                    </div>

                    {/* 槽位底栏：从客片池点选 / 上传 */}
                    <div className="flex items-center border-t border-[#222226] bg-[#161618]">
                      <button
                        type="button"
                        onClick={() =>
                          setPickerSlot((curr) =>
                            curr === slot.key ? null : slot.key
                          )
                        }
                        title={`从当前客片池(${rawPool.length}张)点选设为${slot.label}`}
                        className={`flex-1 h-[20px] px-1 text-[10px] inline-flex items-center justify-center gap-0.5 transition-colors ${
                          isPickerOpen
                            ? "bg-[#2A2A2F] text-[#C89352]"
                            : "text-[#9E9EA6] hover:bg-[#222226] hover:text-[#E4E4E8]"
                        }`}
                      >
                        <Images className="h-2.5 w-2.5 shrink-0" />
                        <span className="truncate">客片池</span>
                      </button>
                      <span className="h-3 w-[1px] bg-[#242428]" />
                      <button
                        type="button"
                        onClick={() => triggerSlotUpload(slot.key)}
                        title={`上传本地${slot.label}`}
                        aria-label={`上传${slot.label}`}
                        className="h-[20px] w-[22px] shrink-0 text-[#8E8E96] hover:bg-[#222226] hover:text-[#E4E4E8] flex items-center justify-center transition-colors"
                      >
                        <Upload className="h-2.5 w-2.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* 内联客片池快速点选器 */}
            {pickerSlot && (
              <div className="rounded-[2px] border border-[#2C2C32] bg-[#111113] p-1.5 space-y-1.5">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] text-[#C8C8D0] truncate">
                    从客片池设入「
                    {IDENTITY_SLOTS.find((s) => s.key === pickerSlot)?.label}」
                  </span>
                  <button
                    type="button"
                    onClick={() => setPickerSlot(null)}
                    className="h-4 w-4 rounded-[2px] text-[#7E7E86] hover:bg-[#242428] hover:text-[#E4E4E8] flex items-center justify-center"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </div>

                {rawPool.length === 0 ? (
                  <div className="py-2 text-center text-[10px] text-[#7E7E86]">
                    客片池暂无照片，可直接在上方卡槽上传或拖入照片
                  </div>
                ) : (
                  <div className="grid grid-cols-4 gap-1 max-h-[120px] overflow-y-auto">
                    {rawPool.map((raw) => {
                      const isCurrent =
                        identityCard[pickerSlot]?.id === raw.id;
                      return (
                        <button
                          key={raw.id}
                          type="button"
                          onClick={() => handlePickRawForSlot(raw)}
                          title={raw.name}
                          className={`relative aspect-square rounded-[2px] overflow-hidden border transition-colors ${
                            isCurrent
                              ? "border-[#C89352]"
                              : "border-[#262629] hover:border-[#686870]"
                          }`}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={raw.dataUrl}
                            alt={raw.name}
                            className="h-full w-full object-cover"
                          />
                          {isCurrent && (
                            <span className="absolute top-0.5 right-0.5 h-3.5 w-3.5 rounded-[2px] bg-[#C89352] text-[#111113] flex items-center justify-center">
                              <Check className="h-2.5 w-2.5" strokeWidth={3} />
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </PanelSection>

          {/* 2. 目标样片队列 (模块私有，最多30张) */}
          <PanelSection
            title="目标样片队列"
            badge={`${targetSamples.length}/${MAX_TARGET_SAMPLES}`}
            rightAction={
              targetSamples.length > 0 ? (
                <button
                  type="button"
                  onClick={clearSamples}
                  title="清空目标样片队列"
                  className="h-[20px] px-1.5 rounded-[2px] text-[10px] text-[#9E9EA6] hover:bg-[#361D1F] hover:text-[#F0A0A4] transition-colors inline-flex items-center gap-0.5"
                >
                  <Trash2 className="h-2.5 w-2.5" />
                  <span>清空</span>
                </button>
              ) : null
            }
          >
            <input
              ref={sampleFileInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={(e) => void handleSampleFileInputChange(e)}
              className="sr-only"
            />

            {/* 样片队列操作条 */}
            <div className="space-y-1">
              <div className="flex items-center gap-1">
                <DccButton
                  variant="secondary"
                  size="xs"
                  icon={<Plus className="h-3 w-3" />}
                  onClick={() => sampleFileInputRef.current?.click()}
                  disabled={targetSamples.length >= MAX_TARGET_SAMPLES}
                  className="flex-1 min-w-0"
                >
                  {targetSamples.length > 0 ? "继续上传样片" : "上传样片"}
                </DccButton>
                <DccButton
                  variant="secondary"
                  size="xs"
                  icon={<Images className="h-3 w-3 text-[#C89352]" />}
                  onClick={() => setSamplePickerOpen(true)}
                  disabled={
                    deliverables.length === 0 ||
                    targetSamples.length >= MAX_TARGET_SAMPLES
                  }
                  title="从成片墙挑选成片作为复刻参考样片"
                  className="flex-1 min-w-0"
                >
                  从成片中选择
                </DccButton>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setShowCommercialLibrary((v) => !v)}
                  title="从内置商业样片库挑选单张"
                  className={`h-[22px] px-2 rounded-[2px] border text-[10px] inline-flex items-center justify-center gap-1 transition-colors flex-1 ${
                    showCommercialLibrary
                      ? "border-[#C89352] bg-[#2A2A2F] text-[#C89352]"
                      : "border-[#343439] bg-[#242428] text-[#B4B4BC] hover:text-[#E4E4E8]"
                  }`}
                >
                  <Database className="h-3 w-3" />
                  <span>样片库</span>
                </button>
              </div>
            </div>

            {/* 可展开的内置商业样片快捷挑样抽屉 */}
            {showCommercialLibrary && (
              <div className="rounded-[2px] border border-[#2C2C32] bg-[#111113] p-1.5 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] text-[#B4B4BC]">
                    点选商业样片加入队列（不入客片池）
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowCommercialLibrary(false)}
                    className="h-4 w-4 rounded-[2px] text-[#7E7E86] hover:bg-[#242428] hover:text-[#E4E4E8] flex items-center justify-center"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-1 max-h-[168px] overflow-y-auto">
                  {CURATED_COMMERCIAL_SAMPLES.map((preset) => {
                    const alreadyAdded = targetSamples.some(
                      (s) => s.dataUrl === preset.url
                    );
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        disabled={
                          alreadyAdded ||
                          targetSamples.length >= MAX_TARGET_SAMPLES
                        }
                        onClick={() => void appendBuiltinSamples([preset], false)}
                        title={preset.name}
                        className={`relative aspect-[3/4] rounded-[2px] overflow-hidden border text-left transition-colors ${
                          alreadyAdded
                            ? "border-[#C89352] opacity-70 cursor-default"
                            : "border-[#262629] hover:border-[#C89352]"
                        }`}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={preset.url}
                          alt={preset.name}
                          className="h-full w-full object-cover"
                        />
                        <span className="absolute inset-x-0 bottom-0 bg-[#111113]/85 px-1 py-0.5 text-[9px] text-[#DCDCE0] truncate">
                          {stripExt(preset.name)}
                        </span>
                        {alreadyAdded && (
                          <span className="absolute top-0.5 right-0.5 h-3.5 w-3.5 rounded-[2px] bg-[#C89352] text-[#111113] flex items-center justify-center">
                            <Check className="h-2.5 w-2.5" strokeWidth={3} />
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 样片网格 / 拖放空区 */}
            <div
              onDragEnter={handleQueueDragEnter}
              onDragOver={handleQueueDragOver}
              onDragLeave={handleQueueDragLeave}
              onDrop={(e) => void handleQueueDrop(e)}
              className={`rounded-[2px] transition-colors ${
                isQueueDragOver && targetSamples.length > 0
                  ? "ring-1 ring-[#C89352] bg-[#C89352]/[0.05]"
                  : ""
              }`}
            >
              {targetSamples.length === 0 ? (
                <EmptyDropZone
                  compact
                  icon={<FolderUp className="h-3.5 w-3.5" />}
                  title="拖入外部样片或文件夹"
                  subtitle="点击上传 · 最多 30 张"
                  hint="仅作构图光影模板，绝不混入客片池"
                  onFiles={(files) => void appendSampleFiles(files)}
                />
              ) : (
                <div className="grid grid-cols-2 gap-[6px]">
                  {targetSamples.map((sample, idx) => {
                    const isThisRunning = runningSampleId === sample.id;
                    const isSampleActive = activeSample?.id === sample.id;
                    return (
                      <div
                        key={sample.id}
                        onClick={() => {
                          setSelectedSampleId(sample.id);
                          setStageSourceMode("preview");
                        }}
                        className={`group flex cursor-pointer flex-col rounded-[2px] border bg-[#111113] overflow-hidden transition-colors ${
                          isSampleActive
                            ? "border-[#C89352]"
                            : "border-[#262629] hover:border-[#3A3A40]"
                        }`}
                      >
                        <div className="relative aspect-[3/4] w-full bg-[#151517]">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={sample.dataUrl}
                            alt={sample.name}
                            className="h-full w-full object-cover"
                          />
                          <PhotoJobBadge sourceItemId={sample.id} />
                          <span className="dcc-mono absolute top-1 left-1 px-1 py-[1px] rounded-[2px] bg-[#111113]/85 text-[9px] text-[#C8C8D0] leading-none">
                            #{String(idx + 1).padStart(2, "0")}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeSample(sample.id);
                            }}
                            title={`移除 ${sample.name}`}
                            aria-label={`移除 ${sample.name}`}
                            className="absolute top-1 right-1 h-4 w-4 rounded-[2px] bg-[#111113]/85 border border-[#2C2C30] text-[#9E9EA6] hover:bg-[#361D1F] hover:border-[#613034] hover:text-[#F0A0A4] flex items-center justify-center transition-colors"
                          >
                            <X className="h-2.5 w-2.5" />
                          </button>
                        </div>

                        <div className="flex items-center justify-between gap-1 px-1.5 py-1 border-t border-[#222226] bg-[#161618]">
                          <span
                            title={sample.name}
                            className="min-w-0 flex-1 truncate text-[10px] text-[#B4B4BC]"
                          >
                            {stripExt(sample.name)}
                          </span>
                          <button
                            type="button"
                            disabled={!hasAnyIdentity || isBusy}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRunSingle(sample);
                            }}
                            title={
                              hasAnyIdentity
                                ? `仅用当前身份卡试跑「${sample.name}」`
                                : "请先传入客户三视图"
                            }
                            className="h-[18px] px-1.5 shrink-0 rounded-[2px] border border-[#343439] bg-[#242428] text-[10px] text-[#DCDCE0] hover:border-[#C89352] hover:text-[#FFFFFF] disabled:opacity-40 disabled:pointer-events-none transition-colors"
                          >
                            {isThisRunning ? "生成中" : "试跑"}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </PanelSection>
        </div>
      </aside>

      {/* ================================================================== */}
      {/* 中央审片区：复用 StudioReviewStage                                  */}
      {/* ================================================================== */}
      <main className="flex-1 min-w-0 min-h-0 flex flex-col">
        <StudioReviewStage
          emptyHint="左侧锁入客户三视图并添加目标样片，一键换人复刻"
          splitDropZones={{
            left: {
              label: "设为人物身份参考",
              hint: "按正脸 → 全身 → 侧脸顺位填入",
              onDrop: async (files) => {
                const img = files.find(isImageFileName);
                if (!img) {
                  toast.warning("请拖入 JPG / PNG / WebP 身份照");
                  return;
                }
                const targetSlot =
                  IDENTITY_SLOTS.find((s) => !identityCard[s.key])?.key ??
                  "face";
                try {
                  await setIdentitySlot(targetSlot, img);
                } catch (err) {
                  toast.error(
                    err instanceof Error ? err.message : "导入身份照失败"
                  );
                }
              },
            },
            right: {
              label: "加入目标样片队列",
              hint: "仅作构图光影模板，不混入客片池",
              onDrop: async (files) => {
                await appendSampleFiles(files);
              },
            },
          }}
          stagePreviewOverride={
            activeSample
              ? {
                  url: activeSample.dataUrl,
                  title: activeSample.name,
                  badge: "目标样片",
                  tabLabel: "当前样片",
                  relatedDeliverableId: activeSampleDeliverables[0]?.id ?? null,
                  relatedDeliverableCount: activeSampleDeliverables.length,
                }
              : null
          }
        />
      </main>

      {/* ================================================================== */}
      {/* 右栏检查器 268px：100% 诚实参数与批量复刻动作栏                     */}
      {/* ================================================================== */}
      <aside className="w-[268px] shrink-0 flex flex-col bg-[#1B1B1D] border-l border-[#0B0B0C] min-h-0">
        <div className="flex-1 min-h-0 overflow-y-auto">
          {/* 1. 身份锚点状态（零假打分、零假权重滑块） */}
          <PanelSection
            title="身份锚点状态"
            badge={`${filledSlotCount}/3`}
          >
            <div className="space-y-1">
              {IDENTITY_SLOTS.map((slot) => {
                const item = identityCard[slot.key];
                const ready = Boolean(item);
                const dims =
                  item && item.width > 0 && item.height > 0
                    ? `${item.width}×${item.height}`
                    : "";

                return (
                  <div
                    key={slot.key}
                    className="flex items-center justify-between gap-2 h-[24px] px-2 rounded-[2px] border border-[#242428] bg-[#111113]"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-[1px] ${
                          ready
                            ? "bg-[#C89352]"
                            : slot.key === "face"
                            ? "bg-[#686870]"
                            : "bg-[#38383E]"
                        }`}
                      />
                      <span className="text-[11px] text-[#DCDCE0] truncate">
                        {slot.label}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {dims && (
                        <span className="dcc-mono text-[10px] text-[#686870]">
                          {dims}
                        </span>
                      )}
                      <span
                        className={`text-[10px] ${
                          ready
                            ? "text-[#C89352]"
                            : slot.key === "face"
                            ? "text-[#9E9EA6]"
                            : "text-[#686870]"
                        }`}
                      >
                        {ready ? "已就绪" : slot.anchorDesc}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </PanelSection>

          {/* 2. 细节保留补充 (可选) */}
          <PanelSection
            title="细节保留补充 (可选)"
            rightAction={
              extraPrompt.trim().length > 0 ? (
                <button
                  type="button"
                  onClick={() => setExtraPrompt("")}
                  className="text-[10px] text-[#8E8E96] hover:text-[#E4E4E8] px-1"
                >
                  清空
                </button>
              ) : null
            }
          >
            <textarea
              rows={3}
              value={extraPrompt}
              onChange={(e) => setExtraPrompt(e.target.value)}
              placeholder="补充眼镜、神态、妆面或细节保留指令，将直接拼入生成 prompt..."
              className="w-full rounded-[2px] border border-[#262629] bg-[#111113] p-2 text-[11px] leading-[1.45] text-[#E4E4E8] placeholder:text-[#5E5E66] focus:border-[#C89352] focus:outline-none resize-none"
            />

            <div className="space-y-1.5 pt-0.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] text-[#8E8E96]">身份锁强度</span>
              </div>
              <div className="grid grid-cols-2 gap-1">
                {IDENTITY_LOCK_OPTIONS.map((opt) => {
                  const active = identityLock === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => handleIdentityLockChange(opt.id)}
                      className={`h-[24px] px-2 rounded-[2px] border text-[10px] transition-colors ${
                        active
                          ? "border-[#C89352] bg-[#2A2A2F] text-[#C89352] font-medium"
                          : "border-[#262629] bg-[#151517] text-[#B4B4BC] hover:border-[#C89352] hover:bg-[#222226] hover:text-[#E4E4E8]"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              <p className="text-[10px] leading-[1.4] text-[#7E7E86]">
                {
                  (
                    IDENTITY_LOCK_OPTIONS.find(
                      (opt) => opt.id === identityLock
                    ) ?? IDENTITY_LOCK_OPTIONS[0]
                  ).desc
                }
              </p>
            </div>

            <div className="flex flex-wrap gap-1">
              {QUICK_DETAIL_CHIPS.map((phrase) => (
                <button
                  key={phrase}
                  type="button"
                  onClick={() => handleAppendQuickChip(phrase)}
                  className="h-[20px] px-1.5 rounded-[2px] border border-[#2A2A2F] bg-[#151517] text-[10px] text-[#B4B4BC] hover:border-[#C89352] hover:bg-[#222226] hover:text-[#E4E4E8] transition-colors"
                >
                  + {phrase}
                </button>
              ))}
            </div>
          </PanelSection>

          {/* 3. 输出规格 */}
          <PanelSection title="输出规格">
            <ImageOutputControls />
          </PanelSection>
        </div>

        {/* 底部固定主动作栏 */}
        <div className="shrink-0 border-t border-[#0B0B0C] bg-[#18181A] p-2.5 space-y-1.5">
          <AutoSaveFolderHint
            workspace="replicate"
            taskScope={replicateTaskScope}
            hasInput={filledSlotCount > 0}
            assignToOrder={assignScratchToOrder}
            onToggleAssignToOrder={
              outputDirHandle && !hasOrderIdentity
                ? () => setAssignScratchToOrder((v) => !v)
                : undefined
            }
          />
          {activeReplicateJobs.length > 0 && (
            <div className="flex items-center justify-between text-[10px] text-[#C89352] dcc-mono">
              <span>队列运行中</span>
              <span>{activeReplicateJobs.length} 项任务</span>
            </div>
          )}

          <div className="flex items-center gap-1.5">
            <DccButton
              variant="primary"
              size="md"
              disabled={!canSubmit || !activeSample}
              loading={Boolean(activeSample && runningSampleId === activeSample.id)}
              icon={<Play className="h-3.5 w-3.5 fill-current" />}
              onClick={() => activeSample && handleRunSingle(activeSample)}
              title={
                disabledReason ||
                (activeSample
                  ? `复刻当前样片：${activeSample.name}`
                  : "请先添加目标样片")
              }
              className="flex-1 min-w-0"
            >
              {activeSample
                ? `开始复刻 (#${String(activeSampleIndex + 1).padStart(2, "0")})`
                : "开始复刻"}
            </DccButton>

            {targetSamples.length > 1 && (
              <DccButton
                variant="secondary"
                size="md"
                disabled={!canSubmit}
                loading={isSubmittingBatch}
                icon={<Layers className="h-3.5 w-3.5" />}
                onClick={handleRunBatch}
                title={disabledReason || `批量锁脸复刻全部 ${targetSamples.length} 张样片`}
                className="shrink-0 px-2.5"
              >
                {`全部 ${targetSamples.length} 张`}
              </DccButton>
            )}
          </div>
        </div>
      </aside>

      <DeliverablePickerModal
        open={samplePickerOpen}
        onClose={() => setSamplePickerOpen(false)}
        multiple
        maxSelect={Math.max(1, MAX_TARGET_SAMPLES - targetSamples.length)}
        title="选择成片作为复刻参考样片"
        subtitle="仅提取构图、服饰与光影氛围，严格保持上方客户三视图真脸"
        onConfirm={(picked) => void handlePickSamplesFromDeliverables(picked)}
      />
    </div>
  );
}
