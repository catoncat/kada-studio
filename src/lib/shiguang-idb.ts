import {
  createInitialShiguangOrder,
  type ShiguangOrderState,
} from "@/data/shiguang-catalog";

const DB_PREFIX = "kada_shiguang_v1_";
const PROJECTS_STORE = "projects";
const MAX_SAVED_PROJECTS = 40;

export interface SavedShiguangProjectSummary {
  readonly projectId: string;
  readonly title: string;
  readonly styleId: string;
  readonly updatedAt: number;
  readonly createdAt: number;
  readonly completedSteps: number;
  readonly previewThumbUrl: string;
  readonly hasMainPhoto: boolean;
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

const dbPromiseByAccount = new Map<string, Promise<IDBDatabase>>();

function openShiguangDb(accountId: string): Promise<IDBDatabase> {
  const key = accountId || "default";
  const existing = dbPromiseByAccount.get(key);
  if (existing) return existing;

  const p = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(`${DB_PREFIX}${key}`, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PROJECTS_STORE)) {
        const store = db.createObjectStore(PROJECTS_STORE, { keyPath: "projectId" });
        store.createIndex("updatedAt", "updatedAt", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("无法打开时光对望本地存储"));
  });
  dbPromiseByAccount.set(key, p);
  return p;
}

export function countCompletedSteps(order: ShiguangOrderState): number {
  let done = 0;
  const photoOk =
    Boolean(order.mainPhotoUrl) &&
    Boolean(order.faceDirection) &&
    (order.peopleKind === "single" || Boolean(order.groupProtagonistNote.trim()));
  if (photoOk) done += 1;
  done += 1; // wall-copy always valid from preset
  if (order.figureSource === "none" || Boolean(order.cutoutDataUrl)) done += 1;
  if (order.figureSource === "none" || Boolean(order.eyesIn) || Boolean(order.cutoutDataUrl)) done += 1;
  const sigOk =
    order.signature.kind === "none" ||
    (order.signature.kind === "font" && Boolean(order.signature.text.trim())) ||
    (order.signature.kind === "uploaded" && Boolean(order.signature.imageDataUrl));
  if (sigOk) done += 1;
  if (photoOk && (order.figureSource === "none" || Boolean(order.cutoutDataUrl))) done += 1;
  return done;
}

function isRecordObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v && typeof v === "object" && !Array.isArray(v));
}

function isStoredProjectRecord(v: unknown): v is StoredProjectRecord {
  if (!isRecordObject(v)) return false;
  return (
    typeof v.projectId === "string" &&
    typeof v.title === "string" &&
    typeof v.updatedAt === "number" &&
    isRecordObject(v.orderState)
  );
}

export async function saveShiguangProject(
  accountId: string,
  order: ShiguangOrderState,
  previewThumbUrl: string,
): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openShiguangDb(accountId);
  const styleId =
    order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId;
  const record: StoredProjectRecord = {
    projectId: order.projectId,
    title: order.title,
    styleId,
    createdAt: order.createdAt,
    updatedAt: Date.now(),
    completedSteps: countCompletedSteps(order),
    previewThumbUrl,
    orderState: { ...order, updatedAt: Date.now() },
  };

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(PROJECTS_STORE, "readwrite");
    const store = tx.objectStore(PROJECTS_STORE);
    store.put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("保存制作记录失败"));
  });

  // Trim old projects beyond cap
  const all = await listShiguangProjects(accountId);
  if (all.length > MAX_SAVED_PROJECTS) {
    const stale = all.slice(MAX_SAVED_PROJECTS);
    await Promise.all(stale.map((item) => deleteShiguangProject(accountId, item.projectId)));
  }
}

export async function listShiguangProjects(
  accountId: string,
): Promise<SavedShiguangProjectSummary[]> {
  if (typeof indexedDB === "undefined") return [];
  const db = await openShiguangDb(accountId);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PROJECTS_STORE, "readonly");
    const req = tx.objectStore(PROJECTS_STORE).getAll();
    req.onsuccess = () => {
      const raw = Array.isArray(req.result) ? req.result : [];
      const items: SavedShiguangProjectSummary[] = raw
        .filter(isStoredProjectRecord)
        .map((r) => ({
          projectId: r.projectId,
          title: r.title,
          styleId: r.styleId || "01",
          updatedAt: r.updatedAt,
          createdAt: r.createdAt,
          completedSteps: r.completedSteps,
          previewThumbUrl: r.previewThumbUrl || `/shiguang/samples/${r.styleId || "01"}.webp`,
          hasMainPhoto: Boolean(r.orderState.mainPhotoUrl),
        }))
        .sort((a, b) => b.updatedAt - a.updatedAt);
      resolve(items);
    };
    req.onerror = () => reject(req.error ?? new Error("读取制作列表失败"));
  });
}

export async function loadShiguangProject(
  accountId: string,
  projectId: string,
): Promise<ShiguangOrderState | null> {
  if (typeof indexedDB === "undefined") return null;
  const db = await openShiguangDb(accountId);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PROJECTS_STORE, "readonly");
    const req = tx.objectStore(PROJECTS_STORE).get(projectId);
    req.onsuccess = () => {
      if (!isStoredProjectRecord(req.result)) {
        resolve(null);
        return;
      }
      const fallback = createInitialShiguangOrder(req.result.styleId || "01", projectId);
      resolve({ ...fallback, ...req.result.orderState });
    };
    req.onerror = () => reject(req.error ?? new Error("加载制作记录失败"));
  });
}

export async function deleteShiguangProject(
  accountId: string,
  projectId: string,
): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openShiguangDb(accountId);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PROJECTS_STORE, "readwrite");
    tx.objectStore(PROJECTS_STORE).delete(projectId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("删除制作记录失败"));
  });
}
