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
import { toast } from "sonner";
import {
  ALLOWED_PER_REQUEST_IMAGE_MODEL_IDS,
  BUILTIN_IMAGE_MODELS,
  DEFAULT_KADA_SETTINGS,
  HOSTED_QUOTA_IMAGE_MODELS,
  LEGACY_ADULT_DEMO_NAMES,
  SAMPLE_STUDIO_ASSETS,
  SAMPLE_STUDIO_RAW_LIST,
  getActiveRevIndex,
  getActiveRevision,
  getDeliveryRevIndex,
  getDeliveryRevision,
  type CanvasToolMode,
  type CanvasViewMode,
  type ColorReferenceRelayPayload,
  type CreativeLabRelayPayload,
  type CustomCommercialTheme,
  type DeliverableCard,
  type DeliverablePairSourceMode,
  type DeliverableRecipe,
  type DeliverableRevision,
  type GatewayPingStatus,
  type GenerationJob,
  type GridCropRelayPayload,
  type IdentityCard,
  type IdentitySlotKey,
  type KadaSettings,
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
  clearDirHandle,
  clearKadaSession,
  createKadaId,
  exportCustomThemesToFile,
  fileToRawPhotoItem,
  listImageFilesInDirectory,
  loadCustomThemes,
  loadDirHandle,
  loadKadaSession,
  loadKadaSettings,
  parseCustomThemesJson,
  pickDirectoryHandle,
  putCustomTheme,
  putManyCustomThemes,
  readImageDimensions,
  removeCustomThemeFromIdb,
  saveDataUrlToDirectory,
  saveDirHandle,
  saveKadaSession,
  saveKadaSettings,
  urlToRawPhotoItem,
} from "@/lib/idb";
import {
  executeKadaGenerate,
  testGatewayConnection,
  type KadaGenerateParams,
} from "@/lib/ai-client";
import { consumeUnlockCodeFromWindowLocation } from "@/lib/access-code-input";
import { isOpenAiImagesModel } from "@/lib/prompt-compiler";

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

export interface GenerationBatchOutput {
  dataUrl: string;
  width?: number;
  height?: number;
  modelId?: string;
  prompt?: string;
  ratio?: string;
  resolution?: string;
  referenceUrl?: string;
}

export type GenerationBatchExecutor<TPayload = KadaGenerateParams> = (
  task: GenerationBatchTask<TPayload>,
  ctx: { settings: KadaSettings; signal: AbortSignal }
) => Promise<GenerationBatchOutput | string>;

export interface KadaStoreContextValue {
  hydrated: boolean;
  orderName: string;
  setOrderName: (name: string) => void;
  resetOrderSession: (newOrderName?: string) => Promise<void>;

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
  unlockOpen: boolean;
  setUnlockOpen: React.Dispatch<React.SetStateAction<boolean>>;
  needsAccessUnlock: boolean;

  gatewayStatus: GatewayPingStatus;
  pingGateway: (overrideSettings?: KadaSettings) => Promise<GatewayPingStatus>;

  // 客片原图池与三视图身份卡
  rawPool: RawPhotoItem[];
  selectedRawIds: string[];
  setSelectedRawIds: React.Dispatch<React.SetStateAction<string[]>>;
  selectSingleRawPhoto: (id: string) => void;
  toggleSelectRawPhoto: (id: string, additive?: boolean) => void;
  addRawPhotos: (
    filesOrItems: File[] | FileList | RawPhotoItem[]
  ) => Promise<RawPhotoItem[]>;
  removeRawPhoto: (id: string) => void;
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
  outputDirHandle: FileSystemDirectoryHandle | null;
  watchDirHandle: FileSystemDirectoryHandle | null;
  watchFolderActive: boolean;
  setWatchFolderActive: (active: boolean) => void;
  selectOutputDirectory: () => Promise<FileSystemDirectoryHandle | null>;
  clearOutputDirectory: () => Promise<void>;
  selectWatchDirectory: () => Promise<FileSystemDirectoryHandle | null>;
  clearWatchDirectory: () => Promise<void>;

