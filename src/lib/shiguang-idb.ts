import {
  createInitialShiguangOrder,
  SHIGUANG_ORDER_SCHEMA_VERSION,
  type ShiguangCutoutVersion,
  type ShiguangOrderState,
  type ShiguangShopRecipe,
} from "@/data/shiguang-catalog";
import {
  accountKey, collectOrderBlobRefIds, dehydrateAndPersistOrderBlobs, ensureOrderBlobFieldsOwned,
  gcBlobsOnDb, idbReq, isRecord, isShiguangProjectTombstoned, JOBS_STORE, loadBlobsByIds,
  META_STORE, openShiguangDb, PROJECTS_STORE, RECIPES_STORE, rehydrateOrderState,
  resetShiguangBlobDbConnections, ShiguangProjectDeletedError, SUMMARIES_STORE,
  TOMBSTONES_STORE, waitTx, withBlobGcMutex,
} from "@/lib/shiguang-idb-blobs";
import { deleteProjectJobsInTx, getActiveJobProjectIds } from "@/lib/shiguang-idb-jobs";

export {
  captureShiguangPreviewThumb, collectShiguangOrderManagedBlobIds, gcUnreferencedShiguangBlobs,
  getShiguangPersistedBlobIds, isShiguangProjectTombstoned, listShiguangTombstones,
  ShiguangProjectDeletedError,
} from "@/lib/shiguang-idb-blobs";
export {
  cleanupTerminalShiguangJobs, deleteShiguangJob, getShiguangJob, listShiguangJobs, markInflightJobsInterrupted, putShiguangJob,
  type ShiguangJobKind, type ShiguangJobStatus, type ShiguangPersistedJob,
} from "@/lib/shiguang-idb-jobs";

const MIGRATION_V2_KEY = "migration_v2";
const MAX_SAVED_PROJECTS = 40;

export interface SavedShiguangProjectSummary {
  readonly projectId: string;
  readonly title: string;
  readonly customerName: string;
  readonly orderNo: string;
  readonly styleId: string;
  readonly updatedAt: number;
  readonly createdAt: number;
  readonly completedSteps: number;
  readonly previewThumbUrl: string;
  readonly hasMainPhoto: boolean;
  readonly orderRevision?: number;
  readonly lastExportedRevision?: number;
  readonly lastExportedVersionId?: string;
  readonly activeCutoutVersionId?: string;
  readonly hasMissingAssets?: boolean;
  readonly retentionProtected?: boolean;
}

export interface SaveShiguangProjectResult {
  readonly summary: SavedShiguangProjectSummary;
  readonly evictedIds: readonly string[];
  readonly overLimitProtectedCount: number;
}

export interface ShiguangRetentionPressureInfo {
  readonly totalCount: number;
  readonly maxCount: number;
  readonly protectedCount: number;
  readonly evictableCount: number;
  readonly overLimit: boolean;
}

interface StoredProjectRecord {
  readonly projectId: string;
  readonly title: string;
  readonly styleId: string;
  readonly updatedAt: number;
  readonly createdAt: number;
  readonly completedSteps: number;
  readonly previewThumbUrl: string;
  readonly orderState: ShiguangOrderState;
}

interface MigrationMetaRecord {
  readonly key: string;
  readonly completed: boolean;
  readonly schemaVersion: number;
  readonly completedAt?: number;
}

const migratedAccounts = new Set<string>();
const migrationPromisesByAccount = new Map<string, Promise<{ migratedCount: number; failedCount: number }>>();

export function resetShiguangDbConnectionsForTest(): void {
  resetShiguangBlobDbConnections();
  migratedAccounts.clear();
  migrationPromisesByAccount.clear();
}

export function countCompletedSteps(order: ShiguangOrderState): number {
  if (!order.mainPhotoUrl) return 0;
  let done = 0;
  const photoOk = Boolean(order.faceDirection) && (order.peopleKind === "single" || Boolean(order.groupProtagonistNote.trim()));
  if (photoOk) done += 1;
  const wallOk = order.wall.kind === "builtin" ? Boolean(order.wall.styleId) : Boolean(order.wall.customWallUrl);
  const copyOk = order.copy.kind !== "custom" || Boolean(order.copy.maskDataUrl);
  if (wallOk && copyOk) done += 1;
  const figureOk = order.figureSource === "none" || Boolean(order.cutoutDataUrl);
  if (figureOk) done += 1;
  if (order.figureSource === "none" || Boolean(order.eyesIn)) done += 1;
  const sigOk = order.signature.kind === "none"
    || (order.signature.kind === "font" && Boolean(order.signature.text.trim()))
    || (order.signature.kind === "uploaded" && Boolean(order.signature.imageDataUrl));
  if (sigOk) done += 1;
  if (photoOk && wallOk && copyOk && figureOk) done += 1;
  return done;
}

