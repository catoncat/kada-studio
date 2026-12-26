import {
  createInitialShiguangOrder, createInitialShiguangOrderForEdition,
  type ShiguangCutoutVersion, type ShiguangCutoutVersionSource, type ShiguangOrderState,
} from "@/data/shiguang-catalog";
import type { ShiguangWallLibrary } from "@/data/shiguang-wall-cards";
import { ensureOwnedManagedBlob, promoteImageUrlToObjectUrl, releaseCanvas } from "@/lib/image-memory";
import { requestShiguangPick } from "@/lib/shiguang-agent-client";
import { editionFor, frameFor, lookPatch, planLooks, type ShiguangClothing, type ShiguangFigureTry, type ShiguangLook } from "@/lib/shiguang-auto-plan";
import { measureClothing } from "@/lib/shiguang-clothing";
import { computeGazeVectorSummary, computeSceneGeometry, renderShiguangSceneToCanvas } from "@/lib/shiguang-compositor";
import { computeSubjectCenteredFrameCrop, getShiguangFrameInnerAspect } from "@/lib/shiguang-frame-crop";
import { captureShiguangPreviewThumb, ShiguangProjectDeletedError, type ShiguangPersistedJob } from "@/lib/shiguang-idb";
import { requestJevCutoutQc, requestJevGazeQc, requestJevPairRead, requestJevPhotoPrefill } from "@/lib/shiguang-jev-client";
import { loadHtmlImage, type CutoutResult } from "@/lib/shiguang-matting";
import { generateAiOutsideFigureCutout, generateAiStrictMattingCutout, ShiguangUpstreamResultUnknownError } from "@/lib/shiguang-order-actions";
import type { ShiguangOrderStore } from "@/lib/shiguang-order-store";
import { loadShiguangSceneAssets } from "@/lib/shiguang-scene-assets";
import { prefetchSignatureFont, renderFontSignatureToPng } from "@/lib/shiguang-typography";
import type { KadaSettings } from "@/types/kada";
import type { ShiguangJevPhotoPrefillResponse } from "@/types/shiguang-jev";

export const AUTO_CUTOUT_LABEL = "AI 自动出片";
export const GAZE_ISSUE = "眼神没有看向画框";
export const IDENTITY_ISSUE = "长相和原片不够像";

export class ShiguangLostLeadershipError extends Error {
  constructor() {
    super("当前标签页已失去编辑权，已停止发起生成请求");
    this.name = "ShiguangLostLeadershipError";
  }
}

export interface AutoPhotoInput {
  readonly url: string;
  readonly name: string;
  readonly rawId?: string;
}

export interface ShiguangQcOutcome {
  readonly status: "passed" | "failed" | "unavailable";
  readonly issues: readonly string[];
  readonly hasIdentityIssue: boolean;
  readonly thumb: string;
  readonly versionId: string;
  readonly sceneRevision: number;
}

export function compareQcOutcomes(first: ShiguangQcOutcome, second: ShiguangQcOutcome): "keep_first" | "prefer_second" {
  if (second.status === "unavailable" && first.status !== "unavailable") return "keep_first";
  if (first.status === "passed" && second.status !== "passed") return "keep_first";
  if (second.status === "passed" && first.status !== "passed") return "prefer_second";
  if (second.hasIdentityIssue && !first.hasIdentityIssue) return "keep_first";
  if (first.hasIdentityIssue && !second.hasIdentityIssue) return "prefer_second";
  return second.issues.length < first.issues.length ? "prefer_second" : "keep_first";
}

export function computeLayoutFingerprint(order: ShiguangOrderState): string {
  return JSON.stringify([order.wall, order.wallTone ?? null, order.mount, order.copy, order.framePresetId, order.frameTone ?? null]);
}

export function computeAutoInputFingerprint(order: ShiguangOrderState): string {
  return JSON.stringify([order.mainPhotoUrl, order.secondRefUrl, order.auto?.read?.scene ?? null]);
}

export function formatQcOutcomeNote(qc: ShiguangQcOutcome): string | undefined {
  if (qc.status === "unavailable") return "人物未能检查，请确认效果";
  if (qc.status === "failed" && qc.issues.length > 0) return `请留意：${qc.issues.join("、")}`;
  return undefined;
}

