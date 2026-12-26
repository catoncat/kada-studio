import {
  SHIGUANG_ORDER_SCHEMA_VERSION,
  type ShiguangCutoutVersion,
  type ShiguangOrderState,
  type ShiguangOutsidePlacement,
} from "@/data/shiguang-catalog";
import { evictManagedBlobsOverBudget, extractBlobRefId, getManagedBlobEntry, isBlobRef } from "@/lib/image-memory";
import {
  checkShiguangRetentionPressure,
  collectShiguangOrderManagedBlobIds,
  deleteShiguangProject,
  duplicateShiguangProject,
  ensureShiguangMigration,
  gcUnreferencedShiguangBlobs,
  getShiguangPersistedBlobIds,
  listShiguangProjects,
  listShiguangTombstones,
  loadShiguangProject,
  saveShiguangProjectWithMeta,
  ShiguangProjectDeletedError,
  updateShiguangProjectOrderNo,
  type SavedShiguangProjectSummary,
  type ShiguangRetentionPressureInfo,
} from "@/lib/shiguang-idb";
import { ShiguangTabLockManager, type ShiguangTabRole } from "@/lib/shiguang-tab-lock";

export type ShiguangPatchSource = "user" | "background-auto" | "background-figure" | "background-jev" | "system";

export interface ShiguangOrderStoreSnapshot {
  readonly accountId: string;
  readonly hydrated: boolean;
  readonly tabRole: ShiguangTabRole;
  readonly takeoverEpoch: number;
  readonly summaries: readonly SavedShiguangProjectSummary[];
  readonly retentionWarning: boolean;
  readonly retentionPressure: ShiguangRetentionPressureInfo | null;
  readonly pendingCount: number;
  readonly lastSaveError: { readonly projectId: string; readonly message: string; readonly at: number } | null;
}

const DEFAULT_DEBOUNCE_MS = 500;
const MAX_CUTOUT_VERSIONS = 5;
const FIGURE_INPUT_FIELDS: ReadonlySet<string> = new Set([
  "mainPhotoUrl", "secondaryPhotoUrl", "secondRefUrl", "figureSource", "activeCutoutVersionId",
  "poseInstruction", "extraFigureNotes", "edition", "peopleKind", "faceDirection", "groupProtagonistNote",
]);

export const isFigureInputField = (key: string): boolean => FIGURE_INPUT_FIELDS.has(key);

type ShiguangFlushHandler = () => Promise<void>;
const flushHandlers = new Set<ShiguangFlushHandler>();

export function registerShiguangFlushHandler(handler: ShiguangFlushHandler): () => void {
  flushHandlers.add(handler);
  return () => { flushHandlers.delete(handler); };
}

export async function flushAllShiguangStores(): Promise<void> {
  const errors: unknown[] = [];
  for (const handler of Array.from(flushHandlers)) {
    try { await handler(); } catch (err) { errors.push(err); }
  }
  if (errors.length > 0) throw errors[0];
}

function patchTouchesFigureInput(current: ShiguangOrderState, patch: Partial<ShiguangOrderState>): boolean {
  const cur = current as unknown as Record<string, unknown>;
  const next = patch as unknown as Record<string, unknown>;
  return Object.keys(next).some((k) => isFigureInputField(k) && !Object.is(next[k], cur[k]));
}

function hasNonEmptyAssetReplacement(patch: Partial<ShiguangOrderState>, field: string): boolean {
  if (field === "mainPhotoUrl") return Boolean(patch.mainPhotoUrl);
  if (field === "secondaryPhotoUrl") return Boolean(patch.secondaryPhotoUrl);
  if (field === "secondRefUrl") return Boolean(patch.secondRefUrl);
  if (field === "cutoutDataUrl") return Boolean(patch.cutoutDataUrl);
  if (field === "wall.customWallUrl") return patch.wall?.kind === "custom" && Boolean(patch.wall.customWallUrl);
  if (field === "copy.maskDataUrl") return patch.copy?.kind === "custom" && Boolean(patch.copy.maskDataUrl);
  if (field === "signature.renderedDataUrl") return patch.signature?.kind === "font" && Boolean(patch.signature.renderedDataUrl);
  if (field === "signature.imageDataUrl") return patch.signature?.kind === "uploaded" && Boolean(patch.signature.imageDataUrl);
  const verMatch = /^cutoutVersions\[(\d+)\]\.(rawCutoutUrl|displayCutoutUrl|refPhotoUrl|pendingRawImageUrl)$/.exec(field);
  if (verMatch) {
    const idx = Number(verMatch[1]);
    const prop = verMatch[2] as "rawCutoutUrl" | "displayCutoutUrl" | "refPhotoUrl" | "pendingRawImageUrl";
    return Boolean(patch.cutoutVersions?.[idx]?.[prop]);
  }
  return false;
}

