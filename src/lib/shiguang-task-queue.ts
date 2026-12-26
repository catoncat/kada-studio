"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { ShiguangCutoutVersion, ShiguangCutoutVersionSource, ShiguangOrderState, ShiguangOutsidePlacement } from "@/data/shiguang-catalog";
import type { ShiguangWallLibrary } from "@/data/shiguang-wall-cards";
import {
  ensureOwnedManagedBlob, extractBlobRefId, getManagedBlobEntry, isBlobRef, promoteImageUrlToObjectUrl,
} from "@/lib/image-memory";
import {
  AUTO_CUTOUT_LABEL, buildCutoutVersion, executeAutoComposeStages, ShiguangLostLeadershipError, type AutoPhotoInput,
} from "@/lib/shiguang-auto-runner";
import {
  cleanupTerminalShiguangJobs, deleteShiguangJob, getShiguangJob, listShiguangJobs, markInflightJobsInterrupted,
  putShiguangJob, ShiguangProjectDeletedError, type ShiguangJobKind, type ShiguangJobStatus, type ShiguangPersistedJob,
} from "@/lib/shiguang-idb";
import { normalizeOutsideCutout, type CutoutResult } from "@/lib/shiguang-matting";
import {
  generateAiGazeFixedCutout, generateAiOutsideFigureCutout, generateAiStrictMattingCutout,
  generateAiTextEditCutout, renderShiguangCompositeReference, ShiguangLocalPersistError,
  ShiguangPostProcessError, ShiguangUpstreamResultUnknownError, textEditNeedsSceneReference,
} from "@/lib/shiguang-order-actions";
import { getShiguangOrderStore, type ShiguangOrderStore } from "@/lib/shiguang-order-store";
import { loadShiguangSceneAssets, renderShiguangOffscreenThumb } from "@/lib/shiguang-scene-assets";
import type { GazeVectorSummary } from "@/lib/shiguang-prompts";
import type { KadaSettings } from "@/types/kada";

export const MAX_IMAGE_GEN_CONCURRENCY = 2;
export const MAX_LIGHT_CONCURRENCY = 3;
export type SingleFigureJobKind = Exclude<ShiguangJobKind, "auto-compose">;

const UNKNOWN_NOTE = "已发出请求但未收到结果，无法自动取回，重新生成可能产生新费用";
const CANCEL_QUEUED_MSG = "已取消排队，未产生费用";
const CANCEL_INFLIGHT_MSG = "请求已发往生成服务，停止等待不保证免计费";
const CANCEL_REDO_INFLIGHT_MSG = "第二遍人物请求已发往生成服务，停止等待不保证免计费";
const CANCEL_REDO_MSG = "已停止后续自动重做，不会产生第二次费用";
const CANCEL_POST_PASS1_MSG = "首版人物已生成，已停止后续质检与重做";
const LOST_WRITE_MSG = "人物已生成但当前标签页暂无法写入（可能已失去编辑权），人物已暂留本页，接管编辑权后可重试保存";
const AUTO_POST_PASS1_STAGES: ReadonlySet<string> = new Set([
  "check", "redo-queued", "redo-make", "redo-check", "done", "qc", "figure-2",
]);
const ATTENTION_STATUSES = new Set<ShiguangJobStatus>(["interrupted_unconfirmed", "postprocess_failed", "persist_failed"]);
const PROTECTED_STATUSES = new Set<ShiguangJobStatus>(["queued", "inflight", "interrupted_unconfirmed", "postprocess_failed", "persist_failed"]);
const CLEANUP_INTERVAL_MS = 60_000;

function addUrlBlobId(target: Set<string>, url: string | undefined): void {
  if (!url) return;
  if (isBlobRef(url)) {
    const id = extractBlobRefId(url);
    if (id) target.add(id);
    return;
  }
  const entry = getManagedBlobEntry(url);
  if (entry) target.add(entry.id);
}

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
  pass1Committed: boolean; redoStarted: boolean; settled: boolean; agentBusy: boolean;
  figureStep?: "make" | "check"; figureSince?: number; figureStatus?: string;
}

