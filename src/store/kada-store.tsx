"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { describeGenerationTask, freezeGenerationTask } from "@/lib/generation-jobs";
import { toast } from "sonner";
import { pickSizeForTier, resolutionTierForSize, sizesForRatio } from "@/lib/image-output";
import {
  DEFAULT_KADA_SETTINGS,
  LEGACY_ADULT_DEMO_NAMES,
  SAMPLE_STUDIO_ASSETS,
  SAMPLE_STUDIO_RAW_LIST,
  getActiveRevIndex,
  getActiveRevision,
  getDeliveryRevIndex,
  getDeliveryRevision,
  type AutoSaveStatusInfo,
  type CanvasToolMode,
  type CanvasViewMode,
  type ColorReferenceRelayPayload,
  type CreativeLabRelayPayload,
  type CustomCommercialTheme,
  type DeliverableCard,
  type DeliverablePairSourceMode,
  type DeliverableRecipe,
  type DeliverableRevision,
  type ManagedModelOption,
  type GenerationJob,
  type GridCropRelayPayload,
  type IdentityCard,
  type IdentitySlotKey,
  type KadaSettings,
  type OutputDirPermissionState,
  type PinnedThemeAssignment,
  type RawPhotoItem,
  type ReplicateSampleRelayItem,
  type ReplicateSampleRelayPayload,
  type RevisionStage,
  type ThemeContinueRelayPayload,
  type ThemeIntentMode,
  type WorkspaceId,
} from "@/types/kada";
import {
  notifyGenerationComplete,
  unlockNotifyAudio,
} from "@/lib/workbench-notify";
import {
  clearDirHandle,
  clearKadaSession,
  createKadaId,
  exportCustomThemesToFile,
  fileToRawPhotoItem,
  isDirectoryPickerSupported,
  listImageFilesInDirectory,
  deleteKadaRetryTask,
  loadCustomThemes,
  loadDirHandle,
  loadKadaJobs,
  loadKadaSession,
  loadKadaSettings,
  parseCustomThemesJson,
  pickDirectoryHandle,
  putCustomTheme,
  putManyCustomThemes,
  queryDirectoryPermission,
  readImageDimensions,
  removeCustomThemeFromIdb,
  formatAutoSaveFolderPath,
  resolveAutoSaveSubdirs,
  saveDataUrlToDirectory,
  saveDirHandle,
  saveKadaJobs,
  saveKadaRetryTask,
  saveKadaSession,
  saveKadaSettings,
  urlToRawPhotoItem,
  verifyDirectoryPermission,
  type SaveToDirectoryResult,
} from "@/lib/idb";
import {
  ensurePortableImageDataUrl,
  executeKadaGenerate,
  loadManagedModels,
  type KadaGenerateParams,
} from "@/lib/ai-client";
import { compileGenerationMessages } from "@/lib/prompt-compiler";
import { promptExplicitlyRequestsColorShift } from "@/lib/creative-guardrails";
import { readGenerationCallStates, synchronizeGenerationTasks } from "@/lib/generation-sync";
import { startInferenceReportSync } from "@/lib/inference-outbox";
import { stabilizeTextEditColorDrift } from "@/lib/engines";

export interface CreateDeliverableInput {
  id?: string;
  title: string;
  sourceName: string;
  sourceWorkspace: WorkspaceId;
  dataUrl: string;
  width?: number;
  height?: number;
  stage?: RevisionStage;
  label?: string;
  recipe: DeliverableRecipe;
  originRawId?: string;
  originFaceUrl?: string;
  compareBaseUrl?: string;
  inputDataUrl?: string;
  parentRevId?: string;
  starred?: boolean;
}

export interface AppendRevisionInput {
  revId?: string;
  stage: RevisionStage;
  dataUrl: string;
  width?: number;
  height?: number;
  label: string;
  recipe: DeliverableRecipe;
  createdAt?: number;
  inputDataUrl?: string;
  parentRevId?: string;
}

export type CreateCustomThemeInput = Omit<
  CustomCommercialTheme,
  "id" | "createdAt"
> & {
  id?: string;
  createdAt?: number;
};

export interface GenerationBatchTask<TPayload = KadaGenerateParams> {
  id?: string;
  sourceItemId?: string;
  title: string;
  sourceName: string;
  workspace: WorkspaceId;
  mode: string;
  payload: TPayload;
  originRawId?: string;
  originFaceUrl?: string;
  compareBaseUrl?: string;
  inputDataUrl?: string;
  parentRevId?: string;
  stage?: RevisionStage;
  revisionLabel?: string;
  /** 若传入已有成片 ID，则完成后直接向该成片压入新版本（如模块5对成片做 4K 超清重绘） */
  targetDeliverableId?: string;
  recipe?: Partial<DeliverableRecipe>;
  /** 文字改图锁色：出图后按原图校正白平衡漂移 */
  guardColorDrift?: boolean;
}

export interface PreviewGenerationOutcome {
  success: boolean;
  resultUrl?: string;
  finalPrompt?: string;
  modelId?: string;
  ratio?: string;
  resolution?: string;
  referenceUrl?: string;
  code?: string;
  resultUnknown?: boolean;
  error?: string;
}

export type SendToCreativeLabInput =
  | {
      role: "main";
      deliverableIds: string[];
      preferredRevIndex?: number;
    }
  | {
      role: "raw-main";
      rawIds: string[];
    }
  | {
      role: "reference";
      items: Array<{ name: string; dataUrl: string }>;
    };


async function toPortableTask(task: GenerationBatchTask): Promise<GenerationBatchTask> {
  const portable = (url: string) => ensurePortableImageDataUrl(url).catch(() => url);
  const { payload } = task;
  const [sourceDataUrl, referenceDataUrl, referenceDataUrls] = await Promise.all([
    payload.sourceDataUrl && portable(payload.sourceDataUrl),
    payload.referenceDataUrl && portable(payload.referenceDataUrl),
    payload.referenceDataUrls && Promise.all(payload.referenceDataUrls.map(portable)),
  ]);
  return { ...task, payload: { ...payload, sourceDataUrl, referenceDataUrl, referenceDataUrls } };
}

export interface KadaStoreContextValue {
  accountId: string;
  hydrated: boolean;
  orderName: string;
  setOrderName: (name: string) => void;
  resetOrderSession: (newOrderName?: string) => Promise<void>;
  persistOrderSession: () => Promise<void>;

  activeWorkspace: WorkspaceId;
  setActiveWorkspace: (workspace: WorkspaceId) => void;
  stageSourceMode: "preview" | "deliverables";
  setStageSourceMode: (mode: "preview" | "deliverables") => void;
  canvasViewMode: CanvasViewMode;
  setCanvasViewMode: (mode: CanvasViewMode) => void;
  canvasToolMode: CanvasToolMode;
  setCanvasToolMode: (mode: CanvasToolMode) => void;

  settings: KadaSettings;
  updateSettings: (patch: Partial<KadaSettings>) => void;
  resetSettings: () => void;
  settingsOpen: boolean;
  setSettingsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  guideOpen: boolean;
  setGuideOpen: React.Dispatch<React.SetStateAction<boolean>>;
  managedModels: ManagedModelOption[];
  refreshModels: () => Promise<void>;

  // 客片原图池与三视图身份卡
  rawPool: RawPhotoItem[];
  selectedRawIds: string[];
  setSelectedRawIds: React.Dispatch<React.SetStateAction<string[]>>;
  selectSingleRawPhoto: (id: string) => void;
  toggleSelectRawPhoto: (id: string, additive?: boolean) => void;
  addRawPhotos: (
    filesOrItems: File[] | FileList | RawPhotoItem[],
    options?: {
      sourceDirHandle?: FileSystemDirectoryHandle;
      skipFolderHint?: boolean;
    }
  ) => Promise<RawPhotoItem[]>;
  importPhotosFromFolder: (options?: {
    addToRawPool?: boolean;
  }) => Promise<{
    handle: FileSystemDirectoryHandle;
    items: RawPhotoItem[];
    saveFolderLabel: string;
  } | null>;
  removeRawPhoto: (id: string) => void;
  removeRawPhotos: (ids: string[]) => void;
  clearRawPhotos: () => void;
  pinThemeToPhotos: (
    photoIds: string[],
    assignment: PinnedThemeAssignment
  ) => void;
  unpinPhotos: (photoIds?: string[]) => void;

  identityCard: IdentityCard;
  assignRawToIdentity: (rawId: string, slot: IdentitySlotKey) => void;
  setIdentitySlot: (
    slot: IdentitySlotKey,
    item: RawPhotoItem | File | null
  ) => Promise<void>;

  // 成片墙与非破坏性版本修订栈
  deliverables: DeliverableCard[];
  activeDeliverableId: string | null;
  setActiveDeliverableId: (id: string | null) => void;
  activeDeliverable: DeliverableCard | null;
  selectedDeliverableIds: string[];
  setSelectedDeliverableIds: React.Dispatch<React.SetStateAction<string[]>>;
  toggleSelectDeliverable: (id: string) => void;
  starredOnly: boolean;
  setStarredOnly: (val: boolean) => void;
  addDeliverable: (
    input: CreateDeliverableInput | DeliverableCard
  ) => DeliverableCard;
  addDeliverablesBatch: (
    inputs: Array<CreateDeliverableInput | DeliverableCard>,
    options?: { focusStage?: boolean }
  ) => DeliverableCard[];
  appendDeliverableRevision: (
    deliverableId: string,
    revision: AppendRevisionInput
  ) => DeliverableRevision | null;
  replaceDeliverableRevision: (
    deliverableId: string,
    revIndex: number,
    revision: AppendRevisionInput
  ) => DeliverableRevision | null;
  setActiveRevision: (deliverableId: string, revIndex: number) => void;
  setDeliveryRevision: (deliverableId: string, revIndex: number) => void;
  deleteDeliverableRevision: (deliverableId: string, revIndex: number) => boolean;
  branchDeliverableFromRevision: (
    deliverableId: string,
    revIndex?: number
  ) => DeliverableCard | null;
  toggleStarDeliverable: (id: string) => void;
  removeDeliverable: (id: string) => void;
  removeDeliverables: (ids: string[]) => void;
  clearDeliverables: () => void;
  importExternalToDeliverables: (
    files: File[] | FileList
  ) => Promise<DeliverableCard[]>;
  resolveOriginFaceUrl: (
    cardOrId: DeliverableCard | string | null | undefined
  ) => string | undefined;

  // 跨模块一键接力（保留既有 pendingColorDeliverableIds / sendToLosslessColor / pendingUpscaleDeliverableIds / sendToUpscale）
  pendingColorDeliverableIds: string[];
  sendToLosslessColor: (deliverableIds: string[]) => void;
  clearPendingColorDeliverables: () => void;
  pendingUpscaleDeliverableIds: string[];
  sendToUpscale: (deliverableIds: string[]) => void;
  clearPendingUpscaleDeliverables: () => void;

  pendingThemeContinue: ThemeContinueRelayPayload | null;
  continueInThemeFromDeliverables: (
    deliverableIds: string[],
    intentMode?: ThemeIntentMode,
    pairMode?: DeliverablePairSourceMode,
    sourceRevIndex?: number
  ) => void;
  clearPendingThemeContinue: () => void;

  pendingCreativeRelay: CreativeLabRelayPayload | null;
  sendToCreativeLab: (input: SendToCreativeLabInput) => void;
  clearPendingCreativeRelay: () => void;

  pendingReplicateSamples: ReplicateSampleRelayPayload | null;
  sendToReplicateSample: (
    source: string[] | ReplicateSampleRelayItem[]
  ) => void;
  clearPendingReplicateSamples: () => void;

  pendingColorReference: ColorReferenceRelayPayload | null;
  setLosslessColorReference: (
    input: { name: string; dataUrl: string },
    options?: { switchWorkspace?: boolean }
  ) => void;
  clearPendingColorReference: () => void;

  pendingGridCropSource: GridCropRelayPayload | null;
  sendToGridCrop: (
    source:
      | string
      | {
          name: string;
          dataUrl: string;
          originDeliverableId?: string;
          originRawId?: string;
          originFaceUrl?: string;
        }
  ) => void;
  clearPendingGridCropSource: () => void;

  // 门店自建主题库与 .kada-theme.json 导入导出
  customThemes: CustomCommercialTheme[];
  addCustomTheme: (input: CreateCustomThemeInput) => CustomCommercialTheme;
  saveAsCustomTheme: (input: CreateCustomThemeInput) => CustomCommercialTheme;
  removeCustomTheme: (id: string) => void;
  exportCustomThemes: (themeIds?: string[]) => void;
  importCustomThemes: (
    fileOrJson: File | string
  ) => Promise<CustomCommercialTheme[]>;

  // 目录句柄与热文件夹自动入池
  directoryPickerSupported: boolean;
  outputDirHandle: FileSystemDirectoryHandle | null;
  outputDirPermission: OutputDirPermissionState;
  lastAutoSaveInfo: AutoSaveStatusInfo | null;
  watchDirHandle: FileSystemDirectoryHandle | null;
  watchFolderActive: boolean;
  setWatchFolderActive: (active: boolean) => void;
  selectOutputDirectory: () => Promise<FileSystemDirectoryHandle | null>;
  requestOutputDirectoryPermission: () => Promise<boolean>;
  clearOutputDirectory: () => Promise<void>;
  resolveSaveDirHandle: (originRawId?: string) => FileSystemDirectoryHandle | null;
  saveDeliverableCardsToDirectory: (
    cards: DeliverableCard[],
    explicitRevByCardId?: Record<string, number>
  ) => Promise<{ saved: number; total: number; folderLabel: string }>;
  selectWatchDirectory: () => Promise<FileSystemDirectoryHandle | null>;
  clearWatchDirectory: () => Promise<void>;

  // 全局并发调度器与任务进度
  jobs: GenerationJob[];
  enqueueGenerationBatch: (tasks: GenerationBatchTask[]) => Promise<DeliverableCard[]>;
  previewGenerationTask: (
    task: GenerationBatchTask,
    options?: {
      signal?: AbortSignal;
      onStatusChange?: (status?: string) => void;
    }
  ) => Promise<PreviewGenerationOutcome>;
  clearCompletedJobs: () => void;
  removeJobs: (jobIds: string[]) => number;
  cancelBatchJobs: () => void;
  retryJob: (jobId: string, confirmed?: boolean) => Promise<void>;
  regenerateDeliverable: (cardId: string) => Promise<void>;