const isProjectRecord = (v: unknown): v is StoredProjectRecord =>
  isRecord(v) && typeof v.projectId === "string" && typeof v.title === "string" && typeof v.updatedAt === "number" && isRecord(v.orderState);
const isSummary = (v: unknown): v is SavedShiguangProjectSummary =>
  isRecord(v) && typeof v.projectId === "string" && typeof v.title === "string" && typeof v.updatedAt === "number";
const isRecipe = (v: unknown): v is ShiguangShopRecipe =>
  isRecord(v) && typeof v.id === "string" && typeof v.name === "string" && typeof v.createdAt === "number" && typeof v.wallStyleId === "string";
const isSampleThumb = (url?: string) => !url || url.startsWith("/shiguang/samples-thumb/");
const isUnexported = (lastExportedRev: number | undefined, orderRev: number) =>
  lastExportedRev === undefined || lastExportedRev < orderRev;

const readAll = async (db: IDBDatabase, store: string): Promise<unknown[]> => {
  const raw = await idbReq(db.transaction(store, "readonly").objectStore(store).getAll());
  return Array.isArray(raw) ? raw : [];
};

const readProjectAndSummary = (db: IDBDatabase, projectId: string) =>
  Promise.all([
    idbReq(db.transaction(PROJECTS_STORE, "readonly").objectStore(PROJECTS_STORE).get(projectId)),
    idbReq(db.transaction(SUMMARIES_STORE, "readonly").objectStore(SUMMARIES_STORE).get(projectId)),
  ]);

function buildProjectSummary(
  order: ShiguangOrderState,
  styleId: string,
  previewThumbUrl: string,
  completedSteps: number,
  updatedAt: number,
): SavedShiguangProjectSummary {
  const orderRevision = order.orderRevision ?? 1;
  const safeStyle = styleId || "01";
  return {
    projectId: order.projectId,
    title: order.title,
    customerName: typeof order.customerName === "string" ? order.customerName : "",
    orderNo: typeof order.orderNo === "string" ? order.orderNo : "",
    styleId: safeStyle,
    createdAt: order.createdAt,
    updatedAt,
    completedSteps,
    previewThumbUrl: previewThumbUrl || `/shiguang/samples-thumb/${safeStyle}.webp`,
    hasMainPhoto: Boolean(order.mainPhotoUrl),
    orderRevision,
    lastExportedRevision: order.lastExportedRevision,
    lastExportedVersionId: order.lastExportedVersionId,
    activeCutoutVersionId: order.activeCutoutVersionId,
    hasMissingAssets: Boolean(order.missingAssetFields && order.missingAssetFields.length > 0),
    retentionProtected: isUnexported(order.lastExportedRevision, orderRevision),
  };
}

const buildSummaryFromRecord = (rec: StoredProjectRecord): SavedShiguangProjectSummary =>
  buildProjectSummary(rec.orderState, rec.styleId, rec.previewThumbUrl && rec.previewThumbUrl.length <= 200_000 ? rec.previewThumbUrl : "", rec.completedSteps, rec.updatedAt);

async function getProtectedProjectSet(
  db: IDBDatabase,
  summaries: readonly SavedShiguangProjectSummary[],
  extra?: ReadonlySet<string>,
): Promise<Set<string>> {
  const set = new Set<string>(extra);
  for (const item of summaries) {
    if (isUnexported(item.lastExportedRevision, item.orderRevision ?? 1)) set.add(item.projectId);
  }
  for (const id of await getActiveJobProjectIds(db)) set.add(id);
  return set;
}