function mergeMissingAssetFields(
  current: ShiguangOrderState,
  patch: Partial<ShiguangOrderState>,
): readonly string[] | undefined {
  const existing = current.missingAssetFields;
  if (!existing || existing.length === 0) return patch.missingAssetFields;
  const remaining = existing.filter((field) => !hasNonEmptyAssetReplacement(patch, field));
  if (patch.missingAssetFields?.length) {
    const merged = new Set<string>(remaining);
    for (const field of patch.missingAssetFields) merged.add(field);
    return merged.size > 0 ? Array.from(merged) : undefined;
  }
  return remaining.length > 0 ? remaining : undefined;
}

function isRevokedBlobUrl(url: string | undefined): boolean {
  return Boolean(url && url.startsWith("blob:") && !getManagedBlobEntry(url));
}

function hasRevokedManagedBlob(order: ShiguangOrderState): boolean {
  if (
    isRevokedBlobUrl(order.mainPhotoUrl) ||
    isRevokedBlobUrl(order.secondaryPhotoUrl) ||
    isRevokedBlobUrl(order.secondRefUrl) ||
    isRevokedBlobUrl(order.cutoutDataUrl) ||
    (order.wall.kind === "custom" && isRevokedBlobUrl(order.wall.customWallUrl)) ||
    (order.copy.kind === "custom" && isRevokedBlobUrl(order.copy.maskDataUrl)) ||
    (order.signature.kind === "font" && isRevokedBlobUrl(order.signature.renderedDataUrl)) ||
    (order.signature.kind === "uploaded" && isRevokedBlobUrl(order.signature.imageDataUrl))
  ) {
    return true;
  }
  return Boolean(
    order.cutoutVersions?.some(
      (v) =>
        isRevokedBlobUrl(v.rawCutoutUrl) ||
        isRevokedBlobUrl(v.displayCutoutUrl) ||
        isRevokedBlobUrl(v.refPhotoUrl) ||
        isRevokedBlobUrl(v.pendingRawImageUrl),
    ),
  );
}

function pruneCutoutVersions(
  versions: readonly ShiguangCutoutVersion[],
  activeVersionId: string | undefined,
  protectedIds: ReadonlySet<string>,
  justCommittedId?: string,
): { readonly versions: readonly ShiguangCutoutVersion[]; readonly pruned: boolean } {
  if (versions.length <= MAX_CUTOUT_VERSIONS) return { versions, pruned: false };
  const next = [...versions];
  let pruned = false;
  while (next.length > MAX_CUTOUT_VERSIONS) {
    const idx = next.findIndex((v) => v.id !== activeVersionId && v.id !== justCommittedId && !protectedIds.has(v.id));
    if (idx < 0) break;
    next.splice(idx, 1);
    pruned = true;
  }
  return { versions: next, pruned };
}

export class ShiguangOrderStore {
  readonly accountId: string;
  readonly tabLock: ShiguangTabLockManager;
  private readonly debounceMs: number;
  private readonly orders = new Map<string, ShiguangOrderState>();
  private readonly summaries = new Map<string, SavedShiguangProjectSummary>();
  private readonly tombstones = new Set<string>();
  private readonly commitChains = new Map<string, Promise<unknown>>();
  private readonly dirtyTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly dirtyOrders = new Set<string>();
  private readonly pendingSaves = new Map<string, { thumbUrl: string; thumbRevision: number }>();
  private readonly protectedVersionIds = new Set<string>();
  private readonly protectedProjectIds = new Set<string>();
  private readonly protectedBlobIdsByKey = new Map<string, ReadonlySet<string>>();
  private readonly listeners = new Set<() => void>();
  private readonly unregisterFlush: () => void;
  private readonly unsubscribeTabLock: () => void;
  private activeOpenProjectId: string | null = null;
  private takeoverGuard: (() => boolean) | null = null;
  private prevTabRole: ShiguangTabRole = "readonly";
  private initialLockSettled = false;
  private takeoverEpoch = 0;
  private hydrateSeq = 0;
  private hydrated = false;
  private retentionWarning = false;
  private retentionPressure: ShiguangRetentionPressureInfo | null = null;
  private lastSaveError: { readonly projectId: string; readonly message: string; readonly at: number } | null = null;
  private snapshotCache: ShiguangOrderStoreSnapshot;
  private disposed = false;