  // 1 秒一键载入影楼演示客单
  isLoadingSampleOrder: boolean;
  loadSampleStudioOrder: () => Promise<{
    rawPool: RawPhotoItem[];
    identityCard: IdentityCard;
  }>;
}

const KadaStoreContext = createContext<KadaStoreContextValue | null>(null);

function isDeliverableCardEntity(
  val: CreateDeliverableInput | DeliverableCard
): val is DeliverableCard {
  return Array.isArray((val as DeliverableCard).revisions);
}

function isFileArrayOrList(
  input: File[] | FileList | RawPhotoItem[]
): input is File[] | FileList {
  if (typeof FileList !== "undefined" && input instanceof FileList) return true;
  if (Array.isArray(input) && input.length > 0 && typeof File !== "undefined") {
    return input[0] instanceof File;
  }
  return false;
}

function detachRemovedOriginRaws(
  cards: DeliverableCard[],
  removedById: Map<string, RawPhotoItem>
): DeliverableCard[] {
  if (removedById.size === 0 || cards.length === 0) return cards;
  let changed = false;
  const next = cards.map((card) => {
    if (!card.originRawId) return card;
    const removedRaw = removedById.get(card.originRawId);
    if (!removedRaw) return card;
    changed = true;
    return {
      ...card,
      originRawId: undefined,
      originFaceUrl: card.originFaceUrl || removedRaw.dataUrl,
      compareBaseUrl: card.compareBaseUrl || removedRaw.dataUrl,
    };
  });
  return changed ? next : cards;
}

function defaultOrderName(): string {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  return `${datePart}_客单精修`;
}

function chooseImageOutput(
  settings: KadaSettings,
  models: ManagedModelOption[]
): Pick<KadaSettings, "ratio" | "imageOutputSize"> {
  const model = models.find(({ kind, modelId }) => kind === "image" && modelId === settings.imageModelId);
  if (!model) return { ratio: settings.ratio, imageOutputSize: settings.imageOutputSize };
  if (settings.ratio === "auto") {
    return { ratio: "auto", imageOutputSize: undefined };
  }
  const allSizes = model.outputSizes ?? [];
  if (!allSizes.length) {
    return { ratio: settings.ratio, imageOutputSize: undefined };
  }
  const sizes = sizesForRatio(allSizes, settings.ratio);
  if (!sizes.length) {
    return { ratio: "auto", imageOutputSize: undefined };
  }
  const imageOutputSize = sizes.includes(settings.imageOutputSize ?? "")
    ? settings.imageOutputSize
    : pickSizeForTier(sizes, settings.resolution);
  return {
    ratio: settings.ratio,
    imageOutputSize,
  };
}

