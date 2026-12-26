"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import type { CreateDeliverableInput } from "@/store/kada-store";
import type { DeliverableCard, KadaSettings, RawPhotoItem, TaskScope } from "@/types/kada";
import { fileToDataUrl } from "@/lib/idb";
import {
  ensureOwnedManagedBlob,
  primeThumbnailFromImage,
  registerManagedBlob,
} from "@/lib/image-memory";
import { prepareShiguangUploadedPhoto } from "@/lib/shiguang-photo-file";
import {
  createDefaultLeftMount,
  DEFAULT_SHIGUANG_FRAME_CROP,
  getShiguangNewbornEdition,
  getShiguangStyleById,
  isShiguangFrameTouchPose,
  SHIGUANG_DEFAULT_GAP_PCT,
  SHIGUANG_FRAME_TOUCH_GAP_PCT,
  type ShiguangOrderState,
  type ShiguangSignatureFontId,
  type ShiguangSignaturePresetId,
  type ShiguangWizardStepId,
} from "@/data/shiguang-catalog";
import type { ResolvedShiguangAssets } from "@/lib/shiguang-compositor";
import { normalizeOutsideCutout } from "@/lib/shiguang-matting";
import type { GazeVectorSummary } from "@/lib/shiguang-prompts";
import {
  extractCustomCopyMask,
  extractPaperSignatureToPng,
  renderFontSignatureToPng,
} from "@/lib/shiguang-typography";
import {
  applyShopRecipeToOrder,
  buildShiguangDeliverableInputs,
  buildShopRecipeFromOrder,
  downloadPrintDualZip,
  downloadPrintSingleJpeg,
  renderShiguangCompositeReference,
  textEditNeedsSceneReference,
} from "@/lib/shiguang-order-actions";
import type { ShiguangOrderStore } from "@/lib/shiguang-order-store";
import {
  getShiguangTaskQueue,
  type ShiguangProjectTaskState,
  type ShiguangTaskQueue,
  type ShiguangTaskQueueSnapshot,
} from "@/lib/shiguang-task-queue";

const PHOTO_UPLOAD_ERROR_TOAST_ID = "sg-photo-upload-error";
const EMPTY_SUBSCRIBE = () => () => {};
const getNullSnapshot = (): ShiguangTaskQueueSnapshot | null => null;

function fileToShiguangUrl(file: File): Promise<string> {
  const objectUrl = registerManagedBlob(file);
  if (objectUrl) return Promise.resolve(objectUrl);
  return fileToDataUrl(file);
}

function deriveAiBusyLabel(task: ShiguangProjectTaskState | undefined): string | null {
  if (!task || (task.status !== "queued" && task.status !== "inflight")) return null;
  if (task.activeKind === "auto-compose") return null;
  if (task.status === "queued") {
    return task.activeKind === "ai-text-edit" ? "排队等待微调..." : "排队等待处理中...";
  }
  switch (task.activeKind) {
    case "ai-matting":
      return task.figureStatus || "正在 AI 锁姿高保真精抠...";
    case "ai-outside":
      return task.figureStatus || "正在生成全身对望人物...";
    case "ai-gaze-fix":
      return task.figureStatus || "正在纠偏对望视线...";
    case "ai-text-edit":
      return task.figureStatus ? `正在微调：${task.figureStatus}` : "正在按文字微调框外人物...";
    default:
      return null;
  }
}

async function ensureOrderPersistedForQueue(
  store: ShiguangOrderStore | null,
  order: ShiguangOrderState,
): Promise<void> {
  if (!store) return;
  await store.tabLock.ready();
  if (!store.tabLock.isLeader()) {
    throw new Error("当前标签页为只读模式，请先接管编辑权");
  }
  const cached = store.getCachedOrder(order.projectId);
  if (cached) {
    await store.flushProject(order.projectId);
    return;
  }
  const existing = await store.openProject(order.projectId);
  if (existing) {
    await store.flushProject(order.projectId);
    return;
  }
  await store.registerNewOrder(order, { immediate: true });
}