  constructor(accountId: string, options?: { readonly debounceMs?: number }) {
    this.accountId = accountId || "default";
    this.debounceMs = options?.debounceMs ?? DEFAULT_DEBOUNCE_MS;
    this.tabLock = new ShiguangTabLockManager(this.accountId);
    this.prevTabRole = this.tabLock.getRole();
    this.snapshotCache = this.buildSnapshot();
    this.tabLock.setBeforeYieldHandler(async () => {
      if (this.takeoverGuard?.()) return { allowed: false, reason: "active_job" };
      try {
        await this.flushAll();
      } catch {
        return { allowed: false, reason: "flush_failed" };
      }
      if (this.dirtyOrders.size > 0 || this.pendingSaves.size > 0) {
        try {
          await this.flushAll();
        } catch {
          return { allowed: false, reason: "flush_failed" };
        }
        if (this.dirtyOrders.size > 0 || this.pendingSaves.size > 0) {
          return { allowed: false, reason: "flush_failed" };
        }
      }
      this.clearPendingTimers();
      return { allowed: true };
    });
    this.unsubscribeTabLock = this.tabLock.subscribe((nextRole) => this.handleTabRoleChange(nextRole));
    void this.tabLock.start().finally(() => {
      this.initialLockSettled = true;
    });
    this.unregisterFlush = registerShiguangFlushHandler(() => this.flushAll());
  }

  getSnapshot = (): ShiguangOrderStoreSnapshot => this.snapshotCache;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  isLeader = (): boolean => this.tabLock.isLeader();
  getLastTakeoverError = (): string | null => this.tabLock.getLastTakeoverError();
  getCachedOrder = (projectId: string): ShiguangOrderState | undefined => this.orders.get(projectId);
  hasPendingWrites = (): boolean => this.dirtyOrders.size > 0 || this.dirtyTimers.size > 0;
  closeProject = (projectId: string): void => {
    if (this.activeOpenProjectId === projectId) this.activeOpenProjectId = null;
  };

  setTakeoverGuard(guard: (() => boolean) | null): void {
    this.takeoverGuard = guard;
  }

  setActiveOpenProject(projectId: string | null): void {
    this.activeOpenProjectId = projectId;
    this.runMemoryBudgetEviction();
    void this.refreshRetentionPressure();
  }

  setProtectedBlobIds(ids: ReadonlySet<string>, key = "default"): void {
    if (ids.size === 0) this.protectedBlobIdsByKey.delete(key);
    else this.protectedBlobIdsByKey.set(key, new Set(ids));
  }

  setProtectedVersionIds(ids: ReadonlySet<string>): void {
    this.protectedVersionIds.clear();
    for (const id of ids) this.protectedVersionIds.add(id);
  }

  setProtectedProjectIds(ids: ReadonlySet<string>): void {
    this.protectedProjectIds.clear();
    for (const id of ids) this.protectedProjectIds.add(id);
    void this.refreshRetentionPressure();
  }

  async hydrate(): Promise<SavedShiguangProjectSummary[]> {
    const seq = ++this.hydrateSeq;
    await this.tabLock.ready();
    if (this.tabLock.isLeader()) {
      await ensureShiguangMigration(this.accountId);
    }
    const [listed, tombstoned] = await Promise.all([
      listShiguangProjects(this.accountId, { skipMigration: true }),
      listShiguangTombstones(this.accountId),
    ]);
    if (seq !== this.hydrateSeq || this.disposed) return this.sortedSummaries();
    for (const id of tombstoned) this.tombstones.add(id);
    const fresh = new Map<string, SavedShiguangProjectSummary>();
    for (const summary of listed) {
      if (!this.tombstones.has(summary.projectId)) fresh.set(summary.projectId, summary);
    }
    for (const [id, existing] of this.summaries) {
      if (this.tombstones.has(id)) continue;
      const disk = fresh.get(id);
      if (this.dirtyOrders.has(id) || (disk && existing.updatedAt > disk.updatedAt)) {
        fresh.set(id, existing);
      }
    }
    this.summaries.clear();
    for (const [id, summary] of fresh) this.summaries.set(id, summary);
    this.hydrated = true;
    await this.refreshRetentionPressure();
    this.notify();
    return this.sortedSummaries();
  }

  async openProject(projectId: string, options?: { readonly background?: boolean }): Promise<ShiguangOrderState | null> {
    if (this.tombstones.has(projectId)) return null;
    const isBackground = options?.background === true;
    if (!isBackground) this.activeOpenProjectId = projectId;
    const cached = this.orders.get(projectId);
    if (cached) {
      if (!this.dirtyOrders.has(projectId) && hasRevokedManagedBlob(cached)) {
        this.orders.delete(projectId);
      } else {
        this.runMemoryBudgetEviction(isBackground ? collectShiguangOrderManagedBlobIds(cached) : undefined);
        return cached;
      }
    }
    const loaded = await loadShiguangProject(this.accountId, projectId);
    if (!loaded || this.tombstones.has(projectId)) {
      if (!isBackground && this.activeOpenProjectId === projectId) this.activeOpenProjectId = null;
      return null;
    }
    // Preserve any concurrent in-memory commit that arrived during async IDB load.
    const effective = this.orders.get(projectId) ?? loaded;
    this.orders.set(projectId, effective);
    this.runMemoryBudgetEviction(isBackground ? collectShiguangOrderManagedBlobIds(effective) : undefined);
    this.notify();
    return effective;
  }