async function trimOverflowProjects(
  db: IDBDatabase,
  accountId: string,
  protectedProjectIds?: ReadonlySet<string>,
  protectedBlobIds?: ReadonlySet<string>,
): Promise<{ evictedIds: string[]; overLimitProtectedCount: number }> {
  const summaries = (await readAll(db, SUMMARIES_STORE).catch((): unknown[] => [])).filter(isSummary).sort((a, b) => b.updatedAt - a.updatedAt);
  if (summaries.length <= MAX_SAVED_PROJECTS) return { evictedIds: [], overLimitProtectedCount: 0 };

  const protectedSet = await getProtectedProjectSet(db, summaries, protectedProjectIds);
  let remaining = summaries.length;
  const evictedIds: string[] = [];
  for (let i = summaries.length - 1; i >= 0 && remaining > MAX_SAVED_PROJECTS; i -= 1) {
    if (protectedSet.has(summaries[i].projectId)) continue;
    evictedIds.push(summaries[i].projectId);
    remaining -= 1;
  }
  if (evictedIds.length > 0) {
    const tx = db.transaction([PROJECTS_STORE, SUMMARIES_STORE, JOBS_STORE], "readwrite");
    for (const id of evictedIds) {
      tx.objectStore(PROJECTS_STORE).delete(id);
      tx.objectStore(SUMMARIES_STORE).delete(id);
      deleteProjectJobsInTx(tx, id);
    }
    await waitTx(tx, "清理过期制作记录失败").catch(() => undefined);
    await gcBlobsOnDb(db, accountId, protectedBlobIds).catch(() => undefined);
  }
  return { evictedIds, overLimitProtectedCount: Math.max(0, remaining - MAX_SAVED_PROJECTS) };
}

export async function checkShiguangRetentionPressure(
  accountId: string,
  protectedProjectIds?: ReadonlySet<string>,
): Promise<ShiguangRetentionPressureInfo> {
  if (typeof indexedDB === "undefined") {
    return { totalCount: 0, maxCount: MAX_SAVED_PROJECTS, protectedCount: 0, evictableCount: 0, overLimit: false };
  }
  const db = await openShiguangDb(accountId);
  const summaries = (await readAll(db, SUMMARIES_STORE).catch((): unknown[] => [])).filter(isSummary);
  const protectedSet = await getProtectedProjectSet(db, summaries, protectedProjectIds);
  const protectedCount = summaries.filter((s) => protectedSet.has(s.projectId)).length;
  return {
    totalCount: summaries.length,
    maxCount: MAX_SAVED_PROJECTS,
    protectedCount,
    evictableCount: Math.max(0, summaries.length - protectedCount),
    overLimit: summaries.length > MAX_SAVED_PROJECTS,
  };
}

