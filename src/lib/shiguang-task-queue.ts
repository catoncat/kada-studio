"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { ShiguangCutoutVersion, ShiguangCutoutVersionSource, ShiguangOrderState } from "@/data/shiguang-catalog";
import type { ShiguangWallLibrary } from "@/data/shiguang-wall-cards";
import { ensureOwnedManagedBlob, promoteImageUrlToObjectUrl } from "@/lib/image-memory";
import {
  AUTO_CUTOUT_LABEL, buildCutoutVersion, executeAutoComposeStages, type AutoPhotoInput,
} from "@/lib/shiguang-auto-runner";
import {
  deleteShiguangJob, getShiguangJob, listShiguangJobs, markInflightJobsInterrupted,
  putShiguangJob, ShiguangProjectDeletedError, type ShiguangJobKind, type ShiguangJobStatus, type ShiguangPersistedJob,
} from "@/lib/shiguang-idb";
import { normalizeOutsideCutout, type CutoutResult } from "@/lib/shiguang-matting";
import {
  generateAiGazeFixedCutout, generateAiOutsideFigureCutout, generateAiStrictMattingCutout,
  generateAiTextEditCutout, renderShiguangCompositeReference, ShiguangLocalPersistError,
  ShiguangPostProcessError, ShiguangUpstreamResultUnknownError, textEditNeedsSceneReference,
} from "@/lib/shiguang-order-actions";
import { getShiguangOrderStore, type ShiguangOrderStore } from "@/lib/shiguang-order-store";
import { loadShiguangSceneAssets } from "@/lib/shiguang-scene-assets";
import type { GazeVectorSummary } from "@/lib/shiguang-prompts";
import type { KadaSettings } from "@/types/kada";

export const MAX_IMAGE_GEN_CONCURRENCY = 2;
export const MAX_LIGHT_CONCURRENCY = 3;
export type SingleFigureJobKind = Exclude<ShiguangJobKind, "auto-compose">;

const UNKNOWN_NOTE = "已发出请求但未收到结果，无法自动取回，重新生成可能产生新费用";
const CANCEL_QUEUED_MSG = "已取消排队任务，未发出请求，不会产生费用";
const CANCEL_INFLIGHT_MSG = "请求已发往生成服务，停止等待不保证免计费";
const CANCEL_REDO_MSG = "已取消自动重做，当前轮次完成后将停止";
const ATTENTION_STATUSES = new Set<ShiguangJobStatus>(["interrupted_unconfirmed", "postprocess_failed", "persist_failed"]);
const PROTECTED_STATUSES = new Set<ShiguangJobStatus>(["queued", "inflight", "interrupted_unconfirmed", "postprocess_failed", "persist_failed"]);

class AsyncSemaphore {
  private readonly limit: number;
  private running = 0;
  private readonly waiters: Array<() => void> = [];
  constructor(limit: number) { this.limit = Math.max(1, limit); }
  acquire(): Promise<void> {
    if (this.running < this.limit) { this.running += 1; return Promise.resolve(); }
    return new Promise((resolve) => { this.waiters.push(() => { this.running += 1; resolve(); }); });
  }
  release(): void { this.running = Math.max(0, this.running - 1); this.waiters.shift()?.(); }
  async run<T>(fn: () => Promise<T>): Promise<T> { await this.acquire(); try { return await fn(); } finally { this.release(); } }
}

interface JobRuntimeCtrl {
  cancelled: boolean; deleted: boolean; stopRedoOnly: boolean; sentToUpstream: boolean;
  redoStarted: boolean; settled: boolean; agentBusy: boolean;
  figureStep?: "make" | "check"; figureSince?: number; figureStatus?: string;
}

interface PendingPersistEntry {
  readonly projectId: string; readonly version: ShiguangCutoutVersion; readonly expectedInputRevision: number;
  readonly autoSelectIfMatching: boolean; readonly extraPatch?: Partial<ShiguangOrderState>;
  readonly previewThumbUrl?: string; readonly thumbOrderRevision?: number;
}