export function buildCutoutVersion(
  id: string, url: string, source: ShiguangCutoutVersionSource, label: string, order: ShiguangOrderState,
  meta?: { parentVersionId?: string; instruction?: string; pendingRawImageUrl?: string; qc?: ShiguangQcOutcome },
): ShiguangCutoutVersion {
  return {
    id, rawCutoutUrl: meta?.pendingRawImageUrl ? "" : url, displayCutoutUrl: url, source, label,
    createdAt: Date.now(), parentVersionId: meta?.parentVersionId, instruction: meta?.instruction,
    // generateAiTextEditCutout already flips a mirrored cutout before sending to AI.
    figureSource: order.figureSource, mirror: source === "ai-text-edit" ? false : Boolean(order.placement.mirror), defaultEyesOut: null,
    pendingRawImageUrl: meta?.pendingRawImageUrl, qcStatus: meta?.qc?.status, qcIssues: meta?.qc?.issues,
  };
}

export async function recordAutoTrace(
  store: ShiguangOrderStore, projectId: string, entry: ShiguangFigureTry, isNew: boolean, finalNote?: string, totalSeconds?: number,
): Promise<void> {
  await store.commitPatch(projectId, {
    source: "background-auto", immediate: true,
    apply: (cur) => {
      if (!cur.auto) return null;
      const prev = cur.auto.trace?.figures ?? [];
      const figures = isNew ? [...prev, entry] : [...prev.slice(0, -1), { ...prev.at(-1), ...entry }];
      return {
        auto: {
          ...cur.auto,
          ...(finalNote !== undefined ? { figureNote: finalNote } : {}),
          trace: { ...cur.auto.trace, figures, ...(totalSeconds ? { seconds: totalSeconds } : {}) },
        },
      };
    },
  }).catch(() => undefined);
}

const mergeClothing = (outside: ShiguangClothing | null, framed: ShiguangClothing | null): ShiguangClothing | null =>
  !outside ? framed : outside.hue !== null || !framed || framed.hue === null ? outside : { ...outside, hue: framed.hue, chroma: framed.chroma };
const isFullBodyRead = (res: ShiguangJevPhotoPrefillResponse) => res.recommendedFigureSource === "ai-matting";
const uid = (p: string) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

export interface PrepareAutoOrderDraftParams {
  readonly store: ShiguangOrderStore;
  readonly photos: readonly [AutoPhotoInput, AutoPhotoInput];
  readonly assignRoles: boolean;
  readonly customerName: string;
  readonly orderNo?: string;
  readonly library: ShiguangWallLibrary;
  readonly projectId?: string;
  readonly runLight?: <T>(fn: () => Promise<T>) => Promise<T>;
  readonly isCancelled?: () => boolean;
}

export interface PrepareAutoOrderDraftResult {
  readonly projectId: string;
  readonly order: ShiguangOrderState;
  readonly inputRevision: number;
  readonly applied: boolean;
}