export async function ensureShiguangMigration(accountId: string): Promise<{ migratedCount: number; failedCount: number }> {
  if (typeof indexedDB === "undefined") return { migratedCount: 0, failedCount: 0 };
  const key = accountKey(accountId);
  if (migratedAccounts.has(key)) return { migratedCount: 0, failedCount: 0 };
  const inflight = migrationPromisesByAccount.get(key);
  if (inflight) return inflight;

  const task = (async () => {
    const db = await openShiguangDb(accountId);
    const meta = (await idbReq(db.transaction(META_STORE, "readonly").objectStore(META_STORE).get(MIGRATION_V2_KEY)).catch(() => undefined)) as MigrationMetaRecord | undefined;
    if (meta?.completed && meta.schemaVersion === SHIGUANG_ORDER_SCHEMA_VERSION) {
      migratedAccounts.add(key);
      return { migratedCount: 0, failedCount: 0 };
    }
    const rawKeys = await idbReq(db.transaction(PROJECTS_STORE, "readonly").objectStore(PROJECTS_STORE).getAllKeys()).catch(() => []);
    const projectIds = (Array.isArray(rawKeys) ? rawKeys : []).filter((k): k is string => typeof k === "string");
    let migratedCount = 0;
    let failedCount = 0;

    for (const projectId of projectIds) {
      try {
        if (await idbReq(db.transaction(TOMBSTONES_STORE, "readonly").objectStore(TOMBSTONES_STORE).get(projectId))) continue;
        const [rawRecord, rawSummary] = await readProjectAndSummary(db, projectId);
        if (!isProjectRecord(rawRecord)) continue;
        const o = rawRecord.orderState;
        if ((o.schemaVersion ?? 1) >= SHIGUANG_ORDER_SCHEMA_VERSION && isSummary(rawSummary)) continue;

        let cutoutVersions = o.cutoutVersions;
        let activeCutoutVersionId = o.activeCutoutVersionId;
        if (o.cutoutDataUrl && (!cutoutVersions || cutoutVersions.length === 0)) {
          const isRefined = (o.edgeRefine?.shrinkPx ?? 0) > 0 || (o.edgeRefine?.featherPx ?? 0) > 0;
          const legacy: ShiguangCutoutVersion = {
            id: "ver_legacy_1",
            // Refined legacy cutouts lost their un-feathered source; never fabricate rawCutoutUrl.
            rawCutoutUrl: isRefined ? "" : o.cutoutDataUrl,
            displayCutoutUrl: o.cutoutDataUrl,
            source: "legacy",
            label: o.cutoutSourceLabel || "历史人物版本",
            createdAt: rawRecord.updatedAt || Date.now(),
            figureSource: o.figureSource,
            mirror: Boolean(o.placement?.mirror),
            defaultEyesOut: o.eyesOut ?? null,
          };
          cutoutVersions = [legacy];
          activeCutoutVersionId = legacy.id;
        }
        await withBlobGcMutex(accountId, async () => {
          const compactOrder = await dehydrateAndPersistOrderBlobs(db, accountId, {
            ...o, schemaVersion: SHIGUANG_ORDER_SCHEMA_VERSION, orderRevision: o.orderRevision ?? 1, inputRevision: o.inputRevision ?? 1, cutoutVersions, activeCutoutVersionId,
          });
          const summary = buildSummaryFromRecord({ ...rawRecord, orderState: compactOrder });
          const tx = db.transaction([PROJECTS_STORE, SUMMARIES_STORE], "readwrite");
          tx.objectStore(PROJECTS_STORE).put({ ...rawRecord, previewThumbUrl: summary.previewThumbUrl, orderState: compactOrder });
          tx.objectStore(SUMMARIES_STORE).put(summary);
          await waitTx(tx, "迁移历史制作记录失败");
        });
        migratedCount += 1;
      } catch { failedCount += 1; }
    }
    if (failedCount === 0) {
      const tx = db.transaction(META_STORE, "readwrite");
      tx.objectStore(META_STORE).put({ key: MIGRATION_V2_KEY, completed: true, schemaVersion: SHIGUANG_ORDER_SCHEMA_VERSION, completedAt: Date.now() } satisfies MigrationMetaRecord);
      await waitTx(tx, "写入迁移完成标记失败");
      migratedAccounts.add(key);
    }
    return { migratedCount, failedCount };
  })().finally(() => migrationPromisesByAccount.delete(key));
  migrationPromisesByAccount.set(key, task);
  return task;
}

export async function saveShiguangProjectWithMeta(
  accountId: string,
  order: ShiguangOrderState,
  previewThumbUrl: string,
  options?: { readonly protectedProjectIds?: ReadonlySet<string>; readonly protectedBlobIds?: ReadonlySet<string>; readonly allowSkipTrim?: boolean },
): Promise<SaveShiguangProjectResult> {
  const now = Date.now();
  const styleId = (order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId) || "01";
  const baseSummary = buildProjectSummary(order, styleId, previewThumbUrl, countCompletedSteps(order), now);
  if (typeof indexedDB === "undefined") {
    return { summary: baseSummary, evictedIds: [], overLimitProtectedCount: 0 };
  }

  const ownedOrder = await ensureOrderBlobFieldsOwned(order);
  return withBlobGcMutex(accountId, async () => {
    const db = await openShiguangDb(accountId);
    if (await isShiguangProjectTombstoned(accountId, order.projectId)) throw new ShiguangProjectDeletedError(order.projectId);
    const dehydrated = await dehydrateAndPersistOrderBlobs(db, accountId, { ...ownedOrder, updatedAt: now });

    let savedSummary = baseSummary;
    let tombstoned = false;
    let existingSummary: SavedShiguangProjectSummary | null = null;
    let pending = 2;
    const tx = db.transaction([TOMBSTONES_STORE, PROJECTS_STORE, SUMMARIES_STORE], "readwrite");
    const commit = () => {
      if ((pending -= 1) > 0) return;
      if (tombstoned) { tx.abort(); return; }
      const thumb = previewThumbUrl || (existingSummary && !isSampleThumb(existingSummary.previewThumbUrl) ? existingSummary.previewThumbUrl : `/shiguang/samples-thumb/${styleId}.webp`);
      savedSummary = { ...baseSummary, previewThumbUrl: thumb };
      tx.objectStore(PROJECTS_STORE).put({ projectId: order.projectId, title: order.title, styleId, createdAt: order.createdAt, updatedAt: now, completedSteps: savedSummary.completedSteps, previewThumbUrl: thumb, orderState: dehydrated } satisfies StoredProjectRecord);
      tx.objectStore(SUMMARIES_STORE).put(savedSummary);
    };
    const tombReq = tx.objectStore(TOMBSTONES_STORE).get(order.projectId);
    tombReq.onsuccess = () => { tombstoned = Boolean(tombReq.result); commit(); };
    tombReq.onerror = () => commit();
    const sumReq = tx.objectStore(SUMMARIES_STORE).get(order.projectId);
    sumReq.onsuccess = () => { existingSummary = isSummary(sumReq.result) ? sumReq.result : null; commit(); };
    sumReq.onerror = () => commit();

    try { await waitTx(tx, "保存制作记录失败"); } catch (err) {
      if (tombstoned) throw new ShiguangProjectDeletedError(order.projectId);
      throw err;
    }
    const trim = options?.allowSkipTrim
      ? { evictedIds: [], overLimitProtectedCount: 0 }
      : await trimOverflowProjects(db, accountId, options?.protectedProjectIds, options?.protectedBlobIds);
    return { summary: savedSummary, evictedIds: trim.evictedIds, overLimitProtectedCount: trim.overLimitProtectedCount };
  });
}