export interface ShiguangProjectTaskState {
  readonly projectId: string; readonly activeJobId?: string; readonly activeKind?: ShiguangJobKind;
  readonly activeStage?: string; readonly status: ShiguangJobStatus | "idle"; readonly statusNote?: string;
  readonly agentBusy: boolean; readonly figureStep?: "make" | "check"; readonly figureSince?: number;
  readonly figureStatus?: string; readonly hasUnconfirmed: boolean; readonly hasPostProcessFailed: boolean;
  readonly hasPersistFailed: boolean; readonly canStopRedo: boolean; readonly attentionJobId?: string;
}

export interface ShiguangTaskQueueSnapshot {
  readonly accountId: string; readonly hydrated: boolean; readonly jobs: readonly ShiguangPersistedJob[];
  readonly activeCount: number; readonly queuedCount: number; readonly attentionCount: number;
  readonly projectStates: Readonly<Record<string, ShiguangProjectTaskState>>;
}

export interface EnqueueAutoComposeParams {
  readonly photos: readonly [AutoPhotoInput, AutoPhotoInput]; readonly assignRoles: boolean;
  readonly customerName: string; readonly orderNo?: string; readonly library: ShiguangWallLibrary;
  readonly settings: KadaSettings; readonly projectId?: string; readonly allowAutoRedo?: boolean;
  readonly onDraftReady?: (projectId: string, order: ShiguangOrderState) => void;
}

export interface EnqueueFigureJobParams {
  readonly projectId: string; readonly kind: SingleFigureJobKind; readonly settings: KadaSettings;
  readonly instruction?: string; readonly gazeSummary?: GazeVectorSummary | null;
  readonly sceneDataUrl?: string; readonly confirmedRetryUnknown?: boolean;
}

const uid = (p: string) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
const statusLabel = (s: string | undefined) => (!s || s === "正在生成" ? undefined : s);
const newCtrl = (): JobRuntimeCtrl => ({
  cancelled: false, deleted: false, stopRedoOnly: false, sentToUpstream: false,
  redoStarted: false, settled: false, agentBusy: false,
});
const figureJobLabel = (k: SingleFigureJobKind) =>
  k === "ai-matting" ? "AI 锁姿精抠" : k === "ai-gaze-fix" ? "AI 视线纠偏" : k === "ai-text-edit" ? "AI 文字调整" : "AI 全身对望";

export class ShiguangTaskQueue {
  readonly accountId: string;
  private readonly imageGenSem = new AsyncSemaphore(MAX_IMAGE_GEN_CONCURRENCY);
  private readonly lightSem = new AsyncSemaphore(MAX_LIGHT_CONCURRENCY);
  private readonly jobs = new Map<string, ShiguangPersistedJob>();
  private readonly ctrls = new Map<string, JobRuntimeCtrl>();
  private readonly activeFigureOwnerByProject = new Map<string, string>();
  private readonly pendingPersistResults = new Map<string, PendingPersistEntry>();
  private readonly listeners = new Set<() => void>();
  private hydratePromise: Promise<void> | null = null;
  private hydrated = false;
  private disposed = false;
  private snapshotCache: ShiguangTaskQueueSnapshot;
  private readonly onBeforeUnload = (ev: BeforeUnloadEvent) => {
    if (this.hasInflightWork()) { ev.preventDefault(); ev.returnValue = ""; }
  };

  constructor(accountId: string) {
    this.accountId = accountId || "default";
    this.snapshotCache = this.buildSnapshot();
    if (typeof window !== "undefined") window.addEventListener("beforeunload", this.onBeforeUnload);
  }

  private getStore = (): ShiguangOrderStore => getShiguangOrderStore(this.accountId);
  getSnapshot = (): ShiguangTaskQueueSnapshot => this.snapshotCache;
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  hasInflightWork = (): boolean =>
    Array.from(this.jobs.values()).some((j) => j.status === "inflight")
    || Array.from(this.ctrls.values()).some((c) => c.sentToUpstream && !c.settled);