/** 阶段 1：先克隆受管 Blob 并立即落盘初始草稿，再走轻量通道执行 Jev 识图回填；不抢占当前路由。 */
export async function prepareAutoOrderDraft(params: PrepareAutoOrderDraftParams): Promise<PrepareAutoOrderDraftResult> {
  const { store, photos, assignRoles, library, runLight = (fn) => fn(), isCancelled } = params;
  const customerName = params.customerName.trim();
  const orderNo = (params.orderNo ?? "").trim();
  const projectId = params.projectId || uid("sg");
  if (customerName) prefetchSignatureFont("zhimangxing");

  const [ownedFirstUrl, ownedSecondUrl] = await Promise.all([ensureOwnedManagedBlob(photos[0].url), ensureOwnedManagedBlob(photos[1].url)]);
  const ownedPhotos: readonly [AutoPhotoInput, AutoPhotoInput] = [{ ...photos[0], url: ownedFirstUrl }, { ...photos[1], url: ownedSecondUrl }];
  const existing = params.projectId ? await store.openProject(params.projectId, { background: true }) : null;
  let persistedSkeleton: ShiguangOrderState;
  if (existing) {
    const swapRes = await store.commitPatch(projectId, {
      source: "background-auto",
      immediate: true,
      apply: (cur) => ({
        customerName: customerName || cur.customerName,
        orderNo: orderNo || cur.orderNo,
        mainPhotoUrl: ownedPhotos[0].url,
        mainPhotoName: ownedPhotos[0].name,
        mainPhotoRawId: ownedPhotos[0].rawId,
        secondRefUrl: ownedPhotos[1].url,
        secondRefName: ownedPhotos[1].name,
        auto: { read: null, clothing: null, looks: [], trace: { figures: [] } },
        cutoutVersions: cur.cutoutVersions,
        activeCutoutVersionId: cur.activeCutoutVersionId,
        createdAt: cur.createdAt,
      }),
    });
    if (!swapRes.applied || !swapRes.order) {
      if (swapRes.reason === "deleted") throw new ShiguangProjectDeletedError(projectId);
      throw new Error("当前无法更新该制作单，请稍后重试");
    }
    persistedSkeleton = swapRes.order;
  } else {
    const baseSkeleton = createInitialShiguangOrder("01", projectId);
    const skeleton: ShiguangOrderState = {
      ...baseSkeleton, customerName, orderNo,
      mainPhotoUrl: ownedPhotos[0].url, mainPhotoName: ownedPhotos[0].name, mainPhotoRawId: ownedPhotos[0].rawId,
      secondRefUrl: ownedPhotos[1].url, secondRefName: ownedPhotos[1].name,
      auto: { read: null, clothing: null, looks: [], trace: { figures: [] } },
    };
    persistedSkeleton = await store.registerNewOrder(skeleton, { immediate: true });
  }
  const effectiveCustomerName = existing ? (customerName || existing.customerName) : customerName;
  if (effectiveCustomerName && !customerName) prefetchSignatureFont("zhimangxing");
  const baseInputRevision = persistedSkeleton.inputRevision ?? 1;
  if (isCancelled?.()) return { projectId, order: persistedSkeleton, inputRevision: baseInputRevision, applied: false };

  const nextPatch = await runLight(async () => {
    const [reads, read] = await Promise.all([
      Promise.all(ownedPhotos.map((photo) => requestJevPhotoPrefill(photo.url))),
      requestJevPairRead(ownedPhotos[0].url, ownedPhotos[1].url),
    ]);
    if (isCancelled?.()) return null;
    const swap = assignRoles && isFullBodyRead(reads[0]) && !isFullBodyRead(reads[1]);
    const [framed, outside] = swap ? [ownedPhotos[1], ownedPhotos[0]] : ownedPhotos;
    const [framedRead, outsideRead] = swap ? [reads[1], reads[0]] : reads;
    const [framedImg, outsideCloth, framedCloth] = await Promise.all([
      loadHtmlImage(framed.url).catch(() => null),
      measureClothing(outside.url, outsideRead.mainSubjectBox ?? null, outsideRead.mainEyesCenter ?? null).catch(() => null),
      measureClothing(framed.url, framedRead.mainSubjectBox ?? null, framedRead.mainEyesCenter ?? null).catch(() => null),
    ]);
    if (isCancelled?.()) return null;

    const clothing = mergeClothing(outsideCloth, framedCloth);
    const looks = planLooks(library, read, clothing);
    const outsideIsGroup = outsideRead.peopleKind === "group";
    const edition = editionFor(read, outsideIsGroup);
    const editionBase = edition === "standard" ? createInitialShiguangOrder("01", projectId) : createInitialShiguangOrderForEdition(edition, looks[0].wallId, projectId);
    const peopleKind = framedRead.peopleKind ?? "single";
    const eyesIn = framedRead.mainEyesCenter ?? null;
    const direction = framedRead.suggestedDirection ?? "front";
    const outsideTurn = outsideRead.suggestedDirection;
    const canKeepPose = isFullBodyRead(outsideRead) && (edition !== "standard" || outsideTurn === "left" || (outsideTurn === "right" && !outsideRead.hasReadableTextRisk));
    const frameFit = edition === "standard" && peopleKind === "group" ? "contain" : "cover";
    const signaturePng = effectiveCustomerName && editionBase.signature.kind === "font"
      ? await renderFontSignatureToPng(effectiveCustomerName, editionBase.signature.fontId, editionBase.signature.presetId).catch(() => "")
      : "";
    const frameCrop = (frameFit === "cover" && framedImg && computeSubjectCenteredFrameCrop({
      mainPhotoW: framedImg.naturalWidth, mainPhotoH: framedImg.naturalHeight,
      frameAspect: getShiguangFrameInnerAspect(looks[0].framePresetId), subjectBox: framedRead.mainSubjectBox, eyesIn,
    })) || editionBase.frameCrop;

    return {
      ...lookPatch(looks[0]), edition, auto: { read, clothing, looks, trace: { figures: [] } },
      mainPhotoUrl: framed.url, mainPhotoName: framed.name, mainPhotoRawId: framed.rawId,
      secondRefUrl: outside.url, secondRefName: outside.name, peopleKind,
      faceDirection: direction === "left" && framedRead.hasReadableTextRisk ? "front" : direction,
      frameFit, frameCrop, eyesIn,
      figureSource: (canKeepPose ? "ai-matting" : "ai") as ShiguangOrderState["figureSource"],
      placement: { ...editionBase.placement, mirror: canKeepPose && edition === "standard" && outsideTurn === "right", standingZone: (outsideIsGroup ? "couple" : "single") as "couple" | "single" },
      signature: editionBase.signature.kind === "font" ? { ...editionBase.signature, text: effectiveCustomerName, renderedDataUrl: signaturePng } : editionBase.signature,
    } satisfies Partial<ShiguangOrderState>;
  });

  if (!nextPatch) return { projectId, order: persistedSkeleton, inputRevision: baseInputRevision, applied: false };
  const commit = await store.commitPatch(projectId, { source: "background-auto", expectedInputRevision: baseInputRevision, immediate: true, apply: () => nextPatch });
  const finalOrder = commit.order ?? persistedSkeleton;
  return { projectId, order: finalOrder, inputRevision: finalOrder.inputRevision ?? baseInputRevision, applied: commit.applied };
}

