"use client";

import { PhotoJobBadge } from "@/components/canvas/GenerationBatchBoard";

import { ImageOutputControls } from "@/components/ui/ImageOutputControls";
import { ThumbnailImg } from "@/components/ui/ThumbnailImg";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Download,
  Eye,
  FlipHorizontal2,
  FolderOpen,
  FolderUp,
  Layers,
  Loader2,
  MoreHorizontal,
  Palette,
  Pin,
  PinOff,
  Play,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  Trash2,
  Upload,
  UserCheck,
  Wand2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  THEME_INTENT_ITEMS,
  getActiveRevIndex,
  getActiveRevision,
  getDeliveryRevIndex,
  getDeliveryRevision,
  isManuallyPinnedAssignment,
  type DeliverableCard,
  type DeliverablePairSourceMode,
  type IdentitySlotKey,
  type PinnedThemeAssignment,
  type PoseTag,
  type RawPhotoItem,
  type TaskScope,
  type ThemeIntentMode,
} from "@/types/kada";
import {
  COMMERCIAL_LIBRARIES,
  type CommercialTheme,
} from "@/data/commercial-presets";
import {
  useKadaStore,
  type GenerationBatchTask,
  type PreviewGenerationOutcome,
} from "@/store/kada-store";
import {
  DccButton,
  DccCheckbox,
  DccContextMenu,
  DccSelect,
  PanelSection,
  SegmentedControl,
  extractDroppedPayload,
  type DccContextMenuEntry,
} from "@/components/ui/dcc-primitives";
import {
  applyThemeOrder,
  getThemeOrderServerSnapshot,
  loadThemeOrderStore,
  reorderThemesByDrag,
  saveThemeOrderStore,
  subscribeThemeOrderStore,
  togglePinnedTheme,
  type ThemeOrderStore,
} from "@/lib/theme-order-storage";
import { StudioReviewStage } from "@/components/canvas/StudioReviewStage";
import { AutoSaveFolderHint } from "@/components/shell/AutoSaveFolderHint";
import {
  formatAutoSaveSubdirLabel,
} from "@/lib/idb";
import { ThemePreviewModal } from "@/components/canvas/ThemePreviewModal";
import { flipImageHorizontalToObjectUrl } from "@/lib/ai-client";
import { runThemeSmartMatchClient } from "@/lib/theme-smart-match-client";
import {
  hasOpenOverlay,
  isEditableEventTarget,
  isSelectAllShortcut,
  useListMultiSelect,
  useModifierLabels,
} from "@/lib/multi-select";

/* -------------------------------------------------------------------------- */
/* Constants & Local Types                                                    */
/* -------------------------------------------------------------------------- */