  hydrate(): Promise<void> {
    if (this.hydrated) return Promise.resolve();
    if (this.hydratePromise) return this.hydratePromise;
    this.hydratePromise = (async () => {
      await markInflightJobsInterrupted(this.accountId).catch(() => []);
      const listed = await listShiguangJobs(this.accountId).catch(() => []);
      for (const job of listed) if (!this.jobs.has(job.jobId)) this.jobs.set(job.jobId, job);
      this.hydrated = true;
      this.syncProtectedProjects();
      this.notify();
    })().finally(() => { this.hydratePromise = null; });
    return this.hydratePromise;
  }

  private syncProtectedProjects(): void {
    const ids = new Set<string>();
    for (const job of this.jobs.values()) if (PROTECTED_STATUSES.has(job.status)) ids.add(job.projectId);
    for (const entry of this.pendingPersistResults.values()) ids.add(entry.projectId);
    this.getStore().setProtectedProjectIds(ids);
  }

  private async ensureCanEnqueue(projectId: string, requireNoUnconfirmed = false, confirmedRetryUnknown = false): Promise<ShiguangOrderStore> {
    await this.hydrate();
    const store = this.getStore();
    await store.tabLock.ready();
    if (!store.tabLock.isLeader()) throw new Error("当前标签页为只读模式，请先接管编辑权");
    if (this.activeFigureOwnerByProject.has(projectId)) throw new Error("该制作单正在处理中，请等待完成或先停止");
    if (requireNoUnconfirmed && !confirmedRetryUnknown) {
      if (Array.from(this.jobs.values()).some((j) => j.projectId === projectId && j.status === "interrupted_unconfirmed")) {
        throw new Error("该制作单有未确认结果的请求，重新生成可能产生新费用，请先确认");
      }
    }
    return store;
  }

  private async writeJob(job: ShiguangPersistedJob, ctrl?: JobRuntimeCtrl, strict = false): Promise<void> {
    if (ctrl?.deleted) return;
    this.jobs.set(job.jobId, job);
    this.syncProtectedProjects();
    this.notify();
    try {
      await putShiguangJob(this.accountId, job);
    } catch (err) {
      if (err instanceof ShiguangProjectDeletedError) {
        if (ctrl) { ctrl.deleted = true; ctrl.cancelled = true; }
        this.jobs.delete(job.jobId);
        this.syncProtectedProjects();
        this.notify();
      }
      if (strict) throw err;
    }
  }

  private async commitAndTrack(job: ShiguangPersistedJob, entry: PendingPersistEntry): Promise<boolean> {
    try {
      await this.getStore().commitCutoutVersion(entry.projectId, entry.version, {
        expectedInputRevision: entry.expectedInputRevision, autoSelectIfMatching: entry.autoSelectIfMatching,
        extraPatch: entry.extraPatch, previewThumbUrl: entry.previewThumbUrl, thumbOrderRevision: entry.thumbOrderRevision,
      });
      this.pendingPersistResults.delete(job.jobId);
      return true;
    } catch (err) {
      if (err instanceof ShiguangProjectDeletedError) { this.pendingPersistResults.delete(job.jobId); return false; }
      this.pendingPersistResults.set(job.jobId, entry);
      const msg = err instanceof ShiguangLocalPersistError ? err.message : "本地保存失败，当前画面仍保留在内存中，请释放空间后重试";
      await this.writeJob({ ...job, status: "persist_failed", errorMessage: msg, updatedAt: Date.now() });
      return false;
    }
  }

  private releaseOwnership(projectId: string, jobId: string, ctrl: JobRuntimeCtrl): void {
    ctrl.settled = true; ctrl.figureStep = undefined; ctrl.figureStatus = undefined; ctrl.agentBusy = false;
    this.ctrls.delete(jobId);
    if (this.activeFigureOwnerByProject.get(projectId) === jobId) this.activeFigureOwnerByProject.delete(projectId);
    this.syncProtectedProjects();
    this.notify();
  }