export interface RunAutoWallPickParams {
  readonly store: ShiguangOrderStore;
  readonly projectId: string;
  readonly fromOrder: ShiguangOrderState;
  readonly library: ShiguangWallLibrary;
  readonly runLight?: <T>(fn: () => Promise<T>) => Promise<T>;
  readonly isCancelled?: () => boolean;
  readonly isLatest?: () => boolean;
}

/** 阶段 2：轻量通道执行 AI 选墙配色；回写前校验输入指纹与版面指纹，绝不覆盖用户已改版面。 */
export async function runAutoWallPickStage(params: RunAutoWallPickParams): Promise<{ readonly applied: boolean; readonly order: ShiguangOrderState | null }> {
  const { store, projectId, fromOrder, library, runLight = (fn) => fn(), isCancelled, isLatest } = params;
  const plan = fromOrder.auto;
  if (!plan || isCancelled?.()) return { applied: false, order: null };
  const startFingerprint = computeAutoInputFingerprint(fromOrder);
  const startLayoutKey = computeLayoutFingerprint(fromOrder);

  return runLight(async () => {
    const pick = await requestShiguangPick(fromOrder, plan, library).catch(() => null);
    if (!pick || pick.looks.length === 0 || isCancelled?.() || (isLatest && !isLatest())) return { applied: false, order: null };
    const looks: readonly ShiguangLook[] = pick.looks.map((look) => ({
      ...look, framePresetId: frameFor(plan.read, library.cards.find((card) => card.style.id === look.wallId)?.tone ?? "light"),
    }));
    const commit = await store.commitPatch(projectId, {
      source: "background-auto", immediate: true,
      apply: (current) => {
        if (!current.auto || computeAutoInputFingerprint(current) !== startFingerprint) return null;
        return {
          ...(computeLayoutFingerprint(current) === startLayoutKey ? lookPatch(looks[0]) : {}),
          auto: { ...current.auto, looks, trace: { figures: [], ...current.auto.trace, saw: pick.saw || undefined, compared: undefined } },
        };
      },
    });
    return { applied: commit.applied, order: commit.order };
  });
}