interface PendingPersistEntry {
  readonly projectId: string; readonly version: ShiguangCutoutVersion; readonly expectedInputRevision: number;
  readonly autoSelectIfMatching: boolean; readonly extraPatch?: Partial<ShiguangOrderState>;
  readonly extraPlacementPatch?: Partial<ShiguangOutsidePlacement>;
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
  readonly confirmedRetryUnknown?: boolean;
  readonly onDraftReady?: (projectId: string, order: ShiguangOrderState) => void;
}

export interface EnqueueFigureJobParams {
  readonly projectId: string; readonly kind: SingleFigureJobKind; readonly settings: KadaSettings;
  readonly instruction?: string; readonly gazeSummary?: GazeVectorSummary | null;
  readonly sceneDataUrl?: string; readonly confirmedRetryUnknown?: boolean;
  readonly extraPatch?: Partial<ShiguangOrderState>;
  readonly extraPlacementPatch?: Partial<ShiguangOutsidePlacement>;
}

const uid = (p: string) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
const statusLabel = (s: string | undefined) => (!s || s === "正在生成" ? undefined : s);
const newCtrl = (): JobRuntimeCtrl => ({
  cancelled: false, deleted: false, stopRedoOnly: false, sentToUpstream: false,
  pass1Committed: false, redoStarted: false, settled: false, agentBusy: false,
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
  private reloadPromise: Promise<void> | null = null;
  private unsubscribeStore: (() => void) | null = null;
  private lastTakeoverEpoch = 0;
  private lastCleanupAt = 0;
  private hydrated = false;
  private disposed = false;
  private snapshotCache: ShiguangTaskQueueSnapshot;
  private readonly onBeforeUnload = (ev: BeforeUnloadEvent) => {
    if (this.hasInflightWork()) { ev.preventDefault(); ev.returnValue = ""; }
  };

  constructor(accountId: string) {
    this.accountId = accountId || "default";
    this.snapshotCache = this.buildSnapshot();
    this.bindStore();
    if (typeof window !== "undefined") window.addEventListener("beforeunload", this.onBeforeUnload);
  }

  private getStore = (): ShiguangOrderStore => getShiguangOrderStore(this.accountId);
  getSnapshot = (): ShiguangTaskQueueSnapshot => this.snapshotCache;
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  canRetryPersist = (jobId: string): boolean => this.pendingPersistResults.has(jobId);
  hasInflightWork = (): boolean =>
    Array.from(this.jobs.values()).some((j) => j.status === "inflight")
    || Array.from(this.ctrls.values()).some((c) => c.sentToUpstream && !c.settled);
  hasActiveOrQueuedWork = (): boolean =>
    this.activeFigureOwnerByProject.size > 0
    || Array.from(this.jobs.values()).some((j) => j.status === "inflight" || j.status === "queued")
    || Array.from(this.ctrls.values()).some((c) => c.sentToUpstream && !c.settled);

  private assertStillLeader(): boolean {
    return this.getStore().isLeader();
  }

  private bindStore(): void {
    if (this.unsubscribeStore || this.disposed) return;
    const store = this.getStore();
    this.lastTakeoverEpoch = store.getSnapshot().takeoverEpoch ?? 0;
    store.setTakeoverGuard(() => this.hasActiveOrQueuedWork());
    this.unsubscribeStore = store.subscribe(() => {
      const epoch = store.getSnapshot().takeoverEpoch ?? 0;
      if (epoch > this.lastTakeoverEpoch) {
        this.lastTakeoverEpoch = epoch;
        void this.reloadJobsFromIdb({ markInterrupted: true });
      }
    });
  }

  private reloadJobsFromIdb(options?: { readonly markInterrupted?: boolean }): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (this.reloadPromise) {
      if (options?.markInterrupted && this.getStore().isLeader()) {
        return this.reloadPromise.then(() => this.reloadJobsFromIdb(options));
      }
      return this.reloadPromise;
    }
    this.reloadPromise = (async () => {
      if (options?.markInterrupted && this.getStore().isLeader()) {
        await markInflightJobsInterrupted(this.accountId).catch(() => []);
      }
      const listed = await listShiguangJobs(this.accountId).catch(() => null);
      if (!listed || this.disposed) return;
      const fresh = new Map<string, ShiguangPersistedJob>();
      for (const job of listed) fresh.set(job.jobId, job);
      for (const [jobId, existing] of this.jobs.entries()) {
        if (this.ctrls.has(jobId) || this.pendingPersistResults.has(jobId)) fresh.set(jobId, existing);
      }
      this.jobs.clear();
      for (const [jobId, job] of fresh.entries()) this.jobs.set(jobId, job);
      this.hydrated = true;
      this.syncProtectedResources();
      this.notify();
    })().finally(() => { this.reloadPromise = null; });
    return this.reloadPromise;
  }

  private maybeCleanupTerminalJobs(): void {
    if (this.disposed || !this.getStore().tabLock.isLeader()) return;
    const now = Date.now();
    if (now - this.lastCleanupAt < CLEANUP_INTERVAL_MS) return;
    this.lastCleanupAt = now;
    void cleanupTerminalShiguangJobs(this.accountId)
      .then((deleted) => { if (deleted > 0) void this.reloadJobsFromIdb(); })
      .catch(() => 0);
  }

  private scheduleThumbRefresh(projectId: string, versionId: string, updatedOrder: ShiguangOrderState): void {
    if (typeof document === "undefined" || this.disposed) return;
    const targetRev = updatedOrder.orderRevision ?? 1;
    void this.lightSem.run(async () => {
      const thumb = await renderShiguangOffscreenThumb(updatedOrder);
      if (!thumb || this.disposed) return;
      const store = this.getStore();
      if (!store.tabLock.isLeader()) return;
      await store.commitPatch(projectId, {
        source: "system",
        immediate: true,
        previewThumbUrl: thumb,
        apply: (cur) => (cur.activeCutoutVersionId === versionId && (cur.orderRevision ?? 1) === targetRev ? {} : null),
      });
    }).catch(() => undefined);
  }

  hydrate(): Promise<void> {
    if (this.hydrated) return Promise.resolve();
    if (this.hydratePromise) return this.hydratePromise;
    this.hydratePromise = (async () => {
      this.bindStore();
      const store = this.getStore();
      await store.tabLock.ready();
      if (store.tabLock.isLeader()) {
        await markInflightJobsInterrupted(this.accountId).catch(() => []);
        this.lastCleanupAt = Date.now();
        void cleanupTerminalShiguangJobs(this.accountId).catch(() => 0);
      }
      const listed = await listShiguangJobs(this.accountId).catch(() => []);
      for (const job of listed) if (!this.jobs.has(job.jobId)) this.jobs.set(job.jobId, job);
      this.hydrated = true;
      this.syncProtectedResources();
      this.notify();
    })().finally(() => { this.hydratePromise = null; });
    return this.hydratePromise;
  }

  private syncProtectedResources(): void {
    const projectIds = new Set<string>();
    const blobIds = new Set<string>();
    for (const job of this.jobs.values()) {
      if (!PROTECTED_STATUSES.has(job.status)) continue;
      projectIds.add(job.projectId);
      addUrlBlobId(blobIds, job.rawResultUrl);
      for (const ref of job.inputRefs) addUrlBlobId(blobIds, ref);
    }
    for (const entry of this.pendingPersistResults.values()) {
      projectIds.add(entry.projectId);
      addUrlBlobId(blobIds, entry.version.rawCutoutUrl);
      addUrlBlobId(blobIds, entry.version.displayCutoutUrl);
      addUrlBlobId(blobIds, entry.version.refPhotoUrl);
      addUrlBlobId(blobIds, entry.version.pendingRawImageUrl);
      addUrlBlobId(blobIds, entry.extraPatch?.mainPhotoUrl);
      addUrlBlobId(blobIds, entry.extraPatch?.secondaryPhotoUrl);
      addUrlBlobId(blobIds, entry.extraPatch?.secondRefUrl);
    }
    const store = this.getStore();
    store.setProtectedProjectIds(projectIds);
    store.setProtectedBlobIds(blobIds, "queue");
  }

  private async ensureCanEnqueue(
    projectId: string,
    requireNoUnconfirmed = false,
    confirmedRetryUnknown = false,
    expectedOwnerJobId?: string,
  ): Promise<ShiguangOrderStore> {
    await this.hydrate();
    const store = this.getStore();
    await store.tabLock.ready();
    if (!store.tabLock.isLeader()) throw new Error("当前标签页为只读模式，请先接管编辑权");
    const owner = this.activeFigureOwnerByProject.get(projectId);
    if (owner && owner !== expectedOwnerJobId) throw new Error("该制作单正在处理中，请等待完成或先停止");
    if (requireNoUnconfirmed && !confirmedRetryUnknown) {
      if (Array.from(this.jobs.values()).some((j) => j.projectId === projectId && j.status === "interrupted_unconfirmed")) {
        throw new Error("该制作单有未确认结果的请求，重新生成可能产生新费用，请先确认");
      }
    }
    return store;
  }

  private async writeJob(job: ShiguangPersistedJob, ctrl?: JobRuntimeCtrl, strict = false, memoryOnlyIfReadonly = false): Promise<void> {
    if (ctrl?.deleted) return;
    this.jobs.set(job.jobId, job);
    this.syncProtectedResources();
    this.notify();
    if (memoryOnlyIfReadonly && !this.getStore().tabLock.isLeader()) return;
    try {
      await putShiguangJob(this.accountId, job);
    } catch (err) {
      if (err instanceof ShiguangProjectDeletedError) {
        if (ctrl) { ctrl.deleted = true; ctrl.cancelled = true; }
        this.jobs.delete(job.jobId);
        this.syncProtectedResources();
        this.notify();
      }
      if (strict) throw err;
    }
  }

  private async commitAndTrack(
    job: ShiguangPersistedJob,
    entry: PendingPersistEntry,
  ): Promise<{ readonly committed: boolean; readonly autoSelected: boolean; readonly order: ShiguangOrderState | null }> {
    try {
      const commitRes = await this.getStore().commitCutoutVersion(entry.projectId, entry.version, {
        expectedInputRevision: entry.expectedInputRevision, autoSelectIfMatching: entry.autoSelectIfMatching,
        extraPatch: entry.extraPatch, extraPlacementPatch: entry.extraPlacementPatch,
        previewThumbUrl: entry.previewThumbUrl, thumbOrderRevision: entry.thumbOrderRevision,
      });
      if (!commitRes.applied) {
        if (commitRes.reason === "deleted") {
          this.pendingPersistResults.delete(job.jobId);
          this.jobs.delete(job.jobId);
          if (this.getStore().tabLock.isLeader()) await deleteShiguangJob(this.accountId, job.jobId).catch(() => undefined);
          this.syncProtectedResources();
          this.notify();
          return { committed: false, autoSelected: false, order: null };
        }
        this.pendingPersistResults.set(job.jobId, entry);
        await this.writeJob({ ...job, status: "persist_failed", errorMessage: LOST_WRITE_MSG, updatedAt: Date.now() }, undefined, false, true);
        return { committed: false, autoSelected: false, order: null };
      }
      this.pendingPersistResults.delete(job.jobId);
      this.syncProtectedResources();
      return { committed: true, autoSelected: commitRes.autoSelected, order: commitRes.order };
    } catch (err) {
      if (err instanceof ShiguangProjectDeletedError) {
        this.pendingPersistResults.delete(job.jobId);
        this.jobs.delete(job.jobId);
        if (this.getStore().tabLock.isLeader()) await deleteShiguangJob(this.accountId, job.jobId).catch(() => undefined);
        this.syncProtectedResources();
        this.notify();
        return { committed: false, autoSelected: false, order: null };
      }
      this.pendingPersistResults.set(job.jobId, entry);
      const msg = err instanceof ShiguangLocalPersistError ? err.message : LOST_WRITE_MSG;
      await this.writeJob({ ...job, status: "persist_failed", errorMessage: msg, updatedAt: Date.now() }, undefined, false, true);
      return { committed: false, autoSelected: false, order: null };
    }
  }

  private releaseOwnership(projectId: string, jobId: string, ctrl: JobRuntimeCtrl): void {
    ctrl.settled = true; ctrl.figureStep = undefined; ctrl.figureStatus = undefined; ctrl.agentBusy = false;
    this.ctrls.delete(jobId);
    if (this.activeFigureOwnerByProject.get(projectId) === jobId) this.activeFigureOwnerByProject.delete(projectId);
    this.syncProtectedResources();
    this.notify();
  }

  private async dispatchFigureCall(
    job: ShiguangPersistedJob, ctrl: JobRuntimeCtrl,
    run: (onStatus: (s: string | undefined) => void) => Promise<CutoutResult>,
    onBeforeSend: () => Promise<void>, stopRedoCheck?: () => boolean,
  ): Promise<{ job: ShiguangPersistedJob; result: CutoutResult | null }> {
    await this.imageGenSem.acquire();
    try {
      if (ctrl.cancelled || ctrl.deleted || stopRedoCheck?.() || !this.assertStillLeader()) return { job, result: null };
      await onBeforeSend();
      if (ctrl.cancelled || ctrl.deleted || stopRedoCheck?.() || !this.assertStillLeader()) return { job, result: null };
      const nextJob: ShiguangPersistedJob = { ...job, status: "inflight", updatedAt: Date.now() };
      await this.writeJob(nextJob, ctrl, true);
      if (ctrl.cancelled || ctrl.deleted || stopRedoCheck?.() || !this.assertStillLeader()) return { job, result: null };
      ctrl.figureStep = "make"; ctrl.figureSince = Date.now(); ctrl.figureStatus = undefined; ctrl.sentToUpstream = true;
      this.notify();
      try {
        const res = await run((s) => { ctrl.figureStatus = statusLabel(s); this.notify(); });
        return { job: nextJob, result: res };
      } catch (err) {
        if (err instanceof ShiguangLostLeadershipError) return { job, result: null };
        throw err;
      } finally {
        ctrl.sentToUpstream = false;
      }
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
    const hasExistingProjectId = Boolean(params.projectId);
    const projectId = params.projectId || uid("sg");
    if (this.activeFigureOwnerByProject.has(projectId)) {
      throw new Error("该制作单正在处理中，请等待完成或先停止");
    }
    const jobId = uid("job");
    const ctrl = newCtrl();
    this.activeFigureOwnerByProject.set(projectId, jobId);
    this.ctrls.set(jobId, ctrl);
    let started = false;
    try {
      const store = await this.ensureCanEnqueue(projectId, hasExistingProjectId, params.confirmedRetryUnknown, jobId);
      if (ctrl.deleted || ctrl.cancelled) return { jobId, projectId };
      const now = Date.now();
      let activeJob: ShiguangPersistedJob = {
        jobId, accountId: this.accountId, projectId, kind: "auto-compose", stage: "prepare",
        status: "queued", inputRevision: 1, inputRefs: [], startedAt: now, updatedAt: now,
        allowAutoRedo: params.allowAutoRedo ?? true, attempt: 1,
      };
      this.jobs.set(jobId, activeJob);
      this.syncProtectedResources();
      this.notify();
      started = true;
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
        commitVersion: async (next, version, expectedInputRevision, autoSelectIfMatching, extra) => {
          if (next.kind === "auto-compose" && (next.attempt ?? 1) === 1) ctrl.pass1Committed = true;
          return (await this.commitAndTrack(next, { projectId, version, expectedInputRevision, autoSelectIfMatching, ...extra })).committed;
        },
        cancelQueuedMsg: CANCEL_QUEUED_MSG,
        onError: (next, err, prefix) => this.handleJobError(next, ctrl, err, prefix),
      }).finally(() => {
        this.releaseOwnership(projectId, activeJob.jobId, ctrl);
        this.maybeCleanupTerminalJobs();
      });
      return { jobId, projectId };
    } finally {
      if (!started) this.releaseOwnership(projectId, jobId, ctrl);
    }
  }

  async enqueueFigureJob(params: EnqueueFigureJobParams): Promise<string> {
    const projectId = params.projectId;
    if (this.activeFigureOwnerByProject.has(projectId)) {
      throw new Error("该制作单正在处理中，请等待完成或先停止");
    }
    const jobId = uid("job");
    const ctrl = newCtrl();
    this.activeFigureOwnerByProject.set(projectId, jobId);
    this.ctrls.set(jobId, ctrl);
    let started = false;
    try {
      const store = await this.ensureCanEnqueue(projectId, true, params.confirmedRetryUnknown, jobId);
      const order = await store.openProject(projectId, { background: true });
      if (!order) throw new Error("未找到该制作单");
      const now = Date.now();
      const needsCutout = params.kind === "ai-gaze-fix" || params.kind === "ai-text-edit";
      const job: ShiguangPersistedJob = {
        jobId, accountId: this.accountId, projectId, kind: params.kind, stage: "queued", status: "queued",
        inputRevision: order.inputRevision ?? 1, inputRefs: [order.mainPhotoUrl, order.secondRefUrl, needsCutout ? order.cutoutDataUrl : ""].filter(Boolean),
        startedAt: now, updatedAt: now, instruction: params.instruction, parentVersionId: order.activeCutoutVersionId, attempt: 1,
      };
      await this.writeJob(job, ctrl);
      if (ctrl.deleted || ctrl.cancelled) return jobId;
      started = true;
      void this.runSingleFigure(job, ctrl, order, params);
      return jobId;
    } finally {
      if (!started) this.releaseOwnership(projectId, jobId, ctrl);
    }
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
        (onStatus) => {
          if (!this.assertStillLeader()) throw new ShiguangLostLeadershipError();
          return params.kind === "ai-matting" ? generateAiStrictMattingCutout(order, params.settings, onStatus)
            : params.kind === "ai-gaze-fix" ? generateAiGazeFixedCutout(order, params.gazeSummary ?? null, params.settings)
              : params.kind === "ai-text-edit" ? generateAiTextEditCutout(order, params.instruction ?? "", sceneDataUrl, params.settings, onStatus)
                : generateAiOutsideFigureCutout(order, params.gazeSummary ?? null, params.settings, onStatus);
        },
        async () => undefined,
      );
      job = d.job;
      if (!d.result) {
        if (!ctrl.deleted && this.assertStillLeader()) await this.writeJob({ ...job, status: "cancelled", errorMessage: CANCEL_QUEUED_MSG, updatedAt: Date.now() }, ctrl);
        return;
      }
      const ownedUrl = await ensureOwnedManagedBlob(promoteImageUrlToObjectUrl(d.result.dataUrl) || d.result.dataUrl);
      const version = buildCutoutVersion(uid(`ver_${params.kind}`), ownedUrl, params.kind, figureJobLabel(params.kind), order, {
        parentVersionId: job.parentVersionId, instruction: params.instruction,
      });
      const commitRes = await this.commitAndTrack(job, {
        projectId: job.projectId, version, expectedInputRevision: job.inputRevision,
        autoSelectIfMatching: !ctrl.cancelled, extraPatch: params.extraPatch,
        extraPlacementPatch: params.extraPlacementPatch,
      });
      if (!commitRes.committed) return;
      if (!ctrl.deleted) await this.writeJob({ ...job, status: ctrl.cancelled ? "cancelled" : "completed", stage: "done", updatedAt: Date.now() }, ctrl);
      if (commitRes.autoSelected && commitRes.order) this.scheduleThumbRefresh(job.projectId, version.id, commitRes.order);
    } catch (err) {
      await this.handleJobError(job, ctrl, err, figureJobLabel(params.kind));
    } finally {
      this.releaseOwnership(job.projectId, job.jobId, ctrl);
      this.maybeCleanupTerminalJobs();
    }
  }

  async retryPostProcess(jobId: string, mode: "rematte" | "use-raw"): Promise<boolean> {
    await this.hydrate();
    const job = this.jobs.get(jobId) ?? (await getShiguangJob(this.accountId, jobId));
    if (!job || job.status !== "postprocess_failed" || !job.rawResultUrl) return false;
    const order = await this.getStore().openProject(job.projectId, { background: true });
    if (!order) return false;
    try {
      const nextUrl = mode === "rematte"
        ? await ensureOwnedManagedBlob(promoteImageUrlToObjectUrl((await normalizeOutsideCutout(job.rawResultUrl)).dataUrl))
        : await ensureOwnedManagedBlob(job.rawResultUrl);
      const source: ShiguangCutoutVersionSource = job.kind === "auto-compose" ? (job.attempt === 2 ? "auto-qc-redo" : "auto-first") : job.kind;
      const versionOrder = job.kind === "ai-text-edit" ? { ...order, placement: { ...order.placement, mirror: false } } : order;
      const version = buildCutoutVersion(uid("ver_rec"), nextUrl, source, job.kind === "auto-compose" ? AUTO_CUTOUT_LABEL : figureJobLabel(job.kind), versionOrder, {
        parentVersionId: job.parentVersionId, instruction: job.instruction, pendingRawImageUrl: mode === "use-raw" ? job.rawResultUrl : undefined,
      });
      const commitRes = await this.commitAndTrack(job, { projectId: job.projectId, version, expectedInputRevision: job.inputRevision, autoSelectIfMatching: true });
      if (!commitRes.committed) return false;
      await this.writeJob({ ...job, status: "completed", errorMessage: undefined, updatedAt: Date.now() });
      if (commitRes.autoSelected && commitRes.order && job.kind !== "auto-compose") {
        this.scheduleThumbRefresh(job.projectId, version.id, commitRes.order);
      }
      this.maybeCleanupTerminalJobs();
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
    const commitRes = await this.commitAndTrack(job, entry);
    if (commitRes.committed) {
      await this.writeJob({ ...job, status: "completed", errorMessage: undefined, updatedAt: Date.now() });
      if (commitRes.autoSelected && commitRes.order && job.kind !== "auto-compose") {
        this.scheduleThumbRefresh(entry.projectId, entry.version.id, commitRes.order);
      }
      this.maybeCleanupTerminalJobs();
    }
    return commitRes.committed;
  }

  async dismissJob(jobId: string): Promise<void> {
    const job = this.jobs.get(jobId);
    if (job && (job.status === "queued" || job.status === "inflight")) return;
    this.pendingPersistResults.delete(jobId);
    this.jobs.delete(jobId);
    await deleteShiguangJob(this.accountId, jobId).catch(() => undefined);
    this.syncProtectedResources();
    this.notify();
  }

  async cancelJob(jobId: string, options?: { readonly stopRedoOnly?: boolean }): Promise<{ readonly zeroCostGuaranteed: boolean; readonly message: string }> {
    const job = this.jobs.get(jobId);
    const ctrl = this.ctrls.get(jobId);
    if (!job || (job.status !== "queued" && job.status !== "inflight")) {
      return { zeroCostGuaranteed: true, message: "任务已结束" };
    }
    if (options?.stopRedoOnly) {
      if (ctrl && !ctrl.redoStarted) { ctrl.stopRedoOnly = true; this.notify(); return { zeroCostGuaranteed: true, message: CANCEL_REDO_MSG }; }
      const msg = job.stage === "redo-make" ? CANCEL_REDO_INFLIGHT_MSG : CANCEL_INFLIGHT_MSG;
      return { zeroCostGuaranteed: false, message: msg };
    }
    if (job.kind === "auto-compose" && (AUTO_POST_PASS1_STAGES.has(job.stage) || (job.attempt ?? 1) >= 2 || ctrl?.pass1Committed)) {
      if (ctrl) { ctrl.cancelled = true; ctrl.stopRedoOnly = true; }
      if (job.status === "queued" && this.activeFigureOwnerByProject.get(job.projectId) === jobId) {
        this.activeFigureOwnerByProject.delete(job.projectId);
      }
      const msg = job.stage === "redo-make" ? CANCEL_REDO_INFLIGHT_MSG : CANCEL_POST_PASS1_MSG;
      await this.writeJob({ ...job, status: "cancelled", errorMessage: msg, updatedAt: Date.now() }, ctrl);
      return { zeroCostGuaranteed: false, message: msg };
    }
    if (job.status === "queued") {
      if (ctrl) ctrl.cancelled = true;
      if (this.activeFigureOwnerByProject.get(job.projectId) === jobId) {
        this.activeFigureOwnerByProject.delete(job.projectId);
      }
      await this.writeJob({ ...job, status: "cancelled", errorMessage: CANCEL_QUEUED_MSG, updatedAt: Date.now() }, ctrl);
      return { zeroCostGuaranteed: true, message: CANCEL_QUEUED_MSG };
    }
    if (ctrl) ctrl.cancelled = true;
    await this.writeJob({ ...job, status: "cancelled", errorMessage: CANCEL_INFLIGHT_MSG, updatedAt: Date.now() }, ctrl);
    return { zeroCostGuaranteed: false, message: CANCEL_INFLIGHT_MSG };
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
    this.syncProtectedResources();
    this.notify();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribeStore?.();
    this.unsubscribeStore = null;
    this.getStore().setTakeoverGuard(null);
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