  private async dispatchFigureCall(
    job: ShiguangPersistedJob, ctrl: JobRuntimeCtrl,
    run: (onStatus: (s: string | undefined) => void) => Promise<CutoutResult>,
    onBeforeSend: () => Promise<void>, stopRedoCheck?: () => boolean,
  ): Promise<{ job: ShiguangPersistedJob; result: CutoutResult | null }> {
    await this.imageGenSem.acquire();
    try {
      if (ctrl.cancelled || ctrl.deleted || stopRedoCheck?.()) return { job, result: null };
      await onBeforeSend();
      const nextJob: ShiguangPersistedJob = { ...job, status: "inflight", updatedAt: Date.now() };
      await this.writeJob(nextJob, ctrl, true);
      ctrl.figureStep = "make"; ctrl.figureSince = Date.now(); ctrl.figureStatus = undefined; ctrl.sentToUpstream = true;
      this.notify();
      const res = await run((s) => { ctrl.figureStatus = statusLabel(s); this.notify(); });
      ctrl.sentToUpstream = false;
      return { job: nextJob, result: res };
    } finally {
      this.imageGenSem.release();
    }
  }

  private async handleJobError(job: ShiguangPersistedJob, ctrl: JobRuntimeCtrl, err: unknown, prefix: string): Promise<void> {
    if (err instanceof ShiguangProjectDeletedError || ctrl.deleted) return;
    const now = Date.now();
    if (err instanceof ShiguangUpstreamResultUnknownError) {
      await this.writeJob({ ...job, status: "interrupted_unconfirmed", requestId: err.requestId, errorMessage: UNKNOWN_NOTE, updatedAt: now }, ctrl);
    } else if (err instanceof ShiguangPostProcessError) {
      const ownedRaw = await ensureOwnedManagedBlob(err.rawResultUrl).catch(() => err.rawResultUrl);
      await this.writeJob({ ...job, status: "postprocess_failed", rawResultUrl: ownedRaw, requestId: err.requestId, errorMessage: err.message, updatedAt: now }, ctrl);
    } else {
      await this.writeJob({ ...job, status: "failed", errorMessage: `${prefix}失败：${err instanceof Error ? err.message : "请稍后再试"}`, updatedAt: now }, ctrl);
    }
  }

  async enqueueAutoCompose(params: EnqueueAutoComposeParams): Promise<{ readonly jobId: string; readonly projectId: string }> {
    const projectId = params.projectId || uid("sg");
    const store = await this.ensureCanEnqueue(projectId);
    const jobId = uid("job");
    const ctrl = newCtrl();
    this.ctrls.set(jobId, ctrl);
    this.activeFigureOwnerByProject.set(projectId, jobId);
    const now = Date.now();
    let activeJob: ShiguangPersistedJob = {
      jobId, accountId: this.accountId, projectId, kind: "auto-compose", stage: "prepare",
      status: "queued", inputRevision: 1, inputRefs: [], startedAt: now, updatedAt: now,
      allowAutoRedo: params.allowAutoRedo ?? true, attempt: 1,
    };
    this.jobs.set(jobId, activeJob);
    this.syncProtectedProjects();
    this.notify();
    void executeAutoComposeStages({
      store, projectId, initialJob: activeJob, photos: params.photos, assignRoles: params.assignRoles,
      customerName: params.customerName, orderNo: params.orderNo, library: params.library, settings: params.settings,
      allowAutoRedo: params.allowAutoRedo ?? true, runLight: (fn) => this.lightSem.run(fn),
      isCancelled: () => ctrl.cancelled || ctrl.deleted, isDeleted: () => ctrl.deleted,
      shouldStopRedo: () => ctrl.stopRedoOnly, onDraftReady: params.onDraftReady,
      setAgentBusy: (busy) => { ctrl.agentBusy = busy; this.notify(); },
      setFigureStep: (step) => { ctrl.figureStep = step; ctrl.figureSince = Date.now(); ctrl.figureStatus = undefined; this.notify(); },
      markRedoStarted: () => { ctrl.redoStarted = true; },
      onJobUpdated: (next) => { activeJob = next; },
      writeJob: (next, strict) => this.writeJob(next, ctrl, strict),
      dispatchFigure: (next, run, before, stop) => this.dispatchFigureCall(next, ctrl, run, before, stop),
      commitVersion: (next, version, expectedInputRevision, autoSelectIfMatching, extra) =>
        this.commitAndTrack(next, { projectId, version, expectedInputRevision, autoSelectIfMatching, ...extra }),
      cancelQueuedMsg: CANCEL_QUEUED_MSG,
      onError: (next, err, prefix) => this.handleJobError(next, ctrl, err, prefix),
    }).finally(() => this.releaseOwnership(projectId, activeJob.jobId, ctrl));
    return { jobId, projectId };
  }