/** 阶段 4：统一离屏素材加载并渲染 3200×1600 跨页质检，返回显式三态。 */
export async function runOffscreenFigureQc(
  order: ShiguangOrderState, versionId: string, sceneRevision: number, cutoutUrlOverride?: string,
): Promise<ShiguangQcOutcome> {
  const cutoutUrl = cutoutUrlOverride ?? order.cutoutDataUrl;
  if (!cutoutUrl || typeof document === "undefined") {
    return { status: "unavailable", issues: [], hasIdentityIssue: false, thumb: "", versionId, sceneRevision };
  }
  const assets = await loadShiguangSceneAssets(order, cutoutUrl);
  const canvas = document.createElement("canvas");
  canvas.width = 3200;
  canvas.height = 1600;
  try {
    renderShiguangSceneToCanvas(canvas, "crosspage", order, assets, { showGazeGuide: false, showSeamGuide: false, previewBg: "wall" });
    const thumb = captureShiguangPreviewThumb(canvas);
    const [cutout, gaze] = await Promise.all([
      requestJevCutoutQc(cutoutUrl, order.secondRefUrl),
      order.edition === "standard"
        ? requestJevGazeQc(canvas, computeSceneGeometry(canvas.width, canvas.height, order, assets))
        : Promise.resolve(null),
    ]);
    const issues = [
      (cutout.garmentEatenProb ?? 0) >= 0.5 && "衣服或头发有缺损",
      (cutout.backdropRemnantProb ?? 0) >= 0.5 && "边缘残留了原来的背景",
      (cutout.feetGroundedProb ?? 1) < 0.5 && "脚没有完整露出",
      (cutout.samePersonProb ?? 1) < 0.5 && IDENTITY_ISSUE,
      gaze && ((gaze.lookingAtCameraProb ?? 0) >= 0.55 || (gaze.gazeTowardFrameProb ?? 1) < 0.5) && GAZE_ISSUE,
    ].filter((issue): issue is string => typeof issue === "string");
    const complete = cutout.available && (!gaze || gaze.available);
    const status: ShiguangQcOutcome["status"] = issues.length > 0 ? "failed" : complete ? "passed" : "unavailable";
    return { status, issues, hasIdentityIssue: issues.includes(IDENTITY_ISSUE), thumb, versionId, sceneRevision };
  } catch {
    return { status: "unavailable", issues: [], hasIdentityIssue: false, thumb: "", versionId, sceneRevision };
  } finally {
    releaseCanvas(canvas);
  }
}

export interface AutoComposeStageHost {
  readonly store: ShiguangOrderStore;
  readonly projectId: string;
  readonly initialJob: ShiguangPersistedJob;
  readonly photos: readonly [AutoPhotoInput, AutoPhotoInput];
  readonly assignRoles: boolean;
  readonly customerName: string;
  readonly orderNo?: string;
  readonly library: ShiguangWallLibrary;
  readonly settings: KadaSettings;
  readonly allowAutoRedo: boolean;
  readonly runLight: <T>(fn: () => Promise<T>) => Promise<T>;
  readonly isCancelled: () => boolean;
  readonly isDeleted: () => boolean;
  readonly shouldStopRedo: () => boolean;
  readonly onDraftReady?: (projectId: string, order: ShiguangOrderState) => void;
  readonly setAgentBusy: (busy: boolean) => void;
  readonly setFigureStep: (step: "make" | "check" | undefined) => void;
  readonly markRedoStarted: () => void;
  readonly writeJob: (job: ShiguangPersistedJob, strict?: boolean) => Promise<void>;
  readonly dispatchFigure: (job: ShiguangPersistedJob, run: (onStatus: (s: string | undefined) => void) => Promise<CutoutResult>, beforeSend: () => Promise<void>, stopCheck?: () => boolean) => Promise<{ job: ShiguangPersistedJob; result: CutoutResult | null }>;
  readonly commitVersion: (job: ShiguangPersistedJob, version: ShiguangCutoutVersion, expectedInputRevision: number, autoSelect: boolean, extra?: { extraPatch?: Partial<ShiguangOrderState>; previewThumbUrl?: string; thumbOrderRevision?: number }) => Promise<boolean>;
  readonly cancelQueuedMsg: string;
  readonly onJobUpdated: (job: ShiguangPersistedJob) => void;
  readonly onError: (job: ShiguangPersistedJob, err: unknown, prefix: string) => Promise<void>;
}