  async registerNewOrder(
    order: ShiguangOrderState,
    options?: { readonly immediate?: boolean; readonly previewThumbUrl?: string },
  ): Promise<ShiguangOrderState> {
    await this.tabLock.ready();
    if (this.tombstones.has(order.projectId)) throw new ShiguangProjectDeletedError(order.projectId);
    if (!this.tabLock.isLeader()) throw new Error("当前标签页为只读模式，请先接管编辑权");
    const normalized: ShiguangOrderState = {
      ...order,
      schemaVersion: order.schemaVersion ?? SHIGUANG_ORDER_SCHEMA_VERSION,
      orderRevision: order.orderRevision ?? 1,
      inputRevision: order.inputRevision ?? 1,
      cutoutVersions: order.cutoutVersions ?? [],
    };
    return this.enqueueCommit(order.projectId, async () => {
      if (this.tombstones.has(order.projectId)) throw new ShiguangProjectDeletedError(order.projectId);
      this.orders.set(normalized.projectId, normalized);
      this.activeOpenProjectId = normalized.projectId;
      this.dirtyOrders.add(normalized.projectId);
      if (options?.previewThumbUrl) {
        this.recordPendingThumb(normalized.projectId, options.previewThumbUrl, normalized.orderRevision ?? 1, normalized.orderRevision ?? 1);
      }
      this.notify();
      if (options?.immediate) {
        this.clearDirtyTimer(normalized.projectId);
        await this.persistOrderNow(normalized.projectId);
      } else {
        this.schedulePersist(normalized.projectId);
      }
      return normalized;
    });
  }

  async commitPatch(
    projectId: string,
    options: {
      readonly source: ShiguangPatchSource;
      readonly expectedOrderRevision?: number;
      readonly expectedInputRevision?: number;
      readonly apply: (current: ShiguangOrderState) => Partial<ShiguangOrderState> | null;
      readonly previewThumbUrl?: string;
      readonly thumbOrderRevision?: number;
      readonly immediate?: boolean;
    },
  ): Promise<{ applied: boolean; order: ShiguangOrderState | null; reason?: string }> {
    await this.tabLock.ready();
    return this.enqueueCommit(projectId, async () => {
      if (this.tombstones.has(projectId)) return { applied: false, order: null, reason: "deleted" };
      if (!this.tabLock.isLeader()) return { applied: false, order: this.orders.get(projectId) ?? null, reason: "readonly_tab" };
      const current = await this.ensureLoaded(projectId);
      if (!current) return { applied: false, order: null, reason: "not_found" };

      const curOrderRev = current.orderRevision ?? 1;
      const curInputRev = current.inputRevision ?? 1;
      if (
        (options.expectedOrderRevision !== undefined && options.expectedOrderRevision !== curOrderRev) ||
        (options.expectedInputRevision !== undefined && options.expectedInputRevision !== curInputRev)
      ) {
        return { applied: false, order: current, reason: "stale_revision" };
      }
      const patch = options.apply(current);
      if (!patch) return { applied: false, order: current, reason: "noop" };

      const nextOrderRev = curOrderRev + 1;
      const nextOrder: ShiguangOrderState = {
        ...current,
        ...patch,
        missingAssetFields: mergeMissingAssetFields(current, patch),
        projectId: current.projectId,
        schemaVersion: SHIGUANG_ORDER_SCHEMA_VERSION,
        orderRevision: nextOrderRev,
        inputRevision: options.source === "background-jev"
          ? curInputRev
          : patchTouchesFigureInput(current, patch) ? curInputRev + 1 : curInputRev,
        updatedAt: Date.now(),
      };
      this.orders.set(projectId, nextOrder);
      this.dirtyOrders.add(projectId);
      if (options.previewThumbUrl) {
        this.recordPendingThumb(projectId, options.previewThumbUrl, options.thumbOrderRevision, nextOrderRev);
      }
      this.notify();
      if (options.immediate) { this.clearDirtyTimer(projectId); await this.persistOrderNow(projectId); }
      else this.schedulePersist(projectId);
      return { applied: true, order: nextOrder };
    });
  }