  async enqueueFigureJob(params: EnqueueFigureJobParams): Promise<string> {
    const store = await this.ensureCanEnqueue(params.projectId, true, params.confirmedRetryUnknown);
    const order = await store.openProject(params.projectId);
    if (!order) throw new Error("未找到该制作单");
    const jobId = uid("job");
    const ctrl = newCtrl();
    this.ctrls.set(jobId, ctrl);
    this.activeFigureOwnerByProject.set(params.projectId, jobId);
    const now = Date.now();
    const needsCutout = params.kind === "ai-gaze-fix" || params.kind === "ai-text-edit";
    const job: ShiguangPersistedJob = {
      jobId, accountId: this.accountId, projectId: params.projectId, kind: params.kind, stage: "queued", status: "queued",
      inputRevision: order.inputRevision ?? 1, inputRefs: [order.mainPhotoUrl, order.secondRefUrl, needsCutout ? order.cutoutDataUrl : ""].filter(Boolean),
      startedAt: now, updatedAt: now, instruction: params.instruction, parentVersionId: order.activeCutoutVersionId, attempt: 1,
    };
    await this.writeJob(job, ctrl);
    void this.runSingleFigure(job, ctrl, order, params);
    return jobId;
  }

  private async runSingleFigure(initialJob: ShiguangPersistedJob, ctrl: JobRuntimeCtrl, order: ShiguangOrderState, params: EnqueueFigureJobParams): Promise<void> {
    let job = initialJob;
    try {
      let sceneDataUrl = params.sceneDataUrl ?? "";
      if (params.kind === "ai-text-edit" && !sceneDataUrl && params.instruction && textEditNeedsSceneReference(params.instruction)) {
        sceneDataUrl = await this.lightSem.run(async () => renderShiguangCompositeReference(order, await loadShiguangSceneAssets(order))).catch(() => "");
      }
      const d = await this.dispatchFigureCall(
        { ...job, stage: "make" }, ctrl,
        (onStatus) => params.kind === "ai-matting" ? generateAiStrictMattingCutout(order, params.settings, onStatus)
          : params.kind === "ai-gaze-fix" ? generateAiGazeFixedCutout(order, params.gazeSummary ?? null, params.settings)
            : params.kind === "ai-text-edit" ? generateAiTextEditCutout(order, params.instruction ?? "", sceneDataUrl, params.settings, onStatus)
              : generateAiOutsideFigureCutout(order, params.gazeSummary ?? null, params.settings, onStatus),
        async () => undefined,
      );
      job = d.job;
      if (!d.result) {
        if (!ctrl.deleted) await this.writeJob({ ...job, status: "cancelled", errorMessage: CANCEL_QUEUED_MSG, updatedAt: Date.now() }, ctrl);
        return;
      }
      const ownedUrl = await ensureOwnedManagedBlob(promoteImageUrlToObjectUrl(d.result.dataUrl) || d.result.dataUrl);
      const version = buildCutoutVersion(uid(`ver_${params.kind}`), ownedUrl, params.kind, figureJobLabel(params.kind), order, {
        parentVersionId: job.parentVersionId, instruction: params.instruction,
      });
      if (!(await this.commitAndTrack(job, { projectId: job.projectId, version, expectedInputRevision: job.inputRevision, autoSelectIfMatching: !ctrl.cancelled }))) return;
      if (!ctrl.deleted) await this.writeJob({ ...job, status: ctrl.cancelled ? "cancelled" : "completed", stage: "done", updatedAt: Date.now() }, ctrl);
    } catch (err) {
      await this.handleJobError(job, ctrl, err, figureJobLabel(params.kind));
    } finally {
      this.releaseOwnership(job.projectId, job.jobId, ctrl);
    }
  }

