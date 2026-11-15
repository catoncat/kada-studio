"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Download,
  FolderUp,
  Layers,
  MoreHorizontal,
  Pin,
  PinOff,
  Play,
  Plus,
  Search,
  Square,
  Trash2,
  Upload,
  UserCheck,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  ASPECT_RATIO_OPTIONS,
  RESOLUTION_OPTIONS,
  SAMPLE_STUDIO_RAW_LIST,
  THEME_INTENT_ITEMS,
  type AspectRatioOption,
  type IdentitySlotKey,
  type PinnedThemeAssignment,
  type PoseTag,
  type RawPhotoItem,
  type ResolutionOption,
  type ThemeIntentMode,
} from "@/types/kada";
import {
  COMMERCIAL_LIBRARIES,
  type CommercialTheme,
} from "@/data/commercial-presets";
import {
  useKadaStore,
  type GenerationBatchTask,
} from "@/store/kada-store";
import {
  DccButton,
  DccCheckbox,
  DccSelect,
  PanelSection,
  SegmentedControl,
  collectImageFilesFromDataTransfer,
} from "@/components/ui/dcc-primitives";
import { StudioReviewStage } from "@/components/canvas/StudioReviewStage";

/* -------------------------------------------------------------------------- */
/* Constants & Local Types                                                    */
/* -------------------------------------------------------------------------- */

const INTENT_SAFETY_HINTS: Record<ThemeIntentMode, string> = {
  "smart-blend": "锁人衣姿 · 替换全场景与环境光",
  "one-click": "锁人衣姿 · 复刻商业样片同款氛围",
  "light-color-match": "锁原景与人物 · 仅投射参考光斑明暗",
  "color-match": "锁原景与光位 · 胶片影调重绘",
};

const INTENT_SHORT_LABELS: Record<ThemeIntentMode, string> = {
  "smart-blend": "溶图",
  "one-click": "同款",
  "light-color-match": "追光",
  "color-match": "影调",
};

type PoseFilterValue = "all" | "standing" | "sitting";
type RawFilmstripFilter = "all" | "unpinned" | "pinned";

interface UnifiedVariantItem {
  id: string;
  name: string;
  imageUrl: string;
  prompt: string;
  poseTag?: PoseTag;
}

interface UnifiedThemeItem {
  id: string;
  name: string;
  category: string;
  description: string;
  intentMode: ThemeIntentMode;
  coverUrl: string;
  poseTag?: PoseTag;
  isCustom: boolean;
  variants: UnifiedVariantItem[];
}

interface RawContextMenuState {
  photoId: string;
  x: number;
  y: number;
}

function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

function stripFileExtension(filename: string): string {
  return filename.replace(/\.[a-zA-Z0-9]+$/, "").trim() || "客片";
}

function formatVariantShortLabel(variantName: string, index: number): string {
  const match = variantName.match(/(\d+)/);
  if (match) return `#${match[1]}`;
  return `#${index + 1}`;
}

function formatPinBadgeText(assignment: PinnedThemeAssignment): string {
  const numMatch = assignment.variantName.match(/(\d+)/);
  const suffix = numMatch ? `#${numMatch[1]}` : "";
  return `${assignment.themeName}${suffix}`;
}

function matchesPoseFilter(
  theme: UnifiedThemeItem,
  filter: PoseFilterValue
): boolean {
  if (filter === "all") return true;
  const combined = `${theme.name} ${theme.category} ${theme.description} ${theme.variants
    .map((v) => v.name)
    .join(" ")}`;
  if (filter === "standing") {
    return (
      theme.poseTag === "standing" ||
      theme.variants.some((v) => v.poseTag === "standing") ||
      /站姿|站立|立姿/.test(combined)
    );
  }
  return (
    theme.poseTag === "sitting" ||
    theme.variants.some((v) => v.poseTag === "sitting") ||
    /坐姿|蹲姿/.test(combined)
  );
}

function isCommercialThemeMatchSearch(
  theme: UnifiedThemeItem,
  query: string
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (theme.name.toLowerCase().includes(q)) return true;
  if (theme.category.toLowerCase().includes(q)) return true;
  if (theme.description.toLowerCase().includes(q)) return true;
  return theme.variants.some((v) => v.name.toLowerCase().includes(q));
}

function buildFinalPrompt(basePrompt: string, extraInstruction: string): string {
  const base = basePrompt.trim();
  const extra = extraInstruction.trim();
  if (base && extra) {
    return `${base}\n补充要求：${extra}`;
  }
  return base || extra;
}

/* -------------------------------------------------------------------------- */
/* ThemeProductionWorkspace                                                   */
/* -------------------------------------------------------------------------- */