export async function saveShiguangProject(
  accountId: string,
  order: ShiguangOrderState,
  previewThumbUrl: string,
  options?: { readonly protectedProjectIds?: ReadonlySet<string>; readonly protectedBlobIds?: ReadonlySet<string>; readonly allowSkipTrim?: boolean },
): Promise<SavedShiguangProjectSummary> {
  const { summary } = await saveShiguangProjectWithMeta(accountId, order, previewThumbUrl, options);
  return summary;
}

export async function listShiguangProjects(
  accountId: string,
  options?: { readonly skipMigration?: boolean },
): Promise<SavedShiguangProjectSummary[]> {
  if (typeof indexedDB === "undefined") return [];
  if (!options?.skipMigration) await ensureShiguangMigration(accountId);
  return (await readAll(await openShiguangDb(accountId), SUMMARIES_STORE)).filter(isSummary).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function loadShiguangProject(accountId: string, projectId: string): Promise<ShiguangOrderState | null> {
  if (typeof indexedDB === "undefined") return null;
  const db = await openShiguangDb(accountId);
  const raw = await idbReq(db.transaction(PROJECTS_STORE, "readonly").objectStore(PROJECTS_STORE).get(projectId));
  if (!isProjectRecord(raw)) return null;
  const merged: ShiguangOrderState = { ...createInitialShiguangOrder(raw.styleId || "01", projectId), ...raw.orderState };
  return rehydrateOrderState(merged, await loadBlobsByIds(db, accountId, collectOrderBlobRefIds(merged)));
}

export async function duplicateShiguangProject(
  accountId: string,
  sourceProjectId: string,
): Promise<{ summary: SavedShiguangProjectSummary; order: ShiguangOrderState } | null> {
  if (typeof indexedDB === "undefined") return null;
  const [rawRecord, rawSummary] = await readProjectAndSummary(await openShiguangDb(accountId), sourceProjectId);
  if (!isProjectRecord(rawRecord)) return null;
  const now = Date.now();
  const newProjectId = `sg_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const src = rawRecord.orderState;
  const cloned: ShiguangOrderState = {
    ...src,
    projectId: newProjectId,
    title: `${src.title || rawRecord.title} 副本`,
    createdAt: now,
    updatedAt: now,
    schemaVersion: SHIGUANG_ORDER_SCHEMA_VERSION,
    orderRevision: 1,
    inputRevision: 1,
    lastExportedRevision: undefined,
    lastExportedVersionId: undefined,
    auto: src.auto ? { ...src.auto, trace: src.auto.trace ? { ...src.auto.trace, figures: src.auto.trace.figures.filter((f) => !f.failed && f.issues !== undefined) } : undefined } : undefined,
  };
  const thumb = (isSummary(rawSummary) ? rawSummary.previewThumbUrl : "") || rawRecord.previewThumbUrl || `/shiguang/samples-thumb/${rawRecord.styleId || "01"}.webp`;
  const summary = await saveShiguangProject(accountId, cloned, thumb);
  return { summary, order: (await loadShiguangProject(accountId, newProjectId)) ?? cloned };
}

export async function updateShiguangProjectOrderNo(accountId: string, projectId: string, orderNo: string): Promise<SavedShiguangProjectSummary | null> {
  if (typeof indexedDB === "undefined") return null;
  const trimmed = orderNo.trim().slice(0, 40);
  const tx = (await openShiguangDb(accountId)).transaction([PROJECTS_STORE, SUMMARIES_STORE], "readwrite");
  let rec: StoredProjectRecord | null = null;
  let sum: SavedShiguangProjectSummary | null = null;
  let updated: SavedShiguangProjectSummary | null = null;
  let pending = 2;
  const finish = () => {
    if ((pending -= 1) > 0) return;
    if (rec) {
      const nextRev = (rec.orderState.orderRevision ?? 1) + 1;
      const nextRec: StoredProjectRecord = { ...rec, orderState: { ...rec.orderState, orderNo: trimmed, orderRevision: nextRev } };
      tx.objectStore(PROJECTS_STORE).put(nextRec);
      const base = sum ?? buildSummaryFromRecord(nextRec);
      updated = { ...base, orderNo: trimmed, orderRevision: nextRev, retentionProtected: isUnexported(base.lastExportedRevision, nextRev) };
      tx.objectStore(SUMMARIES_STORE).put(updated);
    } else if (sum) {
      const nextRev = (sum.orderRevision ?? 1) + 1;
      updated = { ...sum, orderNo: trimmed, orderRevision: nextRev, retentionProtected: isUnexported(sum.lastExportedRevision, nextRev) };
      tx.objectStore(SUMMARIES_STORE).put(updated);
    }
  };
  const projReq = tx.objectStore(PROJECTS_STORE).get(projectId);
  projReq.onsuccess = () => { rec = isProjectRecord(projReq.result) ? projReq.result : null; finish(); };
  projReq.onerror = () => finish();
  const sumReq = tx.objectStore(SUMMARIES_STORE).get(projectId);
  sumReq.onsuccess = () => { sum = isSummary(sumReq.result) ? sumReq.result : null; finish(); };
  sumReq.onerror = () => finish();
  await waitTx(tx, "更新顾客编号失败");
  return updated;
}

export async function deleteShiguangProject(accountId: string, projectId: string, options?: { readonly protectedBlobIds?: ReadonlySet<string> }): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  await withBlobGcMutex(accountId, async () => {
    const db = await openShiguangDb(accountId);
    const tx = db.transaction([TOMBSTONES_STORE, PROJECTS_STORE, SUMMARIES_STORE, JOBS_STORE], "readwrite");
    tx.objectStore(TOMBSTONES_STORE).put({ projectId, deletedAt: Date.now() });
    tx.objectStore(PROJECTS_STORE).delete(projectId);
    tx.objectStore(SUMMARIES_STORE).delete(projectId);
    deleteProjectJobsInTx(tx, projectId);
    await waitTx(tx, "删除制作记录失败");
    await gcBlobsOnDb(db, accountId, options?.protectedBlobIds).catch(() => undefined);
  });
}

export async function saveShiguangShopRecipe(accountId: string, recipe: ShiguangShopRecipe): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const tx = (await openShiguangDb(accountId)).transaction(RECIPES_STORE, "readwrite");
  tx.objectStore(RECIPES_STORE).put(recipe);
  await waitTx(tx, "保存门店模板失败");
}

export async function listShiguangShopRecipes(accountId: string): Promise<ShiguangShopRecipe[]> {
  if (typeof indexedDB === "undefined") return [];
  return (await readAll(await openShiguangDb(accountId), RECIPES_STORE)).filter(isRecipe).sort((a, b) => b.createdAt - a.createdAt);
}

export async function deleteShiguangShopRecipe(accountId: string, recipeId: string): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const tx = (await openShiguangDb(accountId)).transaction(RECIPES_STORE, "readwrite");
  tx.objectStore(RECIPES_STORE).delete(recipeId);
  await waitTx(tx, "删除门店模板失败");
}