export function KadaProvider({ accountId, children }: { accountId: string; children: React.ReactNode }) {
  const [hydrated, setHydrated] = useState(false);
  const [orderName, setOrderName] = useState<string>(defaultOrderName);

  const [activeWorkspace, setActiveWorkspaceState] =
    useState<WorkspaceId>("theme");
  const [stageSourceMode, setStageSourceMode] = useState<
    "preview" | "deliverables"
  >("preview");
  const [canvasViewMode, setCanvasViewModeState] =
    useState<CanvasViewMode>("loupe");
  const [canvasToolMode, setCanvasToolMode] = useState<CanvasToolMode>("view");

  const [settings, setSettings] = useState<KadaSettings>(DEFAULT_KADA_SETTINGS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [managedModels, setManagedModels] = useState<ManagedModelOption[]>([]);
  const modelsRef = useRef<ManagedModelOption[]>([]);

  const [rawPool, setRawPool] = useState<RawPhotoItem[]>([]);
  const [selectedRawIds, setSelectedRawIds] = useState<string[]>([]);
  const [identityCard, setIdentityCard] = useState<IdentityCard>({});

  const [deliverables, setDeliverables] = useState<DeliverableCard[]>([]);
  const [activeDeliverableId, setActiveDeliverableId] = useState<string | null>(
    null
  );
  const [selectedDeliverableIds, setSelectedDeliverableIds] = useState<string[]>(
    []
  );
  const [starredOnly, setStarredOnly] = useState(false);

  const [pendingColorDeliverableIds, setPendingColorDeliverableIds] = useState<
    string[]
  >([]);
  const [pendingUpscaleDeliverableIds, setPendingUpscaleDeliverableIds] =
    useState<string[]>([]);
  const [pendingThemeContinue, setPendingThemeContinue] =
    useState<ThemeContinueRelayPayload | null>(null);
  const [pendingCreativeRelay, setPendingCreativeRelay] =
    useState<CreativeLabRelayPayload | null>(null);
  const [pendingReplicateSamples, setPendingReplicateSamples] =
    useState<ReplicateSampleRelayPayload | null>(null);
  const [pendingColorReference, setPendingColorReference] =
    useState<ColorReferenceRelayPayload | null>(null);
  const [pendingGridCropSource, setPendingGridCropSource] =
    useState<GridCropRelayPayload | null>(null);

  const [customThemes, setCustomThemes] = useState<CustomCommercialTheme[]>([]);
  const [jobs, setJobs] = useState<GenerationJob[]>([]);
  const jobsRef = useRef(jobs);
  const synchronizedJobsRef = useRef(new Map<string, string>());
  const retryingJobsRef = useRef(new Set<string>());
  const sessionSaveChainRef = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => { jobsRef.current = jobs; }, [jobs]);

  const [directoryPickerSupported, setDirectoryPickerSupported] = useState(true);
  const [outputDirHandle, setOutputDirHandle] =
    useState<FileSystemDirectoryHandle | null>(null);
  const [outputDirPermission, setOutputDirPermission] =
    useState<OutputDirPermissionState>("unmounted");
  const [lastAutoSaveInfo, setLastAutoSaveInfo] =
    useState<AutoSaveStatusInfo | null>(null);
  const [watchDirHandle, setWatchDirHandle] =
    useState<FileSystemDirectoryHandle | null>(null);
  const [watchFolderActive, setWatchFolderActive] = useState(false);
  const [isLoadingSampleOrder, setIsLoadingSampleOrder] = useState(false);

  // Refs for fresh state inside async schedulers & timers
  const orderNameRef = useRef(orderName);
  const settingsRef = useRef(settings);
  const rawPoolRef = useRef(rawPool);
  const identityCardRef = useRef(identityCard);
  const deliverablesRef = useRef(deliverables);
  const outputDirHandleRef = useRef(outputDirHandle);
  const outputDirPermissionRef = useRef(outputDirPermission);

  // Epoch & race-safety sequence guards
  const sessionEpochRef = useRef(0);
  const identitySlotReqIdRef = useRef<Record<IdentitySlotKey, number>>({
    face: 0,
    full: 0,
    side: 0,
  });
  const lastSessionSaveWarnAtRef = useRef(0);
  const lastAutoSavePermWarnAtRef = useRef(0);

  useEffect(() => {
    orderNameRef.current = orderName;
  }, [orderName]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    rawPoolRef.current = rawPool;
  }, [rawPool]);

  useEffect(() => {
    identityCardRef.current = identityCard;
  }, [identityCard]);

  useEffect(() => {
    deliverablesRef.current = deliverables;
  }, [deliverables]);

  useEffect(() => {
    outputDirHandleRef.current = outputDirHandle;
  }, [outputDirHandle]);

  useEffect(() => {
    outputDirPermissionRef.current = outputDirPermission;
  }, [outputDirPermission]);

  const commitDeliverables = useCallback(
    (updater: (prev: DeliverableCard[]) => DeliverableCard[]) => {
      const next = updater(deliverablesRef.current);
      deliverablesRef.current = next;
      setDeliverables(next);
      return next;
    },
    []
  );

  const setCanvasViewMode = useCallback((mode: CanvasViewMode) => {
    setCanvasViewModeState(mode);
    if (deliverablesRef.current.length > 0) {
      setStageSourceMode("deliverables");
    }
  }, []);

  const setActiveWorkspace = useCallback((ws: WorkspaceId) => {
    setActiveWorkspaceState(ws);
    if (
      (ws === "theme" || ws === "replicate" || ws === "creative") &&
      !deliverablesRef.current.some((d) => d.sourceWorkspace === ws)
    ) {
      setStageSourceMode("preview");
    }
  }, []);

  const watchedFileKeysRef = useRef<Set<string>>(new Set());
  const rawSourceDirsRef = useRef<Map<string, FileSystemDirectoryHandle>>(new Map());
  const batchAbortControllersRef = useRef<Set<AbortController>>(new Set());
  const jobRetryTasksRef = useRef<Map<string, GenerationBatchTask>>(new Map());
  const pendingResumeTasksRef = useRef<GenerationBatchTask[]>([]);

  // Global semaphore queue so overlapping batches strictly respect settings.concurrency
  const activeWorkersCountRef = useRef(0);
  const pendingQueueRef = useRef<Array<() => void>>([]);

  const acquireWorkerSlot = useCallback((): Promise<void> => {
    const limit = Math.max(
      1,
      Math.min(6, settingsRef.current.concurrency || 3)
    );
    if (activeWorkersCountRef.current < limit) {
      activeWorkersCountRef.current += 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      pendingQueueRef.current.push(() => {
        activeWorkersCountRef.current += 1;
        resolve();
      });
    });
  }, []);

  const releaseWorkerSlot = useCallback(() => {
    activeWorkersCountRef.current = Math.max(
      0,
      activeWorkersCountRef.current - 1
    );
    const limit = Math.max(
      1,
      Math.min(6, settingsRef.current.concurrency || 3)
    );
    while (
      activeWorkersCountRef.current < limit &&
      pendingQueueRef.current.length > 0
    ) {
      const next = pendingQueueRef.current.shift();
      next?.();
    }
  }, []);

  const updateSettings = useCallback((patch: Partial<KadaSettings>) => {
    setSettings((prev) => {
      const nextConcurrency =
        typeof patch.concurrency === "number"
          ? Math.max(1, Math.min(6, Math.round(patch.concurrency)))
          : prev.concurrency;
      const inferredTier =
        patch.imageOutputSize && !patch.resolution
          ? resolutionTierForSize(patch.imageOutputSize)
          : undefined;
      const next: KadaSettings = {
        ...prev,
        ...patch,
        ...(inferredTier ? { resolution: inferredTier } : {}),
        concurrency: nextConcurrency,
      };
      Object.assign(next, chooseImageOutput(next, modelsRef.current));
      settingsRef.current = next;
      saveKadaSettings(accountId, next);
      return next;
    });
  }, [accountId]);

  const resetSettings = useCallback(() => {
    const defaults = {
      ...DEFAULT_KADA_SETTINGS,
      imageModelId: managedModels.find(({ kind }) => kind === "image")?.modelId ?? "",
    };
    Object.assign(defaults, chooseImageOutput(defaults, managedModels));
    settingsRef.current = defaults;
    setSettings(defaults);
    saveKadaSettings(accountId, defaults);
  }, [accountId, managedModels]);

  const refreshModels = useCallback(async (isCancelled?: () => boolean) => {
    try {
      const models = await loadManagedModels();
      if (isCancelled?.()) return;
      modelsRef.current = models;
      setManagedModels(models);
      const current = settingsRef.current;
      const images = models.filter(({ kind }) => kind === "image");
      const imageModelId = images.some(({ modelId }) => modelId === current.imageModelId)
        ? current.imageModelId
        : images[0]?.modelId ?? "";
      const output = chooseImageOutput({ ...current, imageModelId }, models);
      if (current.imageModelId !== imageModelId || current.ratio !== output.ratio ||
        current.imageOutputSize !== output.imageOutputSize) {
        updateSettings({ imageModelId, ...output });
      }
    } catch {
      if (!isCancelled?.()) toast.error("无法读取已启用模型，请稍后重试");
    }
  }, [updateSettings]);

  // Hydrate settings, session, custom themes, and directory handles on mount
  useEffect(() => {
    let cancelled = false;

    Promise.all([
      Promise.resolve().then(() => loadKadaSettings(accountId)),
      loadKadaSession(accountId),
      loadCustomThemes(accountId),
      loadDirHandle(accountId, "output"),
      loadDirHandle(accountId, "watch"),
      loadKadaJobs(accountId),
    ])
      .then(async ([loadedSettings, session, themes, outHandle, inHandle, loadedJobs]) => {
        const callStates = await readGenerationCallStates(loadedJobs.jobs);
        if (cancelled) return;

        settingsRef.current = loadedSettings;
        setSettings(loadedSettings);

        if (loadedJobs.jobs.length > 0) {
          const restoredJobs = loadedJobs.jobs.map((storedJob) => {
            const retryTask = loadedJobs.retryTasks.get(storedJob.id) as GenerationBatchTask | undefined;
            const job = retryTask ? { ...storedJob, ...describeGenerationTask(retryTask) } : storedJob;
            if (job.status !== "queued" && job.status !== "processing") return job;
            const call = callStates?.[job.id];
            if (!callStates || call?.started) {
              return { ...job, status: "failed" as const, requiresConfirmation: true,
                requestId: call?.traceId || job.requestId,
                error: "任务中断，网关可能已生成并扣费。请先核对已有成片或网关记录，再决定是否重新生成。", updatedAt: Date.now() };
            }
            const storedTask = loadedJobs.retryTasks.get(job.id);
            if (storedTask) {
              pendingResumeTasksRef.current.push({
                ...(storedTask as GenerationBatchTask),
                id: job.id,
              });
              return { ...job, status: "queued" as const, error: undefined, updatedAt: Date.now() };
            }
            return {
              ...job,
              status: "failed" as const,
              error: "页面刷新导致任务中断，请重新发起",
              updatedAt: Date.now(),
            };
          });
          setJobs(restoredJobs);
          if (restoredJobs.some((job) => job.status !== "completed")) {
            setCanvasViewModeState("grid");
            setStageSourceMode("deliverables");
          }
        }
        for (const [jobId, task] of loadedJobs.retryTasks) {
          jobRetryTasksRef.current.set(jobId, task as GenerationBatchTask);
        }

        if (session) {
          const hasLegacyAdultDemo =
            session.orderName === "演示客单_影楼实测5P" ||
            session.rawPool.some((p) => LEGACY_ADULT_DEMO_NAMES.has(p.name)) ||
            LEGACY_ADULT_DEMO_NAMES.has(session.identityCard.face?.name ?? "") ||
            LEGACY_ADULT_DEMO_NAMES.has(session.identityCard.full?.name ?? "") ||
            LEGACY_ADULT_DEMO_NAMES.has(session.identityCard.side?.name ?? "");

          const removedLegacyById = new Map(
            session.rawPool
              .filter((p) => LEGACY_ADULT_DEMO_NAMES.has(p.name))
              .map((p) => [p.id, p])
          );
          const cleanedPool = session.rawPool.filter(
            (p) => !LEGACY_ADULT_DEMO_NAMES.has(p.name)
          );
          const migratedDeliverables = detachRemovedOriginRaws(
            session.deliverables,
            removedLegacyById
          ).map((card) => ({
            ...card,
            deliveryRevIndex: getDeliveryRevIndex(card),
          }));
          const nextOrderName =
            session.orderName === "演示客单_影楼实测5P" ||
            session.orderName === "演示客单_影楼实测"
              ? "演示客单_儿童影楼实测"
              : session.orderName || defaultOrderName();

          setOrderName(nextOrderName);
          rawPoolRef.current = cleanedPool;
          setRawPool(cleanedPool);
          if (cleanedPool.length > 0) {
            setSelectedRawIds([cleanedPool[0].id]);
          }
          identityCardRef.current = session.identityCard;
          setIdentityCard(session.identityCard);
          commitDeliverables(() => migratedDeliverables);
          if (migratedDeliverables.length > 0) {
            setActiveDeliverableId(migratedDeliverables[0].id);
            if (cleanedPool.length === 0 && !hasLegacyAdultDemo) {
              setStageSourceMode("deliverables");
            }
          }

          if (hasLegacyAdultDemo) {
            const hydrateEpoch = sessionEpochRef.current;
            void Promise.all([
              ...SAMPLE_STUDIO_RAW_LIST.map((asset) =>
                urlToRawPhotoItem(asset.url, asset.name)
              ),
              urlToRawPhotoItem(
                SAMPLE_STUDIO_ASSETS.identityFace.url,
                SAMPLE_STUDIO_ASSETS.identityFace.name
              ),
              urlToRawPhotoItem(
                SAMPLE_STUDIO_ASSETS.identityFull.url,
                SAMPLE_STUDIO_ASSETS.identityFull.name
              ),
              urlToRawPhotoItem(
                SAMPLE_STUDIO_ASSETS.identitySide.url,
                SAMPLE_STUDIO_ASSETS.identitySide.name
              ),
            ])
              .then((loaded) => {
                if (cancelled || sessionEpochRef.current !== hydrateEpoch) return;
                const sampleRaws = loaded.slice(0, SAMPLE_STUDIO_RAW_LIST.length);
                const [faceItem, fullItem, sideItem] = loaded.slice(
                  SAMPLE_STUDIO_RAW_LIST.length
                );

                const existingByName = new Map(
                  rawPoolRef.current.map((item) => [item.name, item])
                );
                const sampleNameSet = new Set<string>(
                  SAMPLE_STUDIO_RAW_LIST.map((a) => a.name)
                );
                const mergedSamples = sampleRaws.map(
                  (item) => existingByName.get(item.name) ?? item
                );
                const customUserPhotos = rawPoolRef.current.filter(
                  (item) =>
                    !sampleNameSet.has(item.name) &&
                    !LEGACY_ADULT_DEMO_NAMES.has(item.name)
                );
                const upgradedPool = [...mergedSamples, ...customUserPhotos];

                rawPoolRef.current = upgradedPool;
                setRawPool(upgradedPool);
                if (upgradedPool.length > 0) {
                  setSelectedRawIds([upgradedPool[0].id]);
                }

                const upgradedIdentity: IdentityCard = {
                  face:
                    identityCardRef.current.face &&
                    !LEGACY_ADULT_DEMO_NAMES.has(
                      identityCardRef.current.face.name
                    )
                      ? identityCardRef.current.face
                      : faceItem,
                  full:
                    identityCardRef.current.full &&
                    !LEGACY_ADULT_DEMO_NAMES.has(
                      identityCardRef.current.full.name
                    )
                      ? identityCardRef.current.full
                      : fullItem,
                  side:
                    identityCardRef.current.side &&
                    !LEGACY_ADULT_DEMO_NAMES.has(
                      identityCardRef.current.side.name
                    )
                      ? identityCardRef.current.side
                      : sideItem,
                };
                identityCardRef.current = upgradedIdentity;
                setIdentityCard(upgradedIdentity);
              })
              .catch(() => {
                // ignore background demo migration failure
              });
          }
        }
        setCustomThemes(themes);
        const supported = isDirectoryPickerSupported();
        setDirectoryPickerSupported(supported);
        if (!supported) {
          outputDirPermissionRef.current = "unsupported";
          setOutputDirPermission("unsupported");
        } else if (outHandle) {
          outputDirHandleRef.current = outHandle;
          setOutputDirHandle(outHandle);
          void queryDirectoryPermission(outHandle, true).then((perm) => {
            if (cancelled) return;
            outputDirPermissionRef.current = perm;
            setOutputDirPermission(perm);
          });
        } else {
          outputDirPermissionRef.current = "unmounted";
          setOutputDirPermission("unmounted");
        }
        if (inHandle) setWatchDirHandle(inHandle);
      })
      .finally(() => {
        if (!cancelled) setHydrated(true);
      });

    return () => {
      cancelled = true;
    };
  }, [accountId, commitDeliverables]);

  useEffect(() => startInferenceReportSync(accountId), [accountId]);

  useEffect(() => {
    if (!hydrated) return;
    void saveKadaJobs(accountId, jobs);
    const changed = jobs.filter((job) => {
      const signature = JSON.stringify([job.status, job.error, job.requiresConfirmation, job.batchId]);
      if (synchronizedJobsRef.current.get(job.id) === signature) return false;
      synchronizedJobsRef.current.set(job.id, signature);
      return true;
    });
    if (changed.length) void synchronizeGenerationTasks(accountId, changed);
  }, [accountId, hydrated, jobs]);

  useEffect(() => {
    if (!hydrated) return;
    let cancelled = false;
    const refresh = () => { void refreshModels(() => cancelled); };
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", refresh);
    };
  }, [hydrated, refreshModels]);

  const persistOrderSession = useCallback(() => {
    if (!hydrated) return Promise.resolve();
    const save = () => saveKadaSession(accountId, {
      orderName: orderNameRef.current,
      rawPool: rawPoolRef.current,
      identityCard: identityCardRef.current,
      deliverables: deliverablesRef.current,
      updatedAt: Date.now(),
    });
    const pending = sessionSaveChainRef.current.then(save, save);
    sessionSaveChainRef.current = pending.catch(() => undefined);
    return pending;
  }, [accountId, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    const timer = window.setTimeout(() => {
      persistOrderSession().catch((error) => {
        const now = Date.now();
        if (now - lastSessionSaveWarnAtRef.current > 45_000) {
          lastSessionSaveWarnAtRef.current = now;
          console.warn("[kada-store] saveKadaSession failed:", error);
          toast.warning("本地会话自动快照受限，建议及时导出成片");
        }
      });
    }, 800);
    return () => window.clearTimeout(timer);
  }, [hydrated, persistOrderSession, orderName, rawPool, identityCard, deliverables]);

  const cancelBatchJobs = useCallback(() => {
    for (const ctrl of batchAbortControllersRef.current) {
      ctrl.abort();
    }
    batchAbortControllersRef.current.clear();
  }, []);

  const resetOrderSession = useCallback(
    async (newOrderName?: string) => {
      cancelBatchJobs();
      sessionEpochRef.current += 1;
      identitySlotReqIdRef.current.face += 1;
      identitySlotReqIdRef.current.full += 1;
      identitySlotReqIdRef.current.side += 1;

      setOrderName(newOrderName?.trim() || defaultOrderName());
      rawPoolRef.current = [];
      setRawPool([]);
      setSelectedRawIds([]);
      setStageSourceMode("preview");
      identityCardRef.current = {};
      setIdentityCard({});
      commitDeliverables(() => []);
      setActiveDeliverableId(null);
      setSelectedDeliverableIds([]);
      setPendingColorDeliverableIds([]);
      setPendingUpscaleDeliverableIds([]);
      setPendingThemeContinue(null);
      setPendingCreativeRelay(null);
      setPendingReplicateSamples(null);
      setPendingColorReference(null);
      setPendingGridCropSource(null);
      setJobs([]);
      watchedFileKeysRef.current.clear();
      rawSourceDirsRef.current.clear();
      await clearKadaSession(accountId).catch((err) => {
        console.warn("[kada-store] clearKadaSession failed:", err);
      });
    },
    [accountId, cancelBatchJobs, commitDeliverables]
  );

  // Raw Photo Pool Actions
  const addRawPhotos = useCallback(
    async (
      filesOrItems: File[] | FileList | RawPhotoItem[],
      options?: {
        sourceDirHandle?: FileSystemDirectoryHandle;
        skipFolderHint?: boolean;
      }
    ): Promise<RawPhotoItem[]> => {
      if (
        (Array.isArray(filesOrItems) && filesOrItems.length === 0) ||
        (typeof FileList !== "undefined" &&
          filesOrItems instanceof FileList &&
          filesOrItems.length === 0)
      ) {
        return [];
      }

      const opEpoch = sessionEpochRef.current;
      let prepared: RawPhotoItem[] = [];
      if (isFileArrayOrList(filesOrItems)) {
        const files = Array.from(filesOrItems).filter(
          (f) =>
            f.type.startsWith("image/") || /\.(jpe?g|png|webp)$/i.test(f.name)
        );
        const results = await Promise.all(
          files.map((file) => fileToRawPhotoItem(file).catch(() => null))
        );
        prepared = results.filter((x): x is RawPhotoItem => x !== null);
      } else {
        prepared = filesOrItems;
      }

      if (sessionEpochRef.current !== opEpoch) {
        return [];
      }

      if (prepared.length > 0) {
        if (options?.sourceDirHandle) {
          for (const item of prepared) {
            rawSourceDirsRef.current.set(item.id, options.sourceDirHandle);
          }
        }
        setRawPool((prev) => {
          const next = [...prev, ...prepared];
          rawPoolRef.current = next;
          return next;
        });
        setSelectedRawIds([prepared[0].id]);
        setStageSourceMode("preview");
      }
      return prepared;
    },
    []
  );

  const removeRawPhotos = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    const removed = new Set(ids);
    for (const id of removed) {
      rawSourceDirsRef.current.delete(id);
    }
    const next = rawPoolRef.current.filter((item) => !removed.has(item.id));
    rawPoolRef.current = next;
    setRawPool(next);
    setSelectedRawIds((prev) => {
      const remaining = prev.filter((id) => !removed.has(id));
      if (remaining.length > 0) return remaining;
      return next[0] ? [next[0].id] : [];
    });
    void persistOrderSession();
  }, [persistOrderSession]);

  const removeRawPhoto = useCallback(
    (id: string) => removeRawPhotos([id]),
    [removeRawPhotos]
  );

  const clearRawPhotos = useCallback(() => {
    rawPoolRef.current = [];
    rawSourceDirsRef.current.clear();
    setRawPool([]);
    setSelectedRawIds([]);
    void persistOrderSession();
  }, [persistOrderSession]);

  const selectSingleRawPhoto = useCallback((id: string) => {
    setSelectedRawIds([id]);
    setStageSourceMode("preview");
  }, []);

  const toggleSelectRawPhoto = useCallback((id: string, additive = true) => {
    setSelectedRawIds((prev) => {
      if (!additive) {
        return [id];
      }
      if (prev.includes(id)) {
        if (prev.length <= 1 && rawPoolRef.current.length > 0) {
          return prev;
        }
        return prev.filter((x) => x !== id);
      }
      return [...prev, id];
    });
    setStageSourceMode("preview");
  }, []);

  const pinThemeToPhotos = useCallback(
    (photoIds: string[], assignment: PinnedThemeAssignment) => {
      if (photoIds.length === 0) return;
      const targetSet = new Set(photoIds);
      setRawPool((prev) => {
        const next = prev.map((photo) =>
          targetSet.has(photo.id)
            ? { ...photo, pinnedAssignment: { ...assignment } }
            : photo
        );
        rawPoolRef.current = next;
        return next;
      });
    },
    []
  );

  const unpinPhotos = useCallback((photoIds?: string[]) => {
    const targetSet =
      photoIds && photoIds.length > 0 ? new Set(photoIds) : null;
    setRawPool((prev) => {
      const next = prev.map((photo) => {
        if (!photo.pinnedAssignment) return photo;
        if (targetSet && !targetSet.has(photo.id)) return photo;
        const copy = { ...photo };
        delete copy.pinnedAssignment;
        return copy;
      });
      rawPoolRef.current = next;
      return next;
    });
  }, []);

  const assignRawToIdentity = useCallback(
    (rawId: string, slot: IdentitySlotKey) => {
      const found = rawPoolRef.current.find((p) => p.id === rawId);
      if (!found) return;
      identitySlotReqIdRef.current[slot] += 1;
      setIdentityCard((prev) => {
        const next = {
          ...prev,
          [slot]: { ...found },
        };
        identityCardRef.current = next;
        return next;
      });
    },
    []
  );

  const setIdentitySlot = useCallback(
    async (slot: IdentitySlotKey, item: RawPhotoItem | File | null) => {
      const reqId = ++identitySlotReqIdRef.current[slot];
      const slotEpoch = sessionEpochRef.current;

      if (!item) {
        setIdentityCard((prev) => {
          const next = { ...prev };
          delete next[slot];
          identityCardRef.current = next;
          return next;
        });
        return;
      }

      const resolved =
        typeof File !== "undefined" && item instanceof File
          ? await fileToRawPhotoItem(item)
          : item;

      if (
        identitySlotReqIdRef.current[slot] !== reqId ||
        sessionEpochRef.current !== slotEpoch
      ) {
        return;
      }

      setIdentityCard((prev) => {
        const next = {
          ...prev,
          [slot]: resolved,
        };
        identityCardRef.current = next;
        return next;
      });
    },
    []
  );

  const resolveSaveDirHandle = useCallback(
    (originRawId?: string): FileSystemDirectoryHandle | null => {
      if (originRawId) {
        const originHandle = rawSourceDirsRef.current.get(originRawId);
        if (originHandle) return originHandle;
      }
      return outputDirHandleRef.current;
    },
    []
  );

  const summarizeSavedFolders = useCallback(
    (relativePaths: string[], fallback: string): string => {
      const folders = Array.from(
        new Set(
          relativePaths
            .map((p) => p.split("/").slice(0, -1).join("/"))
            .filter(Boolean)
        )
      );
      if (folders.length === 0) return fallback;
      if (folders.length === 1) return `「${folders[0]}」`;
      if (folders.length === 2) return `「${folders[0]}」与「${folders[1]}」`;
      return `各自原图文件夹（共 ${folders.length} 处）`;
    },
    []
  );

  // Auto-write helper when origin folder or outputDirHandle is mounted
  const maybeAutoSaveToDisk = useCallback(
    async (params: {
      dataUrl: string;
      baseTitle: string;
      workspace: WorkspaceId;
      originRawId?: string;
      stageLabel?: string;
      revNumber?: number;
      notifyOnPermissionFailure?: boolean;
    }): Promise<SaveToDirectoryResult | null> => {
      const dirHandle = resolveSaveDirHandle(params.originRawId);
      const currentSettings = settingsRef.current;
      if (!dirHandle || !currentSettings.autoSaveToDisk || !params.dataUrl) {
        return null;
      }

      const subdirs = resolveAutoSaveSubdirs(
        currentSettings.autoSaveSubfolderMode,
        orderNameRef.current,
        params.workspace
      );
      const revTag =
        typeof params.revNumber === "number" && params.revNumber >= 1
          ? `_v${params.revNumber}`
          : "";
      const rawStage = (params.stageLabel || "").trim();
      const shortStage = rawStage.includes("·")
        ? rawStage.split("·")[0]?.trim() || rawStage
        : rawStage;
      const stageTag =
        shortStage && !params.baseTitle.includes(shortStage)
          ? `_${shortStage}`
          : "";
      const filename = `${params.baseTitle}${revTag}${stageTag}`;

      const res = await saveDataUrlToDirectory(
        dirHandle,
        params.dataUrl,
        filename,
        currentSettings.outputFormat,
        {
          subdirs,
          avoidOverwrite: true,
          requestPermissionIfNeeded: false,
        }
      );

      if (res.ok) {
        const relativeDir =
          subdirs.length > 0 ? `${dirHandle.name}/${subdirs.join("/")}` : dirHandle.name;
        setLastAutoSaveInfo((prev) => ({
          savedCount: (prev?.savedCount ?? 0) + 1,
          failedCount: prev?.failedCount ?? 0,
          lastRelativeDir: relativeDir,
          lastFilename: res.savedFilename || filename,
          updatedAt: Date.now(),
        }));
        if (dirHandle === outputDirHandleRef.current && outputDirPermissionRef.current !== "granted") {
          outputDirPermissionRef.current = "granted";
          setOutputDirPermission("granted");
        }
      } else if (res.reason === "permission") {
        if (dirHandle === outputDirHandleRef.current) {
          outputDirPermissionRef.current = "prompt";
          setOutputDirPermission("prompt");
        }
        if (params.notifyOnPermissionFailure) {
          const now = Date.now();
          if (now - lastAutoSavePermWarnAtRef.current > 15_000) {
            lastAutoSavePermWarnAtRef.current = now;
            toast.warning(
              `文件夹「${dirHandle.name}」写入授权已过期，点击底栏「待授权」即可恢复自动保存`
            );
          }
        }
      } else {
        setLastAutoSaveInfo((prev) => ({
          savedCount: prev?.savedCount ?? 0,
          failedCount: (prev?.failedCount ?? 0) + 1,
          lastRelativeDir: prev?.lastRelativeDir ?? dirHandle.name,
          lastFilename: prev?.lastFilename ?? filename,
          updatedAt: Date.now(),
        }));
      }

      return res;
    },
    [resolveSaveDirHandle]
  );

  const resolveOriginFaceUrl = useCallback(
    (cardOrId: DeliverableCard | string | null | undefined): string | undefined => {
      if (!cardOrId) return undefined;
      const card =
        typeof cardOrId === "string"
          ? deliverablesRef.current.find((d) => d.id === cardOrId)
          : cardOrId;
      if (!card) return undefined;
      if (card.originFaceUrl) return card.originFaceUrl;
      if (card.originRawId) {
        const raw = rawPoolRef.current.find((r) => r.id === card.originRawId);
        if (raw?.dataUrl) return raw.dataUrl;
      }
      if (card.sourceWorkspace === "replicate") {
        return identityCardRef.current.face?.dataUrl;
      }
      return undefined;
    },
    []
  );

  // Deliverables & Non-Destructive Revision Stack Actions
  const buildDeliverableCard = useCallback(
    (input: CreateDeliverableInput | DeliverableCard): DeliverableCard => {
      if (isDeliverableCardEntity(input)) {
        return {
          ...input,
          deliveryRevIndex: getDeliveryRevIndex(input),
        };
      }

      const now = Date.now();
      const inferredOriginFace =
        input.originFaceUrl ||
        (input.originRawId
          ? rawPoolRef.current.find((r) => r.id === input.originRawId)?.dataUrl
          : input.sourceWorkspace === "replicate"
            ? identityCardRef.current.face?.dataUrl
            : undefined);

      const candidateInputUrl =
        input.inputDataUrl ?? input.compareBaseUrl ?? inferredOriginFace;
      const resolvedInputDataUrl =
        input.recipe?.mode === "external-import" &&
        candidateInputUrl === input.dataUrl
          ? undefined
          : candidateInputUrl;

      const initialRev: DeliverableRevision = {
        revId: createKadaId("rev"),
        stage: input.stage || "e1-gen",
        dataUrl: input.dataUrl,
        width: input.width,
        height: input.height,
        label: input.label || "AI 初片",
        recipe: input.recipe,
        createdAt: now,
        inputDataUrl: resolvedInputDataUrl,
        parentRevId: input.parentRevId,
      };

      return {
        id: input.id || createKadaId("deliv"),
        title: input.title,
        sourceName: input.sourceName,
        originRawId: input.originRawId,
        originFaceUrl: inferredOriginFace,
        compareBaseUrl: input.compareBaseUrl || inferredOriginFace,
        sourceWorkspace: input.sourceWorkspace,
        starred: Boolean(input.starred),
        activeRevIndex: 0,
        deliveryRevIndex: 0,
        revisions: [initialRev],
        createdAt: now,
      };
    },
    []
  );

  const commitNewDeliverable = useCallback(
    (
      input: CreateDeliverableInput | DeliverableCard,
      options?: {
        skipAutoSave?: boolean;
        onAutoSave?: (promise: Promise<SaveToDirectoryResult | null>) => void;
      }
    ): DeliverableCard => {
      const card = buildDeliverableCard(input);

      commitDeliverables((prev) => [card, ...prev]);
      setActiveDeliverableId(card.id);

      const latestRev = getActiveRevision(card);
      const isExternalImport = latestRev?.recipe?.mode === "external-import";
      if (!options?.skipAutoSave && !isExternalImport && latestRev?.dataUrl) {
        const savePromise = maybeAutoSaveToDisk({
          dataUrl: latestRev.dataUrl,
          baseTitle: card.title,
          workspace: latestRev.recipe?.workspace || card.sourceWorkspace,
          originRawId: card.originRawId,
          stageLabel: latestRev.label,
          revNumber: getActiveRevIndex(card) + 1,
          notifyOnPermissionFailure: !options?.onAutoSave,
        });
        if (options?.onAutoSave) {
          options.onAutoSave(savePromise);
        } else {
          void savePromise;
        }
      }

      return card;
    },
    [buildDeliverableCard, commitDeliverables, maybeAutoSaveToDisk]
  );

  const addDeliverable = useCallback(
    (input: CreateDeliverableInput | DeliverableCard): DeliverableCard =>
      commitNewDeliverable(input),
    [commitNewDeliverable]
  );

  const addDeliverablesBatch = useCallback(
    (
      inputs: Array<CreateDeliverableInput | DeliverableCard>,
      options?: { focusStage?: boolean }
    ): DeliverableCard[] => {
      if (inputs.length === 0) return [];
      const created = inputs.map((item) => buildDeliverableCard(item));

      commitDeliverables((prev) => [...created, ...prev]);

      const savePromises: Array<Promise<SaveToDirectoryResult | null>> = [];
      for (const card of created) {
        const latestRev = getActiveRevision(card);
        if (latestRev?.dataUrl && latestRev.recipe?.mode !== "external-import") {
          savePromises.push(
            maybeAutoSaveToDisk({
              dataUrl: latestRev.dataUrl,
              baseTitle: card.title,
              workspace: latestRev.recipe?.workspace || card.sourceWorkspace,
              originRawId: card.originRawId,
              stageLabel: latestRev.label,
              revNumber: getActiveRevIndex(card) + 1,
              notifyOnPermissionFailure: false,
            })
          );
        }
      }
      if (
        savePromises.length > 0 &&
        (outputDirHandleRef.current || rawSourceDirsRef.current.size > 0) &&
        settingsRef.current.autoSaveToDisk
      ) {
        void Promise.all(savePromises).then((results) => {
          const okResults = results.filter((r): r is SaveToDirectoryResult & { ok: true } => Boolean(r?.ok));
          const permFailed = results.some((r) => r && !r.ok && r.reason === "permission");
          if (okResults.length > 0) {
            const folderText = summarizeSavedFolders(
              okResults.map((r) => r.relativePath || ""),
              `「${outputDirHandleRef.current?.name || "输出目录"}」`
            );
            toast.success(`已自动保存 ${okResults.length} 张至${folderText}`);
          } else if (permFailed) {
            toast.warning("文件夹写入未授权，点击底栏「待授权」即可恢复自动保存");
          }
        });
      }

      if (options?.focusStage !== false) {
        setActiveDeliverableId(created[0].id);
        setCanvasViewModeState(created.length > 1 ? "grid" : "loupe");
        setStageSourceMode("deliverables");
      }

      return created;
    },
    [buildDeliverableCard, commitDeliverables, maybeAutoSaveToDisk, summarizeSavedFolders]
  );

  const appendRevisionAndGetCard = useCallback(
    (
      deliverableId: string,
      revisionInput: AppendRevisionInput,
      options?: {
        onAutoSave?: (promise: Promise<SaveToDirectoryResult | null>) => void;
      }
    ): DeliverableCard | null => {
      const existing = deliverablesRef.current.find(
        (c) => c.id === deliverableId
      );
      if (!existing) return null;

      const sourceRev = getActiveRevision(existing);
      const nextRev: DeliverableRevision = {
        revId: revisionInput.revId || createKadaId("rev"),
        stage: revisionInput.stage,
        dataUrl: revisionInput.dataUrl,
        width: revisionInput.width,
        height: revisionInput.height,
        label: revisionInput.label,
        recipe: revisionInput.recipe,
        createdAt: revisionInput.createdAt || Date.now(),
        inputDataUrl: revisionInput.inputDataUrl ?? sourceRev?.dataUrl,
        parentRevId: revisionInput.parentRevId ?? sourceRev?.revId,
      };

      const updatedRevs = [...existing.revisions, nextRev];
      const latestIdx = updatedRevs.length - 1;
      const updatedCard: DeliverableCard = {
        ...existing,
        revisions: updatedRevs,
        activeRevIndex: latestIdx,
        deliveryRevIndex: latestIdx,
      };

      commitDeliverables((prev) =>
        prev.map((card) => (card.id === deliverableId ? updatedCard : card))
      );
      setActiveDeliverableId(deliverableId);

      if (nextRev.dataUrl) {
        const savePromise = maybeAutoSaveToDisk({
          dataUrl: nextRev.dataUrl,
          baseTitle: updatedCard.title || "KADA_精修",
          workspace: nextRev.recipe?.workspace || updatedCard.sourceWorkspace,
          originRawId: updatedCard.originRawId,
          stageLabel: nextRev.label,
          revNumber: latestIdx + 1,
          notifyOnPermissionFailure: !options?.onAutoSave,
        });
        if (options?.onAutoSave) {
          options.onAutoSave(savePromise);
        } else {
          void savePromise;
        }
      }

      return updatedCard;
    },
    [commitDeliverables, maybeAutoSaveToDisk]
  );

  const appendDeliverableRevision = useCallback(
    (
      deliverableId: string,
      revisionInput: AppendRevisionInput
    ): DeliverableRevision | null => {
      const updatedCard = appendRevisionAndGetCard(deliverableId, revisionInput);
      if (!updatedCard) return null;
      return (
        updatedCard.revisions[updatedCard.revisions.length - 1] ?? null
      );
    },
    [appendRevisionAndGetCard]
  );

  const replaceDeliverableRevision = useCallback(
    (
      deliverableId: string,
      revIndex: number,
      revisionInput: AppendRevisionInput
    ): DeliverableRevision | null => {
      const existing = deliverablesRef.current.find(
        (c) => c.id === deliverableId
      );
      if (!existing || existing.revisions.length === 0) return null;

      const clampedIdx = Math.max(
        0,
        Math.min(existing.revisions.length - 1, revIndex)
      );
      const targetRev = existing.revisions[clampedIdx];
      if (!targetRev) return null;

      const replacedRev: DeliverableRevision = {
        revId: targetRev.revId,
        stage: revisionInput.stage,
        dataUrl: revisionInput.dataUrl,
        width: revisionInput.width,
        height: revisionInput.height,
        label: revisionInput.label,
        recipe: revisionInput.recipe,
        createdAt: revisionInput.createdAt || Date.now(),
        inputDataUrl: revisionInput.inputDataUrl ?? targetRev.inputDataUrl,
        parentRevId: revisionInput.parentRevId ?? targetRev.parentRevId,
      };

      const updatedRevs = existing.revisions.map((rev, idx) =>
        idx === clampedIdx ? replacedRev : rev
      );
      const updatedCard: DeliverableCard = {
        ...existing,
        revisions: updatedRevs,
        activeRevIndex: clampedIdx,
        deliveryRevIndex: clampedIdx,
      };

      commitDeliverables((prev) =>
        prev.map((card) => (card.id === deliverableId ? updatedCard : card))
      );
      setActiveDeliverableId(deliverableId);

      if (replacedRev.dataUrl) {
        void maybeAutoSaveToDisk({
          dataUrl: replacedRev.dataUrl,
          baseTitle: updatedCard.title || "KADA_精修",
          workspace: replacedRev.recipe?.workspace || updatedCard.sourceWorkspace,
          originRawId: updatedCard.originRawId,
          stageLabel: replacedRev.label,
          revNumber: clampedIdx + 1,
          notifyOnPermissionFailure: true,
        });
      }

      return replacedRev;
    },
    [commitDeliverables, maybeAutoSaveToDisk]
  );

  const setActiveRevision = useCallback(
    (deliverableId: string, revIndex: number) => {
      commitDeliverables((prev) =>
        prev.map((card) => {
          if (card.id !== deliverableId) return card;
          const clamped = Math.max(
            0,
            Math.min(card.revisions.length - 1, revIndex)
          );
          return { ...card, activeRevIndex: clamped };
        })
      );
    },
    [commitDeliverables]
  );

  const setDeliveryRevision = useCallback(
    (deliverableId: string, revIndex: number) => {
      commitDeliverables((prev) =>
        prev.map((card) => {
          if (card.id !== deliverableId) return card;
          const clamped = Math.max(
            0,
            Math.min(card.revisions.length - 1, revIndex)
          );
          return { ...card, deliveryRevIndex: clamped };
        })
      );
    },
    [commitDeliverables]
  );

  const deleteDeliverableRevision = useCallback(
    (deliverableId: string, revIndex: number): boolean => {
      const existing = deliverablesRef.current.find(
        (c) => c.id === deliverableId
      );
      if (!existing || existing.revisions.length < 2) return false;
      if (revIndex < 0 || revIndex >= existing.revisions.length) return false;

      const removedRev = existing.revisions[revIndex];
      const nextRevs = existing.revisions
        .filter((_, idx) => idx !== revIndex)
        .map((rev) =>
          rev.parentRevId === removedRev.revId
            ? { ...rev, parentRevId: removedRev.parentRevId }
            : rev
        );

      const recomputeIdx = (oldIdx: number) => {
        const nextRaw =
          oldIdx > revIndex
            ? oldIdx - 1
            : oldIdx === revIndex
              ? Math.min(revIndex, nextRevs.length - 1)
              : oldIdx;
        return Math.max(0, Math.min(nextRevs.length - 1, nextRaw));
      };

      const nextActiveIdx = recomputeIdx(getActiveRevIndex(existing));
      const nextDeliveryIdx = recomputeIdx(getDeliveryRevIndex(existing));

      commitDeliverables((prev) =>
        prev.map((card) =>
          card.id === deliverableId
            ? {
                ...card,
                revisions: nextRevs,
                activeRevIndex: nextActiveIdx,
                deliveryRevIndex: nextDeliveryIdx,
              }
            : card
        )
      );
      return true;
    },
    [commitDeliverables]
  );

  const branchDeliverableFromRevision = useCallback(
    (deliverableId: string, revIndex?: number): DeliverableCard | null => {
      const card = deliverablesRef.current.find((c) => c.id === deliverableId);
      if (!card || card.revisions.length === 0) return null;

      const targetIdx =
        revIndex !== undefined
          ? Math.max(0, Math.min(card.revisions.length - 1, revIndex))
          : getActiveRevIndex(card);
      const rev = card.revisions[targetIdx];
      if (!rev) return null;

      const now = Date.now();
      const inferredFace = card.originFaceUrl ?? resolveOriginFaceUrl(card);
      const newCard: DeliverableCard = {
        id: createKadaId("deliv"),
        title: `${card.title}_v${targetIdx + 1}副本`,
        sourceName: card.sourceName,
        originRawId: card.originRawId,
        originFaceUrl: inferredFace,
        compareBaseUrl: card.compareBaseUrl ?? inferredFace,
        sourceWorkspace: card.sourceWorkspace,
        starred: false,
        activeRevIndex: 0,
        deliveryRevIndex: 0,
        revisions: [
          {
            ...rev,
            revId: createKadaId("rev"),
            parentRevId: undefined,
            inputDataUrl:
              rev.inputDataUrl ?? card.compareBaseUrl ?? inferredFace,
            createdAt: now,
          },
        ],
        createdAt: now,
      };

      commitDeliverables((prev) => [newCard, ...prev]);
      setActiveDeliverableId(newCard.id);
      setStageSourceMode("deliverables");
      return newCard;
    },
    [commitDeliverables, resolveOriginFaceUrl]
  );

  const toggleStarDeliverable = useCallback(
    (id: string) => {
      commitDeliverables((prev) =>
        prev.map((card) =>
          card.id === id ? { ...card, starred: !card.starred } : card
        )
      );
    },
    [commitDeliverables]
  );

  const toggleSelectDeliverable = useCallback((id: string) => {
    setSelectedDeliverableIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }, []);

  const removeDeliverables = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      const removed = new Set(ids);
      const next = commitDeliverables((prev) =>
        prev.filter((card) => !removed.has(card.id))
      );
      setActiveDeliverableId((curr) =>
        curr && removed.has(curr) ? (next[0]?.id ?? null) : curr
      );
      setSelectedDeliverableIds((prev) =>
        prev.filter((id) => !removed.has(id))
      );
      if (next.length === 0) {
        setStageSourceMode("preview");
      }
      void persistOrderSession();
    },
    [commitDeliverables, persistOrderSession]
  );

  const removeDeliverable = useCallback(
    (id: string) => removeDeliverables([id]),
    [removeDeliverables]
  );

  const clearDeliverables = useCallback(() => {
    commitDeliverables(() => []);
    setActiveDeliverableId(null);
    setSelectedDeliverableIds([]);
    setStageSourceMode("preview");
    void persistOrderSession();
  }, [commitDeliverables, persistOrderSession]);

  const importExternalToDeliverables = useCallback(
    async (files: File[] | FileList): Promise<DeliverableCard[]> => {
      const imageFiles = Array.from(files).filter(
        (f) =>
          f.type.startsWith("image/") || /\.(jpe?g|png|webp)$/i.test(f.name)
      );
      if (imageFiles.length === 0) return [];

      const opEpoch = sessionEpochRef.current;
      const created: DeliverableCard[] = [];
      for (const file of imageFiles) {
        const rawItem = await fileToRawPhotoItem(file);
        const now = Date.now();
        const card: DeliverableCard = {
          id: createKadaId("deliv"),
          title: file.name.replace(/\.[a-zA-Z0-9]+$/, ""),
          sourceName: file.name,
          compareBaseUrl: rawItem.dataUrl,
          sourceWorkspace: activeWorkspace,
          starred: false,
          activeRevIndex: 0,
          deliveryRevIndex: 0,
          revisions: [
            {
              revId: createKadaId("rev"),
              stage: "e1-gen",
              dataUrl: rawItem.dataUrl,
              width: rawItem.width,
              height: rawItem.height,
              label: "外部导入底图",
              recipe: {
                workspace: activeWorkspace,
                mode: "external-import",
              },
              createdAt: now,
            },
          ],
          createdAt: now,
        };
        created.push(card);
      }

      if (sessionEpochRef.current !== opEpoch) return [];

      if (created.length > 0) {
        commitDeliverables((prev) => [...created, ...prev]);
        setActiveDeliverableId(created[0].id);
        setCanvasViewModeState("loupe");
        setStageSourceMode("deliverables");
      }
      return created;
    },
    [activeWorkspace, commitDeliverables]
  );

  // Cross-workspace relay actions
  const sendToLosslessColor = useCallback(
    (deliverableIds: string[]) => {
      setPendingColorDeliverableIds(deliverableIds);
      setActiveWorkspace("color");
    },
    [setActiveWorkspace]
  );

  const clearPendingColorDeliverables = useCallback(() => {
    setPendingColorDeliverableIds([]);
  }, []);

  const sendToUpscale = useCallback(
    (deliverableIds: string[]) => {
      setPendingUpscaleDeliverableIds(deliverableIds);
      setActiveWorkspace("upscale-crop");
    },
    [setActiveWorkspace]
  );

  const clearPendingUpscaleDeliverables = useCallback(() => {
    setPendingUpscaleDeliverableIds([]);
  }, []);

  const continueInThemeFromDeliverables = useCallback(
    (
      deliverableIds: string[],
      intentMode?: ThemeIntentMode,
      pairMode: DeliverablePairSourceMode = "continue",
      sourceRevIndex?: number
    ) => {
      if (deliverableIds.length === 0) return;
      setPendingThemeContinue({
        nonce: createKadaId("tcont"),
        deliverableIds,
        intentMode,
        pairMode,
        sourceRevIndex,
      });
      if (deliverableIds.length === 1) {
        setActiveDeliverableId(deliverableIds[0]);
      } else {
        setSelectedDeliverableIds(deliverableIds);
      }
      setActiveWorkspace("theme");
      setStageSourceMode("deliverables");
    },
    [setActiveWorkspace]
  );

  const clearPendingThemeContinue = useCallback(() => {
    setPendingThemeContinue(null);
  }, []);

  const sendToCreativeLab = useCallback(
    (input: SendToCreativeLabInput) => {
      setPendingCreativeRelay({
        ...input,
        nonce: createKadaId("crelay"),
      });
      setActiveWorkspace("creative");
    },
    [setActiveWorkspace]
  );

  const clearPendingCreativeRelay = useCallback(() => {
    setPendingCreativeRelay(null);
  }, []);

  const sendToReplicateSample = useCallback(
    (source: string[] | ReplicateSampleRelayItem[]) => {
      if (source.length === 0) return;
      const items: ReplicateSampleRelayItem[] = [];
      if (typeof source[0] === "string") {
        const ids = source as string[];
        const byId = new Map(deliverablesRef.current.map((d) => [d.id, d]));
        for (const id of ids) {
          const card = byId.get(id);
          if (!card) continue;
          const rev = getDeliveryRevision(card);
          if (!rev?.dataUrl) continue;
          items.push({
            name: card.title,
            dataUrl: rev.dataUrl,
            width: rev.width,
            height: rev.height,
            originDeliverableId: card.id,
          });
        }
      } else {
        items.push(...(source as ReplicateSampleRelayItem[]));
      }
      if (items.length === 0) return;
      setPendingReplicateSamples({
        nonce: createKadaId("rrelay"),
        items,
      });
      setActiveWorkspace("replicate");
    },
    [setActiveWorkspace]
  );

  const clearPendingReplicateSamples = useCallback(() => {
    setPendingReplicateSamples(null);
  }, []);

  const setLosslessColorReference = useCallback(
    (
      input: { name: string; dataUrl: string },
      options?: { switchWorkspace?: boolean }
    ) => {
      setPendingColorReference({
        nonce: createKadaId("crefr"),
        name: input.name,
        dataUrl: input.dataUrl,
      });
      if (options?.switchWorkspace !== false) {
        setActiveWorkspace("color");
      }
    },
    [setActiveWorkspace]
  );

  const clearPendingColorReference = useCallback(() => {
    setPendingColorReference(null);
  }, []);

  const sendToGridCrop = useCallback(
    (
      source:
        | string
        | {
            name: string;
            dataUrl: string;
            originDeliverableId?: string;
            originRawId?: string;
            originFaceUrl?: string;
          }
    ) => {
      let payload: GridCropRelayPayload | null = null;
      if (typeof source === "string") {
        const card = deliverablesRef.current.find((d) => d.id === source);
        const rev = getActiveRevision(card) ?? getDeliveryRevision(card);
        if (card && rev?.dataUrl) {
          payload = {
            nonce: createKadaId("gcrop"),
            name: card.title,
            dataUrl: rev.dataUrl,
            originDeliverableId: card.id,
            originRawId: card.originRawId,
            originFaceUrl: resolveOriginFaceUrl(card),
          };
        }
      } else {
        payload = {
          nonce: createKadaId("gcrop"),
          name: source.name,
          dataUrl: source.dataUrl,
          originDeliverableId: source.originDeliverableId,
          originRawId: source.originRawId,
          originFaceUrl: source.originFaceUrl,
        };
      }
      if (!payload) return;
      setPendingGridCropSource(payload);
      setActiveWorkspace("upscale-crop");
    },
    [resolveOriginFaceUrl, setActiveWorkspace]
  );

  const clearPendingGridCropSource = useCallback(() => {
    setPendingGridCropSource(null);
  }, []);

  // Custom Commercial Themes CRUD + .kada-theme.json import/export
  const addCustomTheme = useCallback(
    (input: CreateCustomThemeInput): CustomCommercialTheme => {
      const theme: CustomCommercialTheme = {
        ...input,
        id: input.id || createKadaId("custom-theme"),
        category: input.category || "门店自建",
        createdAt: input.createdAt || Date.now(),
      };
      setCustomThemes((prev) => [
        theme,
        ...prev.filter((t) => t.id !== theme.id),
      ]);
      putCustomTheme(accountId, theme).catch((err) => {
        console.error("[kada-store] putCustomTheme failed:", err);
        toast.error(
          err instanceof Error
            ? `门店主题持久化失败：${err.message}`
            : "门店主题持久化失败（浏览器存储空间可能不足）"
        );
      });
      return theme;
    },
    [accountId]
  );

  const removeCustomTheme = useCallback((id: string) => {
    setCustomThemes((prev) => prev.filter((t) => t.id !== id));
    removeCustomThemeFromIdb(accountId, id).catch((err) => {
      console.error("[kada-store] removeCustomThemeFromIdb failed:", err);
      toast.error(
        err instanceof Error ? err.message : "删除门店主题持久化记录失败"
      );
    });
  }, [accountId]);

  const exportCustomThemes = useCallback(
    (themeIds?: string[]) => {
      const targetSet =
        themeIds && themeIds.length > 0 ? new Set(themeIds) : null;
      const list = targetSet
        ? customThemes.filter((t) => targetSet.has(t.id))
        : customThemes;
      if (list.length === 0) return;
      exportCustomThemesToFile(list);
    },
    [customThemes]
  );

  const importCustomThemes = useCallback(
    async (fileOrJson: File | string): Promise<CustomCommercialTheme[]> => {
      const jsonText =
        typeof fileOrJson === "string" ? fileOrJson : await fileOrJson.text();
      const imported = parseCustomThemesJson(jsonText);
      if (imported.length === 0) return [];

      await putManyCustomThemes(accountId, imported);

      setCustomThemes((prev) => {
        const byId = new Map<string, CustomCommercialTheme>();
        for (const t of imported) byId.set(t.id, t);
        for (const t of prev) {
          if (!byId.has(t.id)) byId.set(t.id, t);
        }
        return Array.from(byId.values()).sort(
          (a, b) => b.createdAt - a.createdAt
        );
      });
      return imported;
    },
    [accountId]
  );

  // Directory Handles & Hot-Folder Watcher
  const mountActiveOutputHandle = useCallback(
    async (
      handle: FileSystemDirectoryHandle,
      options?: { clearOriginOverrides?: boolean }
    ) => {
      if (options?.clearOriginOverrides) {
        rawSourceDirsRef.current.clear();
      }
      outputDirHandleRef.current = handle;
      setOutputDirHandle(handle);
      outputDirPermissionRef.current = "granted";
      setOutputDirPermission("granted");
      await saveDirHandle(accountId, "output", handle).catch((err) => {
        console.warn("[kada-store] saveDirHandle(output) failed:", err);
        toast.warning("文件夹已在当前会话挂载（浏览器限制了句柄持久化）");
      });
      updateSettings({ autoSaveToDisk: true });
    },
    [accountId, updateSettings]
  );

  const selectOutputDirectory = useCallback(async () => {
    const handle = await pickDirectoryHandle("readwrite", "kada-output-dir");
    if (!handle) return null;
    await mountActiveOutputHandle(handle, { clearOriginOverrides: true });
    return handle;
  }, [mountActiveOutputHandle]);

  const importPhotosFromFolder = useCallback(
    async (options?: {
      addToRawPool?: boolean;
    }): Promise<{
      handle: FileSystemDirectoryHandle;
      items: RawPhotoItem[];
      saveFolderLabel: string;
    } | null> => {
      const opEpoch = sessionEpochRef.current;
      const handle = await pickDirectoryHandle("readwrite", "kada-source-dir");
      if (!handle || sessionEpochRef.current !== opEpoch) return null;

      await mountActiveOutputHandle(handle);
      const files = await listImageFilesInDirectory(handle);
      if (sessionEpochRef.current !== opEpoch) return null;

      const saveFolderLabel = formatAutoSaveFolderPath(
        handle.name,
        settingsRef.current.autoSaveSubfolderMode,
        orderNameRef.current,
        activeWorkspace
      );

      let items: RawPhotoItem[] = [];
      if (files.length > 0) {
        const prepared = (
          await Promise.all(
            files.map((file) => fileToRawPhotoItem(file).catch(() => null))
          )
        ).filter((x): x is RawPhotoItem => x !== null);
        if (sessionEpochRef.current !== opEpoch) return null;
        for (const item of prepared) {
          rawSourceDirsRef.current.set(item.id, handle);
        }
        items = prepared;
        if (options?.addToRawPool !== false && prepared.length > 0) {
          await addRawPhotos(prepared, {
            sourceDirHandle: handle,
            skipFolderHint: true,
          });
        }
      }

      if (items.length > 0) {
        toast.success(
          `已导入 ${items.length} 张原图，成片将自动存入「${saveFolderLabel}」`
        );
      } else {
        toast.info(
          `已关联「${handle.name}」（未发现 JPG/PNG/WebP），成片将自动存入「${saveFolderLabel}」`
        );
      }

      return { handle, items, saveFolderLabel };
    },
    [activeWorkspace, addRawPhotos, mountActiveOutputHandle]
  );

  const requestOutputDirectoryPermission = useCallback(async (): Promise<boolean> => {
    const handle = outputDirHandleRef.current;
    if (!handle) return false;
    const granted = await verifyDirectoryPermission(handle, true);
    const nextState: OutputDirPermissionState = granted ? "granted" : "prompt";
    outputDirPermissionRef.current = nextState;
    setOutputDirPermission(nextState);
    return granted;
  }, []);

  const clearOutputDirectory = useCallback(async () => {
    outputDirHandleRef.current = null;
    rawSourceDirsRef.current.clear();
    setOutputDirHandle(null);
    const nextState: OutputDirPermissionState = isDirectoryPickerSupported()
      ? "unmounted"
      : "unsupported";
    outputDirPermissionRef.current = nextState;
    setOutputDirPermission(nextState);
    setLastAutoSaveInfo(null);
    await clearDirHandle(accountId, "output").catch(() => {});
  }, [accountId]);

  const saveDeliverableCardsToDirectory = useCallback(
    async (
      cards: DeliverableCard[],
      explicitRevByCardId?: Record<string, number>
    ): Promise<{ saved: number; total: number; folderLabel: string }> => {
      if (cards.length === 0) {
        return { saved: 0, total: 0, folderLabel: "" };
      }

      const hasAnyMountedDir =
        Boolean(outputDirHandleRef.current) ||
        cards.some((card) => Boolean(resolveSaveDirHandle(card.originRawId)));
      let fallbackDirHandle = outputDirHandleRef.current;
      if (!hasAnyMountedDir) {
        if (!isDirectoryPickerSupported()) {
          toast.warning(
            "当前浏览器不支持直接写入本机文件夹，请使用「下载」或「打包下载」"
          );
          return { saved: 0, total: cards.length, folderLabel: "" };
        }
        fallbackDirHandle = await selectOutputDirectory();
        if (!fallbackDirHandle) {
          return { saved: 0, total: cards.length, folderLabel: "" };
        }
      }

      const permissionByHandle = new Map<FileSystemDirectoryHandle, boolean>();
      const checkHandlePermission = async (handle: FileSystemDirectoryHandle) => {
        const cached = permissionByHandle.get(handle);
        if (typeof cached === "boolean") return cached;
        const permitted = await verifyDirectoryPermission(handle, true);
        permissionByHandle.set(handle, permitted);
        if (handle === outputDirHandleRef.current) {
          const nextState: OutputDirPermissionState = permitted ? "granted" : "prompt";
          outputDirPermissionRef.current = nextState;
          setOutputDirPermission(nextState);
        }
        return permitted;
      };

      const currentSettings = settingsRef.current;
      let saved = 0;
      const savedPaths: string[] = [];
      let lastDir = fallbackDirHandle?.name || "输出目录";
      let lastFilename = "";
      let deniedHandleName = "";

      for (const card of cards) {
        const dirHandle = resolveSaveDirHandle(card.originRawId) ?? fallbackDirHandle;
        if (!dirHandle) continue;

        const permitted = await checkHandlePermission(dirHandle);
        if (!permitted) {
          deniedHandleName = dirHandle.name;
          continue;
        }

        const revIdx =
          explicitRevByCardId && typeof explicitRevByCardId[card.id] === "number"
            ? Math.max(0, Math.min(card.revisions.length - 1, explicitRevByCardId[card.id]))
            : getDeliveryRevIndex(card);
        const rev = card.revisions[revIdx] ?? getDeliveryRevision(card);
        if (!rev?.dataUrl) continue;

        const ws = rev.recipe?.workspace || card.sourceWorkspace;
        const subdirs = resolveAutoSaveSubdirs(
          currentSettings.autoSaveSubfolderMode,
          orderNameRef.current,
          ws
        );
        const rawStage = (rev.label || "").trim();
        const shortStage = rawStage.includes("·")
          ? rawStage.split("·")[0]?.trim() || rawStage
          : rawStage;
        const stageTag =
          shortStage && !card.title.includes(shortStage)
            ? `_${shortStage}`
            : "";
        const filename = `${card.title}_v${revIdx + 1}${stageTag}`;
        const res = await saveDataUrlToDirectory(
          dirHandle,
          rev.dataUrl,
          filename,
          currentSettings.outputFormat,
          {
            subdirs,
            avoidOverwrite: true,
            requestPermissionIfNeeded: false,
          }
        );
        if (res.ok) {
          saved += 1;
          lastDir = subdirs.length > 0 ? `${dirHandle.name}/${subdirs.join("/")}` : dirHandle.name;
          lastFilename = res.savedFilename || filename;
          savedPaths.push(res.relativePath || `${lastDir}/${lastFilename}`);
        }
      }

      if (saved > 0) {
        const folderText = summarizeSavedFolders(savedPaths, `「${lastDir}」`);
        setLastAutoSaveInfo((prev) => ({
          savedCount: (prev?.savedCount ?? 0) + saved,
          failedCount: prev?.failedCount ?? 0,
          lastRelativeDir: lastDir,
          lastFilename,
          updatedAt: Date.now(),
        }));
        toast.success(`已保存 ${saved}/${cards.length} 张至${folderText}`);
      } else if (deniedHandleName) {
        toast.warning(`未获得文件夹「${deniedHandleName}」的写入授权`);
      } else {
        toast.error("写入本机目录失败，请检查目录是否仍存在或磁盘空间是否充足");
      }

      return { saved, total: cards.length, folderLabel: lastDir };
    },
    [resolveSaveDirHandle, selectOutputDirectory, summarizeSavedFolders]
  );

  const selectWatchDirectory = useCallback(async () => {
    const handle = await pickDirectoryHandle("readwrite", "kada-watch-dir");
    if (!handle) return null;
    setWatchDirHandle(handle);
    watchedFileKeysRef.current.clear();
    await saveDirHandle(accountId, "watch", handle).catch((err) => {
      console.warn("[kada-store] saveDirHandle(watch) failed:", err);
      toast.warning("监听目录已在当前会话挂载（浏览器限制了句柄持久化）");
    });
    await mountActiveOutputHandle(handle);
    setWatchFolderActive(true);
    return handle;
  }, [accountId, mountActiveOutputHandle]);

  const clearWatchDirectory = useCallback(async () => {
    setWatchFolderActive(false);
    setWatchDirHandle(null);
    watchedFileKeysRef.current.clear();
    await clearDirHandle(accountId, "watch").catch(() => {});
  }, [accountId]);

  useEffect(() => {
    if (!watchFolderActive || !watchDirHandle) return;
    let disposed = false;

    const scanOnce = async () => {
      if (disposed) return;
      const scanEpoch = sessionEpochRef.current;
      const files = await listImageFilesInDirectory(watchDirHandle);
      if (disposed || sessionEpochRef.current !== scanEpoch) return;

      const freshFiles: File[] = [];
      for (const f of files) {
        const key = `${f.name}:${f.size}:${f.lastModified}`;
        if (!watchedFileKeysRef.current.has(key)) {
          watchedFileKeysRef.current.add(key);
          freshFiles.push(f);
        }
      }

      if (!disposed && freshFiles.length > 0) {
        const prepared = (
          await Promise.all(
            freshFiles.map((file) => fileToRawPhotoItem(file).catch(() => null))
          )
        ).filter((x): x is RawPhotoItem => x !== null);
        if (disposed || sessionEpochRef.current !== scanEpoch) return;
        if (prepared.length > 0) {
          await addRawPhotos(prepared, {
            sourceDirHandle: watchDirHandle,
            skipFolderHint: true,
          });
        }
      }
    };

    void scanOnce();
    const interval = window.setInterval(() => {
      void scanOnce();
    }, 3000);

    return () => {
      disposed = true;
      window.clearInterval(interval);
    };
  }, [watchFolderActive, watchDirHandle, addRawPhotos]);

  // Single-shot preview generation: uses the same gateway/model settings but
  // never creates a deliverable, job record, disk save, or canvas jump.
  const previewGenerationTask = useCallback(
    async (
      inputTask: GenerationBatchTask,
      options?: {
        signal?: AbortSignal;
        onStatusChange?: (status?: string) => void;
      }
    ): Promise<PreviewGenerationOutcome> => {
      const generationSettings = settingsRef.current;
      const task = freezeGenerationTask(inputTask, generationSettings);
      const genParams = task.payload as KadaGenerateParams;
      const genRes = await executeKadaGenerate(
        {
          ...genParams,
          telemetry: {
            jobId: `preview-${Date.now()}`,
            batchId: "preview",
            batchIndex: 0,
            title: task.title,
            sourceName: task.sourceName,
            workspace: task.workspace,
          },
          signal: options?.signal,
          onStatusChange: options?.onStatusChange,
        },
        generationSettings
      );
      if (!genRes.success || !genRes.resultUrl) {
        const resultUnknown = genRes.code === "RESULT_UNKNOWN";
        const baseError = genRes.error || "生成未返回图像";
        return {
          success: false,
          code: genRes.code,
          resultUnknown,
          error: resultUnknown
            ? `${baseError}。网关可能已生成并扣费，请先核对记录。`
            : baseError,
        };
      }
      const finalDataUrl =
        task.guardColorDrift &&
        genParams.sourceDataUrl &&
        !promptExplicitlyRequestsColorShift(genParams.prompt)
          ? await stabilizeTextEditColorDrift(
              genParams.sourceDataUrl,
              genRes.resultUrl
            ).then(
              ({ dataUrl }) => dataUrl,
              () => genRes.resultUrl as string
            )
          : genRes.resultUrl;
      return {
        success: true,
        resultUrl: finalDataUrl,
        finalPrompt: genRes.finalPrompt,
        modelId: genRes.model,
        ratio: genParams.ratio || generationSettings.ratio,
        resolution: genParams.resolution || generationSettings.resolution,
        referenceUrl:
          genParams.referenceDataUrls?.[0] || genParams.referenceDataUrl,
      };
    },
    []
  );

  // Concurrent Batch Generation Scheduler
  const enqueueGenerationBatch = useCallback(
    async (tasks: GenerationBatchTask[]): Promise<DeliverableCard[]> => {
      if (tasks.length === 0) return [];

      unlockNotifyAudio();
      if (
        outputDirHandleRef.current &&
        settingsRef.current.autoSaveToDisk &&
        outputDirPermissionRef.current === "prompt"
      ) {
        // Trigger browser permission restoration while transient user activation is active.
        await requestOutputDirectoryPermission().catch(() => false);
      }
      const generationSettings = settingsRef.current;
      const jobEpoch = sessionEpochRef.current;
      const batchController = new AbortController();
      batchAbortControllersRef.current.add(batchController);

      const isCancelledOrStale = () =>
        batchController.signal.aborted ||
        sessionEpochRef.current !== jobEpoch;

      const markCancelledIfSameEpoch = (jobId: string) => {
        if (sessionEpochRef.current !== jobEpoch) return;
        setJobs((prev) =>
          prev.map((j) =>
            j.id === jobId
              ? {
                  ...j,
                  status: "failed",
                  error: "已取消队列任务",
                  updatedAt: Date.now(),
                }
              : j
          )
        );
      };

      const now = Date.now();
      const batchId = createKadaId("batch");
      setCanvasViewModeState("grid");
      setStageSourceMode("deliverables");
      const taskEntries = tasks.map((inputTask, batchIndex) => {
        const task = freezeGenerationTask(inputTask, generationSettings);
        const jobId = task.id || createKadaId("job");
        const payload = task.payload as KadaGenerateParams | undefined;
        let initialPrompt: string | undefined;
        if (payload && typeof payload === "object") {
          try {
            initialPrompt = compileGenerationMessages({
              ...payload,
              mode: payload.mode || task.mode,
              modelId: payload.modelId || generationSettings.imageModelId,
              ratio: payload.ratio || generationSettings.ratio,
              resolution: payload.resolution || generationSettings.resolution,
            }).finalPrompt || undefined;
          } catch {
            initialPrompt = undefined;
          }
        }
        const previous = task.id ? jobsRef.current.find((job) => job.id === task.id) : undefined;
        const job: GenerationJob = {
          ...describeGenerationTask(task),
          batchId: previous?.batchId || batchId,
          batchIndex: previous?.batchIndex ?? batchIndex,
          id: jobId,
          title: task.title,
          workspace: task.workspace,
          status: "queued",
          actualPrompt: initialPrompt,
          modelId: payload?.modelId || generationSettings.imageModelId || undefined,
          createdAt: previous?.createdAt ?? now,
          updatedAt: now,
        };
        return { task, jobId, job };
      });

      taskEntries.forEach((entry) => {
        jobRetryTasksRef.current.set(entry.jobId, entry.task);
        void toPortableTask(entry.task)
          .then((task) => saveKadaRetryTask(accountId, entry.jobId, task))
          .catch(() => undefined);
      });

      setJobs((prev) => [
        ...taskEntries.map((e) => e.job),
        ...prev.filter((j) => !taskEntries.some((e) => e.jobId === j.id)),
      ]);

      const producedCards: DeliverableCard[] = [];
      const failedErrors: string[] = [];
      const batchAutoSaves: Array<{
        card: DeliverableCard;
        promise: Promise<SaveToDirectoryResult | null>;
      }> = [];

      const runAttempt = async (entry: (typeof taskEntries)[number]) => {
        const { task, jobId } = entry;
        const currentSettings = settingsRef.current;

            const genParams = task.payload;
            const genRes = await executeKadaGenerate(
              {
                ...genParams,
                telemetry: { jobId, batchId: entry.job.batchId, batchIndex: entry.job.batchIndex,
                  title: task.title, sourceName: task.sourceName, workspace: task.workspace },
                signal: batchController.signal,
                onStatusChange: (statusMessage) => {
                  if (isCancelledOrStale()) return;
                  setJobs((prev) =>
                    prev.map((j) =>
                      j.id === jobId && j.status === "processing"
                        ? { ...j, progress: statusMessage, updatedAt: Date.now() }
                        : j
                    )
                  );
                },
              },
              generationSettings
            );
            if (isCancelledOrStale()) {
              markCancelledIfSameEpoch(jobId);
              return;
            }
            if (genRes.finalPrompt || genRes.model || genRes.requestId) {
              setJobs((prev) =>
                prev.map((j) =>
                  j.id === jobId
                    ? {
                        ...j,
                        actualPrompt: genRes.finalPrompt || j.actualPrompt,
                        requestId: genRes.requestId || j.requestId,
                        modelId: genRes.model || j.modelId,
                      }
                    : j
                )
              );
            }
            if (!genRes.success || !genRes.resultUrl) {
              throw Object.assign(new Error(genRes.error || "生成未返回图像"), { resultUnknown: genRes.code === "RESULT_UNKNOWN" });
            }
            const output = {
              dataUrl:
                task.guardColorDrift && genParams.sourceDataUrl &&
                !promptExplicitlyRequestsColorShift(genParams.prompt)
                  ? await stabilizeTextEditColorDrift(genParams.sourceDataUrl, genRes.resultUrl)
                      .then(({ dataUrl }) => dataUrl, () => genRes.resultUrl as string)
                  : genRes.resultUrl,
              modelId: genRes.model,
              prompt: genRes.finalPrompt,
              ratio: genParams.ratio || generationSettings.ratio,
              resolution: genParams.resolution || generationSettings.resolution,
              referenceUrl:
                genParams.referenceDataUrls?.[0] || genParams.referenceDataUrl,
            };

          const dims = await readImageDimensions(output.dataUrl);

          if (isCancelledOrStale()) {
            markCancelledIfSameEpoch(jobId);
            return;
          }

          const recipe: DeliverableRecipe = {
            workspace: task.workspace,
            mode: task.mode,
            modelId:
              output.modelId ||
              task.recipe?.modelId ||
              currentSettings.imageModelId,
            prompt: output.prompt ?? task.recipe?.prompt,
            ratio: output.ratio ?? task.recipe?.ratio ?? currentSettings.ratio,
            resolution:
              output.resolution ??
              task.recipe?.resolution ??
              currentSettings.resolution,
            referenceUrl: output.referenceUrl ?? task.recipe?.referenceUrl,
          };

          const inferredInputUrl =
            task.inputDataUrl ??
            (task.payload as Partial<KadaGenerateParams> | undefined)
              ?.sourceDataUrl;

          let finalDeliverableId = task.targetDeliverableId;

          if (task.targetDeliverableId) {
            const targetCard = deliverablesRef.current.find(
              (c) => c.id === task.targetDeliverableId
            );
            const resolvedParentRevId =
              task.parentRevId ??
              (targetCard ? getActiveRevision(targetCard)?.revId : undefined);
            const nextStage = task.stage || "e1-gen";
            const nextLabel = task.revisionLabel || "AI 精修";

            let pendingSave: Promise<SaveToDirectoryResult | null> | null = null;
            const updatedCard = appendRevisionAndGetCard(
              task.targetDeliverableId,
              {
                stage: nextStage,
                dataUrl: output.dataUrl,
                width: dims.width,
                height: dims.height,
                label: nextLabel,
                recipe,
                inputDataUrl: inferredInputUrl,
                parentRevId: resolvedParentRevId,
              },
              {
                onAutoSave: (p) => {
                  pendingSave = p;
                },
              }
            );

            if (updatedCard) {
              finalDeliverableId = updatedCard.id;
              producedCards.push(updatedCard);
              if (pendingSave) {
                batchAutoSaves.push({ card: updatedCard, promise: pendingSave });
              }
            } else {
              // 目标卡片在运行期间已被删除：兜底保留为一张新 DeliverableCard，绝不丢弃已跑出的 AI 图
              let fallbackSave: Promise<SaveToDirectoryResult | null> | null = null;
              const fallbackCard = commitNewDeliverable(
                {
                  title: task.title,
                  sourceName: task.sourceName,
                  sourceWorkspace: task.workspace,
                  dataUrl: output.dataUrl,
                  width: dims.width,
                  height: dims.height,
                  stage: nextStage,
                  label: nextLabel,
                  recipe,
                  originRawId: task.originRawId,
                  originFaceUrl: task.originFaceUrl,
                  compareBaseUrl: task.compareBaseUrl,
                  inputDataUrl: inferredInputUrl,
                  parentRevId: resolvedParentRevId,
                },
                {
                  onAutoSave: (p) => {
                    fallbackSave = p;
                  },
                }
              );
              finalDeliverableId = fallbackCard.id;
              producedCards.push(fallbackCard);
              if (fallbackSave) {
                batchAutoSaves.push({ card: fallbackCard, promise: fallbackSave });
              }
            }
          } else {
            let createdSave: Promise<SaveToDirectoryResult | null> | null = null;
            const createdCard = commitNewDeliverable(
              {
                title: task.title,
                sourceName: task.sourceName,
                sourceWorkspace: task.workspace,
                dataUrl: output.dataUrl,
                width: dims.width,
                height: dims.height,
                stage: task.stage || "e1-gen",
                label: task.revisionLabel || "AI 初片",
                recipe,
                originRawId: task.originRawId,
                originFaceUrl: task.originFaceUrl,
                compareBaseUrl: task.compareBaseUrl,
                inputDataUrl: inferredInputUrl,
                parentRevId: task.parentRevId,
              },
              {
                onAutoSave: (p) => {
                  createdSave = p;
                },
              }
            );
            finalDeliverableId = createdCard.id;
            producedCards.push(createdCard);
            if (createdSave) {
              batchAutoSaves.push({ card: createdCard, promise: createdSave });
            }
          }

          // A completed job must not outlive its locally saved image after a refresh.
          await persistOrderSession().catch(() => {
            toast.warning("成片已生成，但本地保存失败，请及时下载");
          });
          if (isCancelledOrStale()) return;
          setJobs((prev) =>
            prev.map((j) =>
              j.id === jobId
                ? {
                    ...j,
                    status: "completed",
                    progress: undefined,
                    deliverableId: finalDeliverableId,
                    error: undefined,
                    updatedAt: Date.now(),
                  }
                : j
            )
          );
      };

      const runOne = async (entry: (typeof taskEntries)[number]) => {
        const { jobId } = entry;
        await acquireWorkerSlot();
        try {
          if (isCancelledOrStale()) {
            markCancelledIfSameEpoch(jobId);
            return;
          }
          setJobs((prev) =>
            prev.map((j) =>
              j.id === jobId
                ? { ...j, status: "processing", error: undefined, updatedAt: Date.now() }
                : j
            )
          );
          try {
            await runAttempt(entry);
          } catch (err) {
            if (isCancelledOrStale()) {
              markCancelledIfSameEpoch(jobId);
              return;
            }
            const message = err instanceof Error ? err.message : "任务执行失败";
            failedErrors.push(message);
            const requiresConfirmation = Boolean(err && typeof err === "object" && "resultUnknown" in err && err.resultUnknown);
            setJobs((prev) => prev.map((j) => j.id === jobId
              ? { ...j, status: "failed", progress: undefined, requiresConfirmation,
                  error: requiresConfirmation ? `${message}。网关可能已生成并扣费，请先核对记录。` : message, updatedAt: Date.now() }
              : j));
          }
        } finally {
          releaseWorkerSlot();
        }
      };

      try {
        await Promise.all(taskEntries.map((entry) => runOne(entry)));
      } finally {
        batchAbortControllersRef.current.delete(batchController);
      }

      if (!isCancelledOrStale() && producedCards.length > 0) {
        setActiveDeliverableId(producedCards[0].id);
        setCanvasViewModeState(taskEntries.length > 1 || failedErrors.length > 0 || tasks.some((task) => task.id) ? "grid" : "loupe");
        setStageSourceMode("deliverables");
        const summary =
          producedCards.length === 1
            ? `${producedCards[0].title} 已完成`
            : `已完成 ${producedCards.length} 张成片`;
        notifyGenerationComplete(accountId, summary);

        if (
          batchAutoSaves.length > 0 &&
          (outputDirHandleRef.current || rawSourceDirsRef.current.size > 0) &&
          settingsRef.current.autoSaveToDisk
        ) {
          const settled = await Promise.all(
            batchAutoSaves.map(async (item) => ({
              card: item.card,
              result: await item.promise,
            }))
          );
          const okItems = settled.filter((s) => s.result?.ok);
          const permFailedCards = settled
            .filter((s) => s.result && !s.result.ok && s.result.reason === "permission")
            .map((s) => s.card);

          if (okItems.length > 0) {
            const folderText = summarizeSavedFolders(
              okItems.map((s) => s.result?.relativePath || ""),
              `「${outputDirHandleRef.current?.name || "输出目录"}」`
            );
            toast.success(`已自动保存 ${okItems.length} 张至${folderText}`);
          } else if (permFailedCards.length > 0) {
            toast.warning(
              `已生成 ${permFailedCards.length} 张成片，但文件夹写入未授权（已保留在成片墙）`,
              {
                action: {
                  label: "授权并保存",
                  onClick: () => {
                    void saveDeliverableCardsToDirectory(permFailedCards);
                  },
                },
              }
            );
          }
        } else if (
          isDirectoryPickerSupported() &&
          !outputDirHandleRef.current &&
          rawSourceDirsRef.current.size === 0
        ) {
          toast.info(
            `已生成 ${producedCards.length} 张成片（尚未选文件夹，暂存画布中）`,
            {
              id: "kada-save-after-gen",
              action: {
                label: "选目录存特效",
                onClick: () => {
                  void saveDeliverableCardsToDirectory(producedCards);
                },
              },
            }
          );
        }
      }

      if (!isCancelledOrStale() && failedErrors.length > 0) {
        const firstError = failedErrors[0];
        if (producedCards.length === 0) {
          toast.error(
            failedErrors.length === 1
              ? firstError
              : `本批 ${failedErrors.length} 张均生成失败：${firstError}`,
            { duration: 8000 }
          );
        } else {
          toast.warning(
            `已完成 ${producedCards.length}/${taskEntries.length} 张，另有 ${failedErrors.length} 张失败：${firstError}`,
            { duration: 8000 }
          );
        }
      }

      return producedCards;
    },
    [
      accountId,
      acquireWorkerSlot,
      commitNewDeliverable,
      appendRevisionAndGetCard,
      releaseWorkerSlot,
      requestOutputDirectoryPermission,
      saveDeliverableCardsToDirectory,
      summarizeSavedFolders,
      persistOrderSession,
    ]
  );

  useEffect(() => {
    if (!hydrated) return;
    const pending = pendingResumeTasksRef.current;
    if (pending.length === 0) return;
    pendingResumeTasksRef.current = [];
    void enqueueGenerationBatch(pending).catch(() => undefined);
  }, [hydrated, enqueueGenerationBatch]);

  const clearCompletedJobs = useCallback(() => {
    setJobs((prev) => {
      const remaining = prev.filter(
        (j) => j.status === "queued" || j.status === "processing"
      );
      const keepIds = new Set(remaining.map((j) => j.id));
      for (const jobId of [...jobRetryTasksRef.current.keys()]) {
        if (!keepIds.has(jobId)) {
          jobRetryTasksRef.current.delete(jobId);
          void deleteKadaRetryTask(accountId, jobId);
        }
      }
      return remaining;
    });
  }, [accountId]);

  const removeJobs = useCallback(
    (jobIds: string[]): number => {
      if (jobIds.length === 0) return 0;
      const requested = new Set(jobIds);
      const removeIds = new Set(
        jobsRef.current
          .filter((job) => requested.has(job.id) && job.status === "failed")
          .map((job) => job.id)
      );
      if (removeIds.size === 0) return 0;
      const remaining = jobsRef.current.filter((job) => !removeIds.has(job.id));
      jobsRef.current = remaining;
      setJobs(remaining);
      void saveKadaJobs(accountId, remaining);
      for (const jobId of removeIds) {
        jobRetryTasksRef.current.delete(jobId);
        void deleteKadaRetryTask(accountId, jobId);
      }
      return removeIds.size;
    },
    [accountId]
  );

  const retryJob = useCallback(
    (jobId: string, confirmed = false): Promise<void> => {
      if (retryingJobsRef.current.has(jobId)) return Promise.resolve();
      const job = jobsRef.current.find((item) => item.id === jobId);
      if (job && job.status !== "failed") return Promise.resolve();
      if (job?.requiresConfirmation && !confirmed) {
        setCanvasViewModeState("grid"); setStageSourceMode("deliverables");
        toast.warning("这张照片的结果待确认，请在照片卡片上核对后再重新生成");
        return Promise.resolve();
      }
      const task = jobRetryTasksRef.current.get(jobId);
      if (!task) {
        toast.error("该任务缺少原始参数，无法重试");
        return Promise.resolve();
      }
      retryingJobsRef.current.add(jobId);
      return enqueueGenerationBatch([{ ...task, id: jobId }])
        .then(() => undefined)
        .finally(() => { retryingJobsRef.current.delete(jobId); });
    },
    [enqueueGenerationBatch]
  );

  const regenerateDeliverable = useCallback(
    async (cardId: string): Promise<void> => {
      const card = deliverablesRef.current.find((c) => c.id === cardId);
      if (!card) {
        toast.error("未找到该成片");
        return;
      }
      const activeRev = getActiveRevision(card);
      const isReusableStage = (r: DeliverableRevision | null) =>
        Boolean(r && (r.stage === "e1-gen" || r.stage === "e1-upscale"));
      let rev = activeRev;
      if (!isReusableStage(rev)) {
        const base = [...card.revisions]
          .reverse()
          .find((r) => isReusableStage(r));
        if (base) rev = base;
      }
      if (!rev || !isReusableStage(rev) || !rev.recipe.prompt || !rev.recipe.modelId) {
        toast.error("这张成片没有可复用的生成参数");
        return;
      }
      const sourceDataUrl =
        rev.inputDataUrl || card.compareBaseUrl || card.originFaceUrl || "";
      if (!sourceDataUrl && rev.recipe.mode !== "text-to-image") {
        toast.error("缺少原图，无法同参再来一张");
        return;
      }
      const task: GenerationBatchTask = {
        title: `${card.title} · 同参再来一张`,
        sourceName: card.sourceName,
        workspace: card.sourceWorkspace,
        mode: rev.recipe.mode,
        originRawId: card.originRawId,
        originFaceUrl: card.originFaceUrl,
        compareBaseUrl: card.compareBaseUrl,
        inputDataUrl: sourceDataUrl || undefined,
        targetDeliverableId: card.id,
        parentRevId: rev.parentRevId,
        stage: "e1-gen",
        revisionLabel: "同参再来一张",
        recipe: { ...rev.recipe },
        payload: {
          mode: rev.recipe.mode,
          prompt: rev.recipe.prompt,
          sourceDataUrl: sourceDataUrl || undefined,
          referenceDataUrls: rev.recipe.referenceUrl
            ? [rev.recipe.referenceUrl]
            : [],
          modelId: rev.recipe.modelId,
          ratio: rev.recipe.ratio || "auto",
          resolution: rev.recipe.resolution,
        },
      };
      const produced = await enqueueGenerationBatch([task]);
      if (produced.length === 0) {
        toast.error("同参再来一张失败，请查看队列中的失败原因");
      } else {
        toast.success("已按同一套参数再来一张，结果作为新版本追加");
      }
    },
    [enqueueGenerationBatch]
  );

  // 1-Click Demo Studio Order Loader (8 children photography raw photos + 3-view child identity card)
  const loadSampleStudioOrder = useCallback(async () => {
    const loadEpoch = sessionEpochRef.current;
    setIsLoadingSampleOrder(true);
    try {
      const loaded = await Promise.all([
        ...SAMPLE_STUDIO_RAW_LIST.map((asset) =>
          urlToRawPhotoItem(asset.url, asset.name)
        ),
        urlToRawPhotoItem(
          SAMPLE_STUDIO_ASSETS.identityFace.url,
          SAMPLE_STUDIO_ASSETS.identityFace.name
        ),
        urlToRawPhotoItem(
          SAMPLE_STUDIO_ASSETS.identityFull.url,
          SAMPLE_STUDIO_ASSETS.identityFull.name
        ),
        urlToRawPhotoItem(
          SAMPLE_STUDIO_ASSETS.identitySide.url,
          SAMPLE_STUDIO_ASSETS.identitySide.name
        ),
      ]);

      const sampleRaws = loaded.slice(0, SAMPLE_STUDIO_RAW_LIST.length);
      const [faceItem, fullItem, sideItem] = loaded.slice(
        SAMPLE_STUDIO_RAW_LIST.length
      );

      if (sessionEpochRef.current !== loadEpoch) {
        return {
          rawPool: rawPoolRef.current,
          identityCard: identityCardRef.current,
        };
      }

      const existingByName = new Map(
        rawPoolRef.current.map((item) => [item.name, item])
      );
      const sampleNameSet = new Set<string>(
        SAMPLE_STUDIO_RAW_LIST.map((a) => a.name)
      );
      const mergedSamples = sampleRaws.map(
        (item) => existingByName.get(item.name) ?? item
      );
      const customUserPhotos = rawPoolRef.current.filter(
        (item) =>
          !sampleNameSet.has(item.name) &&
          !LEGACY_ADULT_DEMO_NAMES.has(item.name)
      );

      const removedLegacyById = new Map(
        rawPoolRef.current
          .filter((item) => LEGACY_ADULT_DEMO_NAMES.has(item.name))
          .map((item) => [item.id, item])
      );
      if (removedLegacyById.size > 0) {
        commitDeliverables((prev) =>
          detachRemovedOriginRaws(prev, removedLegacyById)
        );
      }

      const nextPool: RawPhotoItem[] = [...mergedSamples, ...customUserPhotos];
      const nextIdentity: IdentityCard = {
        face: faceItem,
        full: fullItem,
        side: sideItem,
      };

      identitySlotReqIdRef.current.face += 1;
      identitySlotReqIdRef.current.full += 1;
      identitySlotReqIdRef.current.side += 1;

      if (customUserPhotos.length === 0) {
        setOrderName("演示客单_儿童影楼实测");
      }
      rawPoolRef.current = nextPool;
      setRawPool(nextPool);
      if (mergedSamples.length > 0) {
        setSelectedRawIds([mergedSamples[0].id]);
      }
      setStageSourceMode("preview");
      identityCardRef.current = nextIdentity;
      setIdentityCard(nextIdentity);

      return { rawPool: nextPool, identityCard: nextIdentity };
    } finally {
      setIsLoadingSampleOrder(false);
    }
  }, [commitDeliverables]);

  const activeDeliverable = useMemo(
    () => deliverables.find((d) => d.id === activeDeliverableId) ?? null,
    [deliverables, activeDeliverableId]
  );

  const value = useMemo<KadaStoreContextValue>(
    () => ({
      accountId,
      hydrated,
      orderName,
      setOrderName,
      resetOrderSession,
      persistOrderSession,

      activeWorkspace,
      setActiveWorkspace,
      stageSourceMode,
      setStageSourceMode,
      canvasViewMode,
      setCanvasViewMode,
      canvasToolMode,
      setCanvasToolMode,

      settings,
      updateSettings,
      resetSettings,
      settingsOpen,
      setSettingsOpen,
      guideOpen,
      setGuideOpen,
      managedModels,
      refreshModels,

      rawPool,
      selectedRawIds,
      setSelectedRawIds,
      selectSingleRawPhoto,
      toggleSelectRawPhoto,
      addRawPhotos,
      importPhotosFromFolder,
      removeRawPhoto,
      removeRawPhotos,
      clearRawPhotos,
      pinThemeToPhotos,
      unpinPhotos,

      identityCard,
      assignRawToIdentity,
      setIdentitySlot,

      deliverables,
      activeDeliverableId,
      setActiveDeliverableId,
      activeDeliverable,
      selectedDeliverableIds,
      setSelectedDeliverableIds,
      toggleSelectDeliverable,
      starredOnly,
      setStarredOnly,
      addDeliverable,
      addDeliverablesBatch,
      appendDeliverableRevision,
      replaceDeliverableRevision,
      setActiveRevision,
      setDeliveryRevision,
      deleteDeliverableRevision,
      branchDeliverableFromRevision,
      toggleStarDeliverable,
      removeDeliverable,
      removeDeliverables,
      clearDeliverables,
      importExternalToDeliverables,
      resolveOriginFaceUrl,

      pendingColorDeliverableIds,
      sendToLosslessColor,
      clearPendingColorDeliverables,
      pendingUpscaleDeliverableIds,
      sendToUpscale,
      clearPendingUpscaleDeliverables,
      pendingThemeContinue,
      continueInThemeFromDeliverables,
      clearPendingThemeContinue,
      pendingCreativeRelay,
      sendToCreativeLab,
      clearPendingCreativeRelay,
      pendingReplicateSamples,
      sendToReplicateSample,
      clearPendingReplicateSamples,
      pendingColorReference,
      setLosslessColorReference,
      clearPendingColorReference,
      pendingGridCropSource,
      sendToGridCrop,
      clearPendingGridCropSource,

      customThemes,
      addCustomTheme,
      saveAsCustomTheme: addCustomTheme,
      removeCustomTheme,
      exportCustomThemes,
      importCustomThemes,

      directoryPickerSupported,
      outputDirHandle,
      outputDirPermission,
      lastAutoSaveInfo,
      watchDirHandle,
      watchFolderActive,
      setWatchFolderActive,
      selectOutputDirectory,
      requestOutputDirectoryPermission,
      clearOutputDirectory,
      resolveSaveDirHandle,
      saveDeliverableCardsToDirectory,
      selectWatchDirectory,
      clearWatchDirectory,

      jobs,
      enqueueGenerationBatch,
      previewGenerationTask,
      clearCompletedJobs,
      removeJobs,
      cancelBatchJobs,
      retryJob,
      regenerateDeliverable,

      isLoadingSampleOrder,
      loadSampleStudioOrder,
    }),
    [
      accountId,
      hydrated,
      orderName,
      resetOrderSession,
      persistOrderSession,
      activeWorkspace,
      setActiveWorkspace,
      canvasViewMode,
      setCanvasViewMode,
      canvasToolMode,
      stageSourceMode,
      settings,
      updateSettings,
      resetSettings,
      settingsOpen,
      setSettingsOpen,
      guideOpen,
      setGuideOpen,
      managedModels,
      refreshModels,
      rawPool,
      selectedRawIds,
      selectSingleRawPhoto,
      toggleSelectRawPhoto,
      addRawPhotos,
      importPhotosFromFolder,
      removeRawPhoto,
      removeRawPhotos,
      clearRawPhotos,
      pinThemeToPhotos,
      unpinPhotos,
      identityCard,
      assignRawToIdentity,
      setIdentitySlot,
      deliverables,
      activeDeliverableId,
      activeDeliverable,
      selectedDeliverableIds,
      toggleSelectDeliverable,
      starredOnly,
      addDeliverable,
      addDeliverablesBatch,
      appendDeliverableRevision,
      replaceDeliverableRevision,
      setActiveRevision,
      setDeliveryRevision,
      deleteDeliverableRevision,
      branchDeliverableFromRevision,
      toggleStarDeliverable,
      removeDeliverable,
      removeDeliverables,
      clearDeliverables,
      importExternalToDeliverables,
      resolveOriginFaceUrl,
      pendingColorDeliverableIds,
      sendToLosslessColor,
      clearPendingColorDeliverables,
      pendingUpscaleDeliverableIds,
      sendToUpscale,
      clearPendingUpscaleDeliverables,
      pendingThemeContinue,
      continueInThemeFromDeliverables,
      clearPendingThemeContinue,
      pendingCreativeRelay,
      sendToCreativeLab,
      clearPendingCreativeRelay,
      pendingReplicateSamples,
      sendToReplicateSample,
      clearPendingReplicateSamples,
      pendingColorReference,
      setLosslessColorReference,
      clearPendingColorReference,
      pendingGridCropSource,
      sendToGridCrop,
      clearPendingGridCropSource,
      customThemes,
      addCustomTheme,
      removeCustomTheme,
      exportCustomThemes,
      importCustomThemes,
      directoryPickerSupported,
      outputDirHandle,
      outputDirPermission,
      lastAutoSaveInfo,
      watchDirHandle,
      watchFolderActive,
      selectOutputDirectory,
      requestOutputDirectoryPermission,
      clearOutputDirectory,
      resolveSaveDirHandle,
      saveDeliverableCardsToDirectory,
      selectWatchDirectory,
      clearWatchDirectory,
      jobs,
      enqueueGenerationBatch,
      previewGenerationTask,
      clearCompletedJobs,
      removeJobs,
      cancelBatchJobs,
      retryJob,
      regenerateDeliverable,
      isLoadingSampleOrder,
      loadSampleStudioOrder,
    ]
  );

  return (
    <KadaStoreContext.Provider value={value}>
      {children}
    </KadaStoreContext.Provider>
  );
}

export function useKadaStore(): KadaStoreContextValue {
  const ctx = useContext(KadaStoreContext);
  if (!ctx) {
    throw new Error("useKadaStore 必须在 <KadaProvider> 内部使用");
  }
  return ctx;
}