export function ThemeProductionWorkspace(): React.JSX.Element {
  const {
    settings,
    updateSettings,
    stageSourceMode,
    rawPool,
    selectedRawIds,
    setSelectedRawIds,
    selectSingleRawPhoto,
    toggleSelectRawPhoto,
    addRawPhotos,
    removeRawPhoto,
    clearRawPhotos,
    pinThemeToPhotos,
    unpinPhotos,
    identityCard,
    assignRawToIdentity,
    deliverables,
    activeDeliverable,
    customThemes,
    removeCustomTheme,
    exportCustomThemes,
    importCustomThemes,
    jobs,
    enqueueGenerationBatch,
    cancelBatchJobs,
    isLoadingSampleOrder,
    loadSampleStudioOrder,
  } = useKadaStore();

  // Left Library State
  const [intentMode, setIntentMode] = useState<ThemeIntentMode>("smart-blend");
  const [selectedCategory, setSelectedCategory] = useState<string>("全部");
  const [poseFilter, setPoseFilter] = useState<PoseFilterValue>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");

  const [selectedThemeId, setSelectedThemeId] = useState<string>("");
  const [selectedVariantId, setSelectedVariantId] = useState<string>("");
  const [drilledThemeId, setDrilledThemeId] = useState<string | null>(null);

  // Right Inspector State
  const [roundRobinVariants, setRoundRobinVariants] = useState<boolean>(false);
  const [extraInstruction, setExtraInstruction] = useState<string>("");
  const [isDispatching, setIsDispatching] = useState<boolean>(false);

  // Bottom Filmstrip State
  const [rawFilter, setRawFilter] = useState<RawFilmstripFilter>("all");
  const [isFilmstripDragOver, setIsFilmstripDragOver] = useState<boolean>(false);
  const [contextMenu, setContextMenu] = useState<RawContextMenuState | null>(null);

  const dragDepthRef = useRef<number>(0);
  const rawFileInputRef = useRef<HTMLInputElement>(null);
  const themeImportInputRef = useRef<HTMLInputElement>(null);

  // All custom store themes regardless of active intentMode
  const allCustomUnifiedThemes = useMemo<UnifiedThemeItem[]>(() => {
    return customThemes.map((t) => {
      const variants: UnifiedVariantItem[] = t.variants.map((v) => ({
        id: v.id,
        name: v.name,
        imageUrl: v.referenceDataUrl || v.imageUrl,
        prompt: v.prompt,
        poseTag: v.poseTag,
      }));
      return {
        id: t.id,
        name: t.name,
        category: t.category || "门店自建",
        description: "",
        intentMode: t.intentMode,
        coverUrl: variants[0]?.imageUrl || "",
        poseTag: t.poseTag,
        isCustom: true,
        variants,
      };
    });
  }, [customThemes]);

  // Build unified theme list for active intentMode (Custom Themes pinned at top!)
  const unifiedThemesForIntent = useMemo<UnifiedThemeItem[]>(() => {
    const customList = allCustomUnifiedThemes.filter(
      (t) => t.intentMode === intentMode
    );

    const lib = COMMERCIAL_LIBRARIES[intentMode];
    const builtinList: UnifiedThemeItem[] = (lib?.themes ?? []).map(
      (t: CommercialTheme) => ({
        id: t.id,
        name: t.name,
        category: t.category || "未分类",
        description: t.description || "",
        intentMode,
        coverUrl: t.coverUrl || t.variants[0]?.imageUrl || "",
        isCustom: false,
        variants: t.variants.map((v) => ({
          id: v.id,
          name: v.name,
          imageUrl: v.imageUrl,
          prompt: v.prompt || t.prompt,
        })),
      })
    );

    return [...customList, ...builtinList];
  }, [allCustomUnifiedThemes, intentMode]);

  // Category options for current intent ("门店自建" shows ALL custom themes across intents)
  const categoryOptions = useMemo(() => {
    const lib = COMMERCIAL_LIBRARIES[intentMode];
    const customCount = allCustomUnifiedThemes.length;
    const catSet = new Set<string>();
    for (const c of lib?.categories ?? []) catSet.add(c);
    for (const t of unifiedThemesForIntent) {
      if (!t.isCustom && t.category) catSet.add(t.category);
    }

    const counts = new Map<string, number>();
    for (const t of unifiedThemesForIntent) {
      if (t.isCustom) continue;
      counts.set(t.category, (counts.get(t.category) ?? 0) + 1);
    }

    const opts: Array<{ value: string; label: string }> = [
      { value: "全部", label: `全部分类 (${unifiedThemesForIntent.length})` },
      { value: "门店自建", label: `门店自建 (${customCount})` },
    ];

    for (const cat of catSet) {
      if (cat === "全部" || cat === "门店自建") continue;
      opts.push({
        value: cat,
        label: `${cat} (${counts.get(cat) ?? 0})`,
      });
    }
    return opts;
  }, [allCustomUnifiedThemes.length, intentMode, unifiedThemesForIntent]);

  const supportsPoseFilter =
    intentMode === "smart-blend" || intentMode === "one-click";

  // Filtered themes ("门店自建" displays all custom themes regardless of top intentMode)
  const filteredThemes = useMemo(() => {
    const baseSource =
      selectedCategory === "门店自建"
        ? allCustomUnifiedThemes
        : unifiedThemesForIntent;

    return baseSource.filter((t) => {
      if (selectedCategory === "门店自建") {
        if (!t.isCustom) return false;
      } else if (selectedCategory !== "全部") {
        if (t.isCustom || t.category !== selectedCategory) return false;
      }
      if (supportsPoseFilter && !matchesPoseFilter(t, poseFilter)) return false;
      if (!isCommercialThemeMatchSearch(t, searchQuery)) return false;
      return true;
    });
  }, [
    allCustomUnifiedThemes,
    unifiedThemesForIntent,
    selectedCategory,
    supportsPoseFilter,
    poseFilter,
    searchQuery,
  ]);

  // Keep selectedTheme & selectedVariant valid when intent / themes change
  const selectedTheme = useMemo<UnifiedThemeItem | null>(() => {
    return (
      unifiedThemesForIntent.find((t) => t.id === selectedThemeId) ??
      allCustomUnifiedThemes.find((t) => t.id === selectedThemeId) ??
      filteredThemes[0] ??
      unifiedThemesForIntent[0] ??
      null
    );
  }, [
    allCustomUnifiedThemes,
    unifiedThemesForIntent,
    filteredThemes,
    selectedThemeId,
  ]);

  const selectedVariant = useMemo<UnifiedVariantItem | null>(() => {
    if (!selectedTheme || selectedTheme.variants.length === 0) return null;
    return (
      selectedTheme.variants.find((v) => v.id === selectedVariantId) ??
      selectedTheme.variants[0]
    );
  }, [selectedTheme, selectedVariantId]);

  const drilledTheme = useMemo<UnifiedThemeItem | null>(() => {
    if (!drilledThemeId) return null;
    const found =
      unifiedThemesForIntent.find((t) => t.id === drilledThemeId) ??
      allCustomUnifiedThemes.find((t) => t.id === drilledThemeId) ??
      null;
    return found && found.variants.length > 1 ? found : null;
  }, [allCustomUnifiedThemes, drilledThemeId, unifiedThemesForIntent]);

  // Close raw photo context menu on outside click / Escape
  useEffect(() => {
    if (!contextMenu) return;
    const handleClose = () => setContextMenu(null);
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setContextMenu(null);
    };
    window.addEventListener("click", handleClose);
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("click", handleClose);
      window.removeEventListener("keydown", handleKey);
    };
  }, [contextMenu]);

  // Progressive Set Production stats
  const pinnedCount = useMemo(
    () => rawPool.filter((p) => Boolean(p.pinnedAssignment)).length,
    [rawPool]
  );
  const unpinnedCount = rawPool.length - pinnedCount;
  const hasAnyPinned = pinnedCount > 0;

  // Auto-reset rawFilter to "all" when all pins are cleared
  const effectiveRawFilter: RawFilmstripFilter = hasAnyPinned ? rawFilter : "all";

  const visibleRawPool = useMemo(() => {
    if (effectiveRawFilter === "pinned") {
      return rawPool.filter((p) => Boolean(p.pinnedAssignment));
    }
    if (effectiveRawFilter === "unpinned") {
      return rawPool.filter((p) => !p.pinnedAssignment);
    }
    return rawPool;
  }, [rawPool, effectiveRawFilter]);

  const rawFrameMap = useMemo(
    () => new Map(rawPool.map((p, i) => [p.id, i + 1])),
    [rawPool]
  );

  const allVisibleSelected = useMemo(
    () =>
      visibleRawPool.length > 0 &&
      visibleRawPool.every((item) => selectedRawIds.includes(item.id)),
    [visibleRawPool, selectedRawIds]
  );

  const activeThemeJobsCount = useMemo(
    () =>
      jobs.filter(
        (j) =>
          j.workspace === "theme" &&
          (j.status === "queued" || j.status === "processing")
      ).length,
    [jobs]
  );

  // Handlers
  const handleChangeIntentMode = useCallback((nextIntent: ThemeIntentMode) => {
    setIntentMode(nextIntent);
    setSelectedCategory("全部");
    setPoseFilter("all");
    setDrilledThemeId(null);
    setSelectedThemeId("");
    setSelectedVariantId("");
  }, []);

  const handleSelectTheme = useCallback(
    (theme: UnifiedThemeItem) => {
      if (theme.intentMode !== intentMode) {
        setIntentMode(theme.intentMode);
      }
      setSelectedThemeId(theme.id);
      const keepExistingVariant =
        selectedThemeId === theme.id &&
        theme.variants.some((v) => v.id === selectedVariantId);
      if (!keepExistingVariant && theme.variants[0]) {
        setSelectedVariantId(theme.variants[0].id);
      }
      if (theme.variants.length > 1) {
        setDrilledThemeId(theme.id);
      } else {
        setDrilledThemeId(null);
      }
    },
    [intentMode, selectedThemeId, selectedVariantId]
  );

  const handleSelectVariant = useCallback(
    (theme: UnifiedThemeItem, variant: UnifiedVariantItem) => {
      if (theme.intentMode !== intentMode) {
        setIntentMode(theme.intentMode);
      }
      setSelectedThemeId(theme.id);
      setSelectedVariantId(variant.id);
    },
    [intentMode]
  );

  const handlePinThemeOrVariantToSelected = useCallback(
    (
      theme: UnifiedThemeItem,
      specificVariant?: UnifiedVariantItem
    ) => {
      if (selectedRawIds.length === 0) return;

      if (
        !specificVariant &&
        roundRobinVariants &&
        theme.variants.length > 1 &&
        selectedRawIds.length > 1
      ) {
        selectedRawIds.forEach((rawId, idx) => {
          const v = theme.variants[idx % theme.variants.length];
          pinThemeToPhotos([rawId], {
            intentMode: theme.intentMode,
            themeId: theme.id,
            themeName: theme.name,
            variantId: v.id,
            variantName: v.name,
            referenceUrl: v.imageUrl,
            prompt: v.prompt,
          });
        });
        toast.success(
          `已按多方案轮询将「${theme.name}」钉给 ${selectedRawIds.length} 张客片`
        );
        return;
      }

      const targetVariant =
        specificVariant ??
        (selectedTheme?.id === theme.id ? selectedVariant : null) ??
        theme.variants[0];
      if (!targetVariant) return;

      pinThemeToPhotos(selectedRawIds, {
        intentMode: theme.intentMode,
        themeId: theme.id,
        themeName: theme.name,
        variantId: targetVariant.id,
        variantName: targetVariant.name,
        referenceUrl: targetVariant.imageUrl,
        prompt: targetVariant.prompt,
      });
      toast.success(
        `已将「${theme.name} · ${targetVariant.name}」钉给 ${selectedRawIds.length} 张客片`
      );
    },
    [pinThemeToPhotos, roundRobinVariants, selectedRawIds, selectedTheme, selectedVariant]
  );

  const handleImportThemeFiles = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(e.target.files ?? []);
      e.target.value = "";
      if (files.length === 0) return;
      try {
        let totalImported = 0;
        let firstIntent: ThemeIntentMode | null = null;
        for (const file of files) {
          const list = await importCustomThemes(file);
          totalImported += list.length;
          if (!firstIntent && list[0]) {
            firstIntent = list[0].intentMode;
          }
        }
        if (totalImported > 0) {
          if (firstIntent) setIntentMode(firstIntent);
          setSelectedCategory("门店自建");
          toast.success(`已导入 ${totalImported} 个门店自建主题`);
        } else {
          toast.error("未识别到有效的 .kada-theme.json 主题包内容");
        }
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : "主题包导入失败，请检查 JSON 格式"
        );
      }
    },
    [importCustomThemes]
  );

  const handleAddRawFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      const added = await addRawPhotos(files);
      if (added.length > 0) {
        toast.success(`已入池 ${added.length} 张客片原图`);
      }
    },
    [addRawPhotos]
  );

  const handleFilmstripInput = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(e.target.files ?? []);
      e.target.value = "";
      if (files.length > 0) {
        void handleAddRawFiles(files);
      }
    },
    [handleAddRawFiles]
  );

  const handleFilmstripDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    setIsFilmstripDragOver(true);
  };

  const handleFilmstripDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "copy";
  };

  const handleFilmstripDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsFilmstripDragOver(false);
    }
  };

  const handleFilmstripDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsFilmstripDragOver(false);
    const files = await collectImageFilesFromDataTransfer(e.dataTransfer);
    if (files.length > 0) {
      await handleAddRawFiles(files);
    }
  };

  const handleAssignIdentitySlot = useCallback(
    (rawId: string, slot: IdentitySlotKey) => {
      assignRawToIdentity(rawId, slot);
      const labelMap: Record<IdentitySlotKey, string> = {
        face: "正脸锚点",
        full: "全身锚点",
        side: "侧脸锚点",
      };
      toast.success(`已设为三视图 · ${labelMap[slot]}`);
      setContextMenu(null);
    },
    [assignRawToIdentity]
  );

  const buildTasksForPhotos = useCallback(
    (photos: RawPhotoItem[]): GenerationBatchTask[] => {
      const fallbackTheme = selectedTheme;
      const fallbackVariant = selectedVariant;

      return photos
        .map((photo, idx): GenerationBatchTask | null => {
          const pinned = photo.pinnedAssignment;
          if (pinned) {
            const finalPrompt = buildFinalPrompt(pinned.prompt, extraInstruction);
            return {
              title: `${stripFileExtension(photo.name)}_${pinned.themeName}`,
              sourceName: photo.name,
              workspace: "theme",
              mode: pinned.intentMode,
              originRawId: photo.id,
              originFaceUrl: photo.dataUrl,
              compareBaseUrl: photo.dataUrl,
              revisionLabel: `AI初片 · ${pinned.themeName}`,
              payload: {
                mode: pinned.intentMode,
                prompt: finalPrompt,
                sourceDataUrl: photo.dataUrl,
                referenceDataUrls: pinned.referenceUrl ? [pinned.referenceUrl] : [],
                ratio: settings.ratio,
                resolution: settings.resolution,
                modelId: settings.imageModelId,
              },
              recipe: {
                workspace: "theme",
                mode: pinned.intentMode,
                modelId: settings.imageModelId,
                prompt: finalPrompt,
                ratio: settings.ratio,
                resolution: settings.resolution,
                referenceUrl: pinned.referenceUrl,
              },
            };
          }

          if (!fallbackTheme || !fallbackVariant) return null;
          const chosenVariant =
            roundRobinVariants && fallbackTheme.variants.length > 1
              ? fallbackTheme.variants[idx % fallbackTheme.variants.length]
              : fallbackVariant;
          const finalPrompt = buildFinalPrompt(
            chosenVariant.prompt,
            extraInstruction
          );

          return {
            title: `${stripFileExtension(photo.name)}_${fallbackTheme.name}`,
            sourceName: photo.name,
            workspace: "theme",
            mode: fallbackTheme.intentMode,
            originRawId: photo.id,
            originFaceUrl: photo.dataUrl,
            compareBaseUrl: photo.dataUrl,
            revisionLabel: `AI初片 · ${fallbackTheme.name}`,
            payload: {
              mode: fallbackTheme.intentMode,
              prompt: finalPrompt,
              sourceDataUrl: photo.dataUrl,
              referenceDataUrls: chosenVariant.imageUrl
                ? [chosenVariant.imageUrl]
                : [],
              ratio: settings.ratio,
              resolution: settings.resolution,
              modelId: settings.imageModelId,
            },
            recipe: {
              workspace: "theme",
              mode: fallbackTheme.intentMode,
              modelId: settings.imageModelId,
              prompt: finalPrompt,
              ratio: settings.ratio,
              resolution: settings.resolution,
              referenceUrl: chosenVariant.imageUrl,
            },
          };
        })
        .filter((t): t is GenerationBatchTask => t !== null);
    },
    [
      extraInstruction,
      roundRobinVariants,
      selectedTheme,
      selectedVariant,
      settings.imageModelId,
      settings.ratio,
      settings.resolution,
    ]
  );

  const selectedPhotosForRun = useMemo(() => {
    if (rawPool.length === 0) return [];
    const selectedSet = new Set(selectedRawIds);
    const matched = rawPool.filter((p) => selectedSet.has(p.id));
    return matched.length > 0 ? matched : [rawPool[0]];
  }, [rawPool, selectedRawIds]);

  const sampleTargetPhoto = useMemo(
    () => selectedPhotosForRun[0] ?? null,
    [selectedPhotosForRun]
  );

  const relatedDeliverablesForSample = useMemo(() => {
    if (!sampleTargetPhoto) return [];
    return deliverables.filter((d) => d.originRawId === sampleTargetPhoto.id);
  }, [deliverables, sampleTargetPhoto]);

  const handleRunSelected = useCallback(async () => {
    if (selectedPhotosForRun.length === 0) {
      toast.error("请先添加客片原图或载入演示客单");
      return;
    }
    const tasks = buildTasksForPhotos(selectedPhotosForRun);
    if (tasks.length === 0) {
      toast.error("请先在左侧选定一个商业或门店方案");
      return;
    }

    setIsDispatching(true);
    if (tasks.length === 1) {
      toast.info(`正在生成：${selectedPhotosForRun[0].name}`);
    } else {
      toast.info(
        `已提交已选 ${tasks.length} 张成片任务（${settings.concurrency} 路并发）`
      );
    }
    try {
      const produced = await enqueueGenerationBatch(tasks);
      if (produced.length === tasks.length) {
        toast.success(
          tasks.length === 1
            ? `成片完成：${produced[0].title}`
            : `已选 ${produced.length} 张成片完成`
        );
      } else if (produced.length > 0) {
        toast.warning(
          `完成 ${produced.length}/${tasks.length} 张，失败项可在右上角任务队列查看`
        );
      } else {
        toast.error("生成未成功，请点击右上角任务队列查看详情");
      }
    } finally {
      setIsDispatching(false);
    }
  }, [
    buildTasksForPhotos,
    enqueueGenerationBatch,
    selectedPhotosForRun,
    settings.concurrency,
  ]);

  const handleRunAllBatch = useCallback(async () => {
    if (rawPool.length === 0) {
      toast.error("请先添加客片原图或载入演示客单");
      return;
    }
    const tasks = buildTasksForPhotos(rawPool);
    if (tasks.length === 0) {
      toast.error("请先在左侧选定一个商业或门店方案");
      return;
    }

    setIsDispatching(true);
    toast.info(
      `已提交全部 ${tasks.length} 张成片任务（${settings.concurrency} 路并发）`
    );
    try {
      const produced = await enqueueGenerationBatch(tasks);
      if (produced.length === tasks.length) {
        toast.success(`全部成片完成：${produced.length} 张已入审片台`);
      } else if (produced.length > 0) {
        toast.warning(
          `本批完成 ${produced.length}/${tasks.length} 张，失败项可在任务队列查看`
        );
      } else {
        toast.error("本批生成失败，请点击右上角任务队列查看原因");
      }
    } finally {
      setIsDispatching(false);
    }
  }, [
    buildTasksForPhotos,
    enqueueGenerationBatch,
    rawPool,
    settings.concurrency,
  ]);

  const showCustomManageBar = customThemes.length > 0;

  const activeIntentMeta = useMemo(
    () => THEME_INTENT_ITEMS.find((i) => i.id === intentMode),
    [intentMode]
  );

  /* ------------------------------------------------------------------------ */
  /* Bottom Tray: Progressive Customer Raw Filmstrip (~96px)                  */
  /* ------------------------------------------------------------------------ */

  const customerRawFilmstrip = (
    <div
      onDragEnter={handleFilmstripDragEnter}
      onDragOver={handleFilmstripDragOver}
      onDragLeave={handleFilmstripDragLeave}
      onDrop={handleFilmstripDrop}
      className={cx(
        "relative flex h-[102px] shrink-0 flex-col border-t border-[#0B0B0C] bg-[#161618] transition-colors",
        isFilmstripDragOver && "bg-[#C89352]/[0.07] ring-1 ring-inset ring-[#C89352]"
      )}
    >
      <input
        ref={rawFileInputRef}
        type="file"
        accept="image/*"
        multiple
        onChange={handleFilmstripInput}
        className="sr-only"
      />

      {/* Filmstrip Header Bar */}
      <div className="flex h-[26px] shrink-0 items-center justify-between gap-2 border-b border-[#202024] px-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-[11px] font-medium text-[#C8C8D0] whitespace-nowrap">
            客片原图
          </span>
          <span className="dcc-mono text-[10px] text-[#7E7E86]">
            {rawPool.length} 张
          </span>

          {hasAnyPinned && (
            <>
              <span className="h-3 w-[1px] bg-[#262629]" />
              <SegmentedControl<RawFilmstripFilter>
                size="xs"
                value={effectiveRawFilter}
                onChange={setRawFilter}
                options={[
                  { value: "all", label: "全部", count: rawPool.length },
                  { value: "unpinned", label: "待排片", count: unpinnedCount },
                  { value: "pinned", label: "已钉住", count: pinnedCount },
                ]}
              />
              <button
                type="button"
                onClick={() => {
                  unpinPhotos();
                  toast.info("已清空全部排片钉锁");
                }}
                className="inline-flex h-[20px] items-center gap-1 rounded-[2px] border border-[#2C2C30] bg-[#111113] px-1.5 text-[10px] text-[#9E9EA6] hover:border-[#C89352]/60 hover:text-[#E4E4E8] transition-colors"
                title="清除所有客片的独立排片锁定"
              >
                <PinOff className="h-2.5 w-2.5" />
                <span>清空排片锁</span>
              </button>
            </>
          )}

          {!hasAnyPinned && selectedRawIds.length > 1 && (
            <span className="dcc-mono truncate text-[10px] text-[#C89352]">
              已选 {selectedRawIds.length} 张
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {rawPool.length > 0 && (
            <>
              {rawPool.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    if (allVisibleSelected) {
                      const firstId = visibleRawPool[0]?.id ?? rawPool[0]?.id;
                      setSelectedRawIds(firstId ? [firstId] : []);
                    } else {
                      setSelectedRawIds(
                        Array.from(
                          new Set([
                            ...selectedRawIds,
                            ...visibleRawPool.map((p) => p.id),
                          ])
                        )
                      );
                    }
                  }}
                  className="h-[20px] rounded-[2px] px-1.5 text-[10px] text-[#9E9EA6] hover:bg-[#242428] hover:text-[#E4E4E8] transition-colors"
                >
                  {allVisibleSelected ? "仅选首张" : "全选"}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  clearRawPhotos();
                  toast.info("已清空客片原图池");
                }}
                className="h-[20px] rounded-[2px] px-1.5 text-[10px] text-[#8E8E96] hover:bg-[#361D1F] hover:text-[#F0A0A4] transition-colors"
              >
                清空
              </button>
              <span className="h-3 w-[1px] bg-[#262629]" />
            </>
          )}

          <DccButton
            size="xs"
            variant="secondary"
            icon={<Plus className="h-3 w-3" />}
            onClick={() => rawFileInputRef.current?.click()}
          >
            添加客片
          </DccButton>
          {(() => {
            const existingNames = new Set(rawPool.map((p) => p.name));
            const missingSampleCount = SAMPLE_STUDIO_RAW_LIST.filter(
              (s) => !existingNames.has(s.name)
            ).length;
            if (missingSampleCount === 0) return null;
            return (
              <DccButton
                size="xs"
                variant="ghost"
                loading={isLoadingSampleOrder}
                onClick={() => {
                  void loadSampleStudioOrder().then((res) => {
                    toast.success(`已载入儿童摄影测试客片 ${res.rawPool.length} 张`);
                  });
                }}
              >
                {rawPool.length === 0
                  ? `测试客片 (${SAMPLE_STUDIO_RAW_LIST.length})`
                  : `+测试图 (${missingSampleCount})`}
              </DccButton>
            );
          })()}
        </div>
      </div>

      {/* Filmstrip Thumbnails Strip */}
      <div className="flex flex-1 min-h-0 items-center gap-1.5 overflow-x-auto px-2.5 py-1.5">
        {rawPool.length === 0 ? (
          <button
            type="button"
            onClick={() => rawFileInputRef.current?.click()}
            className="flex h-full w-full items-center justify-center gap-2 rounded-[2px] border border-dashed border-[#2A2A2E] bg-[#131315] text-[11px] text-[#7E7E86] hover:border-[#424248] hover:text-[#C8C8D0] transition-colors"
          >
            <FolderUp className="h-3.5 w-3.5" />
            <span>拖放客片图片或文件夹到此处入池（支持 JPG / PNG / WebP）</span>
          </button>
        ) : visibleRawPool.length === 0 ? (
          <div className="flex h-full w-full items-center justify-center text-[11px] text-[#7E7E86]">
            当前筛选条件下无客片
          </div>
        ) : (
          visibleRawPool.map((photo, vIdx) => {
            const isSelected = selectedRawIds.includes(photo.id);
            const isViewingOnStage =
              (deliverables.length === 0 || stageSourceMode === "preview") &&
              isSelected;
            const isOriginOfActiveDeliverable =
              stageSourceMode === "deliverables" &&
              activeDeliverable?.originRawId === photo.id;
            const pin = photo.pinnedAssignment;
            const frameNum = rawFrameMap.get(photo.id) ?? vIdx + 1;
            const identityTags: string[] = [];
            if (identityCard.face?.id === photo.id) identityTags.push("正");
            if (identityCard.full?.id === photo.id) identityTags.push("全");
            if (identityCard.side?.id === photo.id) identityTags.push("侧");

            return (
              <div
                key={photo.id}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey) {
                    toggleSelectRawPhoto(photo.id, true);
                  } else {
                    selectSingleRawPhoto(photo.id);
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setContextMenu({
                    photoId: photo.id,
                    x: e.clientX,
                    y: e.clientY,
                  });
                }}
                title={`${photo.name}${
                  pin ? ` · 已钉: ${pin.themeName} (${pin.variantName})` : ""
                }`}
                className={cx(
                  "group relative h-[64px] w-[68px] shrink-0 cursor-pointer overflow-hidden rounded-[2px] border bg-[#111113] transition-colors",
                  isViewingOnStage
                    ? "border-[#C89352] shadow-[0_0_0_1px_#C89352]"
                    : isOriginOfActiveDeliverable || isSelected
                      ? "border-[#C89352]/55"
                      : pin
                        ? "border-[#8C683B]"
                        : "border-[#262629] hover:border-[#46464D]"
                )}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={photo.dataUrl}
                  alt={photo.name}
                  draggable={false}
                  className="h-full w-full object-cover"
                />

                {/* Multi-Select Checkbox (appears when >1 raw photos exist) */}
                {rawPool.length > 1 && (
                  <button
                    type="button"
                    aria-label={`多选 ${photo.name}`}
                    title="勾选多张客片批量生成"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleSelectRawPhoto(photo.id, true);
                    }}
                    className={cx(
                      "absolute left-1 top-1 flex h-[14px] w-[14px] items-center justify-center rounded-[2px] border transition-opacity",
                      selectedRawIds.length > 1 && isSelected
                        ? "border-[#C89352] bg-[#C89352] text-[#111113] opacity-100"
                        : "border-[#52525B] bg-[#111113]/80 text-transparent opacity-0 group-hover:opacity-100 hover:border-[#C89352]"
                    )}
                  >
                    <Check className="h-[9px] w-[9px]" strokeWidth={3} />
                  </button>
                )}

                {/* Identity Badge if assigned */}
                {identityTags.length > 0 && (
                  <span
                    className="dcc-mono absolute right-1 top-1 rounded-[2px] border border-[#343439] bg-[#111113]/90 px-1 py-[1px] text-[9px] leading-none text-[#DCDCE0]"
                    title="已设为三视图身份锚点"
                  >
                    {identityTags.join("/")}
                  </span>
                )}

                {/* Hover quick actions button */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    const rect = e.currentTarget.getBoundingClientRect();
                    setContextMenu({
                      photoId: photo.id,
                      x: rect.right,
                      y: rect.top,
                    });
                  }}
                  title="设为三视图 / 移除"
                  className={cx(
                    "absolute right-1 flex h-[15px] w-[15px] items-center justify-center rounded-[2px] bg-[#111113]/85 text-[#DCDCE0] opacity-0 group-hover:opacity-100 hover:bg-[#C89352] hover:text-[#111113] transition-opacity",
                    pin ? "bottom-[17px]" : "bottom-1"
                  )}
                >
                  <MoreHorizontal className="h-2.5 w-2.5" />
                </button>

                {/* Pinned Theme Compact Badge OR Monospace Frame Index (#01~#05) */}
                {pin ? (
                  <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-0.5 border-t border-[#C89352]/65 bg-[#111113]/92 px-1 py-[2px]">
                    <span className="inline-flex min-w-0 items-center gap-0.5 truncate text-[9px] leading-none text-[#E8C088]">
                      <Pin className="h-2.5 w-2.5 shrink-0 text-[#C89352]" />
                      <span className="truncate">{formatPinBadgeText(pin)}</span>
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        unpinPhotos([photo.id]);
                      }}
                      title="取消此客片排片锁"
                      className="shrink-0 text-[#9E9EA6] hover:text-[#FFFFFF]"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </div>
                ) : (
                  <div className="pointer-events-none absolute bottom-0.5 left-0.5 rounded-[2px] border border-[#262629]/80 bg-[#111113]/85 px-1 py-[1px] dcc-mono text-[9px] leading-none text-[#C8C8D0]">
                    #{String(frameNum).padStart(2, "0")}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Floating Context Menu for Raw Photo */}
      {contextMenu && (() => {
        const target = rawPool.find((p) => p.id === contextMenu.photoId);
        if (!target) return null;
        const left =
          typeof window !== "undefined"
            ? Math.min(contextMenu.x, window.innerWidth - 168)
            : contextMenu.x;
        const top =
          typeof window !== "undefined"
            ? Math.max(8, Math.min(contextMenu.y - 110, window.innerHeight - 165))
            : contextMenu.y;

        return (
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ left, top }}
            className="fixed z-50 w-[158px] rounded-[2px] border border-[#343439] bg-[#1C1C1F] py-1 shadow-2xl text-[11px] text-[#E4E4E8]"
          >
            <div className="px-2.5 py-1 text-[10px] text-[#7E7E86] truncate border-b border-[#262629] mb-1">
              {target.name}
            </div>
            <button
              type="button"
              onClick={() => handleAssignIdentitySlot(target.id, "face")}
              className="flex w-full items-center gap-2 px-2.5 py-1 text-left hover:bg-[#2A2A2F]"
            >
              <UserCheck className="h-3 w-3 text-[#C89352]" />
              <span>设为三视图 · 正脸</span>
            </button>
            <button
              type="button"
              onClick={() => handleAssignIdentitySlot(target.id, "full")}
              className="flex w-full items-center gap-2 px-2.5 py-1 text-left hover:bg-[#2A2A2F]"
            >
              <UserCheck className="h-3 w-3 text-[#9E9EA6]" />
              <span>设为三视图 · 全身</span>
            </button>
            <button
              type="button"
              onClick={() => handleAssignIdentitySlot(target.id, "side")}
              className="flex w-full items-center gap-2 px-2.5 py-1 text-left hover:bg-[#2A2A2F]"
            >
              <UserCheck className="h-3 w-3 text-[#9E9EA6]" />
              <span>设为三视图 · 侧脸</span>
            </button>
            {target.pinnedAssignment && (
              <>
                <div className="my-1 border-t border-[#262629]" />
                <button
                  type="button"
                  onClick={() => {
                    unpinPhotos([target.id]);
                    setContextMenu(null);
                  }}
                  className="flex w-full items-center gap-2 px-2.5 py-1 text-left text-[#E8C088] hover:bg-[#2A2A2F]"
                >
                  <PinOff className="h-3 w-3" />
                  <span>解除排片钉锁</span>
                </button>
              </>
            )}
            <div className="my-1 border-t border-[#262629]" />
            <button
              type="button"
              onClick={() => {
                removeRawPhoto(target.id);
                setContextMenu(null);
              }}
              className="flex w-full items-center gap-2 px-2.5 py-1 text-left text-[#F0A0A4] hover:bg-[#361D1F]"
            >
              <Trash2 className="h-3 w-3" />
              <span>从客片池移除</span>
            </button>
          </div>
        );
      })()}
    </div>
  );

  /* ------------------------------------------------------------------------ */
  /* Render 3-Column Darkroom Workspace                                       */
  /* ------------------------------------------------------------------------ */

  return (
    <div className="flex h-full w-full min-h-0 overflow-hidden bg-[#131315] text-[#E4E4E8]">
      {/* ==================================================================== */}
      {/* Left Column (284px): Commercial & Custom Store Theme Library         */}
      {/* ==================================================================== */}
      <aside className="flex w-[284px] shrink-0 flex-col border-r border-[#0B0B0C] bg-[#1B1B1D] min-h-0">
        {/* 4 Concrete Intent Modes */}
        <div className="shrink-0 border-b border-[#0B0B0C] px-2 pt-2 pb-1.5 space-y-1.5">
          <SegmentedControl<ThemeIntentMode>
            size="xs"
            fullWidth
            value={intentMode}
            onChange={handleChangeIntentMode}
            options={THEME_INTENT_ITEMS.map((item) => ({
              value: item.id,
              label: item.label,
              title: item.description,
            }))}
          />

          {/* Safety Boundary Single Line */}
          <div className="flex items-center gap-1.5 rounded-[2px] border border-[#242428] bg-[#111113] px-2 py-1 text-[11px] leading-tight text-[#A6A6AE]">
            <span className="h-1.5 w-1.5 shrink-0 rounded-[1px] bg-[#C89352]" />
            <span className="truncate" title={activeIntentMeta?.description}>
              {INTENT_SAFETY_HINTS[intentMode]}
            </span>
          </div>
        </div>

        {/* Hidden Theme Bundle Input */}
        <input
          ref={themeImportInputRef}
          type="file"
          accept=".json,.kada-theme.json,application/json"
          multiple
          onChange={handleImportThemeFiles}
          className="sr-only"
        />

        {drilledTheme ? (
          /* ================================================================ */
          /* Level 2: Full-Height Sub-Variant Grid (Zero Crushed Split!)      */
          /* ================================================================ */
          <>
            <div className="flex h-[32px] shrink-0 items-center justify-between gap-2 border-b border-[#0B0B0C] bg-[#161618] px-2">
              <button
                type="button"
                onClick={() => setDrilledThemeId(null)}
                className="inline-flex items-center gap-1 rounded-[2px] border border-[#2C2C32] bg-[#111113] px-2 py-0.5 text-[11px] text-[#DCDCE0] hover:border-[#C89352] hover:text-[#FFFFFF] transition-colors"
              >
                <ArrowLeft className="h-3 w-3 text-[#C89352]" />
                <span>全部主题</span>
              </button>
              <div className="min-w-0 flex-1 text-right">
                <span className="truncate text-[11px] font-medium text-[#E8C088]">
                  {drilledTheme.name}
                </span>
                <span className="dcc-mono ml-1 text-[10px] text-[#8E8E96]">
                  ({drilledTheme.variants.length})
                </span>
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-2">
              <div className="grid grid-cols-3 gap-1.5">
                {drilledTheme.variants.map((variant, vIdx) => {
                  const isVarActive =
                    selectedTheme?.id === drilledTheme.id &&
                    selectedVariant?.id === variant.id;
                  return (
                    <button
                      key={variant.id}
                      type="button"
                      onClick={() => handleSelectVariant(drilledTheme, variant)}
                      title={variant.name}
                      className={cx(
                        "group relative aspect-[3/4] overflow-hidden rounded-[2px] border bg-[#111113] text-left transition-colors",
                        isVarActive
                          ? "border-[#C89352] shadow-[0_0_0_1px_#C89352]"
                          : "border-[#262629] hover:border-[#4A4A52]"
                      )}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={variant.imageUrl}
                        alt={variant.name}
                        loading="lazy"
                        className="h-full w-full object-cover transition-transform duration-150 group-hover:scale-[1.03]"
                      />
                      <span
                        className={cx(
                          "dcc-mono absolute left-1 top-1 rounded-[2px] px-1 py-[1px] text-[9px] leading-none",
                          isVarActive
                            ? "bg-[#C89352] font-medium text-[#111113]"
                            : "bg-[#111113]/85 text-[#DCDCE0]"
                        )}
                      >
                        {formatVariantShortLabel(variant.name, vIdx)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        ) : (
          /* ================================================================ */
          /* Level 1: Full-Height 2-Column Theme Browser                      */
          /* ================================================================ */
          <>
            {/* Filter Controls: Category + Optional Pose + Search + Store Bundle */}
            <div className="shrink-0 border-b border-[#0B0B0C] px-2 py-2 space-y-1.5">
              <div className="flex items-center gap-1.5">
                <DccSelect
                  value={selectedCategory}
                  onChange={setSelectedCategory}
                  options={categoryOptions}
                  ariaLabel="主题分类筛选"
                  className="flex-1 min-w-0"
                />
                <button
                  type="button"
                  onClick={() => themeImportInputRef.current?.click()}
                  title="导入 .kada-theme.json 门店主题包"
                  className="inline-flex h-[24px] shrink-0 items-center gap-1 rounded-[2px] border border-[#2E2E34] bg-[#141416] px-2 text-[10px] text-[#C8C8D0] hover:border-[#C89352] hover:text-[#FFFFFF] transition-colors"
                >
                  <Upload className="h-3 w-3 text-[#C89352]" />
                  <span>导入主题</span>
                </button>
              </div>

              {showCustomManageBar && (
                <div className="flex items-center justify-between gap-1 rounded-[2px] border border-[#242428] bg-[#151517] px-1.5 py-1">
                  <span className="text-[10px] text-[#8E8E96] truncate">
                    门店自建库 ({customThemes.length} 套)
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      exportCustomThemes();
                      toast.success(
                        `已导出 ${customThemes.length} 个门店主题 (.kada-theme.json)`
                      );
                    }}
                    className="inline-flex h-[18px] shrink-0 items-center gap-1 rounded-[2px] border border-[#2E2E34] bg-[#1B1B1D] px-1.5 text-[10px] text-[#C8C8D0] hover:border-[#C89352] hover:text-[#FFFFFF] transition-colors"
                  >
                    <Download className="h-2.5 w-2.5" />
                    <span>导出 .kada</span>
                  </button>
                </div>
              )}

              {supportsPoseFilter && (
                <SegmentedControl<PoseFilterValue>
                  size="xs"
                  fullWidth
                  value={poseFilter}
                  onChange={setPoseFilter}
                  options={[
                    { value: "all", label: "全部姿态" },
                    { value: "standing", label: "站姿" },
                    { value: "sitting", label: "坐姿" },
                  ]}
                />
              )}

              <div className="relative flex items-center">
                <Search className="pointer-events-none absolute left-2 h-3 w-3 text-[#6E6E76]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="搜索主题、场景、光效..."
                  aria-label="搜索商业主题"
                  className="h-[24px] w-full rounded-[2px] border border-[#262629] bg-[#111113] pl-6 pr-6 text-[11px] text-[#E4E4E8] placeholder:text-[#5E5E66] focus:border-[#C89352] focus:outline-none transition-colors"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    aria-label="清空搜索"
                    className="absolute right-1.5 text-[#7E7E86] hover:text-[#E4E4E8]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-2">
              {filteredThemes.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-10 px-3 text-center space-y-2 border border-dashed border-[#262629] rounded-[2px] bg-[#151517]">
                  <p className="text-[11px] text-[#8E8E96]">
                    {selectedCategory === "门店自建"
                      ? "暂无门店自建主题，可将满意成片存为主题或导入主题包"
                      : "没有匹配的商业主题方案"}
                  </p>
                  <div className="flex items-center gap-1.5">
                    {(selectedCategory !== "全部" ||
                      poseFilter !== "all" ||
                      searchQuery) && (
                      <DccButton
                        size="xs"
                        variant="secondary"
                        onClick={() => {
                          setSelectedCategory("全部");
                          setPoseFilter("all");
                          setSearchQuery("");
                        }}
                      >
                        重置筛选
                      </DccButton>
                    )}
                    {selectedCategory === "门店自建" && (
                      <DccButton
                        size="xs"
                        variant="accent"
                        onClick={() => themeImportInputRef.current?.click()}
                      >
                        导入主题包
                      </DccButton>
                    )}
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-[6px]">
                  {filteredThemes.map((theme) => {
                    const isSelected = selectedTheme?.id === theme.id;
                    const displayCoverUrl =
                      isSelected && selectedVariant?.imageUrl
                        ? selectedVariant.imageUrl
                        : theme.coverUrl;

                    return (
                      <div
                        key={theme.id}
                        onClick={() => handleSelectTheme(theme)}
                        className={cx(
                          "group relative flex cursor-pointer flex-col overflow-hidden rounded-[2px] border bg-[#141416] transition-colors",
                          isSelected
                            ? "border-[#C89352] shadow-[0_0_0_1px_#C89352]"
                            : "border-[#262629] hover:border-[#424248]"
                        )}
                      >
                        <div className="relative aspect-[3/4] w-full overflow-hidden bg-[#111113]">
                          {displayCoverUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={displayCoverUrl}
                              alt={theme.name}
                              loading="lazy"
                              className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                            />
                          ) : null}

                          <div className="absolute left-1 top-1 flex items-center gap-1">
                            {theme.isCustom && (
                              <span
                                className="rounded-[2px] border border-[#C89352]/70 bg-[#111113]/90 px-1 py-[1px] text-[9px] leading-none text-[#E8C088]"
                                title={`门店自建 · ${
                                  THEME_INTENT_ITEMS.find(
                                    (i) => i.id === theme.intentMode
                                  )?.label ?? theme.intentMode
                                }`}
                              >
                                门店 · {INTENT_SHORT_LABELS[theme.intentMode]}
                              </span>
                            )}
                            {theme.variants.length > 1 && (
                              <span className="dcc-mono inline-flex items-center gap-0.5 rounded-[2px] border border-[#2C2C30] bg-[#111113]/85 px-1 py-[1px] text-[9px] leading-none text-[#DCDCE0]">
                                <span>{theme.variants.length} 款</span>
                                <ChevronRight className="h-2.5 w-2.5 text-[#C89352]" />
                              </span>
                            )}
                          </div>

                          {theme.isCustom && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                removeCustomTheme(theme.id);
                                toast.info(`已删除自建主题「${theme.name}」`);
                              }}
                              title="删除自建主题"
                              className="absolute right-1 top-1 flex h-[18px] w-[18px] items-center justify-center rounded-[2px] bg-[#111113]/85 text-[#9E9EA6] opacity-0 group-hover:opacity-100 hover:bg-[#361D1F] hover:text-[#F0A0A4] transition-opacity"
                            >
                              <Trash2 className="h-2.5 w-2.5" />
                            </button>
                          )}
                        </div>

                        <div className="flex items-center justify-between gap-1 border-t border-[#202024] bg-[#18181A] px-1.5 py-1">
                          <span
                            className={cx(
                              "truncate text-[11px] leading-tight",
                              isSelected
                                ? "font-medium text-[#E8C088]"
                                : "text-[#D4D4DA]"
                            )}
                            title={theme.name}
                          >
                            {theme.name}
                          </span>
                          {isSelected &&
                            selectedVariant &&
                            theme.variants.length > 1 && (
                              <span className="dcc-mono shrink-0 text-[9px] text-[#C89352]">
                                {formatVariantShortLabel(
                                  selectedVariant.name,
                                  Math.max(
                                    0,
                                    theme.variants.findIndex(
                                      (v) => v.id === selectedVariant.id
                                    )
                                  )
                                )}
                              </span>
                            )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </aside>

      {/* ==================================================================== */}
      {/* Center Area: Central Review Lighttable + Customer Raw Filmstrip      */}
      {/* ==================================================================== */}
      <main className="flex flex-1 min-w-0 min-h-0 flex-col bg-[#131315]">
        <StudioReviewStage
          emptyHint="选定左侧商业方案并在底部添加客片原图，即可一键生成成片"
          bottomTray={customerRawFilmstrip}
          stagePreviewOverride={
            sampleTargetPhoto
              ? {
                  url: sampleTargetPhoto.dataUrl,
                  title: `#${String(
                    rawFrameMap.get(sampleTargetPhoto.id) ?? 1
                  ).padStart(2, "0")} ${sampleTargetPhoto.name}`,
                  tabLabel: "当前客片",
                  badge: "当前客片",
                  rawPhoto: sampleTargetPhoto,
                  relatedDeliverableId:
                    relatedDeliverablesForSample[0]?.id ?? null,
                  relatedDeliverableCount: relatedDeliverablesForSample.length,
                }
              : null
          }
        />
      </main>

      {/* ==================================================================== */}
      {/* Right Column (272px): Visual Pairing + Spec + Action Bar             */}
      {/* ==================================================================== */}
      <aside className="flex w-[272px] shrink-0 flex-col border-l border-[#0B0B0C] bg-[#1B1B1D] min-h-0">
        <div className="flex-1 min-h-0 overflow-y-auto">
          {/* 1. 当前生成配对 */}
          <PanelSection
            title="当前配对"
            badge={
              selectedTheme
                ? THEME_INTENT_ITEMS.find((i) => i.id === selectedTheme.intentMode)
                    ?.label
                : undefined
            }
            rightAction={
              selectedTheme &&
              selectedVariant &&
              selectedPhotosForRun.length === 1 &&
              sampleTargetPhoto ? (
                sampleTargetPhoto.pinnedAssignment ? (
                  <button
                    type="button"
                    onClick={() => unpinPhotos([sampleTargetPhoto.id])}
                    title="取消该客片的独立主题锁定"
                    className="inline-flex h-[18px] items-center gap-1 rounded-[2px] border border-[#C89352]/65 bg-[#C89352]/14 px-1.5 text-[10px] text-[#E8C088] hover:bg-[#361D1F] hover:border-[#613034] hover:text-[#F0A0A4] transition-colors"
                  >
                    <Pin className="h-2.5 w-2.5" />
                    <span>已锁定 · 解除</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      handlePinThemeOrVariantToSelected(
                        selectedTheme,
                        selectedVariant
                      )
                    }
                    title="将该方案独立锁定给当前客片（便于多张客片分别搭配不同主题批量生成）"
                    className="inline-flex h-[18px] items-center gap-1 rounded-[2px] border border-[#2E2E34] bg-[#202024] px-1.5 text-[10px] text-[#B4B4BC] hover:border-[#C89352] hover:text-[#F0F0F4] transition-colors"
                  >
                    <Pin className="h-2.5 w-2.5 text-[#C89352]" />
                    <span>锁定配对</span>
                  </button>
                )
              ) : null
            }
          >
            {selectedTheme && selectedVariant ? (
              <div className="space-y-2">
                {/* Side-by-side Customer Photo -> Selected Theme Variant Pairing */}
                <div className="flex items-stretch gap-1.5">
                  {/* Left: Target Customer Photo */}
                  <button
                    type="button"
                    onClick={() => {
                      if (!sampleTargetPhoto) {
                        rawFileInputRef.current?.click();
                      } else {
                        selectSingleRawPhoto(sampleTargetPhoto.id);
                      }
                    }}
                    className="group flex flex-1 min-w-0 flex-col overflow-hidden rounded-[2px] border border-[#2C2C32] bg-[#141416] text-left hover:border-[#C89352]/70 transition-colors"
                  >
                    <div className="relative aspect-[3/4] w-full overflow-hidden bg-[#111113]">
                      {sampleTargetPhoto ? (
                        <>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={sampleTargetPhoto.dataUrl}
                            alt={sampleTargetPhoto.name}
                            className="h-full w-full object-cover"
                          />
                          <span className="dcc-mono absolute left-1 top-1 rounded-[2px] bg-[#111113]/85 px-1 py-[1px] text-[9px] leading-none text-[#DCDCE0]">
                            {selectedPhotosForRun.length > 1
                              ? `已选 ${selectedPhotosForRun.length} 张`
                              : `#${String(
                                  rawFrameMap.get(sampleTargetPhoto.id) ?? 1
                                ).padStart(2, "0")}`}
                          </span>
                        </>
                      ) : (
                        <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-[#7E7E86] group-hover:text-[#DCDCE0]">
                          <Plus className="h-4 w-4 text-[#C89352]" />
                          <span className="text-[10px]">添加客片</span>
                        </div>
                      )}
                    </div>
                    <div className="truncate border-t border-[#202024] px-1.5 py-1 text-[10px] text-[#B4B4BC]">
                      {sampleTargetPhoto
                        ? selectedPhotosForRun.length > 1
                          ? `共 ${selectedPhotosForRun.length} 张待生图`
                          : stripFileExtension(sampleTargetPhoto.name)
                        : "未导入客片"}
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center justify-center text-[#C89352]">
                    <ArrowRight className="h-3.5 w-3.5" />
                  </div>

                  {/* Right: Active Theme / Variant */}
                  {(() => {
                    const effectivePin =
                      selectedPhotosForRun.length === 1
                        ? sampleTargetPhoto?.pinnedAssignment
                        : undefined;
                    const refImg =
                      effectivePin?.referenceUrl || selectedVariant.imageUrl;
                    const refThemeName =
                      effectivePin?.themeName || selectedTheme.name;
                    const refVariantName =
                      effectivePin?.variantName || selectedVariant.name;

                    return (
                      <button
                        type="button"
                        onClick={() => {
                          if (selectedTheme.variants.length > 1) {
                            setDrilledThemeId(selectedTheme.id);
                          }
                        }}
                        title={
                          selectedTheme.variants.length > 1
                            ? "点击在左栏切换子方案"
                            : refThemeName
                        }
                        className="group flex flex-1 min-w-0 flex-col overflow-hidden rounded-[2px] border border-[#C89352]/65 bg-[#141416] text-left hover:border-[#C89352] transition-colors"
                      >
                        <div className="relative aspect-[3/4] w-full overflow-hidden bg-[#111113]">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={refImg}
                            alt={refVariantName}
                            className="h-full w-full object-cover"
                          />
                          {selectedTheme.variants.length > 1 && !effectivePin && (
                            <span className="dcc-mono absolute right-1 top-1 rounded-[2px] bg-[#111113]/85 px-1 py-[1px] text-[9px] leading-none text-[#E8C088]">
                              换款 ›
                            </span>
                          )}
                        </div>
                        <div className="truncate border-t border-[#202024] px-1.5 py-1 text-[10px] font-medium text-[#E8C088]">
                          {refThemeName}
                          {selectedTheme.variants.length > 1 || effectivePin
                            ? ` · ${refVariantName}`
                            : ""}
                        </div>
                      </button>
                    );
                  })()}
                </div>

                {/* Multi-photo controls: ONLY shown when multi-selecting (>1) photos */}
                {selectedPhotosForRun.length > 1 && (
                  <div className="space-y-1.5 rounded-[2px] border border-[#242428] bg-[#141416] p-2">
                    {selectedTheme.variants.length > 1 && (
                      <DccCheckbox
                        checked={roundRobinVariants}
                        onChange={setRoundRobinVariants}
                        label="多张客片轮换不同子方案"
                      />
                    )}
                    {selectedRawIds.length > 1 && (
                      <DccButton
                        size="xs"
                        variant="secondary"
                        icon={<Pin className="h-3 w-3 text-[#C89352]" />}
                        onClick={() =>
                          handlePinThemeOrVariantToSelected(
                            selectedTheme,
                            roundRobinVariants ? undefined : selectedVariant
                          )
                        }
                        className="w-full"
                      >
                        为已选 {selectedRawIds.length} 张锁定此方案
                      </DccButton>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="py-3 text-[11px] text-[#7E7E86]">
                请在左侧选择一个商业或门店主题方案
              </div>
            )}
          </PanelSection>

          {/* 2. 补充微调指令 (可选) */}
          <PanelSection title="补充微调指令 (可选)">
            <textarea
              rows={2}
              value={extraInstruction}
              onChange={(e) => setExtraInstruction(e.target.value)}
              placeholder="例如：保留人物眼镜，暖色调克制..."
              aria-label="补充微调指令"
              className="w-full resize-none rounded-[2px] border border-[#262629] bg-[#111113] p-2 text-[11px] leading-[1.45] text-[#E4E4E8] placeholder:text-[#5E5E66] focus:border-[#C89352] focus:outline-none transition-colors"
            />
          </PanelSection>

          {/* 3. 输出画幅 */}
          <PanelSection title="输出画幅">
            <div className="space-y-2.5">
              <div className="space-y-1">
                <label className="block text-[11px] text-[#9E9EA6]">
                  画幅比例
                </label>
                <DccSelect<AspectRatioOption>
                  value={settings.ratio}
                  onChange={(val) => updateSettings({ ratio: val })}
                  options={ASPECT_RATIO_OPTIONS.map((opt) => ({
                    value: opt.value,
                    label: opt.label,
                  }))}
                  ariaLabel="输出画幅比例"
                  className="w-full"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] text-[#9E9EA6]">
                  分辨率
                </label>
                <SegmentedControl<ResolutionOption>
                  size="sm"
                  fullWidth
                  value={settings.resolution}
                  onChange={(val) => updateSettings({ resolution: val })}
                  options={RESOLUTION_OPTIONS.map((opt) => ({
                    value: opt.value,
                    label: opt.value,
                    title: opt.label,
                  }))}
                />
              </div>
            </div>
          </PanelSection>
        </div>

        {/* Fixed Bottom Action Bar: Primary matches selection! */}
        <div className="shrink-0 border-t border-[#0B0B0C] bg-[#18181A] p-2.5 space-y-2">
          {activeThemeJobsCount > 0 && (
            <div className="flex items-center justify-between rounded-[2px] border border-[#2C2C32] bg-[#111113] px-2 py-1 text-[10px]">
              <span className="dcc-mono text-[#C89352]">
                队列执行中: {activeThemeJobsCount} 项
              </span>
              <button
                type="button"
                onClick={cancelBatchJobs}
                className="inline-flex items-center gap-1 text-[#F0A0A4] hover:underline"
              >
                <Square className="h-2.5 w-2.5 fill-current" />
                <span>中止批次</span>
              </button>
            </div>
          )}

          <div className="flex items-center gap-1.5">
            <DccButton
              size="md"
              variant="primary"
              disabled={
                rawPool.length === 0 ||
                (!selectedVariant &&
                  selectedPhotosForRun.some((p) => !p.pinnedAssignment))
              }
              loading={isDispatching}
              icon={<Play className="h-3.5 w-3.5" />}
              onClick={() => void handleRunSelected()}
              className="flex-1 min-w-0"
            >
              {rawPool.length === 0
                ? "开始生成"
                : selectedPhotosForRun.length > 1
                  ? `生成已选 ${selectedPhotosForRun.length} 张`
                  : `开始生成 (#${String(
                      rawFrameMap.get(selectedPhotosForRun[0].id) ?? 1
                    ).padStart(2, "0")})`}
            </DccButton>

            {rawPool.length > 1 &&
              selectedPhotosForRun.length < rawPool.length && (
                <DccButton
                  size="md"
                  variant="secondary"
                  disabled={!selectedVariant && unpinnedCount > 0}
                  loading={isDispatching}
                  icon={<Layers className="h-3.5 w-3.5" />}
                  title={`对池内全部 ${rawPool.length} 张客片并发生成`}
                  onClick={() => void handleRunAllBatch()}
                  className="shrink-0"
                >
                  全部 {rawPool.length} 张
                </DccButton>
              )}
          </div>
        </div>
      </aside>
    </div>
  );
}