  async commitCutoutVersion(
    projectId: string,
    version: ShiguangCutoutVersion,
    options: {
      readonly expectedInputRevision: number;
      readonly autoSelectIfMatching?: boolean;
      readonly forceSelect?: boolean;
      readonly bumpInputRevision?: boolean;
      readonly extraPatch?: Partial<ShiguangOrderState>;
      readonly extraPlacementPatch?: Partial<ShiguangOutsidePlacement>;
      readonly previewThumbUrl?: string;
      readonly thumbOrderRevision?: number;
    },
  ): Promise<{ applied: boolean; autoSelected: boolean; order: ShiguangOrderState | null; reason?: string }> {
    await this.tabLock.ready();
    return this.enqueueCommit(projectId, async () => {
      if (this.tombstones.has(projectId)) return { applied: false, autoSelected: false, order: null, reason: "deleted" };
      if (!this.tabLock.isLeader()) return { applied: false, autoSelected: false, order: this.orders.get(projectId) ?? null, reason: "readonly_tab" };
      const current = await this.ensureLoaded(projectId);
      if (!current) return { applied: false, autoSelected: false, order: null, reason: "not_found" };

      const existing = current.cutoutVersions ?? [];
      const dupIdx = existing.findIndex((v) => v.id === version.id);
      const merged = dupIdx >= 0 ? existing.map((v, i) => (i === dupIdx ? version : v)) : [...existing, version];
      // Auto-select preserves inputRevision unless bumpInputRevision is explicitly requested (e.g. manual cutout upload/lasso/mask).
      const curInputRev = current.inputRevision ?? 1;
      const autoSelected = options.forceSelect === true
        || (options.autoSelectIfMatching !== false && curInputRev === options.expectedInputRevision);
      const nextInputRev = options.bumpInputRevision ? curInputRev + 1 : curInputRev;
      const nextActiveId = autoSelected ? version.id : current.activeCutoutVersionId;
      const { versions: prunedVersions, pruned } = pruneCutoutVersions(merged, nextActiveId, this.protectedVersionIds, version.id);
      const nextOrderRev = (current.orderRevision ?? 1) + 1;

      const nextOrder: ShiguangOrderState = autoSelected
        ? {
            ...current,
            ...options.extraPatch,
            missingAssetFields: mergeMissingAssetFields(current, {
              ...options.extraPatch,
              cutoutDataUrl: version.displayCutoutUrl,
            }),
            cutoutVersions: prunedVersions,
            activeCutoutVersionId: version.id,
            cutoutDataUrl: version.displayCutoutUrl,
            cutoutSourceLabel: version.label,
            figureSource: version.figureSource,
            placement: {
              ...current.placement,
              ...options.extraPatch?.placement,
              ...options.extraPlacementPatch,
              mirror: version.mirror,
            },
            eyesOut: version.defaultEyesOut,
            edgeRefine: { shrinkPx: 0, featherPx: 0 },
            schemaVersion: SHIGUANG_ORDER_SCHEMA_VERSION,
            orderRevision: nextOrderRev,
            inputRevision: nextInputRev,
            updatedAt: Date.now(),
          }
        : {
            ...current,
            cutoutVersions: prunedVersions,
            schemaVersion: SHIGUANG_ORDER_SCHEMA_VERSION,
            orderRevision: nextOrderRev,
            inputRevision: nextInputRev,
            updatedAt: Date.now(),
          };

      this.orders.set(projectId, nextOrder);
      this.dirtyOrders.add(projectId);
      if (options.previewThumbUrl) {
        this.recordPendingThumb(projectId, options.previewThumbUrl, options.thumbOrderRevision, nextOrderRev);
      }
      this.clearDirtyTimer(projectId);
      this.notify();
      await this.persistOrderNow(projectId);
      if (pruned) void gcUnreferencedShiguangBlobs(this.accountId, this.collectProtectedBlobIds()).catch(() => undefined);
      return { applied: true, autoSelected, order: nextOrder };
    });
  }

  async selectCutoutVersion(projectId: string, versionId: string): Promise<ShiguangOrderState | null> {
    const result = await this.commitPatch(projectId, {
      source: "user",
      immediate: true,
      apply: (current) => {
        const target = current.cutoutVersions?.find((v) => v.id === versionId);
        if (!target) return null;
        return {
          activeCutoutVersionId: target.id,
          cutoutDataUrl: target.displayCutoutUrl,
          cutoutSourceLabel: target.label,
          figureSource: target.figureSource,
          placement: { ...current.placement, mirror: target.mirror },
          eyesOut: target.defaultEyesOut,
          edgeRefine: { shrinkPx: 0, featherPx: 0 },
        };
      },
    });
    return result.order;
  }