  async retryPostProcess(jobId: string, mode: "rematte" | "use-raw"): Promise<boolean> {
    await this.hydrate();
    const job = this.jobs.get(jobId) ?? (await getShiguangJob(this.accountId, jobId));
    if (!job || job.status !== "postprocess_failed" || !job.rawResultUrl) return false;
    const order = await this.getStore().openProject(job.projectId);
    if (!order) return false;
    try {
      const nextUrl = mode === "rematte"
        ? await ensureOwnedManagedBlob(promoteImageUrlToObjectUrl((await normalizeOutsideCutout(job.rawResultUrl)).dataUrl))
        : await ensureOwnedManagedBlob(job.rawResultUrl);
      const source: ShiguangCutoutVersionSource = job.kind === "auto-compose" ? (job.attempt === 2 ? "auto-qc-redo" : "auto-first") : job.kind;
      const version = buildCutoutVersion(uid("ver_rec"), nextUrl, source, job.kind === "auto-compose" ? AUTO_CUTOUT_LABEL : figureJobLabel(job.kind), order, {
        parentVersionId: job.parentVersionId, instruction: job.instruction, pendingRawImageUrl: mode === "use-raw" ? job.rawResultUrl : undefined,
      });
      if (!(await this.commitAndTrack(job, { projectId: job.projectId, version, expectedInputRevision: job.inputRevision, autoSelectIfMatching: true }))) return false;
      await this.writeJob({ ...job, status: "completed", errorMessage: undefined, updatedAt: Date.now() });
      return true;
    } catch (err) {
      await this.writeJob({ ...job, errorMessage: err instanceof Error ? err.message : "本地重试失败", updatedAt: Date.now() });
      return false;
    }
  }

  async retryPersistJob(jobId: string): Promise<boolean> {
    const entry = this.pendingPersistResults.get(jobId);
    const job = this.jobs.get(jobId);
    if (!entry || !job) return false;
    const ok = await this.commitAndTrack(job, entry);
    if (ok) await this.writeJob({ ...job, status: "completed", errorMessage: undefined, updatedAt: Date.now() });
    return ok;
  }

  async dismissJob(jobId: string): Promise<void> {
    const job = this.jobs.get(jobId);
    if (job && (job.status === "queued" || job.status === "inflight")) return;
    this.pendingPersistResults.delete(jobId);
    this.jobs.delete(jobId);
    await deleteShiguangJob(this.accountId, jobId).catch(() => undefined);
    this.syncProtectedProjects();
    this.notify();
  }

  async cancelJob(jobId: string, options?: { readonly stopRedoOnly?: boolean }): Promise<{ readonly zeroCostGuaranteed: boolean; readonly message: string }> {
    const job = this.jobs.get(jobId);
    const ctrl = this.ctrls.get(jobId);
    if (!job) return { zeroCostGuaranteed: true, message: "任务已结束" };
    if (options?.stopRedoOnly) {
      if (ctrl && !ctrl.redoStarted) { ctrl.stopRedoOnly = true; this.notify(); return { zeroCostGuaranteed: true, message: CANCEL_REDO_MSG }; }
      return { zeroCostGuaranteed: false, message: CANCEL_INFLIGHT_MSG };
    }
    if (job.status === "queued" || (ctrl && !ctrl.sentToUpstream)) {
      if (ctrl) ctrl.cancelled = true;
      await this.writeJob({ ...job, status: "cancelled", errorMessage: CANCEL_QUEUED_MSG, updatedAt: Date.now() }, ctrl);
      return { zeroCostGuaranteed: true, message: CANCEL_QUEUED_MSG };
    }
    if (job.status === "inflight") {
      if (ctrl) ctrl.cancelled = true;
      await this.writeJob({ ...job, status: "cancelled", errorMessage: CANCEL_INFLIGHT_MSG, updatedAt: Date.now() }, ctrl);
      return { zeroCostGuaranteed: false, message: CANCEL_INFLIGHT_MSG };
    }
    return { zeroCostGuaranteed: true, message: "任务已结束" };
  }