  // 全局并发调度器与任务进度
  jobs: GenerationJob[];
  enqueueGenerationBatch: <TPayload = KadaGenerateParams>(
    tasks: GenerationBatchTask<TPayload>[],
    executor?: GenerationBatchExecutor<TPayload>
  ) => Promise<DeliverableCard[]>;
  clearCompletedJobs: () => void;
  cancelBatchJobs: () => void;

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

function pickFirstOnlineImageModel(
  availableModelIds: string[],
  isRestrictedHostedQuota = false,
  preferredAllowedIds?: string[]
): string | null {
  const onlineSet = new Set(availableModelIds);
  const candidateIds =
    preferredAllowedIds && preferredAllowedIds.length > 0
      ? preferredAllowedIds
      : (isRestrictedHostedQuota
          ? HOSTED_QUOTA_IMAGE_MODELS
          : BUILTIN_IMAGE_MODELS
        ).map((m) => m.id);
  const builtinMatch = candidateIds.find((id) => onlineSet.has(id));
  if (builtinMatch) return builtinMatch;

  if (isRestrictedHostedQuota) {
    return null;
  }

  const heuristicMatch = availableModelIds.find(
    (id) => isOpenAiImagesModel(id) || /image/i.test(id)
  );
  return heuristicMatch || null;
}

export function KadaProvider({ children }: { children: React.ReactNode }) {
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
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [gatewayStatus, setGatewayStatus] = useState<GatewayPingStatus>({
    ok: false,
    latencyMs: null,
    mode: DEFAULT_KADA_SETTINGS.apiMode,
    endpoint: DEFAULT_KADA_SETTINGS.endpoint,
    message: "待检测",
    checkedAt: null,
  });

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

  const [outputDirHandle, setOutputDirHandle] =
    useState<FileSystemDirectoryHandle | null>(null);
  const [watchDirHandle, setWatchDirHandle] =
    useState<FileSystemDirectoryHandle | null>(null);
  const [watchFolderActive, setWatchFolderActive] = useState(false);
  const [isLoadingSampleOrder, setIsLoadingSampleOrder] = useState(false);

  // Refs for fresh state inside async schedulers & timers
  const settingsRef = useRef(settings);
  const gatewayStatusRef = useRef(gatewayStatus);
  const settingsOpenRef = useRef(settingsOpen);
  const guideOpenRef = useRef(guideOpen);
  const rawPoolRef = useRef(rawPool);
  const identityCardRef = useRef(identityCard);
  const deliverablesRef = useRef(deliverables);
  const outputDirHandleRef = useRef(outputDirHandle);

  // Epoch & race-safety sequence guards
  const sessionEpochRef = useRef(0);
  const identitySlotReqIdRef = useRef<Record<IdentitySlotKey, number>>({
    face: 0,
    full: 0,
    side: 0,
  });
  const lastSessionSaveWarnAtRef = useRef(0);
  const skipNextHydratedPingRef = useRef(false);
  const hasAutoPromptedUnlockRef = useRef(false);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    gatewayStatusRef.current = gatewayStatus;
  }, [gatewayStatus]);

  useEffect(() => {
    settingsOpenRef.current = settingsOpen;
  }, [settingsOpen]);

  useEffect(() => {
    guideOpenRef.current = guideOpen;
  }, [guideOpen]);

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
  const batchAbortControllersRef = useRef<Set<AbortController>>(new Set());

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
      const next: KadaSettings = {
        ...prev,
        ...patch,
        concurrency: nextConcurrency,
      };
      settingsRef.current = next;
      saveKadaSettings(next);
      return next;
    });
  }, []);

  const resetSettings = useCallback(() => {
    settingsRef.current = DEFAULT_KADA_SETTINGS;
    setSettings(DEFAULT_KADA_SETTINGS);
    saveKadaSettings(DEFAULT_KADA_SETTINGS);
  }, []);

  const refreshGatewayPing = useCallback(
    async (
      overrideSettings?: KadaSettings,
      checkCancelled?: () => boolean
    ): Promise<GatewayPingStatus> => {
      const target = overrideSettings || settingsRef.current;
      const res = await testGatewayConnection(target);
      if (checkCancelled?.()) return res;

      gatewayStatusRef.current = res;
      setGatewayStatus(res);

      const hasCallerKey = Boolean(target.apiKey.trim());
      const hasServerAllowlist = Boolean(
        res.allowedBuiltinModelIds && res.allowedBuiltinModelIds.length > 0
      );
      const isRestrictedHostedQuota =
        !hasCallerKey && Boolean(res.accessCodeRequired || hasServerAllowlist);
      const effectiveAllowedIds =
        res.allowedBuiltinModelIds && res.allowedBuiltinModelIds.length > 0
          ? res.allowedBuiltinModelIds
          : Array.from(ALLOWED_PER_REQUEST_IMAGE_MODEL_IDS);
      const effectiveAllowedSet = new Set(effectiveAllowedIds);
      const hostedFallbackModelId =
        res.serverDefaultImageModel ||
        effectiveAllowedIds[0] ||
        HOSTED_QUOTA_IMAGE_MODELS[0]?.id ||
        DEFAULT_KADA_SETTINGS.imageModelId;

      const nextPatch: Partial<KadaSettings> = {};
      const currentImageModel = settingsRef.current.imageModelId;
      const currentTextModel = settingsRef.current.textModelId;

      if (
        !hasCallerKey &&
        res.serverDefaultTextModel &&
        currentTextModel === DEFAULT_KADA_SETTINGS.textModelId &&
        currentTextModel !== res.serverDefaultTextModel &&
        (!Array.isArray(res.availableModelIds) ||
          res.availableModelIds.length === 0 ||
          res.availableModelIds.includes(res.serverDefaultTextModel))
      ) {
        nextPatch.textModelId = res.serverDefaultTextModel;
      }

      if (
        res.ok &&
        Array.isArray(res.availableModelIds) &&
        res.availableModelIds.length > 0
      ) {
        const onlineSet = new Set(res.availableModelIds);
        const preferredServerDefault =
          !hasCallerKey &&
          res.serverDefaultImageModel &&
          currentImageModel === DEFAULT_KADA_SETTINGS.imageModelId &&
          onlineSet.has(res.serverDefaultImageModel)
            ? res.serverDefaultImageModel
            : null;
        const isAllowedForTarget =
          !isRestrictedHostedQuota || effectiveAllowedSet.has(currentImageModel);

        if (preferredServerDefault && preferredServerDefault !== currentImageModel) {
          nextPatch.imageModelId = preferredServerDefault;
        } else if (!onlineSet.has(currentImageModel) || !isAllowedForTarget) {
          const firstOnlineImageModel =
            pickFirstOnlineImageModel(
              res.availableModelIds,
              isRestrictedHostedQuota,
              isRestrictedHostedQuota ? effectiveAllowedIds : undefined
            ) || (isRestrictedHostedQuota ? hostedFallbackModelId : null);
          if (firstOnlineImageModel && firstOnlineImageModel !== currentImageModel) {
            nextPatch.imageModelId = firstOnlineImageModel;
          }
        }
      } else if (
        !hasCallerKey &&
        res.serverDefaultImageModel &&
        currentImageModel === DEFAULT_KADA_SETTINGS.imageModelId &&
        currentImageModel !== res.serverDefaultImageModel
      ) {
        nextPatch.imageModelId = res.serverDefaultImageModel;
      } else if (
        isRestrictedHostedQuota &&
        !effectiveAllowedSet.has(currentImageModel)
      ) {
        nextPatch.imageModelId = hostedFallbackModelId;
      }

      if (Object.keys(nextPatch).length > 0) {
        updateSettings(nextPatch);
      }

      return res;
    },
    [updateSettings]
  );

  // Hydrate settings, session, custom themes, and directory handles on mount
  useEffect(() => {
    let cancelled = false;

    Promise.all([
      Promise.resolve().then(() => loadKadaSettings(DEFAULT_KADA_SETTINGS)),
      loadKadaSession(),
      loadCustomThemes(),
      loadDirHandle("output"),
      loadDirHandle("watch"),
    ])
      .then(([loadedSettings, session, themes, outHandle, inHandle]) => {
        if (cancelled) return;

        const consumedUrlCode = consumeUnlockCodeFromWindowLocation();

        settingsRef.current = loadedSettings;
        setSettings(loadedSettings);

        if (consumedUrlCode) {
          skipNextHydratedPingRef.current = true;
          hasAutoPromptedUnlockRef.current = true;
          const urlCandidateSettings: KadaSettings = {
            ...loadedSettings,
            apiMode: "proxy",
            accessCode: consumedUrlCode,
          };
          void refreshGatewayPing(urlCandidateSettings, () => cancelled).then(
            (res) => {
              if (cancelled) return;
              if (!res.accessCodeRequired || res.accessCodeVerified) {
                updateSettings({
                  apiMode: "proxy",
                  accessCode: consumedUrlCode,
                });
                toast.success("已通过专属链接自动解锁内置 AI 网关额度");
              } else {
                toast.error("链接中的访问口令无效或已过期，请重新核对");
                if (
                  loadedSettings.accessCode.trim() &&
                  loadedSettings.accessCode.trim() !== consumedUrlCode
                ) {
                  void refreshGatewayPing(loadedSettings, () => cancelled).then(
                    (fallbackRes) => {
                      if (cancelled) return;
                      if (
                        fallbackRes.accessCodeRequired &&
                        !fallbackRes.accessCodeVerified &&
                        !settingsRef.current.apiKey.trim() &&
                        !settingsOpenRef.current &&
                        !guideOpenRef.current
                      ) {
                        setUnlockOpen(true);
                      }
                    }
                  );
                } else if (
                  !settingsRef.current.apiKey.trim() &&
                  !settingsOpenRef.current &&
                  !guideOpenRef.current
                ) {
                  setUnlockOpen(true);
                }
              }
            }
          );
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
        if (outHandle) {
          outputDirHandleRef.current = outHandle;
          setOutputDirHandle(outHandle);
        }
        if (inHandle) setWatchDirHandle(inHandle);
      })
      .finally(() => {
        if (!cancelled) setHydrated(true);
      });

    return () => {
      cancelled = true;
    };
  }, [commitDeliverables, refreshGatewayPing, updateSettings]);

  // Initial background gateway ping once hydrated (auto-aligns imageModelId to online model if needed)
  useEffect(() => {
    if (!hydrated) return;
    if (skipNextHydratedPingRef.current) {
      skipNextHydratedPingRef.current = false;
      return;
    }
    let cancelled = false;
    void refreshGatewayPing(undefined, () => cancelled).then((res) => {
      if (cancelled || hasAutoPromptedUnlockRef.current) return;
      if (
        res.accessCodeRequired &&
        !res.accessCodeVerified &&
        !settingsRef.current.apiKey.trim() &&
        !settingsOpenRef.current &&
        !guideOpenRef.current
      ) {
        hasAutoPromptedUnlockRef.current = true;
        setUnlockOpen(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [hydrated, refreshGatewayPing]);

  // Debounced IndexedDB persistence for order session (capped to recent 80 deliverables inside saveKadaSession)
  useEffect(() => {
    if (!hydrated) return;
    const timer = window.setTimeout(() => {
      saveKadaSession({
        orderName,
        rawPool,
        identityCard,
        deliverables,
        updatedAt: Date.now(),
      }).catch((err) => {
        const now = Date.now();
        if (now - lastSessionSaveWarnAtRef.current > 45_000) {
          lastSessionSaveWarnAtRef.current = now;
          console.warn("[kada-store] saveKadaSession failed:", err);
          toast.warning(
            "本地会话自动快照受限（浏览器存储空间可能已满，建议及时导出成片）"
          );
        }
      });
    }, 320);
    return () => window.clearTimeout(timer);
  }, [hydrated, orderName, rawPool, identityCard, deliverables]);

  const pingGateway = useCallback(
    async (overrideSettings?: KadaSettings): Promise<GatewayPingStatus> => {
      return refreshGatewayPing(overrideSettings);
    },
    [refreshGatewayPing]
  );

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
      await clearKadaSession().catch((err) => {
        console.warn("[kada-store] clearKadaSession failed:", err);
      });
    },
    [cancelBatchJobs, commitDeliverables]
  );

  // Raw Photo Pool Actions
  const addRawPhotos = useCallback(
    async (
      filesOrItems: File[] | FileList | RawPhotoItem[]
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

  const removeRawPhoto = useCallback((id: string) => {
    let fallbackFirstId: string | null = null;
    setRawPool((prev) => {
      const next = prev.filter((item) => item.id !== id);
      rawPoolRef.current = next;
      fallbackFirstId = next[0]?.id ?? null;
      return next;
    });
    setSelectedRawIds((prev) => {
      const filtered = prev.filter((x) => x !== id);
      if (filtered.length > 0) return filtered;
      return fallbackFirstId ? [fallbackFirstId] : [];
    });
  }, []);

  const clearRawPhotos = useCallback(() => {
    rawPoolRef.current = [];
    setRawPool([]);
    setSelectedRawIds([]);
  }, []);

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

  // Auto-write helper when outputDirHandle is mounted
  const maybeAutoSaveToDisk = useCallback(
    async (dataUrl: string, baseTitle: string, stageLabel?: string) => {
      const dirHandle = outputDirHandleRef.current;
      const currentSettings = settingsRef.current;
      if (!dirHandle || !currentSettings.autoSaveToDisk || !dataUrl) return;
      const suffix = stageLabel ? `_${stageLabel}` : "";
      const filename = `${baseTitle}${suffix}`;
      await saveDataUrlToDirectory(
        dirHandle,
        dataUrl,
        filename,
        currentSettings.outputFormat
      );
    },
    []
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

  const addDeliverable = useCallback(
    (input: CreateDeliverableInput | DeliverableCard): DeliverableCard => {
      const card = buildDeliverableCard(input);

      commitDeliverables((prev) => [card, ...prev]);
      setActiveDeliverableId(card.id);

      const latestRev = getActiveRevision(card);
      if (latestRev?.dataUrl) {
        void maybeAutoSaveToDisk(latestRev.dataUrl, card.title, latestRev.label);
      }

      return card;
    },
    [buildDeliverableCard, commitDeliverables, maybeAutoSaveToDisk]
  );

  const addDeliverablesBatch = useCallback(
    (
      inputs: Array<CreateDeliverableInput | DeliverableCard>,
      options?: { focusStage?: boolean }
    ): DeliverableCard[] => {
      if (inputs.length === 0) return [];
      const created = inputs.map((item) => buildDeliverableCard(item));

      commitDeliverables((prev) => [...created, ...prev]);

      for (const card of created) {
        const latestRev = getActiveRevision(card);
        if (latestRev?.dataUrl) {
          void maybeAutoSaveToDisk(
            latestRev.dataUrl,
            card.title,
            latestRev.label
          );
        }
      }

      if (options?.focusStage !== false) {
        setActiveDeliverableId(created[0].id);
        setCanvasViewModeState(created.length > 1 ? "grid" : "loupe");
        setStageSourceMode("deliverables");
      }

      return created;
    },
    [buildDeliverableCard, commitDeliverables, maybeAutoSaveToDisk]
  );

  const appendRevisionAndGetCard = useCallback(
    (
      deliverableId: string,
      revisionInput: AppendRevisionInput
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
        void maybeAutoSaveToDisk(
          nextRev.dataUrl,
          updatedCard.title || "KADA_精修",
          nextRev.label
        );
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
        void maybeAutoSaveToDisk(
          replacedRev.dataUrl,
          updatedCard.title || "KADA_精修",
          replacedRev.label
        );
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

  const removeDeliverable = useCallback(
    (id: string) => {
      const next = commitDeliverables((prev) => prev.filter((c) => c.id !== id));
      setActiveDeliverableId((curr) =>
        curr === id ? (next[0]?.id ?? null) : curr
      );
      setSelectedDeliverableIds((prev) => prev.filter((x) => x !== id));
      if (next.length === 0) {
        setStageSourceMode("preview");
      }
    },
    [commitDeliverables]
  );

  const clearDeliverables = useCallback(() => {
    commitDeliverables(() => []);
    setActiveDeliverableId(null);
    setSelectedDeliverableIds([]);
    setStageSourceMode("preview");
  }, [commitDeliverables]);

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
      putCustomTheme(theme).catch((err) => {
        console.error("[kada-store] putCustomTheme failed:", err);
        toast.error(
          err instanceof Error
            ? `门店主题持久化失败：${err.message}`
            : "门店主题持久化失败（浏览器存储空间可能不足）"
        );
      });
      return theme;
    },
    []
  );

  const removeCustomTheme = useCallback((id: string) => {
    setCustomThemes((prev) => prev.filter((t) => t.id !== id));
    removeCustomThemeFromIdb(id).catch((err) => {
      console.error("[kada-store] removeCustomThemeFromIdb failed:", err);
      toast.error(
        err instanceof Error ? err.message : "删除门店主题持久化记录失败"
      );
    });
  }, []);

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

      await putManyCustomThemes(imported);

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
    []
  );

  // Directory Handles & Hot-Folder Watcher
  const selectOutputDirectory = useCallback(async () => {
    const handle = await pickDirectoryHandle("readwrite", "kada-output-dir");
    if (!handle) return null;
    outputDirHandleRef.current = handle;
    setOutputDirHandle(handle);
    await saveDirHandle("output", handle).catch((err) => {
      console.warn("[kada-store] saveDirHandle(output) failed:", err);
      toast.warning("输出目录已在当前会话挂载（浏览器限制了句柄持久化）");
    });
    updateSettings({ autoSaveToDisk: true });
    return handle;
  }, [updateSettings]);

  const clearOutputDirectory = useCallback(async () => {
    outputDirHandleRef.current = null;
    setOutputDirHandle(null);
    await clearDirHandle("output").catch(() => {});
  }, []);

  const selectWatchDirectory = useCallback(async () => {
    const handle = await pickDirectoryHandle("read", "kada-watch-dir");
    if (!handle) return null;
    setWatchDirHandle(handle);
    watchedFileKeysRef.current.clear();
    await saveDirHandle("watch", handle).catch((err) => {
      console.warn("[kada-store] saveDirHandle(watch) failed:", err);
      toast.warning("热文件夹已在当前会话挂载（浏览器限制了句柄持久化）");
    });
    setWatchFolderActive(true);
    return handle;
  }, []);

  const clearWatchDirectory = useCallback(async () => {
    setWatchFolderActive(false);
    setWatchDirHandle(null);
    watchedFileKeysRef.current.clear();
    await clearDirHandle("watch").catch(() => {});
  }, []);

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
          await addRawPhotos(prepared);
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

  // Concurrent Batch Generation Scheduler
  const enqueueGenerationBatch = useCallback(
    async <TPayload = KadaGenerateParams,>(
      tasks: GenerationBatchTask<TPayload>[],
      executor?: GenerationBatchExecutor<TPayload>
    ): Promise<DeliverableCard[]> => {
      if (tasks.length === 0) return [];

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
      const taskEntries = tasks.map((task) => {
        const jobId = task.id || createKadaId("job");
        const job: GenerationJob = {
          id: jobId,
          title: task.title,
          workspace: task.workspace,
          status: "queued",
          createdAt: now,
          updatedAt: now,
        };
        return { task, jobId, job };
      });

      setJobs((prev) => [
        ...taskEntries.map((e) => e.job),
        ...prev,
      ]);

      const producedCards: DeliverableCard[] = [];

      const runOne = async (entry: (typeof taskEntries)[number]) => {
        const { task, jobId } = entry;
        await acquireWorkerSlot();

        try {
          if (isCancelledOrStale()) {
            markCancelledIfSameEpoch(jobId);
            return;
          }

          setJobs((prev) =>
            prev.map((j) =>
              j.id === jobId
                ? { ...j, status: "processing", updatedAt: Date.now() }
                : j
            )
          );

          const currentSettings = settingsRef.current;
          let output: GenerationBatchOutput;

          if (executor) {
            const rawRes = await executor(task, {
              settings: currentSettings,
              signal: batchController.signal,
            });
            if (isCancelledOrStale()) {
              markCancelledIfSameEpoch(jobId);
              return;
            }
            output =
              typeof rawRes === "string" ? { dataUrl: rawRes } : rawRes;
          } else {
            const genParams = task.payload as unknown as KadaGenerateParams;
            const genRes = await executeKadaGenerate(
              { ...genParams, signal: batchController.signal },
              currentSettings
            );
            if (isCancelledOrStale()) {
              markCancelledIfSameEpoch(jobId);
              return;
            }
            if (!genRes.success || !genRes.resultUrl) {
              if (genRes.code === "ACCESS_CODE_REQUIRED") {
                setUnlockOpen(true);
              } else if (genRes.code === "NO_API_KEY") {
                setSettingsOpen(true);
              }
              throw new Error(genRes.error || "生成未返回图像");
            }
            if (
              genRes.model &&
              genRes.model !== currentSettings.imageModelId &&
              (!genParams.modelId ||
                genParams.modelId === currentSettings.imageModelId) &&
              !currentSettings.customModels.includes(
                currentSettings.imageModelId
              )
            ) {
              updateSettings({ imageModelId: genRes.model });
            }
            output = {
              dataUrl: genRes.resultUrl,
              modelId: genRes.model,
              prompt: genRes.finalPrompt,
              ratio: genParams.ratio || currentSettings.ratio,
              resolution: genParams.resolution || currentSettings.resolution,
              referenceUrl:
                genParams.referenceDataUrls?.[0] || genParams.referenceDataUrl,
            };
          }

          if (!output.dataUrl) {
            throw new Error("未获取到有效成片图像");
          }

          const dims =
            output.width && output.height
              ? { width: output.width, height: output.height }
              : await readImageDimensions(output.dataUrl);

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
              }
            );

            if (updatedCard) {
              finalDeliverableId = updatedCard.id;
              producedCards.push(updatedCard);
            } else {
              // 目标卡片在运行期间已被删除：兜底保留为一张新 DeliverableCard，绝不丢弃已跑出的 AI 图
              const fallbackCard = addDeliverable({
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
              });
              finalDeliverableId = fallbackCard.id;
              producedCards.push(fallbackCard);
            }
          } else {
            const createdCard = addDeliverable({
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
            });
            finalDeliverableId = createdCard.id;
            producedCards.push(createdCard);
          }

          setJobs((prev) =>
            prev.map((j) =>
              j.id === jobId
                ? {
                    ...j,
                    status: "completed",
                    deliverableId: finalDeliverableId,
                    updatedAt: Date.now(),
                  }
                : j
            )
          );
        } catch (err) {
          if (isCancelledOrStale()) {
            markCancelledIfSameEpoch(jobId);
            return;
          }
          const message =
            err instanceof Error ? err.message : "任务执行失败";
          setJobs((prev) =>
            prev.map((j) =>
              j.id === jobId
                ? {
                    ...j,
                    status: "failed",
                    error: message,
                    updatedAt: Date.now(),
                  }
                : j
            )
          );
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
        setCanvasViewModeState(producedCards.length > 1 ? "grid" : "loupe");
        setStageSourceMode("deliverables");
      }

      return producedCards;
    },
    [
      acquireWorkerSlot,
      addDeliverable,
      appendRevisionAndGetCard,
      releaseWorkerSlot,
      updateSettings,
    ]
  );

  const clearCompletedJobs = useCallback(() => {
    setJobs((prev) =>
      prev.filter((j) => j.status === "queued" || j.status === "processing")
    );
  }, []);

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

  const needsAccessUnlock = useMemo(
    () =>
      Boolean(
        gatewayStatus?.accessCodeRequired &&
          !gatewayStatus?.accessCodeVerified &&
          !settings.apiKey.trim()
      ),
    [gatewayStatus, settings.apiKey]
  );

  const value = useMemo<KadaStoreContextValue>(
    () => ({
      hydrated,
      orderName,
      setOrderName,
      resetOrderSession,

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
      unlockOpen,
      setUnlockOpen,
      needsAccessUnlock,

      gatewayStatus,
      pingGateway,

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

      outputDirHandle,
      watchDirHandle,
      watchFolderActive,
      setWatchFolderActive,
      selectOutputDirectory,
      clearOutputDirectory,
      selectWatchDirectory,
      clearWatchDirectory,

      jobs,
      enqueueGenerationBatch,
      clearCompletedJobs,
      cancelBatchJobs,

      isLoadingSampleOrder,
      loadSampleStudioOrder,
    }),
    [
      hydrated,
      orderName,
      resetOrderSession,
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
      unlockOpen,
      needsAccessUnlock,
      gatewayStatus,
      pingGateway,
      rawPool,
      selectedRawIds,
      selectSingleRawPhoto,
      toggleSelectRawPhoto,
      addRawPhotos,
      removeRawPhoto,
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
      outputDirHandle,
      watchDirHandle,
      watchFolderActive,
      selectOutputDirectory,
      clearOutputDirectory,
      selectWatchDirectory,
      clearWatchDirectory,
      jobs,
      enqueueGenerationBatch,
      clearCompletedJobs,
      cancelBatchJobs,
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