/** 串联 阶段 1 -> 并行 阶段 2/3 -> 阶段 4 质检 -> 阶段 5 可选有偿重做。 */
export async function executeAutoComposeStages(host: AutoComposeStageHost): Promise<void> {
  const { store, projectId, allowAutoRedo, runLight, isCancelled, isDeleted } = host;
  let job = host.initialJob;
  let pass1Version: ShiguangCutoutVersion | null = null;
  let note: string | undefined;
  const startedAt = Date.now();
  const syncJob = async (next: ShiguangPersistedJob) => { job = next; host.onJobUpdated(next); await host.writeJob(next); };
  try {
    const draft = await prepareAutoOrderDraft({
      store, photos: host.photos, assignRoles: host.assignRoles, customerName: host.customerName,
      orderNo: host.orderNo, library: host.library, projectId, runLight, isCancelled,
    });
    const workOrder = draft.order;
    const figureInputRev = draft.inputRevision;
    await syncJob({ ...job, inputRevision: figureInputRev, inputRefs: [workOrder.mainPhotoUrl, workOrder.secondRefUrl].filter(Boolean), stage: "make", updatedAt: Date.now() });
    if (isCancelled()) {
      if (!isDeleted()) await syncJob({ ...job, status: "cancelled", errorMessage: host.cancelQueuedMsg, updatedAt: Date.now() });
      return;
    }
    host.onDraftReady?.(projectId, workOrder);
    host.setAgentBusy(true);
    const wallPickPromise = runAutoWallPickStage({ store, projectId, fromOrder: workOrder, library: host.library, runLight, isCancelled })
      .finally(() => host.setAgentBusy(false));
    const gaze = computeGazeVectorSummary(workOrder, await loadShiguangSceneAssets(workOrder, ""));
    const runPass = async (attempt: 1 | 2, target: ShiguangOrderState) => {
      if (!store.isLeader()) return null;
      job = { ...job, stage: attempt === 1 ? "make" : "redo-make", attempt };
      host.onJobUpdated(job);
      const res = await host.dispatchFigure(
        job,
        (onStatus) => {
          if (!store.isLeader()) throw new ShiguangLostLeadershipError();
          return target.figureSource === "ai-matting"
            ? generateAiStrictMattingCutout(target, host.settings, onStatus)
            : generateAiOutsideFigureCutout(target, gaze, host.settings, onStatus);
        },
        async () => { if (attempt === 2) host.markRedoStarted(); await recordAutoTrace(store, projectId, {}, true); },
        attempt === 2 ? host.shouldStopRedo : undefined,
      );
      job = res.job; host.onJobUpdated(job);
      return res.result;
    };
    const checkPass = async (stage: "check" | "redo-check", verId: string, url: string, target: ShiguangOrderState, sec: number) => {
      host.setFigureStep("check");
      await syncJob({ ...job, stage, status: "queued", updatedAt: Date.now() });
      await recordAutoTrace(store, projectId, { seconds: sec }, false);
      await wallPickPromise;
      const cur = (await store.openProject(projectId, { background: true })) ?? target;
      const qc = await runOffscreenFigureQc({ ...cur, cutoutDataUrl: url, figureSource: target.figureSource, placement: { ...cur.placement, mirror: target.placement.mirror } }, verId, cur.orderRevision ?? 1, url);
      await recordAutoTrace(store, projectId, { issues: qc.status === "unavailable" ? null : qc.issues }, false);
      return { cur, qc };
    };

    const p1Start = Date.now();
    const res1 = await runPass(1, workOrder);
    if (!res1) {
      if (!isDeleted() && store.isLeader()) await syncJob({ ...job, status: "cancelled", errorMessage: host.cancelQueuedMsg, updatedAt: Date.now() });
      return;
    }
    const p1Url = await ensureOwnedManagedBlob(promoteImageUrlToObjectUrl(res1.dataUrl) || res1.dataUrl);
    pass1Version = buildCutoutVersion(uid("ver_p1"), p1Url, "auto-first", AUTO_CUTOUT_LABEL, workOrder);
    if (!(await host.commitVersion(job, pass1Version, figureInputRev, !isCancelled()))) return;
    const { qc: qc1 } = await checkPass("check", pass1Version.id, p1Url, workOrder, Math.round((Date.now() - p1Start) / 1000));
    note = formatQcOutcomeNote(qc1);
    await store.commitPatch(projectId, {
      source: "background-jev", immediate: true, previewThumbUrl: qc1.thumb || undefined,
      apply: (cur) => cur.cutoutVersions?.some((v) => v.id === pass1Version?.id)
        ? { cutoutVersions: cur.cutoutVersions.map((v) => (v.id === pass1Version?.id ? { ...v, qcStatus: qc1.status, qcIssues: qc1.issues } : v)) }
        : null,
    }).catch(() => undefined);

    if (allowAutoRedo && qc1.status === "failed" && qc1.issues.length > 0 && !isCancelled() && !host.shouldStopRedo()) {
      const repose = qc1.issues.includes(GAZE_ISSUE);
      const redoOrder: ShiguangOrderState = {
        ...workOrder,
        ...(repose ? { figureSource: "ai" as const, placement: { ...workOrder.placement, mirror: false } } : {}),
        extraFigureNotes: [workOrder.extraFigureNotes.trim(), `上一次生成的问题：${qc1.issues.join("、")}，这次务必避免`].filter(Boolean).join("；"),
      };
      await syncJob({ ...job, stage: "redo-queued", status: "queued", attempt: 2, updatedAt: Date.now() });
      const p2Start = Date.now();
      const res2 = await runPass(2, redoOrder);
      if (!res2 && !store.isLeader()) return;
      if (res2) {
        const p2Url = await ensureOwnedManagedBlob(promoteImageUrlToObjectUrl(res2.dataUrl) || res2.dataUrl);
        const p2Id = uid("ver_p2");
        const { cur: cur2, qc: qc2 } = await checkPass("redo-check", p2Id, p2Url, redoOrder, Math.round((Date.now() - p2Start) / 1000));
        const preferSecond = compareQcOutcomes(qc1, qc2) === "prefer_second";
        const pass2Version = buildCutoutVersion(p2Id, p2Url, "auto-qc-redo", AUTO_CUTOUT_LABEL, redoOrder, { parentVersionId: pass1Version.id, qc: qc2 });
        const canSelect = preferSecond && !isCancelled() && cur2.activeCutoutVersionId === pass1Version.id && (cur2.inputRevision ?? 1) === figureInputRev;
        const ok2 = await host.commitVersion(job, pass2Version, figureInputRev, canSelect, {
          extraPatch: canSelect ? { figureSource: redoOrder.figureSource, placement: { ...cur2.placement, mirror: redoOrder.placement.mirror } } : undefined,
          previewThumbUrl: canSelect ? qc2.thumb : undefined,
          thumbOrderRevision: canSelect ? (cur2.orderRevision ?? 1) + 1 : undefined,
        });
        if (!ok2) return;
        if (preferSecond) note = formatQcOutcomeNote(qc2);
      }
    }
    await wallPickPromise;
    await recordAutoTrace(store, projectId, {}, false, note ?? "", Math.round((Date.now() - startedAt) / 1000));
    if (!isDeleted()) await syncJob({ ...job, status: isCancelled() ? "cancelled" : "completed", stage: "done", updatedAt: Date.now() });
  } catch (err) {
    if (isDeleted() || err instanceof ShiguangLostLeadershipError || !store.isLeader()) return;
    await host.onError(job, err, pass1Version ? "重新生成" : "人物生成");
    const unknown = err instanceof ShiguangUpstreamResultUnknownError;
    const errNote = pass1Version
      ? (unknown ? "重新生成的结果待确认" : `重新生成失败。${note ?? ""}`)
      : (unknown ? "人物结果待确认" : `人物生成失败：${err instanceof Error ? err.message : "请稍后再试"}`);
    await recordAutoTrace(store, projectId, { failed: unknown ? "unknown" : "failed" }, false, errNote);
  }
}