  async deleteProject(projectId: string): Promise<void> {
    await this.tabLock.ready();
    if (!this.tabLock.isLeader()) throw new Error("当前标签页为只读模式，请先接管编辑权");
    this.clearDirtyTimer(projectId);
    this.tombstones.add(projectId);
    this.dirtyOrders.delete(projectId);
    this.pendingSaves.delete(projectId);
    this.orders.delete(projectId);
    if (this.activeOpenProjectId === projectId) this.activeOpenProjectId = null;
    this.summaries.delete(projectId);
    this.notify();
    await this.enqueueCommit(projectId, async () => {
      await deleteShiguangProject(this.accountId, projectId, { protectedBlobIds: this.collectProtectedBlobIds() });
      await this.refreshRetentionPressure();
      this.notify();
    });
  }

  async duplicateProject(projectId: string): Promise<SavedShiguangProjectSummary | null> {
    await this.tabLock.ready();
    if (!this.tabLock.isLeader()) throw new Error("当前标签页为只读模式，请先接管编辑权");
    await this.flushProject(projectId);
    const created = await duplicateShiguangProject(this.accountId, projectId);
    if (!created) return null;
    this.summaries.set(created.summary.projectId, created.summary);
    await this.refreshRetentionPressure();
    this.notify();
    return created.summary;
  }

  async updateOrderNo(projectId: string, orderNo: string): Promise<SavedShiguangProjectSummary | null> {
    await this.tabLock.ready();
    const trimmed = orderNo.trim().slice(0, 40);
    return this.enqueueCommit(projectId, async () => {
      if (this.tombstones.has(projectId) || !this.tabLock.isLeader()) return null;
      const current = this.orders.get(projectId);
      if (current) {
        this.orders.set(projectId, {
          ...current,
          orderNo: trimmed,
          schemaVersion: SHIGUANG_ORDER_SCHEMA_VERSION,
          orderRevision: (current.orderRevision ?? 1) + 1,
          updatedAt: Date.now(),
        });
        this.dirtyOrders.add(projectId);
        this.clearDirtyTimer(projectId);
        this.notify();
        await this.persistOrderNow(projectId);
        return this.summaries.get(projectId) ?? null;
      }
      const updated = await updateShiguangProjectOrderNo(this.accountId, projectId, trimmed);
      if (updated) { this.summaries.set(projectId, updated); this.notify(); }
      return updated;
    });
  }

  async markExported(
    projectId: string,
    snapshot?: { readonly orderRevision?: number; readonly activeCutoutVersionId?: string },
  ): Promise<void> {
    await this.tabLock.ready();
    await this.enqueueCommit(projectId, async () => {
      if (this.tombstones.has(projectId) || !this.tabLock.isLeader()) return;
      const current = await this.ensureLoaded(projectId);
      if (!current) return;
      // Record the exact exported revision snapshot so concurrent edits remain marked unexported.
      this.orders.set(projectId, {
        ...current,
        lastExportedRevision: snapshot?.orderRevision ?? (current.orderRevision ?? 1),
        lastExportedVersionId: snapshot?.activeCutoutVersionId ?? current.activeCutoutVersionId,
      });
      this.dirtyOrders.add(projectId);
      this.clearDirtyTimer(projectId);
      this.notify();
      await this.persistOrderNow(projectId);
    });
  }

  async flushProject(projectId: string): Promise<void> {
    this.clearDirtyTimer(projectId);
    if (!this.tabLock.isLeader()) return;
    if (this.dirtyOrders.has(projectId) && !this.tombstones.has(projectId)) {
      await this.enqueueCommit(projectId, async () => {
        if (this.tabLock.isLeader() && this.dirtyOrders.has(projectId) && !this.tombstones.has(projectId)) {
          await this.persistOrderNow(projectId);
        }
      });
      return;
    }
    const tail = this.commitChains.get(projectId);
    if (tail) await tail;
  }

  async flushAll(): Promise<void> {
    if (!this.tabLock.isLeader()) return;
    const ids = new Set<string>([...this.dirtyTimers.keys(), ...this.dirtyOrders.values(), ...this.commitChains.keys()]);
    const errors: unknown[] = [];
    for (const id of ids) {
      try { await this.flushProject(id); } catch (err) { errors.push(err); }
    }
    if (errors.length > 0) throw errors[0];
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearPendingTimers();
    this.tabLock.setBeforeYieldHandler(null);
    this.unregisterFlush();
    this.unsubscribeTabLock();
    this.tabLock.dispose();
    this.listeners.clear();
  }

  private handleTabRoleChange(nextRole: ShiguangTabRole): void {
    const prevRole = this.prevTabRole;
    this.prevTabRole = nextRole;
    if (this.disposed) return;
    if (nextRole === "readonly") {
      this.clearPendingTimers();
      this.notify();
      return;
    }
    if (prevRole === "readonly" && nextRole === "leader" && this.initialLockSettled) {
      this.orders.clear();
      this.summaries.clear();
      this.pendingSaves.clear();
      this.dirtyOrders.clear();
      this.clearPendingTimers();
      this.hydrated = false;
      this.notify();
      void this.reloadAfterTakeover();
      return;
    }
    this.notify();
  }