type UploadChannel = "primary" | "secondary" | "second" | "customCopy" | "cutout" | "signature";

export function useShiguangStudioActions({
  accountId,
  store = null,
  queue = null,
  order,
  setOrder,
  patchOrder,
  resetOrderClean,
  setFreshCutout,
  setStepId,
  syncOrderRevisions,
  assets,
  gazeSummary,
  settings,
  isOrderBound,
  boundOrderNo = "",
  outputDirHandle,
  resolveRawFullUrl,
  addDeliverablesBatch,
  saveDeliverableCardsToDirectory,
}: {
  readonly accountId: string;
  readonly store?: ShiguangOrderStore | null;
  readonly queue?: ShiguangTaskQueue | null;
  readonly order: ShiguangOrderState;
  readonly setOrder: React.Dispatch<React.SetStateAction<ShiguangOrderState>>;
  readonly patchOrder: (patch: Partial<ShiguangOrderState>) => void;
  readonly resetOrderClean: (nextOrder: ShiguangOrderState, nextRawCutout?: string) => void;
  readonly setFreshCutout: (
    cutoutUrl: string,
    label: string,
    extraPatch?: Partial<ShiguangOrderState>,
  ) => void;
  readonly setStepId: (step: ShiguangWizardStepId) => void;
  readonly syncOrderRevisions?: (
    projectId: string,
    revisions: {
      readonly orderRevision?: number;
      readonly inputRevision?: number;
      readonly lastExportedRevision?: number;
      readonly lastExportedVersionId?: string;
    },
  ) => void;
  readonly assets: ResolvedShiguangAssets;
  readonly gazeSummary: GazeVectorSummary | null;
  readonly settings: KadaSettings;
  readonly isOrderBound: boolean;
  readonly boundOrderNo?: string;
  readonly outputDirHandle: FileSystemDirectoryHandle | null;
  readonly resolveRawFullUrl: (rawId: string, fallbackUrl: string) => Promise<string>;
  readonly addDeliverablesBatch: (
    inputs: (CreateDeliverableInput | DeliverableCard)[],
    options?: { focusStage?: boolean },
  ) => DeliverableCard[];
  readonly saveDeliverableCardsToDirectory: (
    cards: DeliverableCard[],
  ) => Promise<{ saved: number; total: number; folderLabel: string }>;
}) {
  const activeQueue = useMemo(
    () => queue ?? (accountId ? getShiguangTaskQueue(accountId) : null),
    [accountId, queue],
  );
  const queueSnapshot = useSyncExternalStore(
    activeQueue ? activeQueue.subscribe : EMPTY_SUBSCRIBE,
    activeQueue ? activeQueue.getSnapshot : getNullSnapshot,
    activeQueue ? activeQueue.getSnapshot : getNullSnapshot,
  );

  const [cutoutDiagnostic, setCutoutDiagnostic] = useState("");
  const [fallbackUnconfirmed, setFallbackUnconfirmed] = useState<Record<string, string | undefined>>({});
  const [exportBusy, setExportBusy] = useState(false);
  const [lastExportReceipt, setLastExportReceipt] = useState<string | null>(null);
  const [photoUploadError, setPhotoUploadError] = useState<{
    readonly primary?: string;
    readonly secondary?: string;
  }>({});

  const activeProjectIdRef = useRef(order.projectId);
  useEffect(() => {
    activeProjectIdRef.current = order.projectId;
  }, [order.projectId]);

  const uploadSeqRef = useRef<Record<UploadChannel, number>>({
    primary: 0,
    secondary: 0,
    second: 0,
    customCopy: 0,
    cutout: 0,
    signature: 0,
  });

  const isStale = useCallback(
    (channel: UploadChannel, reqProjectId: string, reqSeq: number) =>
      activeProjectIdRef.current !== reqProjectId || uploadSeqRef.current[channel] !== reqSeq,
    [],
  );

  const projectTask = queueSnapshot?.projectStates[order.projectId];
  const aiBusyLabel = useMemo(() => deriveAiBusyLabel(projectTask), [projectTask]);

  const unconfirmedFigure = useMemo(() => {
    if (projectTask?.hasUnconfirmed && queueSnapshot) {
      const hit = queueSnapshot.jobs.find(
        (j) => j.projectId === order.projectId && j.status === "interrupted_unconfirmed",
      );
      return hit?.requestId ?? "";
    }
    return fallbackUnconfirmed[order.projectId];
  }, [fallbackUnconfirmed, order.projectId, projectTask?.hasUnconfirmed, queueSnapshot]);

  const markFigureUnconfirmed = useCallback((projectId: string, requestId: string | undefined) => {
    setFallbackUnconfirmed((prev) => ({ ...prev, [projectId]: requestId ?? "" }));
  }, []);

  const clearOrderSessionNotes = useCallback(() => {
    const seqs = uploadSeqRef.current;
    seqs.primary += 1;
    seqs.secondary += 1;
    seqs.second += 1;
    seqs.customCopy += 1;
    seqs.cutout += 1;
    seqs.signature += 1;
    setCutoutDiagnostic("");
    setLastExportReceipt(null);
    setPhotoUploadError({});
    toast.dismiss(PHOTO_UPLOAD_ERROR_TOAST_ID);
  }, []);

  const handleSelectWallInsideEditor = useCallback(
    (styleId: string) => {
      const st = getShiguangStyleById(styleId);
      const editionPreset = getShiguangNewbornEdition(order.edition);
      patchOrder({
        title: editionPreset ? `${editionPreset.badge} · ${st.id} ${st.label}` : `${st.id} ${st.label}`,
        wall: { kind: "builtin", styleId: st.id },
        wallTone: undefined,
        mount: {
          ...createDefaultLeftMount(st),
          inkChoice: order.mount.inkChoice,
          copyPlacement: order.mount.copyPlacement ?? "left-wall",
        },
      });
    },
    [order.edition, order.mount.copyPlacement, order.mount.inkChoice, patchOrder],
  );

  const handlePickMainFromRaw = useCallback(
    async (raw: RawPhotoItem) => {
      const reqProjectId = order.projectId;
      const seq = (uploadSeqRef.current.primary += 1);
      try {
        const fullUrl = await resolveRawFullUrl(raw.id, raw.dataUrl);
        const ownedUrl = await ensureOwnedManagedBlob(fullUrl);
        if (isStale("primary", reqProjectId, seq)) return;
        setPhotoUploadError((prev) => (prev.primary ? { ...prev, primary: undefined } : prev));
        toast.dismiss(PHOTO_UPLOAD_ERROR_TOAST_ID);
        patchOrder({
          mainPhotoUrl: ownedUrl,
          mainPhotoName: raw.name,
          mainPhotoRawId: raw.id,
          frameCrop: { ...DEFAULT_SHIGUANG_FRAME_CROP },
          eyesIn: null,
        });
      } catch (err) {
        if (isStale("primary", reqProjectId, seq)) return;
        const message = err instanceof Error ? err.message : "原片缓存已失效，请重新选择该照片";
        setPhotoUploadError((prev) => ({ ...prev, primary: message }));
        toast.error(message, { id: PHOTO_UPLOAD_ERROR_TOAST_ID, duration: 4000 });
      }
    },
    [isStale, order.projectId, patchOrder, resolveRawFullUrl],
  );

  const handleUploadMainFile = useCallback(
    async (file: File) => {
      const reqProjectId = order.projectId;
      const seq = (uploadSeqRef.current.primary += 1);
      try {
        const prepared = await prepareShiguangUploadedPhoto(file);
        if (isStale("primary", reqProjectId, seq)) return;
        primeThumbnailFromImage(prepared.url, prepared.img, 180);
        setPhotoUploadError((prev) => (prev.primary ? { ...prev, primary: undefined } : prev));
        toast.dismiss(PHOTO_UPLOAD_ERROR_TOAST_ID);
        patchOrder({
          mainPhotoUrl: prepared.url,
          mainPhotoName: file.name,
          mainPhotoRawId: undefined,
          frameCrop: { ...DEFAULT_SHIGUANG_FRAME_CROP },
          eyesIn: null,
        });
      } catch (err) {
        if (isStale("primary", reqProjectId, seq)) return;
        const message =
          err instanceof Error
            ? err.message
            : `无法解码「${file.name}」，请更换标准 JPG / PNG / WebP 照片。`;
        setPhotoUploadError((prev) => ({ ...prev, primary: message }));
        toast.error(message, { id: PHOTO_UPLOAD_ERROR_TOAST_ID, duration: 4000 });
      }
    },
    [isStale, order.projectId, patchOrder],
  );

  const handlePickSecondaryFromRaw = useCallback(
    async (raw: RawPhotoItem) => {
      const reqProjectId = order.projectId;
      const seq = (uploadSeqRef.current.secondary += 1);
      try {
        const fullUrl = await resolveRawFullUrl(raw.id, raw.dataUrl);
        const ownedUrl = await ensureOwnedManagedBlob(fullUrl);
        if (isStale("secondary", reqProjectId, seq)) return;
        setPhotoUploadError((prev) => (prev.secondary ? { ...prev, secondary: undefined } : prev));
        toast.dismiss(PHOTO_UPLOAD_ERROR_TOAST_ID);
        patchOrder({
          secondaryPhotoUrl: ownedUrl,
          secondaryPhotoName: raw.name,
          secondaryPhotoRawId: raw.id,
          secondaryFrameCrop: { ...DEFAULT_SHIGUANG_FRAME_CROP },
        });
      } catch (err) {
        if (isStale("secondary", reqProjectId, seq)) return;
        const message = err instanceof Error ? err.message : "原片缓存已失效，请重新选择该照片";
        setPhotoUploadError((prev) => ({ ...prev, secondary: message }));
        toast.error(message, { id: PHOTO_UPLOAD_ERROR_TOAST_ID, duration: 4000 });
      }
    },
    [isStale, order.projectId, patchOrder, resolveRawFullUrl],
  );

  const handleUploadSecondaryFile = useCallback(
    async (file: File) => {
      const reqProjectId = order.projectId;
      const seq = (uploadSeqRef.current.secondary += 1);
      try {
        const prepared = await prepareShiguangUploadedPhoto(file);
        if (isStale("secondary", reqProjectId, seq)) return;
        primeThumbnailFromImage(prepared.url, prepared.img, 180);
        setPhotoUploadError((prev) => (prev.secondary ? { ...prev, secondary: undefined } : prev));
        toast.dismiss(PHOTO_UPLOAD_ERROR_TOAST_ID);
        patchOrder({
          secondaryPhotoUrl: prepared.url,
          secondaryPhotoName: file.name,
          secondaryPhotoRawId: undefined,
          secondaryFrameCrop: { ...DEFAULT_SHIGUANG_FRAME_CROP },
        });
      } catch (err) {
        if (isStale("secondary", reqProjectId, seq)) return;
        const message =
          err instanceof Error
            ? err.message
            : `无法解码「${file.name}」，请更换标准 JPG / PNG / WebP 照片。`;
        setPhotoUploadError((prev) => ({ ...prev, secondary: message }));
        toast.error(message, { id: PHOTO_UPLOAD_ERROR_TOAST_ID, duration: 4000 });
      }
    },
    [isStale, order.projectId, patchOrder],
  );

  const handleUploadCustomCopyFile = useCallback(
    async (file: File) => {
      const reqProjectId = order.projectId;
      const seq = (uploadSeqRef.current.customCopy += 1);
      try {
        const rawUrl = await fileToShiguangUrl(file);
        if (isStale("customCopy", reqProjectId, seq)) return;
        const extracted = await extractCustomCopyMask(rawUrl);
        if (isStale("customCopy", reqProjectId, seq)) return;
        patchOrder({
          copy: {
            kind: "custom",
            maskDataUrl: extracted.maskDataUrl,
            sourceName: file.name,
            width: extracted.width,
            height: extracted.height,
          },
        });
        toast.success("已提取自备文案高清透明字迹");
      } catch (err) {
        if (isStale("customCopy", reqProjectId, seq)) return;
        toast.error(err instanceof Error ? err.message : "文案提取失败");
      }
    },
    [isStale, order.projectId, patchOrder],
  );

  const handlePickSecondFromRaw = useCallback(
    async (raw: RawPhotoItem) => {
      const reqProjectId = order.projectId;
      const reqFigureSource = order.figureSource;
      const seq = (uploadSeqRef.current.second += 1);
      try {
        const fullUrl = await resolveRawFullUrl(raw.id, raw.dataUrl);
        const ownedUrl = await ensureOwnedManagedBlob(fullUrl);
        if (isStale("second", reqProjectId, seq)) return;
        if (reqFigureSource === "second") {
          const cutoutSeq = (uploadSeqRef.current.cutout += 1);
          const res = await normalizeOutsideCutout(ownedUrl, { forceBackdropMatte: true });
          if (isStale("second", reqProjectId, seq) || isStale("cutout", reqProjectId, cutoutSeq)) return;
          setCutoutDiagnostic(res.reasonSummary);
          setFreshCutout(res.dataUrl, raw.name, { secondRefUrl: ownedUrl, secondRefName: raw.name });
        } else {
          patchOrder({ secondRefUrl: ownedUrl, secondRefName: raw.name });
        }
      } catch (err) {
        if (isStale("second", reqProjectId, seq)) return;
        toast.error(err instanceof Error ? err.message : "抠图失败，可改用 AI 锁姿精抠");
      }
    },
    [isStale, order.figureSource, order.projectId, patchOrder, resolveRawFullUrl, setFreshCutout],
  );

  const handleUploadDirectCutoutFile = useCallback(
    async (file: File, forceMatte: boolean) => {
      const reqProjectId = order.projectId;
      const seq = (uploadSeqRef.current.cutout += 1);
      try {
        const url = await fileToShiguangUrl(file);
        if (isStale("cutout", reqProjectId, seq)) return;
        const res = await normalizeOutsideCutout(url, { forceBackdropMatte: forceMatte });
        if (isStale("cutout", reqProjectId, seq)) return;
        setCutoutDiagnostic(res.reasonSummary);
        setFreshCutout(
          res.dataUrl,
          file.name,
          forceMatte ? { secondRefUrl: url, secondRefName: file.name } : undefined,
        );
      } catch (err) {
        if (isStale("cutout", reqProjectId, seq)) return;
        toast.error(err instanceof Error ? err.message : "人物处理失败");
      }
    },
    [isStale, order.projectId, setFreshCutout],
  );

  const dismissUnconfirmedJobs = useCallback(
    async (projectId: string) => {
      setFallbackUnconfirmed((prev) => ({ ...prev, [projectId]: undefined }));
      if (!activeQueue) return;
      const jobs = activeQueue.getSnapshot().jobs.filter(
        (j) => j.projectId === projectId && j.status === "interrupted_unconfirmed",
      );
      await Promise.all(jobs.map((j) => activeQueue.dismissJob(j.jobId)));
    },
    [activeQueue],
  );

  const handleRunAiFigure = useCallback(
    async (kind: "outside" | "matting", confirmed = false) => {
      if (!activeQueue) {
        toast.error("后台任务队列尚未就绪，请稍后重试");
        return;
      }
      const reqProjectId = order.projectId;
      try {
        await ensureOrderPersistedForQueue(store, order);
        let extraPlacementPatch: Partial<ShiguangOrderState["placement"]> | undefined;
        if (kind === "outside") {
          const frameTouch = isShiguangFrameTouchPose(order.poseInstruction);
          const editionDefaultGap =
            getShiguangNewbornEdition(order.edition)?.defaultGapPct ?? SHIGUANG_DEFAULT_GAP_PCT;
          const nextGapPct =
            frameTouch && order.placement.gapPct > 0
              ? SHIGUANG_FRAME_TOUCH_GAP_PCT
              : !frameTouch && order.placement.gapPct === SHIGUANG_FRAME_TOUCH_GAP_PCT
                ? editionDefaultGap
                : undefined;
          if (nextGapPct !== undefined) extraPlacementPatch = { gapPct: nextGapPct };
        }
        await activeQueue.enqueueFigureJob({
          projectId: reqProjectId,
          kind: kind === "matting" ? "ai-matting" : "ai-outside",
          settings,
          gazeSummary,
          confirmedRetryUnknown: confirmed,
          extraPlacementPatch,
        });
        if (confirmed) await dismissUnconfirmedJobs(reqProjectId);
        toast.success(kind === "matting" ? "已加入 AI 锁姿精抠队列" : "已加入全身对望生成队列");
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "无法提交生成任务，请稍后重试");
      }
    },
    [activeQueue, dismissUnconfirmedJobs, gazeSummary, order, settings, store],
  );

  const handleRunAiGazeFix = useCallback(async () => {
    if (!activeQueue) {
      toast.error("后台任务队列尚未就绪，请稍后重试");
      return;
    }
    try {
      await ensureOrderPersistedForQueue(store, order);
      await activeQueue.enqueueFigureJob({
        projectId: order.projectId,
        kind: "ai-gaze-fix",
        settings,
        gazeSummary,
      });
      toast.success("已加入对望视线纠偏队列");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "无法提交视线纠偏任务");
    }
  }, [activeQueue, gazeSummary, order, settings, store]);

  const handleRunAiTextEdit = useCallback(
    async (instruction: string): Promise<boolean> => {
      const text = instruction.trim();
      if (!text) {
        toast.error("请先填写要修改的内容");
        return false;
      }
      if (!order.cutoutDataUrl) {
        toast.error("请先生成或导入框外人物");
        return false;
      }
      if (!activeQueue) {
        toast.error("后台任务队列尚未就绪，请稍后重试");
        return false;
      }
      const reqProjectId = order.projectId;
      try {
        const sceneDataUrl = textEditNeedsSceneReference(text)
          ? await renderShiguangCompositeReference(order, assets)
          : "";
        if (activeProjectIdRef.current !== reqProjectId) return false;
        await ensureOrderPersistedForQueue(store, order);
        await activeQueue.enqueueFigureJob({
          projectId: reqProjectId,
          kind: "ai-text-edit",
          settings,
          instruction: text,
          sceneDataUrl,
        });
        toast.success("已加入框外人物文字微调队列");
        return true;
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "无法提交文字微调任务");
        return false;
      }
    },
    [activeQueue, assets, order, settings, store],
  );

  const handleUpdateFontSignature = useCallback(
    async (
      text: string,
      fontId: ShiguangSignatureFontId,
      presetId: ShiguangSignaturePresetId,
      followCopyInk: boolean,
      inkHex?: string,
    ) => {
      const reqProjectId = order.projectId;
      const seq = (uploadSeqRef.current.signature += 1);
      patchOrder({
        signature: {
          kind: "font",
          text,
          fontId,
          presetId,
          renderedDataUrl: "",
          followCopyInk,
          ...(inkHex ? { inkHex } : {}),
        },
      });
      if (!text.trim()) return;
      try {
        const png = await renderFontSignatureToPng(text, fontId, presetId);
        if (isStale("signature", reqProjectId, seq)) return;
        setOrder((prev) => {
          if (
            prev.projectId !== reqProjectId ||
            prev.signature.kind !== "font" ||
            prev.signature.text !== text ||
            prev.signature.fontId !== fontId ||
            prev.signature.presetId !== presetId
          ) {
            return prev;
          }
          return {
            ...prev,
            signature: {
              ...prev.signature,
              renderedDataUrl: png,
              followCopyInk,
              ...(inkHex ? { inkHex } : {}),
            },
          };
        });
        if (store?.getCachedOrder(reqProjectId)) {
          void store.commitPatch(reqProjectId, {
            source: "user",
            apply: (cur) =>
              cur.signature.kind === "font" &&
              cur.signature.text === text &&
              cur.signature.fontId === fontId &&
              cur.signature.presetId === presetId
                ? {
                    signature: {
                      ...cur.signature,
                      renderedDataUrl: png,
                      followCopyInk,
                      ...(inkHex ? { inkHex } : {}),
                    },
                  }
                : null,
          }).then((res) => {
            if (res.applied && res.order) {
              syncOrderRevisions?.(res.order.projectId, {
                orderRevision: res.order.orderRevision,
                inputRevision: res.order.inputRevision,
                lastExportedRevision: res.order.lastExportedRevision,
                lastExportedVersionId: res.order.lastExportedVersionId,
              });
            }
          }).catch(() => {});
        }
      } catch {
        // Keep unrendered font signature state on font failure
      }
    },
    [isStale, order.projectId, patchOrder, setOrder, store, syncOrderRevisions],
  );

  const handleUploadPaperOrPngSignature = useCallback(
    async (file: File) => {
      const reqProjectId = order.projectId;
      const seq = (uploadSeqRef.current.signature += 1);
      try {
        const rawUrl = await fileToShiguangUrl(file);
        if (isStale("signature", reqProjectId, seq)) return;
        const cleanPng = await extractPaperSignatureToPng(rawUrl);
        if (isStale("signature", reqProjectId, seq)) return;
        patchOrder({
          signature: { kind: "uploaded", imageDataUrl: cleanPng, sourceName: file.name, followCopyInk: true },
        });
        toast.success("已提取高清透明手写签名笔迹");
      } catch (err) {
        if (isStale("signature", reqProjectId, seq)) return;
        toast.error(err instanceof Error ? err.message : "签名提取失败");
      }
    },
    [isStale, order.projectId, patchOrder],
  );

  const captureExportSnapshot = useCallback(async (reqProjectId: string) => {
    // Export is how a user rescues a result that cannot be saved locally, so a failed save must not block it.
    await store?.flushProject(reqProjectId).catch(() => undefined);
    const latestStoreOrder = store?.getCachedOrder(reqProjectId);
    return {
      orderRevision: latestStoreOrder?.orderRevision ?? order.orderRevision,
      activeCutoutVersionId: latestStoreOrder?.activeCutoutVersionId ?? order.activeCutoutVersionId,
    };
  }, [order.activeCutoutVersionId, order.orderRevision, store]);

  const finalizeExportMark = useCallback(async (
    reqProjectId: string,
    exportSnap: { readonly orderRevision?: number; readonly activeCutoutVersionId?: string },
  ) => {
    if (!store) {
      syncOrderRevisions?.(reqProjectId, {
        lastExportedRevision: exportSnap.orderRevision,
        lastExportedVersionId: exportSnap.activeCutoutVersionId,
      });
      return;
    }
    try {
      await store.markExported(reqProjectId, exportSnap);
      const after = store.getCachedOrder(reqProjectId);
      if (after) {
        syncOrderRevisions?.(reqProjectId, {
          lastExportedRevision: after.lastExportedRevision,
          lastExportedVersionId: after.lastExportedVersionId,
        });
      }
    } catch {
      // Keep completed export result intact if export metadata persistence fails
    }
  }, [store, syncOrderRevisions]);

  const handleExportZip = useCallback(async () => {
    const reqProjectId = order.projectId;
    setExportBusy(true);
    try {
      const exportSnap = await captureExportSnapshot(reqProjectId);
      const receipt = await downloadPrintDualZip(order, assets, {
        askLocation: settings.askExportLocation,
      });
      if (!receipt) return;
      await finalizeExportMark(reqProjectId, exportSnap);
      setLastExportReceipt(receipt);
      toast.success("已通过 120px/cm sRGB 印刷质检，打包导出双图 ZIP");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "导出印刷双图失败");
    } finally {
      setExportBusy(false);
    }
  }, [assets, captureExportSnapshot, finalizeExportMark, order, settings.askExportLocation]);

  const handleExportSingle = useCallback(
    async (kind: "vertical" | "crosspage") => {
      const reqProjectId = order.projectId;
      setExportBusy(true);
      try {
        const exportSnap = await captureExportSnapshot(reqProjectId);
        const name = await downloadPrintSingleJpeg(kind, order, assets, {
          askLocation: settings.askExportLocation,
        });
        if (!name) return;
        await finalizeExportMark(reqProjectId, exportSnap);
        toast.success(`已导出 ${name}`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "单图导出失败");
      } finally {
        setExportBusy(false);
      }
    },
    [assets, captureExportSnapshot, finalizeExportMark, order, settings.askExportLocation],
  );

  const handleSaveToKadaDeliverables = useCallback(async () => {
    const reqProjectId = order.projectId;
    setExportBusy(true);
    try {
      const exportSnap = await captureExportSnapshot(reqProjectId);
      const scope: TaskScope = isOrderBound ? "order" : "scratch";
      const inputs = await buildShiguangDeliverableInputs(order, assets, scope);
      const cards = addDeliverablesBatch(inputs, { focusStage: false });
      if (outputDirHandle && isOrderBound) {
        const saved = await saveDeliverableCardsToDirectory(cards);
        toast.success(`已存入成片墙并写入客单目录「${saved.folderLabel}」（${saved.saved} 张）`);
      } else {
        toast.success("已同步推入 KADA 成片墙（竖版摆台 + 横版跨页共 2 张）");
      }
      await finalizeExportMark(reqProjectId, exportSnap);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "同步成片墙失败");
    } finally {
      setExportBusy(false);
    }
  }, [addDeliverablesBatch, assets, captureExportSnapshot, finalizeExportMark, isOrderBound, order, outputDirHandle, saveDeliverableCardsToDirectory]);

  const handleNextCustomerWithRecipe = useCallback(() => {
    const currentRecipe = buildShopRecipeFromOrder(order, order.title);
    const nextOrder = applyShopRecipeToOrder(order, currentRecipe, true, boundOrderNo);
    resetOrderClean(nextOrder, "");
    clearOrderSessionNotes();
    setStepId("photo");
    toast.success("已保留当前光影墙、画框、文案与投影配方，请导入下一位客片");
  }, [boundOrderNo, clearOrderSessionNotes, order, resetOrderClean, setStepId]);

  return {
    cutoutDiagnostic,
    setCutoutDiagnostic,
    aiBusyLabel,
    exportBusy,
    lastExportReceipt,
    photoUploadError,
    clearOrderSessionNotes,
    handleSelectWallInsideEditor,
    handlePickMainFromRaw,
    handleUploadMainFile,
    handlePickSecondaryFromRaw,
    handleUploadSecondaryFile,
    handleUploadCustomCopyFile,
    handlePickSecondFromRaw,
    handleUploadDirectCutoutFile,
    unconfirmedFigure,
    markFigureUnconfirmed,
    handleRunAiFigure,
    handleRunAiGazeFix,
    handleRunAiTextEdit,
    handleUpdateFontSignature,
    handleUploadPaperOrPngSignature,
    handleExportZip,
    handleExportSingle,
    handleSaveToKadaDeliverables,
    handleNextCustomerWithRecipe,
  };
}