const INTENT_SAFETY_HINTS: Record<ThemeIntentMode, string> = {
  "smart-blend": "锁人衣姿 · 替换全场景与环境光",
  "one-click": "锁人衣姿 · 复刻商业样片同款氛围",
  "light-color-match": "锁原景与人物 · 只迁移参考光线与光色",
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

interface ThemePreviewDraft {
  id: string;
  status: "generating" | "ready" | "error";
  photo: RawPhotoItem;
  task: GenerationBatchTask;
  themeName: string;
  variantName: string;
  statusMessage?: string;
  preview?: PreviewGenerationOutcome;
  errorMessage?: string;
  resultUnknown?: boolean;
}

type ContextMenuState =
  | { kind: "raw"; photoId: string; x: number; y: number }
  | {
      kind: "theme";
      themeId: string;
      variantId?: string;
      x: number;
      y: number;
    };

interface ThemeLibraryContextState {
  intentMode: ThemeIntentMode;
  selectedCategory: string;
  poseFilter: PoseFilterValue;
  selectedThemeId: string;
  selectedVariantId: string;
  drilledThemeId: string | null;
  flippedRefKey: string | null;
}

const DEFAULT_THEME_LIB_STATE: ThemeLibraryContextState = {
  intentMode: "smart-blend",
  selectedCategory: "全部",
  poseFilter: "all",
  selectedThemeId: "",
  selectedVariantId: "",
  drilledThemeId: null,
  flippedRefKey: null,
};

function makeThemeRefKey(themeId: string, variantId: string): string {
  return `${themeId}:${variantId}`;
}

async function resolveReferenceImageForGeneration(
  referenceUrl: string,
  flipHorizontal: boolean
): Promise<string> {
  if (!referenceUrl || !flipHorizontal) return referenceUrl;
  return flipImageHorizontalToObjectUrl(referenceUrl);
}

type UpstreamInfo =
  | {
      kind: "raw-origin";
      url: string;
      rawFrameLabel: string;
    }
  | {
      kind: "parent-rev";
      url: string;
      parentIdx: number;
      parentRevId?: string;
    };

function isThemeIntentMode(mode: string | undefined): mode is ThemeIntentMode {
  return (
    mode === "smart-blend" ||
    mode === "one-click" ||
    mode === "light-color-match" ||
    mode === "color-match"
  );
}

function resolveThemeSelectionFromRecipe(
  recipe: {
    themeId?: string;
    variantId?: string;
    referenceUrl?: string;
    flipHorizontal?: boolean;
  } | null | undefined,
  mode: ThemeIntentMode,
  customThemes: UnifiedThemeItem[]
): { themeId: string; variantId: string; flipHorizontal: boolean } | null {
  if (!recipe) return null;
  const builtinThemes = COMMERCIAL_LIBRARIES[mode]?.themes ?? [];
  const candidates: Array<{
    id: string;
    variants: Array<{ id: string; imageUrl: string }>;
  }> = [
    ...customThemes.filter((t) => t.intentMode === mode),
    ...builtinThemes,
  ];

  if (recipe.themeId) {
    const byId = candidates.find((t) => t.id === recipe.themeId);
    if (byId && byId.variants.length > 0) {
      const matchedVariant =
        byId.variants.find((v) => v.id === recipe.variantId) ??
        byId.variants[0];
      return {
        themeId: byId.id,
        variantId: matchedVariant.id,
        flipHorizontal: Boolean(recipe.flipHorizontal),
      };
    }
  }

  if (recipe.referenceUrl) {
    for (const theme of candidates) {
      const matchedVariant = theme.variants.find(
        (v) => v.imageUrl && v.imageUrl === recipe.referenceUrl
      );
      if (matchedVariant) {
        return {
          themeId: theme.id,
          variantId: matchedVariant.id,
          flipHorizontal: Boolean(recipe.flipHorizontal),
        };
      }
    }
  }

  return null;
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
  const flipMark = assignment.flipHorizontal ? " ⇄" : "";
  return `${assignment.themeName}${suffix}${flipMark}`;
}

function matchesPoseFilter(
  theme: UnifiedThemeItem,
  filter: PoseFilterValue
): boolean {
  if (filter === "all") return true;
  return (
    theme.poseTag === filter ||
    theme.variants.some((v) => v.poseTag === filter)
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
    activeWorkspace,
    orderSessionId,
    orderName,
    settings,
    stageSourceMode,
    setStageSourceMode,
    canvasViewMode,
    setCanvasViewMode,
    canvasToolMode,
    setCanvasToolMode,
    rawPool,
    selectedRawIds,
    setSelectedRawIds,
    addRawPhotos,
    resolveRawFullUrl,
    openOrderFolder,
    directoryPickerSupported,
    outputDirHandle,
    removeRawPhoto,
    removeRawPhotos,
    clearRawPhotos,
    pinThemeToPhotos,
    pinThemeAssignments,
    unpinPhotos,
    identityCard,
    assignRawToIdentity,
    deliverables,
    activeDeliverable,
    setActiveDeliverableId,
    selectedDeliverableIds,
    setSelectedDeliverableIds,
    addDeliverable,
    setActiveRevision,
    resolveOriginFaceUrl,
    pendingThemeContinue,
    clearPendingThemeContinue,
    sendToCreativeLab,
    setLosslessColorReference,
    customThemes,
    removeCustomTheme,
    exportCustomThemes,
    importCustomThemes,
    jobs,
    enqueueGenerationBatch,
    previewGenerationTask,
    cancelBatchJobs,
  } = useKadaStore();

  const showingRawBatch = canvasViewMode === "grid" && jobs.some((job) =>
    job.workspace === "theme" && job.status !== "completed" && !job.targetDeliverableId);
  const isViewingDeliverable =
    deliverables.length > 0 && stageSourceMode === "deliverables" && !showingRawBatch;

  // Dual-context Left Library State: isolated between Raw and Deliverable modes
  const [rawLibState, setRawLibState] = useState<ThemeLibraryContextState>(
    DEFAULT_THEME_LIB_STATE
  );
  const [deliverableLibState, setDeliverableLibState] =
    useState<ThemeLibraryContextState>(DEFAULT_THEME_LIB_STATE);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const themeOrderStore = useSyncExternalStore(
    subscribeThemeOrderStore,
    loadThemeOrderStore,
    getThemeOrderServerSnapshot
  );
  const [draggedThemeId, setDraggedThemeId] = useState<string | null>(null);
  const [dragOverThemeId, setDragOverThemeId] = useState<string | null>(null);
  const [assignScratchToOrder, setAssignScratchToOrder] = useState(false);
  const [prevSessionId, setPrevSessionId] = useState(orderSessionId);
  if (prevSessionId !== orderSessionId) {
    setPrevSessionId(orderSessionId);
    setAssignScratchToOrder(false);
  }

  const rawLibStateRef = useRef<ThemeLibraryContextState>(rawLibState);
  useEffect(() => {
    rawLibStateRef.current = rawLibState;
  }, [rawLibState]);

  const activeLib = isViewingDeliverable ? deliverableLibState : rawLibState;
  const setActiveLib = isViewingDeliverable
    ? setDeliverableLibState
    : setRawLibState;
  const {
    intentMode,
    selectedCategory,
    poseFilter,
    selectedThemeId,
    selectedVariantId,
    drilledThemeId,
    flippedRefKey,
  } = activeLib;

  // Right Inspector State
  const [roundRobinVariants, setRoundRobinVariants] = useState<boolean>(false);
  const [extraInstruction, setExtraInstruction] = useState<string>("");
  const [isDispatching, setIsDispatching] = useState<boolean>(false);
  const [isSmartMatching, setIsSmartMatching] = useState<boolean>(false);
  const [smartMatchStatus, setSmartMatchStatus] = useState<string>("");
  const [switchingPinPhotoId, setSwitchingPinPhotoId] = useState<string | null>(null);
  const smartMatchAbortRef = useRef<AbortController | null>(null);
  const [themePreview, setThemePreview] = useState<ThemePreviewDraft | null>(null);
  const previewAbortRef = useRef<AbortController | null>(null);
  const previewSeqRef = useRef(0);
  const [manualPairOverride, setManualPairOverride] = useState<{
    key: string;
    mode: DeliverablePairSourceMode;
  } | null>(null);

  // Bottom Filmstrip & Context Menu State
  const [rawFilter, setRawFilter] = useState<RawFilmstripFilter>("all");
  const [isFilmstripDragOver, setIsFilmstripDragOver] = useState<boolean>(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  const dragDepthRef = useRef<number>(0);
  const rawFileInputRef = useRef<HTMLInputElement>(null);
  const themeImportInputRef = useRef<HTMLInputElement>(null);
  const prevViewingDeliverableRef = useRef<boolean>(isViewingDeliverable);

  useEffect(() => {
    return () => {
      previewAbortRef.current?.abort();
      previewAbortRef.current = null;
      smartMatchAbortRef.current?.abort();
      smartMatchAbortRef.current = null;
    };
  }, []);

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

  const activeOrderPref = themeOrderStore[intentMode];
  const pinnedThemeIdSet = useMemo(
    () => new Set(activeOrderPref?.pinnedIds ?? []),
    [activeOrderPref]
  );
  const hasCustomOrderForIntent = Boolean(
    activeOrderPref &&
      (activeOrderPref.pinnedIds.length > 0 ||
        activeOrderPref.orderIds.length > 0)
  );

  // Build unified theme list for active intentMode (Pinned -> Custom Order -> Custom Themes -> Builtin)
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

    return applyThemeOrder([...customList, ...builtinList], activeOrderPref);
  }, [activeOrderPref, allCustomUnifiedThemes, intentMode]);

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

  // Only show the pose filter bar when themes in view carry real poseTag metadata.
  const hasRealPoseTags = useMemo(() => {
    const baseSource =
      selectedCategory === "门店自建"
        ? allCustomUnifiedThemes
        : unifiedThemesForIntent;
    return baseSource.some((t) => {
      if (selectedCategory === "门店自建" && !t.isCustom) return false;
      if (selectedCategory !== "全部" && selectedCategory !== "门店自建" && (t.isCustom || t.category !== selectedCategory)) {
        return false;
      }
      return (
        t.poseTag === "standing" ||
        t.poseTag === "sitting" ||
        t.variants.some((v) => v.poseTag === "standing" || v.poseTag === "sitting")
      );
    });
  }, [allCustomUnifiedThemes, selectedCategory, unifiedThemesForIntent]);

  const poseFilterCounts = useMemo(() => {
    if (!hasRealPoseTags) return { standing: 0, sitting: 0 };
    const baseSource =
      selectedCategory === "门店自建"
        ? allCustomUnifiedThemes
        : unifiedThemesForIntent;
    const inCategory = baseSource.filter((t) => {
      if (selectedCategory === "门店自建") return t.isCustom;
      if (selectedCategory !== "全部") return !t.isCustom && t.category === selectedCategory;
      return true;
    });
    const standing = inCategory.filter((t) => matchesPoseFilter(t, "standing")).length;
    const sitting = inCategory.filter((t) => matchesPoseFilter(t, "sitting")).length;
    return { standing, sitting };
  }, [allCustomUnifiedThemes, hasRealPoseTags, selectedCategory, unifiedThemesForIntent]);

  const supportsPoseFilter = hasRealPoseTags;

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

  const currentRefKey = useMemo(
    () =>
      selectedTheme && selectedVariant
        ? makeThemeRefKey(selectedTheme.id, selectedVariant.id)
        : null,
    [selectedTheme, selectedVariant]
  );

  const isActiveLibRefFlipped = Boolean(
    currentRefKey && flippedRefKey === currentRefKey
  );

  const drilledTheme = useMemo<UnifiedThemeItem | null>(() => {
    if (!drilledThemeId) return null;
    const found =
      unifiedThemesForIntent.find((t) => t.id === drilledThemeId) ??
      allCustomUnifiedThemes.find((t) => t.id === drilledThemeId) ??
      null;
    return found && found.variants.length > 1 ? found : null;
  }, [allCustomUnifiedThemes, drilledThemeId, unifiedThemesForIntent]);

  const deliverableIntentRef = useRef<ThemeIntentMode>(
    deliverableLibState.intentMode
  );
  useEffect(() => {
    deliverableIntentRef.current = deliverableLibState.intentMode;
  }, [deliverableLibState.intentMode]);

  // Consume cross-workspace pendingThemeContinue (mounted keep-alive safe)
  useEffect(() => {
    if (!pendingThemeContinue) return;
    const payload = pendingThemeContinue;
    const targetId =
      payload.deliverableIds.length === 1 ? payload.deliverableIds[0] : null;
    const targetCard = targetId
      ? deliverables.find((d) => d.id === targetId) ?? null
      : null;
    const targetRevIdx =
      targetCard && payload.sourceRevIndex !== undefined
        ? Math.max(
            0,
            Math.min(targetCard.revisions.length - 1, payload.sourceRevIndex)
          )
        : targetCard
          ? canvasViewMode === "loupe"
            ? getActiveRevIndex(targetCard)
            : getDeliveryRevIndex(targetCard)
          : 0;
    const targetRev = targetCard?.revisions[targetRevIdx] ?? null;
    const nextIntent = payload.intentMode ?? deliverableIntentRef.current;

    const timer = window.setTimeout(() => {
      if (payload.intentMode) {
        const syncedIntent = payload.intentMode;
        setDeliverableLibState((prev) => ({
          ...prev,
          intentMode: syncedIntent,
          selectedCategory: "全部",
          poseFilter: "all",
          drilledThemeId: null,
          selectedThemeId: "",
          selectedVariantId: "",
          flippedRefKey: null,
        }));
      }

      if (targetCard && targetRev) {
        setManualPairOverride({
          key: `${targetCard.id}:${targetRev.revId}:${nextIntent}`,
          mode: payload.pairMode,
        });
      }

      if (targetId && payload.sourceRevIndex !== undefined) {
        setActiveRevision(targetId, payload.sourceRevIndex);
      }

      if (targetId && selectedDeliverableIds.length >= 2) {
        setSelectedDeliverableIds([]);
      }

      clearPendingThemeContinue();
    }, 0);

    return () => window.clearTimeout(timer);
  }, [
    canvasViewMode,
    clearPendingThemeContinue,
    deliverables,
    pendingThemeContinue,
    selectedDeliverableIds.length,
    setActiveRevision,
    setSelectedDeliverableIds,
  ]);

  // Sync deliverable intentMode & active theme on raw -> deliverable entry (unless overridden by pendingThemeContinue)
  useEffect(() => {
    const wasViewingDeliverable = prevViewingDeliverableRef.current;
    prevViewingDeliverableRef.current = isViewingDeliverable;

    if (wasViewingDeliverable || !isViewingDeliverable || pendingThemeContinue) {
      return;
    }

    const card = activeDeliverable ?? deliverables[0] ?? null;
    const rev = card
      ? canvasViewMode === "loupe"
        ? getActiveRevision(card)
        : getDeliveryRevision(card)
      : null;
    const mode = rev?.recipe.mode;
    if (!isThemeIntentMode(mode)) return;

    const matchedFromRecipe = resolveThemeSelectionFromRecipe(
      rev?.recipe,
      mode,
      allCustomUnifiedThemes
    );
    const rawSnapshot = rawLibStateRef.current;

    const timer = window.setTimeout(() => {
      setDeliverableLibState((prev) => {
        if (matchedFromRecipe) {
          const nextFlipKey = matchedFromRecipe.flipHorizontal
            ? makeThemeRefKey(
                matchedFromRecipe.themeId,
                matchedFromRecipe.variantId
              )
            : null;
          return {
            ...prev,
            intentMode: mode,
            selectedCategory: "全部",
            poseFilter: "all",
            drilledThemeId: null,
            selectedThemeId: matchedFromRecipe.themeId,
            selectedVariantId: matchedFromRecipe.variantId,
            flippedRefKey: nextFlipKey,
          };
        }

        if (rawSnapshot.intentMode === mode && rawSnapshot.selectedThemeId) {
          return {
            ...prev,
            intentMode: mode,
            selectedCategory: "全部",
            poseFilter: "all",
            drilledThemeId: null,
            selectedThemeId: rawSnapshot.selectedThemeId,
            selectedVariantId: rawSnapshot.selectedVariantId,
            flippedRefKey: rawSnapshot.flippedRefKey,
          };
        }

        return prev.intentMode === mode
          ? prev
          : {
              ...prev,
              intentMode: mode,
              selectedCategory: "全部",
              poseFilter: "all",
              drilledThemeId: null,
              selectedThemeId: "",
              selectedVariantId: "",
              flippedRefKey: null,
            };
      });
    }, 0);

    return () => window.clearTimeout(timer);
  }, [
    activeDeliverable,
    allCustomUnifiedThemes,
    canvasViewMode,
    deliverables,
    isViewingDeliverable,
    pendingThemeContinue,
  ]);

  // Progressive Set Production stats
  const pinnedCount = useMemo(
    () => rawPool.filter((p) => Boolean(p.pinnedAssignment)).length,
    [rawPool]
  );
  const manuallyPinnedCount = useMemo(
    () => rawPool.filter((p) => isManuallyPinnedAssignment(p.pinnedAssignment)).length,
    [rawPool]
  );
  const autoMatchedCount = useMemo(
    () => rawPool.filter((p) => p.pinnedAssignment?.source === "auto").length,
    [rawPool]
  );
  const unlockedForSmartMatchCount = rawPool.length - manuallyPinnedCount;
  const unpinnedCount = rawPool.length - pinnedCount;
  const hasAnyPinned = pinnedCount > 0;
  const canSmartMatchCurrentTheme = Boolean(
    selectedTheme &&
      selectedTheme.intentMode === "one-click" &&
      selectedTheme.variants.length > 1 &&
      rawPool.length > 0
  );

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

  const drilledVariantAssignedFrames = useMemo(() => {
    const map = new Map<string, string[]>();
    if (!drilledTheme) return map;
    rawPool.forEach((photo, idx) => {
      const pin = photo.pinnedAssignment;
      if (!pin || pin.themeId !== drilledTheme.id) return;
      const frame = `#${String(rawFrameMap.get(photo.id) ?? idx + 1).padStart(2, "0")}`;
      const list = map.get(pin.variantId) ?? [];
      list.push(frame);
      map.set(pin.variantId, list);
    });
    return map;
  }, [drilledTheme, rawFrameMap, rawPool]);

  const allVisibleSelected = useMemo(
    () =>
      visibleRawPool.length > 0 &&
      visibleRawPool.every((item) => selectedRawIds.includes(item.id)),
    [visibleRawPool, selectedRawIds]
  );

  const modLabels = useModifierLabels();
  const visibleRawIds = useMemo(
    () => visibleRawPool.map((p) => p.id),
    [visibleRawPool]
  );

  const previewAutoCompareRef = useRef<boolean>(true);
  const prevPreviewCompareActiveRef = useRef<boolean>(false);

  const handleRawSelectionChange = useCallback(
    (nextIds: string[]) => {
      setSelectedRawIds(nextIds);
      setStageSourceMode("preview");
      if (
        nextIds.length === 1 &&
        previewAutoCompareRef.current &&
        deliverables.some((d) => d.originRawId === nextIds[0])
      ) {
        setCanvasToolMode("compare");
      }
    },
    [deliverables, setCanvasToolMode, setSelectedRawIds, setStageSourceMode]
  );

  const rawMultiSelect = useListMultiSelect({
    orderedIds: visibleRawIds,
    selectedIds: selectedRawIds,
    onChange: handleRawSelectionChange,
    minSelected: rawPool.length > 0 ? 1 : 0,
    fallbackAnchorId: selectedRawIds[selectedRawIds.length - 1] ?? visibleRawIds[0] ?? null,
    plainClickBehavior: "replace",
  });

  useEffect(() => {
    if (
      activeWorkspace !== "theme" ||
      isViewingDeliverable ||
      visibleRawIds.length === 0
    ) {
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        Boolean(contextMenu) ||
        isEditableEventTarget(e.target) ||
        hasOpenOverlay()
      ) {
        return;
      }
      if (isSelectAllShortcut(e)) {
        e.preventDefault();
        rawMultiSelect.selectAll();
        return;
      }
      if (e.key === "Escape" && selectedRawIds.length > 1) {
        e.preventDefault();
        const anchorId =
          rawMultiSelect.anchorIdRef.current &&
          visibleRawIds.includes(rawMultiSelect.anchorIdRef.current)
            ? rawMultiSelect.anchorIdRef.current
            : (selectedRawIds[0] ?? visibleRawIds[0]);
        if (anchorId) {
          rawMultiSelect.setAnchor(anchorId, []);
          setSelectedRawIds([anchorId]);
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    activeWorkspace,
    isViewingDeliverable,
    visibleRawIds,
    contextMenu,
    rawMultiSelect,
    selectedRawIds,
    setSelectedRawIds,
  ]);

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
  const handleTogglePinThemeInLibrary = useCallback(
    (theme: UnifiedThemeItem) => {
      const mode = theme.intentMode;
      const current = loadThemeOrderStore();
      const wasPinned = (current[mode]?.pinnedIds ?? []).includes(theme.id);
      const nextPref = togglePinnedTheme(current[mode], theme.id);
      const nextStore: ThemeOrderStore = { ...current };
      if (nextPref.pinnedIds.length === 0 && nextPref.orderIds.length === 0) {
        delete nextStore[mode];
      } else {
        nextStore[mode] = nextPref;
      }
      saveThemeOrderStore(nextStore);
      toast.success(
        wasPinned
          ? `已取消置顶「${theme.name}」`
          : `已置顶「${theme.name}」到列表最前`
      );
    },
    []
  );

  const handleReorderThemeDrop = useCallback(
    (dragId: string, targetId: string) => {
      if (!dragId || !targetId || dragId === targetId) return;
      const currentOrderedIds = unifiedThemesForIntent.map((t) => t.id);
      const current = loadThemeOrderStore();
      const nextPref = reorderThemesByDrag(
        currentOrderedIds,
        current[intentMode],
        dragId,
        targetId
      );
      saveThemeOrderStore({
        ...current,
        [intentMode]: nextPref,
      });
    },
    [intentMode, unifiedThemesForIntent]
  );

  const handleResetThemeOrder = useCallback(() => {
    const current = loadThemeOrderStore();
    if (!current[intentMode]) return;
    const nextStore: ThemeOrderStore = { ...current };
    delete nextStore[intentMode];
    saveThemeOrderStore(nextStore);
    toast.info("已恢复默认主题排序");
  }, [intentMode]);

  const handleChangeIntentMode = useCallback(
    (nextIntent: ThemeIntentMode) => {
      setActiveLib((prev) => ({
        ...prev,
        intentMode: nextIntent,
        selectedCategory: "全部",
        poseFilter: "all",
        drilledThemeId: null,
        selectedThemeId: "",
        selectedVariantId: "",
        flippedRefKey: null,
      }));
    },
    [setActiveLib]
  );

  const handleSelectTheme = useCallback(
    (theme: UnifiedThemeItem) => {
      setActiveLib((prev) => {
        const keepExistingVariant =
          prev.selectedThemeId === theme.id &&
          theme.variants.some((v) => v.id === prev.selectedVariantId);
        const nextVariantId = keepExistingVariant
          ? prev.selectedVariantId
          : (theme.variants[0]?.id ?? "");
        const nextRefKey = nextVariantId
          ? makeThemeRefKey(theme.id, nextVariantId)
          : null;
        return {
          ...prev,
          intentMode: theme.intentMode,
          selectedThemeId: theme.id,
          selectedVariantId: nextVariantId,
          drilledThemeId: theme.variants.length > 1 ? theme.id : null,
          flippedRefKey:
            nextRefKey && prev.flippedRefKey === nextRefKey
              ? prev.flippedRefKey
              : null,
        };
      });
    },
    [setActiveLib]
  );

  const handleSelectVariant = useCallback(
    (theme: UnifiedThemeItem, variant: UnifiedVariantItem) => {
      const nextRefKey = makeThemeRefKey(theme.id, variant.id);
      setActiveLib((prev) => ({
        ...prev,
        intentMode: theme.intentMode,
        selectedThemeId: theme.id,
        selectedVariantId: variant.id,
        flippedRefKey:
          prev.flippedRefKey === nextRefKey ? prev.flippedRefKey : null,
      }));
    },
    [setActiveLib]
  );

  const pinThemeToTargetIds = useCallback(
    (
      targetIds: string[],
      theme: UnifiedThemeItem,
      specificVariant?: UnifiedVariantItem
    ) => {
      if (targetIds.length === 0) return;

      if (
        !specificVariant &&
        roundRobinVariants &&
        theme.variants.length > 1 &&
        targetIds.length > 1
      ) {
        const shouldFlipRoundRobin =
          selectedTheme?.id === theme.id && isActiveLibRefFlipped;
        targetIds.forEach((rawId, idx) => {
          const v = theme.variants[idx % theme.variants.length];
          pinThemeToPhotos([rawId], {
            intentMode: theme.intentMode,
            themeId: theme.id,
            themeName: theme.name,
            variantId: v.id,
            variantName: v.name,
            referenceUrl: v.imageUrl,
            prompt: v.prompt,
            flipHorizontal: shouldFlipRoundRobin || undefined,
          });
        });
        toast.success(
          `已为 ${targetIds.length} 张客片轮换锁定方案「${theme.name}」`
        );
        return;
      }

      const targetVariant =
        specificVariant ??
        (selectedTheme?.id === theme.id ? selectedVariant : null) ??
        theme.variants[0];
      if (!targetVariant) return;

      const shouldFlipTarget =
        flippedRefKey === makeThemeRefKey(theme.id, targetVariant.id);

      pinThemeToPhotos(targetIds, {
        intentMode: theme.intentMode,
        themeId: theme.id,
        themeName: theme.name,
        variantId: targetVariant.id,
        variantName: targetVariant.name,
        referenceUrl: targetVariant.imageUrl,
        prompt: targetVariant.prompt,
        flipHorizontal: shouldFlipTarget || undefined,
      });
      toast.success(
        `已为 ${targetIds.length} 张客片锁定方案「${theme.name} · ${targetVariant.name}」`
      );
    },
    [
      flippedRefKey,
      isActiveLibRefFlipped,
      pinThemeToPhotos,
      roundRobinVariants,
      selectedTheme,
      selectedVariant,
    ]
  );

  const handlePinThemeOrVariantToSelected = useCallback(
    (theme: UnifiedThemeItem, specificVariant?: UnifiedVariantItem) => {
      pinThemeToTargetIds(selectedRawIds, theme, specificVariant);
    },
    [pinThemeToTargetIds, selectedRawIds]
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
          setActiveLib((prev) => ({
            ...prev,
            intentMode: firstIntent ?? prev.intentMode,
            selectedCategory: "门店自建",
            drilledThemeId: null,
          }));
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
    [importCustomThemes, setActiveLib]
  );

  const handleAddRawFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      const added = await addRawPhotos(files, { sourceKind: "external" });
      if (added.length > 0) {
        if (outputDirHandle) {
          toast.success(
            `已加入 ${added.length} 张外部散图（生成时默认不写入「${orderName || outputDirHandle.name}」）`
          );
        } else {
          toast.success(`已加入 ${added.length} 张照片（临时快修）`);
        }
      }
    },
    [addRawPhotos, orderName, outputDirHandle]
  );

  const handleImportRawFolder = useCallback(async () => {
    try {
      await openOrderFolder();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "打开客单文件夹失败");
    }
  }, [openOrderFolder]);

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
    const payload = await extractDroppedPayload(e.dataTransfer, {
      requestDirReadWrite: !outputDirHandle,
    });
    if (!outputDirHandle && payload.dirHandle) {
      await openOrderFolder(payload.dirHandle);
      return;
    }
    if (payload.files.length > 0) {
      await handleAddRawFiles(payload.files);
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
    async (photos: RawPhotoItem[]): Promise<GenerationBatchTask[]> => {
      const fallbackTheme = selectedTheme;
      const fallbackVariant = selectedVariant;

      const resolved = await Promise.all(
        photos.map(async (photo, idx): Promise<GenerationBatchTask | null> => {
          const pinned = photo.pinnedAssignment;
          const taskScope: TaskScope =
            outputDirHandle && (photo.sourceKind === "order" || assignScratchToOrder)
              ? "order"
              : "scratch";
          const fullSourceUrl = await resolveRawFullUrl(photo.id, photo.dataUrl);
          if (pinned) {
            const finalPrompt = buildFinalPrompt(pinned.prompt, extraInstruction);
            const resolvedRefUrl = await resolveReferenceImageForGeneration(
              pinned.referenceUrl,
              Boolean(pinned.flipHorizontal)
            );
            return {
              title: `${stripFileExtension(photo.name)}_${pinned.themeName}`,
              sourceName: photo.name,
              workspace: "theme",
              mode: pinned.intentMode,
              scope: taskScope,
              originRawId: photo.id,
              originFaceUrl: fullSourceUrl,
              compareBaseUrl: fullSourceUrl,
              revisionLabel: `AI初片 · ${pinned.themeName}`,
              payload: {
                mode: pinned.intentMode,
                prompt: finalPrompt,
                sourceDataUrl: fullSourceUrl,
                referenceDataUrls: resolvedRefUrl ? [resolvedRefUrl] : [],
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
                referenceUrl: resolvedRefUrl,
                themeId: pinned.themeId,
                variantId: pinned.variantId,
                flipHorizontal: pinned.flipHorizontal || undefined,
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
          const resolvedRefUrl = await resolveReferenceImageForGeneration(
            chosenVariant.imageUrl,
            isActiveLibRefFlipped
          );

          return {
            title: `${stripFileExtension(photo.name)}_${fallbackTheme.name}`,
            sourceName: photo.name,
            workspace: "theme",
            mode: fallbackTheme.intentMode,
            scope: taskScope,
            originRawId: photo.id,
            originFaceUrl: fullSourceUrl,
            compareBaseUrl: fullSourceUrl,
            revisionLabel: `AI初片 · ${fallbackTheme.name}`,
            payload: {
              mode: fallbackTheme.intentMode,
              prompt: finalPrompt,
              sourceDataUrl: fullSourceUrl,
              referenceDataUrls: resolvedRefUrl ? [resolvedRefUrl] : [],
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
              referenceUrl: resolvedRefUrl,
              themeId: fallbackTheme.id,
              variantId: chosenVariant.id,
              flipHorizontal: isActiveLibRefFlipped || undefined,
            },
          };
        })
      );

      return resolved.filter((t): t is GenerationBatchTask => t !== null);
    },
    [
      assignScratchToOrder,
      extraInstruction,
      isActiveLibRefFlipped,
      outputDirHandle,
      resolveRawFullUrl,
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

  const effectiveSinglePin = useMemo(
    () =>
      !isViewingDeliverable && selectedPhotosForRun.length === 1
        ? sampleTargetPhoto?.pinnedAssignment
        : undefined,
    [isViewingDeliverable, sampleTargetPhoto, selectedPhotosForRun.length]
  );

  const isEffectivePairRefFlipped = effectiveSinglePin
    ? Boolean(effectiveSinglePin.flipHorizontal)
    : isActiveLibRefFlipped;

  const handleToggleReferenceFlip = useCallback(() => {
    if (effectiveSinglePin && sampleTargetPhoto) {
      pinThemeToPhotos([sampleTargetPhoto.id], {
        ...effectiveSinglePin,
        flipHorizontal: !effectiveSinglePin.flipHorizontal,
      });
      return;
    }
    if (!currentRefKey) return;
    setActiveLib((prev) => ({
      ...prev,
      flippedRefKey:
        prev.flippedRefKey === currentRefKey ? null : currentRefKey,
    }));
  }, [
    currentRefKey,
    effectiveSinglePin,
    pinThemeToPhotos,
    sampleTargetPhoto,
    setActiveLib,
  ]);

  const effectiveSinglePinTheme = useMemo<UnifiedThemeItem | null>(() => {
    if (!effectiveSinglePin) return null;
    if (selectedTheme?.id === effectiveSinglePin.themeId) return selectedTheme;
    return (
      unifiedThemesForIntent.find((t) => t.id === effectiveSinglePin.themeId) ??
      allCustomUnifiedThemes.find((t) => t.id === effectiveSinglePin.themeId) ??
      null
    );
  }, [allCustomUnifiedThemes, effectiveSinglePin, selectedTheme, unifiedThemesForIntent]);

  // Sync left variant highlight when switching between paired raw photos in the same theme
  const lastSyncedPhotoIdRef = useRef<string | null>(null);
  useEffect(() => {
    const photoId = !isViewingDeliverable ? (sampleTargetPhoto?.id ?? null) : null;
    if (photoId === lastSyncedPhotoIdRef.current) return;
    lastSyncedPhotoIdRef.current = photoId;
    if (switchingPinPhotoId && switchingPinPhotoId !== photoId) {
      setSwitchingPinPhotoId(null);
    }
    const pin = !isViewingDeliverable && selectedPhotosForRun.length === 1
      ? sampleTargetPhoto?.pinnedAssignment
      : undefined;
    if (pin && selectedTheme && pin.themeId === selectedTheme.id) {
      setRawLibState((prev) =>
        prev.selectedThemeId === pin.themeId && prev.selectedVariantId === pin.variantId
          ? prev
          : {
              ...prev,
              selectedThemeId: pin.themeId,
              selectedVariantId: pin.variantId,
            }
      );
    }
  }, [
    isViewingDeliverable,
    sampleTargetPhoto,
    selectedPhotosForRun.length,
    selectedTheme,
    switchingPinPhotoId,
  ]);

  const handleLockSingleAssignment = useCallback(() => {
    if (!sampleTargetPhoto || !effectiveSinglePin) return;
    pinThemeToPhotos([sampleTargetPhoto.id], {
      ...effectiveSinglePin,
      source: "manual",
    });
    setSwitchingPinPhotoId(null);
    toast.success("已锁定配对，后续智能匹配将保留此方案");
  }, [effectiveSinglePin, pinThemeToPhotos, sampleTargetPhoto]);

  const handleSelectVariantFromGrid = useCallback(
    (theme: UnifiedThemeItem, variant: UnifiedVariantItem) => {
      handleSelectVariant(theme, variant);
      if (
        !isViewingDeliverable &&
        selectedPhotosForRun.length === 1 &&
        sampleTargetPhoto
      ) {
        const pin = sampleTargetPhoto.pinnedAssignment;
        const isSwitchingThisPhoto = switchingPinPhotoId === sampleTargetPhoto.id;
        const isAutoSameTheme =
          pin?.source === "auto" && pin.themeId === theme.id;
        if (isSwitchingThisPhoto || isAutoSameTheme) {
          pinThemeToPhotos([sampleTargetPhoto.id], {
            intentMode: theme.intentMode,
            themeId: theme.id,
            themeName: theme.name,
            variantId: variant.id,
            variantName: variant.name,
            referenceUrl: variant.imageUrl,
            prompt: variant.prompt,
            flipHorizontal:
              pin?.themeId === theme.id && pin?.variantId === variant.id
                ? pin.flipHorizontal
                : undefined,
            source: "manual",
          });
          setSwitchingPinPhotoId(null);
          const frameCode = `#${String(rawFrameMap.get(sampleTargetPhoto.id) ?? 1).padStart(2, "0")}`;
          toast.success(`已为 ${frameCode} 换款并锁定：${theme.name} · ${variant.name}`);
        }
      }
    },
    [
      handleSelectVariant,
      isViewingDeliverable,
      pinThemeToPhotos,
      rawFrameMap,
      sampleTargetPhoto,
      selectedPhotosForRun.length,
      switchingPinPhotoId,
    ]
  );

  const handleCancelSmartMatch = useCallback(() => {
    smartMatchAbortRef.current?.abort();
    smartMatchAbortRef.current = null;
    setIsSmartMatching(false);
    setSmartMatchStatus("");
  }, []);

  const handleSmartMatchTheme = useCallback(async () => {
    if (isSmartMatching) {
      handleCancelSmartMatch();
      return;
    }
    if (
      !selectedTheme ||
      selectedTheme.intentMode !== "one-click" ||
      selectedTheme.variants.length < 2
    ) {
      toast.error("请先在「一键同款」中选择包含多个场景的主题");
      return;
    }
    if (rawPool.length === 0) {
      toast.error("请先导入或拖入客片原图");
      return;
    }

    const targetPhotos = rawPool.filter(
      (p) => !isManuallyPinnedAssignment(p.pinnedAssignment)
    );
    if (targetPhotos.length === 0) {
      toast.info("全部客片均已手动锁定，如需重新匹配请先解除部分锁定");
      return;
    }

    const lockedCount = rawPool.length - targetPhotos.length;
    const lockedVariantIds = rawPool
      .filter(
        (p) =>
          isManuallyPinnedAssignment(p.pinnedAssignment) &&
          p.pinnedAssignment?.themeId === selectedTheme.id
      )
      .map((p) => p.pinnedAssignment!.variantId);

    smartMatchAbortRef.current?.abort();
    const controller = new AbortController();
    smartMatchAbortRef.current = controller;
    setIsSmartMatching(true);
    setSmartMatchStatus("正在整理客片与主题参考图...");

    try {
      const outcome = await runThemeSmartMatchClient({
        themeName: selectedTheme.name,
        photos: targetPhotos.map((p) => ({
          id: p.id,
          name: p.name,
          imageUrl: p.dataUrl,
        })),
        variants: selectedTheme.variants.map((v) => ({
          id: v.id,
          name: v.name,
          imageUrl: v.imageUrl,
        })),
        lockedVariantIds,
        signal: controller.signal,
        onProgress: (msg) => {
          if (!controller.signal.aborted) {
            setSmartMatchStatus(msg);
          }
        },
      });

      if (controller.signal.aborted) return;

      const variantById = new Map(
        selectedTheme.variants.map((v) => [v.id, v])
      );
      const entries: Array<{ photoId: string; assignment: PinnedThemeAssignment }> = [];
      for (const item of outcome.assignments) {
        const variant = variantById.get(item.variantId);
        if (!variant) continue;
        entries.push({
          photoId: item.photoId,
          assignment: {
            intentMode: selectedTheme.intentMode,
            themeId: selectedTheme.id,
            themeName: selectedTheme.name,
            variantId: variant.id,
            variantName: variant.name,
            referenceUrl: variant.imageUrl,
            prompt: variant.prompt,
            source: "auto",
            matchReason: item.reason,
          },
        });
      }

      if (entries.length === 0) {
        toast.error("未能生成有效配对方案，请重试");
        return;
      }

      pinThemeAssignments(entries);
      if (isViewingDeliverable) {
        setStageSourceMode("preview");
      }

      const activeEntry =
        (sampleTargetPhoto
          ? entries.find((e) => e.photoId === sampleTargetPhoto.id)
          : undefined) ?? entries[0];
      if (activeEntry) {
        setRawLibState((prev) => ({
          ...prev,
          intentMode: selectedTheme.intentMode,
          selectedThemeId: selectedTheme.id,
          selectedVariantId: activeEntry.assignment.variantId,
          drilledThemeId: selectedTheme.id,
        }));
      }

      const lockedNote = lockedCount > 0 ? `，保留 ${lockedCount} 张手动锁定` : "";
      const reuseNote =
        outcome.reusedCount > 0 ? `（含 ${outcome.reusedCount} 张场景复用）` : "";
      toast.success(
        `已为 ${entries.length} 张客片智能匹配「${selectedTheme.name}」，覆盖 ${outcome.uniqueVariantCount} 个场景${reuseNote}${lockedNote}`
      );
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) {
        toast.info("已取消智能匹配");
        return;
      }
      toast.error(
        err instanceof Error ? err.message : "智能匹配失败，请稍后重试"
      );
    } finally {
      if (smartMatchAbortRef.current === controller) {
        smartMatchAbortRef.current = null;
      }
      setIsSmartMatching(false);
      setSmartMatchStatus("");
    }
  }, [
    handleCancelSmartMatch,
    isSmartMatching,
    isViewingDeliverable,
    pinThemeAssignments,
    rawPool,
    sampleTargetPhoto,
    selectedTheme,
    setStageSourceMode,
  ]);

  const relatedDeliverablesForSample = useMemo(() => {
    if (!sampleTargetPhoto) return [];
    return deliverables.filter((d) => d.originRawId === sampleTargetPhoto.id);
  }, [deliverables, sampleTargetPhoto]);

  const isPreviewCompareActive =
    !isViewingDeliverable &&
    relatedDeliverablesForSample.length > 0 &&
    canvasToolMode === "compare";

  useEffect(() => {
    const wasActive = prevPreviewCompareActiveRef.current;
    prevPreviewCompareActiveRef.current = isPreviewCompareActive;
    if (isPreviewCompareActive) {
      previewAutoCompareRef.current = true;
    } else if (
      wasActive &&
      !isViewingDeliverable &&
      relatedDeliverablesForSample.length > 0 &&
      canvasToolMode === "view"
    ) {
      previewAutoCompareRef.current = false;
    }
  }, [
    canvasToolMode,
    isPreviewCompareActive,
    isViewingDeliverable,
    relatedDeliverablesForSample.length,
  ]);

  const handleRunSelected = useCallback(async () => {
    if (selectedPhotosForRun.length === 0) {
      toast.error("请先添加客片原图");
      return;
    }
    if (
      (!selectedTheme || !selectedVariant) &&
      selectedPhotosForRun.some((p) => !p.pinnedAssignment)
    ) {
      toast.error("请先在左侧选定一个商业或门店方案");
      return;
    }

    setIsDispatching(true);
    try {
      const tasks = await buildTasksForPhotos(selectedPhotosForRun);
      if (tasks.length === 0) {
        toast.error("请先在左侧选定一个商业或门店方案");
        return;
      }

      if (tasks.length === 1) {
        toast.info(`正在生成：${selectedPhotosForRun[0].name}`);
      } else {
        toast.info(
          `已提交已选 ${tasks.length} 张成片任务（${settings.concurrency} 路并发）`
        );
      }
      const produced = await enqueueGenerationBatch(tasks);
      if (produced.length === tasks.length) {
        toast.success(
          tasks.length === 1
            ? `成片完成：${produced[0].title}`
            : `已选 ${produced.length} 张成片完成`
        );
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "准备参考图失败，请重试"
      );
    } finally {
      setIsDispatching(false);
    }
  }, [
    buildTasksForPhotos,
    enqueueGenerationBatch,
    selectedPhotosForRun,
    selectedTheme,
    selectedVariant,
    settings.concurrency,
  ]);

  const handleRunAllBatch = useCallback(async () => {
    if (rawPool.length === 0) {
      toast.error("请先添加客片原图");
      return;
    }
    if (
      (!selectedTheme || !selectedVariant) &&
      rawPool.some((p) => !p.pinnedAssignment)
    ) {
      toast.error("请先在左侧选定一个商业或门店方案");
      return;
    }

    setIsDispatching(true);
    try {
      const tasks = await buildTasksForPhotos(rawPool);
      if (tasks.length === 0) {
        toast.error("请先在左侧选定一个商业或门店方案");
        return;
      }

      toast.info(
        `已提交全部 ${tasks.length} 张成片任务（${settings.concurrency} 路并发）`
      );
      const produced = await enqueueGenerationBatch(tasks);
      if (produced.length === tasks.length) {
        toast.success(`全部成片完成：${produced.length} 张已入审片台`);
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "准备参考图失败，请重试"
      );
    } finally {
      setIsDispatching(false);
    }
  }, [
    buildTasksForPhotos,
    enqueueGenerationBatch,
    rawPool,
    selectedTheme,
    selectedVariant,
    settings.concurrency,
  ]);

  // Preview before committing: runs one generation without touching deliverables/jobs/disk.
  const startThemePreview = useCallback(
    async (
      task: GenerationBatchTask,
      photo: RawPhotoItem,
      themeName: string,
      variantName: string
    ) => {
      previewAbortRef.current?.abort();
      const controller = new AbortController();
      previewAbortRef.current = controller;
      const previewId = `preview-${++previewSeqRef.current}`;
      setThemePreview({
        id: previewId,
        status: "generating",
        photo,
        task,
        themeName,
        variantName,
        statusMessage: "正在生成套用效果预览...",
      });
      try {
        const outcome = await previewGenerationTask(task, {
          signal: controller.signal,
          onStatusChange: (message) => {
            if (controller.signal.aborted) return;
            setThemePreview((prev) =>
              prev && prev.id === previewId && message
                ? { ...prev, statusMessage: message }
                : prev
            );
          },
        });
        if (previewAbortRef.current === controller) {
          previewAbortRef.current = null;
        }
        if (
          controller.signal.aborted ||
          outcome.code === "ABORTED"
        ) {
          return;
        }
        setThemePreview((prev) => {
          if (!prev || prev.id !== previewId) return prev;
          if (outcome.success && outcome.resultUrl) {
            return {
              ...prev,
              status: "ready",
              preview: outcome,
              statusMessage: undefined,
              errorMessage: undefined,
              resultUnknown: false,
            };
          }
          return {
            ...prev,
            status: "error",
            errorMessage: outcome.error || "预览生成失败",
            resultUnknown: Boolean(outcome.resultUnknown),
          };
        });
      } catch (err) {
        if (previewAbortRef.current === controller) {
          previewAbortRef.current = null;
        }
        if (controller.signal.aborted) return;
        setThemePreview((prev) =>
          prev && prev.id === previewId
            ? {
                ...prev,
                status: "error",
                errorMessage:
                  err instanceof Error ? err.message : "预览生成失败",
              }
            : prev
        );
      }
    },
    [previewGenerationTask]
  );

  const handleOpenThemePreview = useCallback(async () => {
    const photo = sampleTargetPhoto;
    if (!photo) {
      toast.error("请先添加客片原图");
      return;
    }
    if (!selectedTheme || !selectedVariant) {
      if (!photo.pinnedAssignment) {
        toast.error("请先在左侧选定一个商业或门店方案");
        return;
      }
    }
    try {
      const tasks = await buildTasksForPhotos([photo]);
      const task = tasks[0];
      if (!task) {
        toast.error("请先在左侧选定一个商业或门店方案");
        return;
      }
      const pin = photo.pinnedAssignment;
      const themeName = pin?.themeName || selectedTheme?.name || "";
      const variantName =
        pin?.variantName ||
        (selectedTheme && selectedTheme.variants.length > 1
          ? selectedVariant?.name || ""
          : "");
      void startThemePreview(task, photo, themeName, variantName);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "准备参考图失败，请重试"
      );
    }
  }, [
    buildTasksForPhotos,
    sampleTargetPhoto,
    selectedTheme,
    selectedVariant,
    startThemePreview,
  ]);

  const handleCancelThemePreview = useCallback(() => {
    previewAbortRef.current?.abort();
    previewAbortRef.current = null;
    setThemePreview(null);
  }, []);

  const handleRetryThemePreview = useCallback(() => {
    if (!themePreview) return;
    void startThemePreview(
      themePreview.task,
      themePreview.photo,
      themePreview.themeName,
      themePreview.variantName
    );
  }, [startThemePreview, themePreview]);

  const handleConfirmThemePreview = useCallback(() => {
    const draft = themePreview;
    if (!draft || draft.status !== "ready" || !draft.preview?.resultUrl) {
      return;
    }
    const { task, preview } = draft;
    const previewUrl = preview.resultUrl;
    if (!previewUrl) return;
    const created = addDeliverable({
      title: task.title,
      sourceName: task.sourceName,
      sourceWorkspace: "theme",
      dataUrl: previewUrl,
      stage: task.stage || "e1-gen",
      label: task.revisionLabel || "AI 初片",
      originRawId: task.originRawId,
      originFaceUrl: task.originFaceUrl,
      compareBaseUrl: task.compareBaseUrl,
      inputDataUrl: task.payload.sourceDataUrl,
      recipe: {
        workspace: "theme",
        mode: task.mode,
        modelId:
          preview.modelId || task.recipe?.modelId || settings.imageModelId,
        prompt: preview.finalPrompt ?? task.recipe?.prompt,
        ratio: preview.ratio || task.recipe?.ratio || settings.ratio,
        resolution:
          preview.resolution ||
          task.recipe?.resolution ||
          settings.resolution,
        referenceUrl: preview.referenceUrl || task.recipe?.referenceUrl,
      },
    });
    previewAbortRef.current?.abort();
    previewAbortRef.current = null;
    setThemePreview(null);
    setActiveDeliverableId(created.id);
    setStageSourceMode("deliverables");
    setCanvasViewMode("loupe");
    toast.success(`已套用主题并保存成片：${created.title}`);
  }, [
    addDeliverable,
    setActiveDeliverableId,
    setCanvasViewMode,
    setStageSourceMode,
    settings,
    themePreview,
  ]);

  // Deliverable-mode pairing & smart auto-preselection
  const batchContinueCards = useMemo<DeliverableCard[]>(() => {
    if (!isViewingDeliverable || selectedDeliverableIds.length < 2) return [];
    const selectedSet = new Set(selectedDeliverableIds);
    return deliverables.filter((d) => selectedSet.has(d.id));
  }, [deliverables, isViewingDeliverable, selectedDeliverableIds]);

  const isDeliverableBatchMode = batchContinueCards.length >= 2;

  const targetDeliverableCard = useMemo<DeliverableCard | null>(() => {
    if (!isViewingDeliverable || isDeliverableBatchMode) return null;
    return activeDeliverable ?? deliverables[0] ?? null;
  }, [activeDeliverable, deliverables, isDeliverableBatchMode, isViewingDeliverable]);

  const viewedRevIndex = useMemo(() => {
    if (!targetDeliverableCard) return 0;
    return canvasViewMode === "loupe"
      ? getActiveRevIndex(targetDeliverableCard)
      : getDeliveryRevIndex(targetDeliverableCard);
  }, [canvasViewMode, targetDeliverableCard]);

  const viewedRev = useMemo(() => {
    if (!targetDeliverableCard) return null;
    return (
      targetDeliverableCard.revisions[viewedRevIndex] ??
      getActiveRevision(targetDeliverableCard)
    );
  }, [targetDeliverableCard, viewedRevIndex]);

  const upstreamInfo = useMemo<UpstreamInfo | null>(() => {
    if (!targetDeliverableCard || !viewedRev) return null;

    if (viewedRevIndex === 0) {
      const linkedRaw = targetDeliverableCard.originRawId
        ? rawPool.find((r) => r.id === targetDeliverableCard.originRawId)
        : undefined;
      const url =
        viewedRev.inputDataUrl ||
        linkedRaw?.dataUrl ||
        targetDeliverableCard.compareBaseUrl ||
        resolveOriginFaceUrl(targetDeliverableCard);
      if (url && url !== viewedRev.dataUrl) {
        const frameNum = linkedRaw ? rawFrameMap.get(linkedRaw.id) : undefined;
        return {
          kind: "raw-origin",
          url,
          rawFrameLabel: frameNum
            ? `关联原片 #${String(frameNum).padStart(2, "0")}`
            : "关联原片",
        };
      }
      return null;
    }

    let parentIdx = viewedRev.parentRevId
      ? targetDeliverableCard.revisions.findIndex(
          (r) => r.revId === viewedRev.parentRevId
        )
      : -1;
    if (parentIdx < 0) {
      parentIdx = viewedRevIndex - 1;
    }
    const parentRev = targetDeliverableCard.revisions[parentIdx];
    const url = viewedRev.inputDataUrl || parentRev?.dataUrl;
    if (!url) return null;
    return {
      kind: "parent-rev",
      url,
      parentIdx,
      parentRevId: parentRev?.revId ?? viewedRev.parentRevId,
    };
  }, [rawFrameMap, rawPool, resolveOriginFaceUrl, targetDeliverableCard, viewedRev, viewedRevIndex]);

  const overrideKey = useMemo(() => {
    if (!targetDeliverableCard || !viewedRev) return "";
    return `${targetDeliverableCard.id}:${viewedRev.revId}:${intentMode}`;
  }, [intentMode, targetDeliverableCard, viewedRev]);

  const autoPairMode: DeliverablePairSourceMode =
    viewedRev && viewedRev.recipe.mode === intentMode && upstreamInfo
      ? "redo-upstream"
      : "continue";

  const requestedPairMode: DeliverablePairSourceMode =
    manualPairOverride && manualPairOverride.key === overrideKey
      ? manualPairOverride.mode
      : autoPairMode;

  const effectivePairMode: DeliverablePairSourceMode =
    requestedPairMode === "redo-upstream" && !upstreamInfo
      ? "continue"
      : requestedPairMode;

  const handleRunBatchDeliverables = useCallback(async () => {
    if (batchContinueCards.length < 2) return;
    if (!selectedTheme || !selectedVariant) {
      toast.error("请先在左侧选定一个商业或门店方案");
      return;
    }

    setIsDispatching(true);
    try {
      const resolvedTasks = await Promise.all(
        batchContinueCards.map(
          async (card, idx): Promise<GenerationBatchTask | null> => {
            const rev = getDeliveryRevision(card);
            if (!rev) return null;
            const chosenVariant =
              roundRobinVariants && selectedTheme.variants.length > 1
                ? selectedTheme.variants[idx % selectedTheme.variants.length]
                : selectedVariant;
            const finalPrompt = buildFinalPrompt(
              chosenVariant.prompt,
              extraInstruction
            );
            const resolvedRefUrl = await resolveReferenceImageForGeneration(
              chosenVariant.imageUrl,
              isActiveLibRefFlipped
            );

            return {
              title: card.title,
              sourceName: card.sourceName,
              workspace: "theme",
              mode: selectedTheme.intentMode,
              originRawId: card.originRawId,
              originFaceUrl: resolveOriginFaceUrl(card),
              compareBaseUrl: card.compareBaseUrl,
              targetDeliverableId: card.id,
              stage: "e1-gen",
              revisionLabel: `${INTENT_SHORT_LABELS[selectedTheme.intentMode]} · ${chosenVariant.name}`,
              inputDataUrl: rev.dataUrl,
              parentRevId: rev.revId,
              payload: {
                mode: selectedTheme.intentMode,
                prompt: finalPrompt,
                sourceDataUrl: rev.dataUrl,
                referenceDataUrls: resolvedRefUrl ? [resolvedRefUrl] : [],
                ratio: settings.ratio,
                resolution: settings.resolution,
                modelId: settings.imageModelId,
              },
              recipe: {
                workspace: "theme",
                mode: selectedTheme.intentMode,
                modelId: settings.imageModelId,
                prompt: finalPrompt,
                ratio: settings.ratio,
                resolution: settings.resolution,
                referenceUrl: resolvedRefUrl,
                themeId: selectedTheme.id,
                variantId: chosenVariant.id,
                flipHorizontal: isActiveLibRefFlipped || undefined,
              },
            };
          }
        )
      );

      const tasks = resolvedTasks.filter(
        (t): t is GenerationBatchTask => t !== null
      );
      if (tasks.length === 0) return;

      toast.info(
        `已提交 ${tasks.length} 张成片批量处理任务（${settings.concurrency} 路并发）`
      );
      const produced = await enqueueGenerationBatch(tasks);
      if (produced.length === tasks.length) {
        toast.success(
          `批量处理完成：${produced.length} 张成片已各自追加新版本`
        );
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "准备参考图失败，请重试"
      );
    } finally {
      setIsDispatching(false);
    }
  }, [
    batchContinueCards,
    enqueueGenerationBatch,
    extraInstruction,
    isActiveLibRefFlipped,
    resolveOriginFaceUrl,
    roundRobinVariants,
    selectedTheme,
    selectedVariant,
    settings.concurrency,
    settings.imageModelId,
    settings.ratio,
    settings.resolution,
  ]);

  const handleRunSingleDeliverable = useCallback(
    async (saveAsNewCard: boolean) => {
      if (!targetDeliverableCard || !viewedRev) return;
      if (!selectedTheme || !selectedVariant) {
        toast.error("请先在左侧选定一个商业或门店方案");
        return;
      }

      const finalPrompt = buildFinalPrompt(
        selectedVariant.prompt,
        extraInstruction
      );
      const revLabel = `${INTENT_SHORT_LABELS[selectedTheme.intentMode]} · ${selectedVariant.name}`;
      const originFace = resolveOriginFaceUrl(targetDeliverableCard);

      let sourceUrl = viewedRev.dataUrl;
      let targetDeliverableId: string | undefined = targetDeliverableCard.id;
      let parentRevId: string | undefined = viewedRev.revId;
      let compareBaseUrl: string | undefined =
        targetDeliverableCard.compareBaseUrl;
      let title = targetDeliverableCard.title;

      if (effectivePairMode === "continue") {
        sourceUrl = viewedRev.dataUrl;
        if (saveAsNewCard) {
          targetDeliverableId = undefined;
          compareBaseUrl = viewedRev.dataUrl;
          title = `${targetDeliverableCard.title}_${INTENT_SHORT_LABELS[selectedTheme.intentMode]}`;
        }
      } else if (upstreamInfo) {
        sourceUrl = upstreamInfo.url;
        if (upstreamInfo.kind === "raw-origin") {
          targetDeliverableId = undefined;
          parentRevId = undefined;
          compareBaseUrl = upstreamInfo.url;
          title = `${stripFileExtension(targetDeliverableCard.sourceName)}_${selectedTheme.name}`;
        } else {
          parentRevId = upstreamInfo.parentRevId;
          if (saveAsNewCard) {
            targetDeliverableId = undefined;
            compareBaseUrl = upstreamInfo.url;
            title = `${stripFileExtension(targetDeliverableCard.sourceName)}_${selectedTheme.name}`;
          }
        }
      }

      setIsDispatching(true);
      try {
        const resolvedRefUrl = await resolveReferenceImageForGeneration(
          selectedVariant.imageUrl,
          isActiveLibRefFlipped
        );

        const task: GenerationBatchTask = {
          title,
          sourceName: targetDeliverableCard.sourceName,
          workspace: "theme",
          mode: selectedTheme.intentMode,
          originRawId: targetDeliverableCard.originRawId,
          originFaceUrl: originFace,
          compareBaseUrl,
          targetDeliverableId,
          stage: "e1-gen",
          revisionLabel: revLabel,
          inputDataUrl: sourceUrl,
          parentRevId,
          payload: {
            mode: selectedTheme.intentMode,
            prompt: finalPrompt,
            sourceDataUrl: sourceUrl,
            referenceDataUrls: resolvedRefUrl ? [resolvedRefUrl] : [],
            ratio: settings.ratio,
            resolution: settings.resolution,
            modelId: settings.imageModelId,
          },
          recipe: {
            workspace: "theme",
            mode: selectedTheme.intentMode,
            modelId: settings.imageModelId,
            prompt: finalPrompt,
            ratio: settings.ratio,
            resolution: settings.resolution,
            referenceUrl: resolvedRefUrl,
            themeId: selectedTheme.id,
            variantId: selectedVariant.id,
            flipHorizontal: isActiveLibRefFlipped || undefined,
          },
        };

        toast.info(`正在生成：${revLabel}`);
        const produced = await enqueueGenerationBatch([task]);
        if (produced.length > 0) {
          toast.success(
            targetDeliverableId
              ? `已追加新版本：${produced[0].title}`
              : `已生成新成片：${produced[0].title}`
          );
        }
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : "准备参考图失败，请重试"
        );
      } finally {
        setIsDispatching(false);
      }
    },
    [
      effectivePairMode,
      enqueueGenerationBatch,
      extraInstruction,
      isActiveLibRefFlipped,
      resolveOriginFaceUrl,
      selectedTheme,
      selectedVariant,
      settings.imageModelId,
      settings.ratio,
      settings.resolution,
      targetDeliverableCard,
      upstreamInfo,
      viewedRev,
    ]
  );

  const resolvedContextMenu = useMemo<{
    x: number;
    y: number;
    header: string;
    items: DccContextMenuEntry[];
  } | null>(() => {
    if (!contextMenu) return null;

    if (contextMenu.kind === "raw") {
      const clickedPhoto = rawPool.find((p) => p.id === contextMenu.photoId);
      if (!clickedPhoto) return null;

      const isMulti =
        selectedRawIds.includes(clickedPhoto.id) && selectedRawIds.length >= 2;
      const targetIds = isMulti ? selectedRawIds : [clickedPhoto.id];
      const targetPhotos = targetIds
        .map((id) => rawPool.find((p) => p.id === id))
        .filter((p): p is RawPhotoItem => Boolean(p));
      if (targetPhotos.length === 0) return null;

      const frameNum = rawFrameMap.get(clickedPhoto.id) ?? 1;
      const header = isMulti
        ? `已选 ${targetPhotos.length} 张客片原图`
        : `#${String(frameNum).padStart(2, "0")} · ${clickedPhoto.name}`;

      const targetIdSet = new Set(targetIds);
      const relatedDeliverables = deliverables.filter(
        (d) => d.originRawId && targetIdSet.has(d.originRawId)
      );
      const relatedCount = relatedDeliverables.length;
      const hasAnyPinnedTarget = targetPhotos.some((p) =>
        Boolean(p.pinnedAssignment)
      );

      const items: DccContextMenuEntry[] = [
        {
          id: "view-related",
          label: `查看关联成片 (${relatedCount}张)`,
          icon: <Eye className="h-3 w-3 text-[#C89352]" />,
          disabled: relatedCount === 0,
          onSelect: () => {
            if (relatedDeliverables[0]) {
              setActiveDeliverableId(relatedDeliverables[0].id);
              setStageSourceMode("deliverables");
            }
          },
        },
        {
          id: "pin-theme",
          label:
            targetPhotos.length > 1
              ? `为所选 ${targetPhotos.length} 张锁定当前方案`
              : "锁定当前方案",
          icon: <Pin className="h-3 w-3 text-[#C89352]" />,
          disabled: !selectedTheme || !selectedVariant,
          onSelect: () => {
            if (!selectedTheme || !selectedVariant) return;
            pinThemeToTargetIds(
              targetIds,
              selectedTheme,
              roundRobinVariants && targetIds.length > 1
                ? undefined
                : selectedVariant
            );
          },
        },
      ];

      if (hasAnyPinnedTarget) {
        items.push({
          id: "unpin-theme",
          label: "解除配对",
          icon: <PinOff className="h-3 w-3 text-[#E8C088]" />,
          onSelect: () => {
            unpinPhotos(targetIds);
            toast.info("已解除所选客片配对锁定");
          },
        });
      }

      items.push(
        {
          id: "identity-anchor",
          label: "设为三视图锚点",
          icon: <UserCheck className="h-3 w-3 text-[#C89352]" />,
          disabled: targetPhotos.length !== 1,
          children: [
            {
              id: "anchor-face",
              label: "设为正脸锚点",
              checked: identityCard.face?.id === clickedPhoto.id,
              onSelect: () => handleAssignIdentitySlot(clickedPhoto.id, "face"),
            },
            {
              id: "anchor-full",
              label: "设为全身锚点",
              checked: identityCard.full?.id === clickedPhoto.id,
              onSelect: () => handleAssignIdentitySlot(clickedPhoto.id, "full"),
            },
            {
              id: "anchor-side",
              label: "设为侧脸锚点",
              checked: identityCard.side?.id === clickedPhoto.id,
              onSelect: () => handleAssignIdentitySlot(clickedPhoto.id, "side"),
            },
          ],
        },
        {
          id: "retouch-creative",
          label: "精修与自由创作",
          icon: <Wand2 className="h-3 w-3 text-[#C89352]" />,
          children: [
            {
              id: "direct-retouch",
              label: "直接进入精修",
              disabled: targetPhotos.length !== 1,
              onSelect: () => {
                const photo = targetPhotos[0];
                if (!photo) return;
                const created = addDeliverable({
                  title: `${stripFileExtension(photo.name)}_原片精修`,
                  sourceName: photo.name,
                  sourceWorkspace: "theme",
                  dataUrl: photo.dataUrl,
                  width: photo.width,
                  height: photo.height,
                  stage: "e1-gen",
                  label: "原片直修",
                  originRawId: photo.id,
                  originFaceUrl: photo.dataUrl,
                  compareBaseUrl: photo.dataUrl,
                  inputDataUrl: photo.dataUrl,
                  recipe: {
                    workspace: "theme",
                    mode: "direct-retouch",
                  },
                });
                setActiveDeliverableId(created.id);
                setStageSourceMode("deliverables");
                setCanvasViewMode("loupe");
                toast.success(`已将「${photo.name}」送入精修画布`);
              },
            },
            {
              id: "creative-raw-main",
              label: "送入自由创作 · 作为主图",
              onSelect: () =>
                sendToCreativeLab({ role: "raw-main", rawIds: targetIds }),
            },
            {
              id: "creative-reference",
              label: "送入自由创作 · 作为参考图",
              onSelect: () =>
                sendToCreativeLab({
                  role: "reference",
                  items: targetPhotos.map((p) => ({
                    name: stripFileExtension(p.name),
                    dataUrl: p.dataUrl,
                  })),
                }),
            },
          ],
        },
        { type: "separator", id: "sep-raw-remove" },
        {
          id: "remove-raw",
          label:
            targetPhotos.length > 1
              ? `移除所选 ${targetPhotos.length} 张原片`
              : "移除原片",
          icon: <Trash2 className="h-3 w-3" />,
          danger: true,
          onSelect: () => {
            targetIds.forEach((id) => removeRawPhoto(id));
          },
        }
      );

      return {
        x: contextMenu.x,
        y: contextMenu.y,
        header,
        items,
      };
    }

    const theme =
      unifiedThemesForIntent.find((t) => t.id === contextMenu.themeId) ??
      allCustomUnifiedThemes.find((t) => t.id === contextMenu.themeId);
    if (!theme) return null;
    const targetVariant =
      theme.variants.find((v) => v.id === contextMenu.variantId) ??
      theme.variants[0];
    if (!targetVariant) return null;

    const targetRefKey = makeThemeRefKey(theme.id, targetVariant.id);
    const isTargetFlipped = flippedRefKey === targetRefKey;
    const isThemePinned = (
      themeOrderStore[theme.intentMode]?.pinnedIds ?? []
    ).includes(theme.id);

    const items: DccContextMenuEntry[] = [
      {
        id: "preview-pair",
        label: "预览配对",
        icon: <Eye className="h-3 w-3 text-[#C89352]" />,
        onSelect: () => {
          handleSelectVariant(theme, targetVariant);
        },
      },
      {
        id: "toggle-pin-theme",
        label: isThemePinned ? "取消置顶此主题" : "置顶此主题到最前",
        icon: isThemePinned ? (
          <PinOff className="h-3 w-3 text-[#C89352]" />
        ) : (
          <Pin className="h-3 w-3 text-[#C89352]" />
        ),
        onSelect: () => {
          handleTogglePinThemeInLibrary(theme);
        },
      },
      {
        id: "toggle-flip-ref",
        label: isTargetFlipped ? "取消参考图水平翻转" : "水平翻转此参考图",
        icon: <FlipHorizontal2 className="h-3 w-3 text-[#C89352]" />,
        onSelect: () => {
          setActiveLib((prev) => ({
            ...prev,
            intentMode: theme.intentMode,
            selectedThemeId: theme.id,
            selectedVariantId: targetVariant.id,
            flippedRefKey:
              prev.flippedRefKey === targetRefKey ? null : targetRefKey,
          }));
        },
      },
      {
        id: "pin-to-selected",
        label: "为所选客片锁定此方案",
        icon: <Pin className="h-3 w-3 text-[#C89352]" />,
        disabled: selectedPhotosForRun.length === 0,
        onSelect: () => {
          pinThemeToTargetIds(
            selectedPhotosForRun.map((p) => p.id),
            theme,
            targetVariant
          );
        },
      },
      {
        id: "set-color-ref",
        label: "设为无损调色参考色标",
        icon: <Palette className="h-3 w-3 text-[#C89352]" />,
        onSelect: () => {
          void resolveReferenceImageForGeneration(
            targetVariant.imageUrl,
            isTargetFlipped
          )
            .then((resolvedUrl) => {
              setLosslessColorReference({
                name: `${theme.name} · ${targetVariant.name}`,
                dataUrl: resolvedUrl,
              });
            })
            .catch((err) => {
              toast.error(
                err instanceof Error ? err.message : "准备参考图失败"
              );
            });
        },
      },
      {
        id: "send-creative-ref",
        label: "送自由创作作为参考图",
        icon: <Sparkles className="h-3 w-3 text-[#C89352]" />,
        onSelect: () => {
          void resolveReferenceImageForGeneration(
            targetVariant.imageUrl,
            isTargetFlipped
          )
            .then((resolvedUrl) => {
              sendToCreativeLab({
                role: "reference",
                items: [
                  {
                    name: `${theme.name}_${targetVariant.name}`,
                    dataUrl: resolvedUrl,
                  },
                ],
              });
            })
            .catch((err) => {
              toast.error(
                err instanceof Error ? err.message : "准备参考图失败"
              );
            });
        },
      },
    ];

    if (hasCustomOrderForIntent) {
      items.push(
        { type: "separator", id: "sep-theme-order" },
        {
          id: "reset-theme-order",
          label: "恢复默认主题排序",
          icon: <RotateCcw className="h-3 w-3 text-[#9E9EA6]" />,
          onSelect: () => {
            handleResetThemeOrder();
          },
        }
      );
    }

    if (theme.isCustom) {
      items.push(
        { type: "separator", id: "sep-theme-delete" },
        {
          id: "delete-custom-theme",
          label: "删除自建主题",
          icon: <Trash2 className="h-3 w-3" />,
          danger: true,
          onSelect: () => {
            removeCustomTheme(theme.id);
            toast.info(`已删除自建主题「${theme.name}」`);
          },
        }
      );
    }

    return {
      x: contextMenu.x,
      y: contextMenu.y,
      header: `${theme.name} · ${targetVariant.name}`,
      items,
    };
  }, [
    addDeliverable,
    allCustomUnifiedThemes,
    contextMenu,
    deliverables,
    flippedRefKey,
    handleAssignIdentitySlot,
    handleResetThemeOrder,
    handleSelectVariant,
    handleTogglePinThemeInLibrary,
    hasCustomOrderForIntent,
    identityCard.face?.id,
    identityCard.full?.id,
    identityCard.side?.id,
    pinThemeToTargetIds,
    rawFrameMap,
    rawPool,
    removeCustomTheme,
    removeRawPhoto,
    roundRobinVariants,
    selectedPhotosForRun,
    selectedRawIds,
    selectedTheme,
    selectedVariant,
    sendToCreativeLab,
    setActiveDeliverableId,
    setActiveLib,
    setCanvasViewMode,
    setLosslessColorReference,
    setStageSourceMode,
    themeOrderStore,
    unifiedThemesForIntent,
    unpinPhotos,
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

          {isViewingDeliverable && (
            <button
              type="button"
              onClick={() => setStageSourceMode("preview")}
              title="返回当前客片原图排片与多选草稿"
              className="inline-flex h-[20px] shrink-0 items-center gap-1 rounded-[2px] border border-[#C89352]/65 bg-[#C89352]/14 px-2 text-[10px] font-medium text-[#E8C088] hover:bg-[#C89352]/25 hover:text-[#FFFFFF] transition-colors"
            >
              <ArrowLeft className="h-2.5 w-2.5" />
              <span>
                返回当前客片
                {selectedRawIds.length > 1
                  ? ` (已选 ${selectedRawIds.length} 张)`
                  : ""}
              </span>
            </button>
          )}

          {canSmartMatchCurrentTheme && (
            <button
              type="button"
              data-testid="filmstrip-smart-match-btn"
              onClick={() => void handleSmartMatchTheme()}
              title={
                isSmartMatching
                  ? "点击取消当前智能匹配"
                  : `按构图、姿势、角度与人数，在「${selectedTheme?.name}」内自动为未锁定客片匹配不重复参考场景`
              }
              className={cx(
                "inline-flex h-[20px] shrink-0 items-center gap-1 rounded-[2px] border px-2 text-[10px] font-medium transition-colors",
                isSmartMatching
                  ? "border-[#C89352] bg-[#C89352]/20 text-[#F4D5A6] hover:bg-[#361D1F] hover:border-[#613034] hover:text-[#F0A0A4]"
                  : "border-[#C89352]/65 bg-[#C89352]/14 text-[#E8C088] hover:border-[#C89352] hover:bg-[#C89352]/24 hover:text-[#FFFFFF]"
              )}
            >
              {isSmartMatching ? (
                <>
                  <Loader2 className="h-2.5 w-2.5 animate-spin" />
                  <span>匹配中 · 取消</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-2.5 w-2.5" />
                  <span>
                    {autoMatchedCount > 0 ? "重新智能匹配" : "智能匹配"}
                  </span>
                </>
              )}
            </button>
          )}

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
                  {
                    value: "pinned",
                    label: autoMatchedCount > 0 ? "已配对" : "已锁定",
                    count: pinnedCount,
                  },
                ]}
              />
              <button
                type="button"
                onClick={() => {
                  unpinPhotos();
                  toast.info("已清空全部配对锁定");
                }}
                className="inline-flex h-[20px] items-center gap-1 rounded-[2px] border border-[#2C2C30] bg-[#111113] px-1.5 text-[10px] text-[#9E9EA6] hover:border-[#C89352]/60 hover:text-[#E4E4E8] transition-colors"
                title="解除全部客片的方案配对锁定"
              >
                <PinOff className="h-2.5 w-2.5" />
                <span>清空配对</span>
              </button>
            </>
          )}

          {!hasAnyPinned && !isViewingDeliverable && selectedRawIds.length > 1 && (
            <span
              data-testid="raw-selection-count"
              className="dcc-mono truncate text-[10px] text-[#C89352]"
            >
              已选 {selectedRawIds.length} 张
            </span>
          )}
          {!hasAnyPinned &&
            !isViewingDeliverable &&
            rawPool.length > 1 &&
            selectedRawIds.length <= 1 && (
              <span className="dcc-mono hidden md:inline truncate text-[10px] text-[#686870]">
                Shift 连选 · {modLabels.primaryClick}多选 · {modLabels.selectAll} 全选
              </span>
            )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {rawPool.length > 0 && (
            <>
              {rawPool.length > 1 && (
                <button
                  type="button"
                  title={`一键全选当前客片 (${modLabels.selectAll}) · 也支持 Shift 连选、${modLabels.primaryClick}逐项多选`}
                  onClick={() => {
                    if (allVisibleSelected) {
                      const firstId = visibleRawPool[0]?.id ?? rawPool[0]?.id;
                      rawMultiSelect.setAnchor(firstId ?? null, []);
                      setSelectedRawIds(firstId ? [firstId] : []);
                    } else {
                      const merged = Array.from(
                        new Set([
                          ...selectedRawIds,
                          ...visibleRawPool.map((p) => p.id),
                        ])
                      );
                      rawMultiSelect.setAnchor(merged[0] ?? null, merged);
                      setSelectedRawIds(merged);
                    }
                  }}
                  className="h-[20px] rounded-[2px] px-1.5 text-[10px] text-[#9E9EA6] hover:bg-[#242428] hover:text-[#E4E4E8] transition-colors"
                >
                  {allVisibleSelected ? "仅选首张" : "全选"}
                </button>
              )}
              {selectedRawIds.length > 0 && rawPool.length > 1 && (
                <button
                  type="button"
                  data-testid="raw-delete-selected"
                  onClick={() => {
                    const ids = [...selectedRawIds];
                    removeRawPhotos(ids);
                    toast.success(`已删除所选 ${ids.length} 张客片原图`);
                  }}
                  className="inline-flex h-[20px] items-center gap-1 rounded-[2px] border border-[#613034] bg-[#361D1F] px-1.5 text-[10px] text-[#F0A0A4] hover:bg-[#442326] hover:text-[#FFFFFF] transition-colors"
                >
                  <Trash2 className="h-2.5 w-2.5" />
                  <span>删除所选 ({selectedRawIds.length})</span>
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
            title={outputDirHandle ? "添加外部散图（临时快修，不写入本客单目录）" : "添加散图"}
          >
            {outputDirHandle ? "加散图" : "添加客片"}
          </DccButton>
        </div>
      </div>

      {/* Filmstrip Thumbnails Strip */}
      <div className="flex flex-1 min-h-0 items-center gap-1.5 overflow-x-auto px-2.5 py-1.5">
        {rawPool.length === 0 ? (
          directoryPickerSupported ? (
            <div className="flex h-full w-full items-center justify-center gap-3 rounded-[2px] border border-dashed border-[#2A2A2E] bg-[#131315] px-3">
              <button
                type="button"
                onClick={() => void handleImportRawFolder()}
                className="inline-flex h-[32px] items-center gap-1.5 rounded-[2px] border border-[#C89352]/55 bg-[#C89352]/12 px-3 text-[11px] font-medium text-[#E8C088] hover:border-[#C89352] hover:bg-[#C89352]/20 hover:text-[#FFFFFF] transition-colors"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                <span>
                  打开客片文件夹（成片自动存进「
                  {formatAutoSaveSubdirLabel(
                    settings.autoSaveSubfolderMode,
                    orderName,
                    activeWorkspace
                  ) || "当前目录"}
                  」）
                </span>
              </button>
              <button
                type="button"
                onClick={() => rawFileInputRef.current?.click()}
                className="inline-flex h-[32px] items-center gap-1.5 rounded-[2px] border border-[#2C2C32] bg-[#18181B] px-2.5 text-[11px] text-[#9E9EA6] hover:border-[#424248] hover:text-[#E4E4E8] transition-colors"
              >
                <FolderUp className="h-3.5 w-3.5" />
                <span>选散图 / 拖放图片</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => rawFileInputRef.current?.click()}
              className="flex h-full w-full items-center justify-center gap-2 rounded-[2px] border border-dashed border-[#2A2A2E] bg-[#131315] text-[11px] text-[#7E7E86] hover:border-[#424248] hover:text-[#C8C8D0] transition-colors"
            >
              <FolderUp className="h-3.5 w-3.5" />
              <span>拖放客片图片或文件夹到此处入池（支持 JPG / PNG / WebP）</span>
            </button>
          )
        ) : visibleRawPool.length === 0 ? (
          <div className="flex h-full w-full items-center justify-center text-[11px] text-[#7E7E86]">
            当前筛选条件下无客片
          </div>
        ) : (
          visibleRawPool.map((photo, vIdx) => {
            const isSelected = selectedRawIds.includes(photo.id);
            const isViewingOnStage = !isViewingDeliverable && isSelected;
            const isOriginOfActiveDeliverable =
              isViewingDeliverable && activeDeliverable?.originRawId === photo.id;
            const pin = photo.pinnedAssignment;
            const frameNum = rawFrameMap.get(photo.id) ?? vIdx + 1;
            const frameCode = `#${String(frameNum).padStart(2, "0")}`;
            const identityTags: string[] = [];
            if (identityCard.face?.id === photo.id) identityTags.push("正");
            if (identityCard.full?.id === photo.id) identityTags.push("全");
            if (identityCard.side?.id === photo.id) identityTags.push("侧");

            return (
              <div
                key={photo.id}
                data-testid={`raw-thumb-${vIdx}`}
                data-selected={isSelected ? "true" : "false"}
                onClick={(e) => {
                  rawMultiSelect.handleItemClick(photo.id, e);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setContextMenu({
                    kind: "raw",
                    photoId: photo.id,
                    x: e.clientX,
                    y: e.clientY,
                  });
                }}
                title={`${photo.name}${
                  pin
                    ? pin.source === "auto"
                      ? ` · 智能匹配: ${pin.themeName} (${pin.variantName}${pin.flipHorizontal ? " · 已水平翻转" : ""})${pin.matchReason ? ` · ${pin.matchReason}` : ""}`
                      : ` · 已锁定: ${pin.themeName} (${pin.variantName}${pin.flipHorizontal ? " · 已水平翻转" : ""})`
                    : ""
                } · Shift 连选 / ${modLabels.primaryClick}多选`}
                className={cx(
                  "group relative h-[64px] w-[68px] shrink-0 cursor-pointer overflow-hidden rounded-[2px] border bg-[#111113] transition-colors",
                  isViewingOnStage
                    ? "border-[#C89352] shadow-[0_0_0_1px_#C89352]"
                    : isOriginOfActiveDeliverable
                      ? "border-[#C89352]/70 ring-1 ring-[#C89352]/25"
                      : isViewingDeliverable && isSelected
                        ? "border-[#303036]"
                        : isSelected
                          ? "border-[#C89352]/55"
                          : pin
                            ? "border-[#8C683B]"
                            : "border-[#262629] hover:border-[#46464D]"
                )}
              >
                <ThumbnailImg
                  src={photo.dataUrl}
                  maxSide={180}
                  alt={photo.name}
                  draggable={false}
                  className="h-full w-full object-cover"
                />

                <PhotoJobBadge rawId={photo.id} />
                {/* Multi-Select Checkbox (appears when >1 raw photos exist) */}
                {rawPool.length > 1 && (
                  <button
                    type="button"
                    aria-label={`多选 ${photo.name}`}
                    title={`勾选多张客片（支持 Shift 连选、${modLabels.primaryClick}点选）`}
                    onClick={(e) => {
                      e.stopPropagation();
                      rawMultiSelect.handleCheckboxClick(photo.id, e);
                    }}
                    className={cx(
                      "absolute left-1 top-1 flex h-[14px] w-[14px] items-center justify-center rounded-[2px] border transition-opacity",
                      !isViewingDeliverable &&
                        selectedRawIds.length > 1 &&
                        isSelected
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

                {/* Gentle Origin Raw Badge when pinned and active deliverable originates from this raw */}
                {isOriginOfActiveDeliverable && pin && (
                  <span className="dcc-mono pointer-events-none absolute left-1 top-1 rounded-[2px] border border-[#C89352]/65 bg-[#111113]/90 px-1 py-[1px] text-[8.5px] leading-none text-[#E8C088]">
                    {frameCode} · 关联原片
                  </span>
                )}

                {/* Hover quick actions button */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    const rect = e.currentTarget.getBoundingClientRect();
                    setContextMenu({
                      kind: "raw",
                      photoId: photo.id,
                      x: rect.right,
                      y: rect.top,
                    });
                  }}
                  title="客片操作菜单"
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
                      {pin.source === "auto" ? (
                        <Sparkles className="h-2.5 w-2.5 shrink-0 text-[#E8C088]" />
                      ) : (
                        <Pin className="h-2.5 w-2.5 shrink-0 text-[#C89352]" />
                      )}
                      <span className="truncate">{formatPinBadgeText(pin)}</span>
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        unpinPhotos([photo.id]);
                      }}
                      title={pin.source === "auto" ? "清除智能配对" : "解除配对"}
                      className="shrink-0 text-[#9E9EA6] hover:text-[#FFFFFF]"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </div>
                ) : (
                  <div
                    className={cx(
                      "pointer-events-none absolute bottom-0.5 left-0.5 rounded-[2px] border px-1 py-[1px] dcc-mono text-[9px] leading-none",
                      isOriginOfActiveDeliverable
                        ? "border-[#C89352]/65 bg-[#111113]/92 text-[#E8C088]"
                        : "border-[#262629]/80 bg-[#111113]/85 text-[#C8C8D0]"
                    )}
                  >
                    {frameCode}
                    {isOriginOfActiveDeliverable ? " · 关联原片" : ""}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );

  const renderReferencePairCard = (opts: {
    imageUrl: string;
    themeName: string;
    variantName: string;
    showVariantName: boolean;
    canSwitchVariant: boolean;
    isFlipped: boolean;
    onSwitchVariant?: () => void;
  }) => (
    <button
      type="button"
      onClick={() => {
        if (!opts.canSwitchVariant) return;
        if (opts.onSwitchVariant) {
          opts.onSwitchVariant();
          return;
        }
        if (selectedTheme) {
          setActiveLib((prev) => ({
            ...prev,
            drilledThemeId: selectedTheme.id,
          }));
        }
      }}
      title={
        opts.canSwitchVariant
          ? "点击在左栏切换子方案"
          : opts.themeName
      }
      className="group flex flex-1 min-w-0 flex-col overflow-hidden rounded-[2px] border border-[#C89352]/65 bg-[#141416] text-left hover:border-[#C89352] transition-colors"
    >
      <div className="relative aspect-[3/4] w-full overflow-hidden bg-[#111113]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={opts.imageUrl}
          alt={opts.variantName}
          data-testid="pair-reference-img"
          data-flipped={opts.isFlipped ? "true" : "false"}
          style={opts.isFlipped ? { transform: "scaleX(-1)" } : undefined}
          className="h-full w-full object-cover transition-transform duration-150"
        />
        {opts.isFlipped && (
          <span
            data-testid="pair-reference-flipped-badge"
            className="dcc-mono pointer-events-none absolute left-1 top-1 rounded-[2px] border border-[#C89352]/75 bg-[#111113]/90 px-1 py-[1px] text-[9px] leading-none text-[#E8C088]"
          >
            已翻转
          </span>
        )}
        {opts.canSwitchVariant && (
          <span className="dcc-mono absolute right-1 top-1 rounded-[2px] bg-[#111113]/85 px-1 py-[1px] text-[9px] leading-none text-[#E8C088]">
            换款 ›
          </span>
        )}
      </div>
      <div className="truncate border-t border-[#202024] px-1.5 py-1 text-[10px] font-medium text-[#E8C088]">
        {opts.themeName}
        {opts.showVariantName ? ` · ${opts.variantName}` : ""}
      </div>
    </button>
  );

  const renderReferenceFlipToggle = (isFlipped: boolean) => (
    <button
      type="button"
      data-testid="toggle-reference-flip"
      aria-pressed={isFlipped}
      onClick={handleToggleReferenceFlip}
      title={
        isFlipped
          ? "当前参考图已水平镜像，点击恢复原方向"
          : "水平翻转参考图，使光影与构图方向匹配原片"
      }
      className={cx(
        "flex h-[26px] w-full items-center justify-between rounded-[2px] border px-2 text-[11px] transition-colors",
        isFlipped
          ? "border-[#C89352] bg-[#C89352]/16 text-[#E8C088] hover:bg-[#C89352]/24"
          : "border-[#2A2A30] bg-[#141416] text-[#B8B8C0] hover:border-[#C89352]/70 hover:text-[#F0F0F4]"
      )}
    >
      <span className="inline-flex items-center gap-1.5 font-medium">
        <FlipHorizontal2
          className={cx(
            "h-3.5 w-3.5 shrink-0",
            isFlipped ? "text-[#E8C088]" : "text-[#C89352]"
          )}
        />
        <span>参考图水平翻转</span>
      </span>
      <span
        className={cx(
          "dcc-mono rounded-[2px] px-1.5 py-[1px] text-[10px] leading-none",
          isFlipped
            ? "bg-[#C89352] font-medium text-[#111113]"
            : "border border-[#2C2C32] bg-[#1B1B1D] text-[#8E8E96]"
        )}
      >
        {isFlipped ? "已开启" : "原方向"}
      </span>
    </button>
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
                onClick={() =>
                  setActiveLib((prev) => ({ ...prev, drilledThemeId: null }))
                }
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
                  const isVarFlipped = isVarActive && isActiveLibRefFlipped;
                  const assignedFrames =
                    drilledVariantAssignedFrames.get(variant.id) ?? [];
                  return (
                    <button
                      key={variant.id}
                      type="button"
                      onClick={() =>
                        handleSelectVariantFromGrid(drilledTheme, variant)
                      }
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setContextMenu({
                          kind: "theme",
                          themeId: drilledTheme.id,
                          variantId: variant.id,
                          x: e.clientX,
                          y: e.clientY,
                        });
                      }}
                      title={`${
                        isVarFlipped
                          ? `${variant.name}（已水平翻转）`
                          : variant.name
                      }${
                        assignedFrames.length > 0
                          ? ` · 已配对 ${assignedFrames.join("、")}`
                          : ""
                      }`}
                      className={cx(
                        "group relative aspect-[3/4] overflow-hidden rounded-[2px] border bg-[#111113] text-left transition-colors",
                        isVarActive
                          ? "border-[#C89352] shadow-[0_0_0_1px_#C89352]"
                          : assignedFrames.length > 0
                            ? "border-[#8C683B] hover:border-[#C89352]"
                            : "border-[#262629] hover:border-[#4A4A52]"
                      )}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={variant.imageUrl}
                        alt={variant.name}
                        loading="lazy"
                        data-flipped={isVarFlipped ? "true" : "false"}
                        style={
                          isVarFlipped ? { transform: "scaleX(-1)" } : undefined
                        }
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
                      {assignedFrames.length > 0 && (
                        <span className="dcc-mono pointer-events-none absolute bottom-1 right-1 rounded-[2px] border border-[#C89352]/70 bg-[#111113]/92 px-1 py-[1px] text-[9px] leading-none text-[#E8C088]">
                          {assignedFrames.length === 1
                            ? assignedFrames[0]
                            : `配 ${assignedFrames.length} 张`}
                        </span>
                      )}
                      {isVarFlipped && (
                        <span className="dcc-mono pointer-events-none absolute bottom-1 left-1 rounded-[2px] border border-[#C89352]/75 bg-[#111113]/90 px-1 py-[1px] text-[9px] leading-none text-[#E8C088]">
                          已翻转
                        </span>
                      )}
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
                  onChange={(val) =>
                    setActiveLib((prev) => ({ ...prev, selectedCategory: val }))
                  }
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
                  onChange={(val) =>
                    setActiveLib((prev) => ({ ...prev, poseFilter: val }))
                  }
                  options={[
                    { value: "all", label: "全部姿态" },
                    { value: "standing", label: `站姿 (${poseFilterCounts.standing})` },
                    { value: "sitting", label: `坐姿 (${poseFilterCounts.sitting})` },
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
                          setActiveLib((prev) => ({
                            ...prev,
                            selectedCategory: "全部",
                            poseFilter: "all",
                          }));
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
                    const isCardFlipped = isSelected && isActiveLibRefFlipped;
                    const isPinnedInLib =
                      selectedCategory === "门店自建"
                        ? (
                            themeOrderStore[theme.intentMode]?.pinnedIds ?? []
                          ).includes(theme.id)
                        : pinnedThemeIdSet.has(theme.id);
                    const canDragTheme = selectedCategory !== "门店自建";
                    const isBeingDragged = draggedThemeId === theme.id;
                    const isDropTarget =
                      dragOverThemeId === theme.id &&
                      draggedThemeId !== null &&
                      draggedThemeId !== theme.id;
                    const displayCoverUrl =
                      isSelected && selectedVariant?.imageUrl
                        ? selectedVariant.imageUrl
                        : theme.coverUrl;

                    return (
                      <div
                        key={theme.id}
                        draggable={canDragTheme}
                        onDragStart={
                          canDragTheme
                            ? (e) => {
                                e.dataTransfer.effectAllowed = "move";
                                e.dataTransfer.setData("text/plain", theme.id);
                                setDraggedThemeId(theme.id);
                              }
                            : undefined
                        }
                        onDragOver={
                          canDragTheme
                            ? (e) => {
                                if (!draggedThemeId) return;
                                e.preventDefault();
                                e.dataTransfer.dropEffect = "move";
                                if (dragOverThemeId !== theme.id) {
                                  setDragOverThemeId(theme.id);
                                }
                              }
                            : undefined
                        }
                        onDragLeave={
                          canDragTheme
                            ? () => {
                                if (dragOverThemeId === theme.id) {
                                  setDragOverThemeId(null);
                                }
                              }
                            : undefined
                        }
                        onDrop={
                          canDragTheme
                            ? (e) => {
                                if (!draggedThemeId) return;
                                e.preventDefault();
                                e.stopPropagation();
                                handleReorderThemeDrop(
                                  draggedThemeId,
                                  theme.id
                                );
                                setDraggedThemeId(null);
                                setDragOverThemeId(null);
                              }
                            : undefined
                        }
                        onDragEnd={
                          canDragTheme
                            ? () => {
                                setDraggedThemeId(null);
                                setDragOverThemeId(null);
                              }
                            : undefined
                        }
                        onClick={() => handleSelectTheme(theme)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setContextMenu({
                            kind: "theme",
                            themeId: theme.id,
                            variantId:
                              selectedTheme?.id === theme.id
                                ? selectedVariant?.id
                                : theme.variants[0]?.id,
                            x: e.clientX,
                            y: e.clientY,
                          });
                        }}
                        className={cx(
                          "group relative flex cursor-pointer flex-col overflow-hidden rounded-[2px] border bg-[#141416] transition-all",
                          isSelected
                            ? "border-[#C89352] shadow-[0_0_0_1px_#C89352]"
                            : "border-[#262629] hover:border-[#424248]",
                          isBeingDragged && "opacity-45",
                          isDropTarget &&
                            "ring-2 ring-[#E8C088] border-[#E8C088]"
                        )}
                      >
                        <div className="relative aspect-[3/4] w-full overflow-hidden bg-[#111113]">
                          {displayCoverUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={displayCoverUrl}
                              alt={theme.name}
                              loading="lazy"
                              data-flipped={isCardFlipped ? "true" : "false"}
                              style={
                                isCardFlipped
                                  ? { transform: "scaleX(-1)" }
                                  : undefined
                              }
                              className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                            />
                          ) : null}

                          {isCardFlipped && (
                            <span className="dcc-mono pointer-events-none absolute bottom-1 left-1 rounded-[2px] border border-[#C89352]/75 bg-[#111113]/90 px-1 py-[1px] text-[9px] leading-none text-[#E8C088]">
                              已翻转
                            </span>
                          )}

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

                          <div className="absolute right-1 top-1 flex items-center gap-1">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleTogglePinThemeInLibrary(theme);
                              }}
                              title={
                                isPinnedInLib
                                  ? "取消置顶"
                                  : "置顶到列表最前（也可拖拽卡片排序）"
                              }
                              aria-label={
                                isPinnedInLib ? "取消置顶" : "置顶主题"
                              }
                              className={cx(
                                "flex h-[18px] w-[18px] items-center justify-center rounded-[2px] transition-opacity",
                                isPinnedInLib
                                  ? "border border-[#C89352]/75 bg-[#111113]/92 text-[#E8C088] opacity-100 hover:bg-[#2A2218]"
                                  : "bg-[#111113]/85 text-[#9E9EA6] opacity-0 group-hover:opacity-100 hover:text-[#E8C088]"
                              )}
                            >
                              <Pin className="h-2.5 w-2.5" />
                            </button>
                            {theme.isCustom && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  removeCustomTheme(theme.id);
                                  toast.info(`已删除自建主题「${theme.name}」`);
                                }}
                                title="删除自建主题"
                                className="flex h-[18px] w-[18px] items-center justify-center rounded-[2px] bg-[#111113]/85 text-[#9E9EA6] opacity-0 group-hover:opacity-100 hover:bg-[#361D1F] hover:text-[#F0A0A4] transition-opacity"
                              >
                                <Trash2 className="h-2.5 w-2.5" />
                              </button>
                            )}
                          </div>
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
                  relatedDeliverableIds: relatedDeliverablesForSample.map(
                    (d) => d.id
                  ),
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
              !isViewingDeliverable &&
              selectedTheme &&
              selectedVariant &&
              selectedPhotosForRun.length === 1 &&
              sampleTargetPhoto ? (
                sampleTargetPhoto.pinnedAssignment ? (
                  sampleTargetPhoto.pinnedAssignment.source === "auto" ? (
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={handleLockSingleAssignment}
                        title="锁定当前智能匹配结果（再次智能匹配时保留此方案）"
                        className="inline-flex h-[18px] items-center gap-1 rounded-[2px] border border-[#C89352]/65 bg-[#C89352]/14 px-1.5 text-[10px] text-[#E8C088] hover:border-[#C89352] hover:bg-[#C89352]/24 hover:text-[#FFFFFF] transition-colors"
                      >
                        <Pin className="h-2.5 w-2.5" />
                        <span>锁定配对</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => unpinPhotos([sampleTargetPhoto.id])}
                        title="清除该客片的智能匹配"
                        className="inline-flex h-[18px] w-[18px] items-center justify-center rounded-[2px] border border-[#2E2E34] bg-[#202024] text-[#9E9EA6] hover:border-[#613034] hover:bg-[#361D1F] hover:text-[#F0A0A4] transition-colors"
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => unpinPhotos([sampleTargetPhoto.id])}
                      title="取消该客片的独立主题锁定"
                      className="inline-flex h-[18px] items-center gap-1 rounded-[2px] border border-[#C89352]/65 bg-[#C89352]/14 px-1.5 text-[10px] text-[#E8C088] hover:bg-[#361D1F] hover:border-[#613034] hover:text-[#F0A0A4] transition-colors"
                    >
                      <Pin className="h-2.5 w-2.5" />
                      <span>已锁定 · 解除</span>
                    </button>
                  )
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
              isViewingDeliverable && isDeliverableBatchMode ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 rounded-[2px] border border-[#242428] bg-[#141416] px-2 py-1">
                    <span className="dcc-mono text-[10px] font-medium text-[#E8C088]">
                      已选 {batchContinueCards.length} 张成片
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedDeliverableIds([])}
                      className="text-[10px] text-[#9E9EA6] hover:text-[#FFFFFF] transition-colors"
                    >
                      清空勾选
                    </button>
                  </div>

                  <div className="flex items-stretch gap-1.5">
                    {/* Left: First selected deliverable thumbnail */}
                    {(() => {
                      const firstCard = batchContinueCards[0];
                      const firstRev = getDeliveryRevision(firstCard);
                      return (
                        <button
                          type="button"
                          onClick={() => setCanvasViewMode("grid")}
                          title="在成片墙查看已勾选成片"
                          className="group flex flex-1 min-w-0 flex-col overflow-hidden rounded-[2px] border border-[#2C2C32] bg-[#141416] text-left hover:border-[#C89352]/70 transition-colors"
                        >
                          <div className="relative aspect-[3/4] w-full overflow-hidden bg-[#111113]">
                            {firstRev?.dataUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={firstRev.dataUrl}
                                alt={firstCard.title}
                                className="h-full w-full object-cover"
                              />
                            ) : null}
                            <span className="dcc-mono absolute left-1 top-1 rounded-[2px] bg-[#111113]/88 px-1 py-[1px] text-[9px] leading-none text-[#E8C088]">
                              已选 {batchContinueCards.length} 张
                            </span>
                          </div>
                          <div className="truncate border-t border-[#202024] px-1.5 py-1 text-[10px] text-[#B4B4BC]">
                            各自追加新版本
                          </div>
                        </button>
                      );
                    })()}

                    <div className="flex shrink-0 items-center justify-center text-[#C89352]">
                      <ArrowRight className="h-3.5 w-3.5" />
                    </div>

                    {/* Right: Active Theme / Variant */}
                    {renderReferencePairCard({
                      imageUrl: selectedVariant.imageUrl,
                      themeName: selectedTheme.name,
                      variantName: selectedVariant.name,
                      showVariantName: selectedTheme.variants.length > 1,
                      canSwitchVariant: selectedTheme.variants.length > 1,
                      isFlipped: isActiveLibRefFlipped,
                    })}
                  </div>

                  {renderReferenceFlipToggle(isActiveLibRefFlipped)}

                  {selectedTheme.variants.length > 1 && (
                    <div className="rounded-[2px] border border-[#242428] bg-[#141416] p-2">
                      <DccCheckbox
                        checked={roundRobinVariants}
                        onChange={setRoundRobinVariants}
                        label="多张成片轮换不同子方案"
                      />
                    </div>
                  )}
                </div>
              ) : isViewingDeliverable && targetDeliverableCard && viewedRev ? (
                <div className="space-y-2">
                  <SegmentedControl<DeliverablePairSourceMode>
                    size="xs"
                    fullWidth
                    value={effectivePairMode}
                    onChange={(nextMode) => {
                      if (!overrideKey) return;
                      setManualPairOverride({ key: overrideKey, mode: nextMode });
                    }}
                    options={[
                      { value: "continue", label: "用当前成片继续" },
                      {
                        value: "redo-upstream",
                        label:
                          viewedRevIndex >= 1 ? "基于上一版重做" : "用原片重做",
                        disabled: !upstreamInfo,
                        title: upstreamInfo
                          ? upstreamInfo.kind === "parent-rev"
                            ? `基于上游 v${upstreamInfo.parentIdx + 1} 重做`
                            : upstreamInfo.rawFrameLabel
                          : "当前版本暂无可用上游底图",
                      },
                    ]}
                  />

                  <div className="flex items-stretch gap-1.5">
                    {/* Left: Deliverable current rev OR upstream base */}
                    {(() => {
                      const showUpstream =
                        effectivePairMode === "redo-upstream" && upstreamInfo;
                      const leftUrl = showUpstream
                        ? upstreamInfo.url
                        : viewedRev.dataUrl;
                      const leftBadge = showUpstream
                        ? upstreamInfo.kind === "raw-origin"
                          ? upstreamInfo.rawFrameLabel
                          : `基于 v${upstreamInfo.parentIdx + 1}`
                        : `成片 v${viewedRevIndex + 1}`;
                      const leftCaption = showUpstream
                        ? upstreamInfo.kind === "raw-origin"
                          ? stripFileExtension(targetDeliverableCard.sourceName)
                          : `上游 v${upstreamInfo.parentIdx + 1} · ${targetDeliverableCard.title}`
                        : targetDeliverableCard.title;

                      return (
                        <button
                          type="button"
                          onClick={() => setCanvasViewMode("loupe")}
                          title="在审片画布中聚焦查看此成片"
                          className="group flex flex-1 min-w-0 flex-col overflow-hidden rounded-[2px] border border-[#2C2C32] bg-[#141416] text-left hover:border-[#C89352]/70 transition-colors"
                        >
                          <div className="relative aspect-[3/4] w-full overflow-hidden bg-[#111113]">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={leftUrl}
                              alt={leftCaption}
                              className="h-full w-full object-cover"
                            />
                            <span className="dcc-mono absolute left-1 top-1 rounded-[2px] bg-[#111113]/88 px-1 py-[1px] text-[9px] leading-none text-[#DCDCE0]">
                              {leftBadge}
                            </span>
                            {showUpstream &&
                              upstreamInfo.kind === "parent-rev" && (
                                <span className="dcc-mono absolute right-1 top-1 rounded-[2px] border border-[#C89352]/65 bg-[#111113]/90 px-1 py-[1px] text-[9px] leading-none text-[#E8C088]">
                                  上游 v{upstreamInfo.parentIdx + 1}
                                </span>
                              )}
                          </div>
                          <div className="truncate border-t border-[#202024] px-1.5 py-1 text-[10px] text-[#B4B4BC]">
                            {leftCaption}
                          </div>
                        </button>
                      );
                    })()}

                    <div className="flex shrink-0 items-center justify-center text-[#C89352]">
                      <ArrowRight className="h-3.5 w-3.5" />
                    </div>

                    {/* Right: Active Theme / Variant */}
                    {renderReferencePairCard({
                      imageUrl: selectedVariant.imageUrl,
                      themeName: selectedTheme.name,
                      variantName: selectedVariant.name,
                      showVariantName: selectedTheme.variants.length > 1,
                      canSwitchVariant: selectedTheme.variants.length > 1,
                      isFlipped: isActiveLibRefFlipped,
                    })}
                  </div>

                  {renderReferenceFlipToggle(isActiveLibRefFlipped)}
                </div>
              ) : (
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
                          rawMultiSelect.setAnchor(sampleTargetPhoto.id, []);
                          handleRawSelectionChange([sampleTargetPhoto.id]);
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
                    {renderReferencePairCard({
                      imageUrl:
                        effectiveSinglePin?.referenceUrl ||
                        selectedVariant.imageUrl,
                      themeName:
                        effectiveSinglePin?.themeName || selectedTheme.name,
                      variantName:
                        effectiveSinglePin?.variantName || selectedVariant.name,
                      showVariantName:
                        selectedTheme.variants.length > 1 ||
                        Boolean(effectiveSinglePin),
                      canSwitchVariant: effectiveSinglePin
                        ? Boolean(
                            effectiveSinglePinTheme &&
                              effectiveSinglePinTheme.variants.length > 1
                          )
                        : selectedTheme.variants.length > 1,
                      isFlipped: isEffectivePairRefFlipped,
                      onSwitchVariant: effectiveSinglePin
                        ? () => {
                            if (!effectiveSinglePinTheme) return;
                            if (sampleTargetPhoto) {
                              setSwitchingPinPhotoId(sampleTargetPhoto.id);
                            }
                            setActiveLib((prev) => ({
                              ...prev,
                              intentMode: effectiveSinglePinTheme.intentMode,
                              selectedThemeId: effectiveSinglePinTheme.id,
                              selectedVariantId: effectiveSinglePin.variantId,
                              drilledThemeId: effectiveSinglePinTheme.id,
                            }));
                          }
                        : undefined,
                    })}
                  </div>

                  {effectiveSinglePin?.source === "auto" && (
                    <div
                      data-testid="smart-match-reason-badge"
                      className="flex items-center gap-1.5 rounded-[2px] border border-[#C89352]/35 bg-[#C89352]/10 px-2 py-1 text-[10px] leading-snug text-[#E8C088]"
                    >
                      <Sparkles className="h-3 w-3 shrink-0 text-[#C89352]" />
                      <span className="truncate">
                        {effectiveSinglePin.matchReason || "已按构图与姿势智能配对"}
                      </span>
                    </div>
                  )}

                  {renderReferenceFlipToggle(isEffectivePairRefFlipped)}

                  {canSmartMatchCurrentTheme && (
                    <div className="space-y-1">
                      <button
                        type="button"
                        data-testid="panel-smart-match-btn"
                        onClick={() => void handleSmartMatchTheme()}
                        className={cx(
                          "flex h-[28px] w-full items-center justify-center gap-1.5 rounded-[2px] border px-2 text-[11px] font-medium transition-colors",
                          isSmartMatching
                            ? "border-[#C89352] bg-[#C89352]/18 text-[#F4D5A6] hover:border-[#613034] hover:bg-[#361D1F] hover:text-[#F0A0A4]"
                            : "border-[#C89352]/65 bg-[#C89352]/14 text-[#E8C088] hover:border-[#C89352] hover:bg-[#C89352]/24 hover:text-[#FFFFFF]"
                        )}
                      >
                        {isSmartMatching ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            <span className="truncate">
                              {smartMatchStatus || "正在智能匹配..."}
                            </span>
                            <span className="shrink-0 text-[10px] opacity-80">
                              · 取消
                            </span>
                          </>
                        ) : (
                          <>
                            <Sparkles className="h-3.5 w-3.5 text-[#C89352]" />
                            <span>
                              {autoMatchedCount > 0
                                ? `重新智能匹配整组${
                                    manuallyPinnedCount > 0
                                      ? ` (${unlockedForSmartMatchCount} 张未锁定)`
                                      : ""
                                  }`
                                : manuallyPinnedCount > 0
                                  ? `智能匹配 ${unlockedForSmartMatchCount} 张未锁定客片`
                                  : `智能匹配整组客片 (${rawPool.length} 张)`}
                            </span>
                          </>
                        )}
                      </button>
                    </div>
                  )}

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
              )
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
            <ImageOutputControls />
          </PanelSection>
        </div>

        {/* Fixed Bottom Action Bar: Primary matches selection! */}
        <div className="shrink-0 border-t border-[#0B0B0C] bg-[#18181A] p-2.5 space-y-2">
          {(() => {
            const themeTaskScope: TaskScope = !outputDirHandle
              ? "scratch"
              : isViewingDeliverable
                ? targetDeliverableCard?.scope === "scratch" && !assignScratchToOrder
                  ? "scratch"
                  : "order"
                : selectedPhotosForRun.some((p) => p.sourceKind === "order") ||
                    assignScratchToOrder
                  ? "order"
                  : "scratch";
            return (
              <AutoSaveFolderHint
                workspace="theme"
                taskScope={themeTaskScope}
                hasInput={
                  isViewingDeliverable
                    ? Boolean(targetDeliverableCard)
                    : selectedPhotosForRun.length > 0
                }
                assignToOrder={assignScratchToOrder}
                onToggleAssignToOrder={
                  outputDirHandle
                    ? () => setAssignScratchToOrder((v) => !v)
                    : undefined
                }
              />
            );
          })()}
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

          {isViewingDeliverable ? (
            isDeliverableBatchMode ? (
              <div className="flex items-center gap-1.5">
                <DccButton
                  size="md"
                  variant="primary"
                  disabled={!selectedTheme || !selectedVariant}
                  loading={isDispatching}
                  icon={<Play className="h-3.5 w-3.5" />}
                  onClick={() => void handleRunBatchDeliverables()}
                  className="flex-1 min-w-0"
                >
                  批量处理 {batchContinueCards.length} 张成片
                </DccButton>
              </div>
            ) : targetDeliverableCard && viewedRev ? (
              <div className="flex items-center gap-1.5">
                {effectivePairMode === "continue" ? (
                  <>
                    <DccButton
                      size="md"
                      variant="primary"
                      disabled={!selectedTheme || !selectedVariant}
                      loading={isDispatching}
                      icon={<Play className="h-3.5 w-3.5" />}
                      onClick={() => void handleRunSingleDeliverable(false)}
                      className="flex-1 min-w-0"
                    >
                      在此成片上生成 (v{targetDeliverableCard.revisions.length + 1})
                    </DccButton>
                    <DccButton
                      size="md"
                      variant="secondary"
                      disabled={!selectedTheme || !selectedVariant}
                      loading={isDispatching}
                      onClick={() => void handleRunSingleDeliverable(true)}
                      className="shrink-0"
                    >
                      另存新成片
                    </DccButton>
                  </>
                ) : upstreamInfo?.kind === "raw-origin" ? (
                  <DccButton
                    size="md"
                    variant="primary"
                    disabled={!selectedTheme || !selectedVariant}
                    loading={isDispatching}
                    icon={<Play className="h-3.5 w-3.5" />}
                    onClick={() => void handleRunSingleDeliverable(true)}
                    className="flex-1 min-w-0"
                  >
                    用原片生成新成片
                  </DccButton>
                ) : upstreamInfo?.kind === "parent-rev" ? (
                  <>
                    <DccButton
                      size="md"
                      variant="primary"
                      disabled={!selectedTheme || !selectedVariant}
                      loading={isDispatching}
                      icon={<Play className="h-3.5 w-3.5" />}
                      onClick={() => void handleRunSingleDeliverable(false)}
                      className="flex-1 min-w-0"
                    >
                      基于 v{upstreamInfo.parentIdx + 1} 追加新版 (v
                      {targetDeliverableCard.revisions.length + 1})
                    </DccButton>
                    <DccButton
                      size="md"
                      variant="secondary"
                      disabled={!selectedTheme || !selectedVariant}
                      loading={isDispatching}
                      onClick={() => void handleRunSingleDeliverable(true)}
                      className="shrink-0"
                    >
                      另存新成片
                    </DccButton>
                  </>
                ) : (
                  <DccButton
                    size="md"
                    variant="primary"
                    disabled={!selectedTheme || !selectedVariant}
                    loading={isDispatching}
                    icon={<Play className="h-3.5 w-3.5" />}
                    onClick={() => void handleRunSingleDeliverable(false)}
                    className="flex-1 min-w-0"
                  >
                    在此成片上生成 (v{targetDeliverableCard.revisions.length + 1})
                  </DccButton>
                )}
              </div>
            ) : null
          ) : (
            <div className="space-y-1.5">
              <DccButton
                size="sm"
                variant="secondary"
                disabled={
                  isDispatching ||
                  !sampleTargetPhoto ||
                  (!selectedVariant && !sampleTargetPhoto.pinnedAssignment)
                }
                icon={<Eye className="h-3.5 w-3.5 text-[#C89352]" />}
                title="生成前先预览主题套用到当前客片的效果；取消不会保存到成片墙"
                onClick={() => void handleOpenThemePreview()}
                className="w-full"
              >
                预览效果
                {selectedPhotosForRun.length > 1 ? "（当前首张）" : ""}
              </DccButton>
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
          )}
        </div>
      </aside>

      {themePreview ? (
        <ThemePreviewModal
          themeName={themePreview.themeName}
          variantName={themePreview.variantName}
          photoName={themePreview.photo.name}
          photoUrl={themePreview.photo.dataUrl}
          status={themePreview.status}
          statusMessage={themePreview.statusMessage}
          previewUrl={themePreview.preview?.resultUrl}
          errorMessage={themePreview.errorMessage}
          resultUnknown={themePreview.resultUnknown}
          onRetry={handleRetryThemePreview}
          onCancel={handleCancelThemePreview}
          onConfirm={handleConfirmThemePreview}
        />
      ) : null}

      <DccContextMenu
        open={Boolean(resolvedContextMenu)}
        x={resolvedContextMenu?.x ?? 0}
        y={resolvedContextMenu?.y ?? 0}
        header={resolvedContextMenu?.header}
        items={resolvedContextMenu?.items ?? []}
        onClose={() => setContextMenu(null)}
      />
    </div>
  );
}