  private async reloadAfterTakeover(): Promise<void> {
    try {
      await this.hydrate();
      if (!this.disposed && this.tabLock.isLeader()) {
        this.takeoverEpoch += 1;
        this.notify();
      }
    } catch (err) {
      if (!this.disposed) {
        this.lastSaveError = {
          projectId: "",
          message: err instanceof Error ? err.message : "接管后重新加载数据失败",
          at: Date.now(),
        };
        this.notify();
      }
    }
  }

  private clearPendingTimers(): void {
    for (const timer of this.dirtyTimers.values()) clearTimeout(timer);
    this.dirtyTimers.clear();
  }

  private async ensureLoaded(projectId: string): Promise<ShiguangOrderState | null> {
    const cached = this.orders.get(projectId);
    if (cached) {
      if (!this.dirtyOrders.has(projectId) && hasRevokedManagedBlob(cached)) {
        this.orders.delete(projectId);
      } else {
        return cached;
      }
    }
    const loaded = await loadShiguangProject(this.accountId, projectId);
    if (loaded && !this.tombstones.has(projectId)) {
      const effective = this.orders.get(projectId) ?? loaded;
      this.orders.set(projectId, effective);
      return effective;
    }
    return loaded;
  }

  private recordPendingThumb(projectId: string, thumbUrl: string, thumbRev: number | undefined, currentRev: number): void {
    if (thumbRev !== undefined && thumbRev < currentRev) return;
    const effectiveRev = thumbRev ?? currentRev;
    const existing = this.pendingSaves.get(projectId);
    if (existing && existing.thumbRevision > effectiveRev) return;
    this.pendingSaves.set(projectId, { thumbUrl, thumbRevision: effectiveRev });
  }