  async cancelProjectJobs(projectId: string): Promise<void> {
    for (const [jobId, job] of Array.from(this.jobs.entries())) {
      if (job.projectId !== projectId) continue;
      const ctrl = this.ctrls.get(jobId);
      if (ctrl) { ctrl.cancelled = true; ctrl.deleted = true; }
      this.pendingPersistResults.delete(jobId);
      this.jobs.delete(jobId);
      await deleteShiguangJob(this.accountId, jobId).catch(() => undefined);
    }
    this.activeFigureOwnerByProject.delete(projectId);
    this.syncProtectedProjects();
    this.notify();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (typeof window !== "undefined") window.removeEventListener("beforeunload", this.onBeforeUnload);
    this.listeners.clear();
  }

  private buildSnapshot(): ShiguangTaskQueueSnapshot {
    const jobs = Array.from(this.jobs.values()).sort((a, b) => b.updatedAt - a.updatedAt);
    const states: Record<string, ShiguangProjectTaskState> = {};
    let activeCount = 0; let queuedCount = 0; let attentionCount = 0;
    for (const job of jobs) {
      if (job.status === "inflight") activeCount += 1;
      else if (job.status === "queued") queuedCount += 1;
      else if (ATTENTION_STATUSES.has(job.status)) attentionCount += 1;
      const ctrl = this.ctrls.get(job.jobId);
      const prev = states[job.projectId];
      const isActive = job.status === "inflight" || job.status === "queued";
      states[job.projectId] = {
        projectId: job.projectId,
        activeJobId: prev?.activeJobId ?? (isActive ? job.jobId : undefined),
        activeKind: prev?.activeKind ?? (isActive ? job.kind : undefined),
        activeStage: prev?.activeStage ?? (isActive ? job.stage : undefined),
        status: prev?.activeJobId ? prev.status : isActive ? job.status : prev?.status ?? job.status,
        statusNote: prev?.statusNote ?? job.errorMessage,
        agentBusy: Boolean(prev?.agentBusy || ctrl?.agentBusy),
        figureStep: prev?.figureStep ?? ctrl?.figureStep,
        figureSince: prev?.figureSince ?? ctrl?.figureSince,
        figureStatus: prev?.figureStatus ?? ctrl?.figureStatus,
        hasUnconfirmed: Boolean(prev?.hasUnconfirmed || job.status === "interrupted_unconfirmed"),
        hasPostProcessFailed: Boolean(prev?.hasPostProcessFailed || job.status === "postprocess_failed"),
        hasPersistFailed: Boolean(prev?.hasPersistFailed || job.status === "persist_failed"),
        canStopRedo: Boolean(prev?.canStopRedo || (job.kind === "auto-compose" && job.allowAutoRedo && ctrl && !ctrl.redoStarted && !ctrl.stopRedoOnly && !ctrl.cancelled)),
        attentionJobId: prev?.attentionJobId ?? (ATTENTION_STATUSES.has(job.status) ? job.jobId : undefined),
      };
    }
    return { accountId: this.accountId, hydrated: this.hydrated, jobs, activeCount, queuedCount, attentionCount, projectStates: states };
  }

  private notify(): void { this.snapshotCache = this.buildSnapshot(); for (const listener of this.listeners) listener(); }
}

const queuesByAccount = new Map<string, ShiguangTaskQueue>();

export function getShiguangTaskQueue(accountId: string): ShiguangTaskQueue {
  const key = accountId || "default";
  let queue = queuesByAccount.get(key);
  if (!queue) { queue = new ShiguangTaskQueue(key); queuesByAccount.set(key, queue); }
  return queue;
}

export function disposeShiguangTaskQueue(accountId: string): void {
  const key = accountId || "default";
  const queue = queuesByAccount.get(key);
  if (!queue) return;
  queue.dispose();
  queuesByAccount.delete(key);
}

export function useShiguangTaskQueue(accountId: string): ShiguangTaskQueueSnapshot {
  const queue = getShiguangTaskQueue(accountId);
  useEffect(() => { void queue.hydrate(); }, [queue]);
  return useSyncExternalStore(queue.subscribe, queue.getSnapshot, queue.getSnapshot);
}