  private enqueueCommit<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.commitChains.get(projectId) ?? Promise.resolve();
    const run = prev.then(fn);
    const safeTail = run.catch(() => undefined);
    this.commitChains.set(projectId, safeTail);
    void safeTail.finally(() => { if (this.commitChains.get(projectId) === safeTail) this.commitChains.delete(projectId); });
    return run;
  }

  private schedulePersist(projectId: string): void {
    if (this.disposed) return;
    this.clearDirtyTimer(projectId);
    const timer = setTimeout(() => {
      this.dirtyTimers.delete(projectId);
      void this.enqueueCommit(projectId, async () => {
        if (this.dirtyOrders.has(projectId) && !this.tombstones.has(projectId)) await this.persistOrderNow(projectId);
      }).catch(() => undefined);
    }, this.debounceMs);
    this.dirtyTimers.set(projectId, timer);
  }

  private clearDirtyTimer(projectId: string): void {
    const timer = this.dirtyTimers.get(projectId);
    if (timer !== undefined) { clearTimeout(timer); this.dirtyTimers.delete(projectId); }
  }

  private async persistOrderNow(projectId: string): Promise<void> {
    if (this.tombstones.has(projectId)) return;
    if (!this.tabLock.isLeader()) {
      const msg = "当前标签页为只读模式，无法保存修改";
      this.lastSaveError = { projectId, message: msg, at: Date.now() };
      this.notify();
      throw new Error(msg);
    }
    const order = this.orders.get(projectId);
    if (!order) return;
    const pendingThumb = this.pendingSaves.get(projectId);
    const thumbUrl = pendingThumb && pendingThumb.thumbRevision >= (order.orderRevision ?? 1) ? pendingThumb.thumbUrl : "";
    try {
      const { summary, evictedIds } = await saveShiguangProjectWithMeta(this.accountId, order, thumbUrl, {
        protectedProjectIds: this.getAllProtectedProjectIds(),
        protectedBlobIds: this.collectProtectedBlobIds(),
      });
      if (evictedIds.length > 0) {
        for (const evictedId of evictedIds) {
          this.summaries.delete(evictedId);
          this.orders.delete(evictedId);
          this.dirtyOrders.delete(evictedId);
          this.pendingSaves.delete(evictedId);
          this.clearDirtyTimer(evictedId);
          if (this.activeOpenProjectId === evictedId) this.activeOpenProjectId = null;
        }
      }
      if (this.tombstones.has(projectId)) return;
      if (!evictedIds.includes(projectId)) this.summaries.set(projectId, summary);
      if (this.orders.get(projectId)?.orderRevision === order.orderRevision) {
        this.dirtyOrders.delete(projectId);
        this.pendingSaves.delete(projectId);
      }
      if (this.lastSaveError?.projectId === projectId) this.lastSaveError = null;
      await this.refreshRetentionPressure();
      this.notify();
    } catch (err) {
      if (err instanceof ShiguangProjectDeletedError) {
        this.tombstones.add(projectId);
        this.dirtyOrders.delete(projectId);
        this.pendingSaves.delete(projectId);
        this.orders.delete(projectId);
        if (this.activeOpenProjectId === projectId) this.activeOpenProjectId = null;
        this.summaries.delete(projectId);
        this.notify();
        throw err;
      }
      this.lastSaveError = { projectId, message: err instanceof Error ? err.message : "保存制作记录失败", at: Date.now() };
      this.notify();
      throw err;
    }
  }

  private getAllProtectedProjectIds(): Set<string> {
    const ids = new Set<string>(this.protectedProjectIds);
    if (this.activeOpenProjectId) ids.add(this.activeOpenProjectId);
    return ids;
  }

  private collectProtectedBlobIds(extraPinnedIds?: ReadonlySet<string>): Set<string> {
    const ids = new Set<string>(extraPinnedIds);
    for (const group of this.protectedBlobIdsByKey.values()) {
      for (const id of group) ids.add(id);
    }
    const activeOrder = this.activeOpenProjectId ? this.orders.get(this.activeOpenProjectId) : undefined;
    if (activeOrder) {
      for (const id of collectShiguangOrderManagedBlobIds(activeOrder)) ids.add(id);
    }
    for (const dirtyId of this.dirtyOrders) {
      const dirtyOrder = this.orders.get(dirtyId);
      if (dirtyOrder) {
        for (const id of collectShiguangOrderManagedBlobIds(dirtyOrder)) ids.add(id);
      }
    }
    if (this.protectedVersionIds.size > 0) {
      for (const order of this.orders.values()) {
        for (const v of order.cutoutVersions ?? []) {
          if (!this.protectedVersionIds.has(v.id)) continue;
          for (const url of [v.rawCutoutUrl, v.displayCutoutUrl, v.refPhotoUrl, v.pendingRawImageUrl]) {
            if (!url) continue;
            if (isBlobRef(url)) ids.add(extractBlobRefId(url));
            else {
              const entry = getManagedBlobEntry(url);
              if (entry) ids.add(entry.id);
            }
          }
        }
      }
    }
    return ids;
  }

  private runMemoryBudgetEviction(extraPinnedIds?: ReadonlySet<string>): void {
    try {
      const evictedIds = evictManagedBlobsOverBudget({
        persistedIds: getShiguangPersistedBlobIds(this.accountId),
        pinnedIds: this.collectProtectedBlobIds(extraPinnedIds),
      });
      if (evictedIds.length > 0) {
        const evictedSet = new Set(evictedIds);
        for (const [pid, cachedOrder] of Array.from(this.orders.entries())) {
          if (pid === this.activeOpenProjectId || this.dirtyOrders.has(pid)) continue;
          if (hasRevokedManagedBlob(cachedOrder)) {
            this.orders.delete(pid);
            continue;
          }
          for (const blobId of collectShiguangOrderManagedBlobIds(cachedOrder)) {
            if (evictedSet.has(blobId)) {
              this.orders.delete(pid);
              break;
            }
          }
        }
      }
    } catch { /* ignore */ }
  }

  private async refreshRetentionPressure(): Promise<void> {
    try {
      const pressure = await checkShiguangRetentionPressure(this.accountId, this.getAllProtectedProjectIds());
      this.retentionPressure = pressure;
      this.retentionWarning = pressure.overLimit;
    } catch { /* ignore */ }
  }

  private sortedSummaries = () => Array.from(this.summaries.values()).sort((a, b) => b.updatedAt - a.updatedAt);

  private buildSnapshot = (): ShiguangOrderStoreSnapshot => ({
    accountId: this.accountId,
    hydrated: this.hydrated,
    tabRole: this.tabLock.getRole(),
    takeoverEpoch: this.takeoverEpoch,
    summaries: this.sortedSummaries(),
    retentionWarning: this.retentionWarning,
    retentionPressure: this.retentionPressure,
    pendingCount: this.dirtyOrders.size,
    lastSaveError: this.lastSaveError,
  });

  private notify(): void {
    this.snapshotCache = this.buildSnapshot();
    for (const listener of this.listeners) listener();
  }
}

const storesByAccount = new Map<string, ShiguangOrderStore>();

export function getShiguangOrderStore(accountId: string): ShiguangOrderStore {
  const key = accountId || "default";
  let store = storesByAccount.get(key);
  if (!store) { store = new ShiguangOrderStore(key); storesByAccount.set(key, store); }
  return store;
}

export function disposeShiguangOrderStore(accountId: string): void {
  const key = accountId || "default";
  const store = storesByAccount.get(key);
  if (!store) return;
  store.dispose();
  storesByAccount.delete(key);
}
