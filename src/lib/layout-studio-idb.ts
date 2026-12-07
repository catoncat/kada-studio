import { createKadaId } from "@/lib/idb";
import type { LayoutTemplateCategory } from "@/data/layout-templates";

export interface StoredLayoutTemplate {
  id: string;
  name: string;
  category: LayoutTemplateCategory;
  width: number;
  height: number;
  createdAt: number;
  imageUrl: string;
}

interface RawTemplateRecord {
  id: string;
  name: string;
  category: LayoutTemplateCategory;
  width: number;
  height: number;
  createdAt: number;
  blob: Blob;
}

interface CardIdentityRecord {
  deliverableId: string;
  blobs: Blob[];
  updatedAt: number;
}

const DB_PREFIX = "kada_layout_studio_v1_";
const TEMPLATES_STORE = "templates";
const IDENTITIES_STORE = "card_identities";
const MAX_IDENTITY_CARDS = 60;

const dbCache = new Map<string, Promise<IDBDatabase>>();

function openLayoutDb(accountId: string): Promise<IDBDatabase> {
  const safeAccount = (accountId || "default").trim() || "default";
  const existing = dbCache.get(safeAccount);
  if (existing) return existing;

  const promise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("当前浏览器不支持 IndexedDB 本地存储"));
      return;
    }
    const req = indexedDB.open(`${DB_PREFIX}${safeAccount}`, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(TEMPLATES_STORE)) {
        db.createObjectStore(TEMPLATES_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(IDENTITIES_STORE)) {
        db.createObjectStore(IDENTITIES_STORE, { keyPath: "deliverableId" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbCache.delete(safeAccount);
      reject(req.error ?? new Error("无法打开特色版式本地库"));
    };
  });

  dbCache.set(safeAccount, promise);
  return promise;
}

function readBlobDimensions(blob: Blob): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const width = img.naturalWidth || 0;
      const height = img.naturalHeight || 0;
      URL.revokeObjectURL(url);
      resolve({ width, height });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve({ width: 0, height: 0 });
    };
    img.src = url;
  });
}

function stripExt(filename: string): string {
  return filename.replace(/\.[^/.]+$/, "").trim() || filename;
}

export async function loadCustomLayoutTemplates(
  accountId: string
): Promise<StoredLayoutTemplate[]> {
  try {
    const db = await openLayoutDb(accountId);
    const records = await new Promise<RawTemplateRecord[]>((resolve, reject) => {
      const tx = db.transaction(TEMPLATES_STORE, "readonly");
      const req = tx.objectStore(TEMPLATES_STORE).getAll();
      req.onsuccess = () => resolve((req.result as RawTemplateRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
    return records
      .filter((r) => r && r.blob instanceof Blob)
      .sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true }))
      .map((r) => ({
        id: r.id,
        name: r.name,
        category: r.category,
        width: r.width,
        height: r.height,
        createdAt: r.createdAt,
        imageUrl: URL.createObjectURL(r.blob),
      }));
  } catch {
    return [];
  }
}

export async function importCustomLayoutTemplates(
  accountId: string,
  files: File[],
  category: LayoutTemplateCategory
): Promise<StoredLayoutTemplate[]> {
  const imageFiles = files.filter((f) => /^image\/(jpeg|png|webp)$/i.test(f.type));
  if (imageFiles.length === 0) return [];

  const now = Date.now();
  const records: RawTemplateRecord[] = [];
  for (let i = 0; i < imageFiles.length; i++) {
    const file = imageFiles[i];
    if (file.size > 30 * 1024 * 1024) continue;
    const dims = await readBlobDimensions(file);
    if (dims.width < 1 || dims.height < 1) continue;
    records.push({
      id: createKadaId("ltpl"),
      name: stripExt(file.name),
      category,
      width: dims.width,
      height: dims.height,
      createdAt: now + i,
      blob: file,
    });
  }
  if (records.length === 0) return [];

  const db = await openLayoutDb(accountId);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(TEMPLATES_STORE, "readwrite");
    const store = tx.objectStore(TEMPLATES_STORE);
    for (const rec of records) store.put(rec);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("保存版式失败"));
    tx.onabort = () => reject(tx.error ?? new Error("本机存储空间不足"));
  });

  return records.map((r) => ({
    id: r.id,
    name: r.name,
    category: r.category,
    width: r.width,
    height: r.height,
    createdAt: r.createdAt,
    imageUrl: URL.createObjectURL(r.blob),
  }));
}

export async function updateCustomLayoutTemplateMeta(
  accountId: string,
  id: string,
  patch: { name?: string; category?: LayoutTemplateCategory }
): Promise<void> {
  const db = await openLayoutDb(accountId);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(TEMPLATES_STORE, "readwrite");
    const store = tx.objectStore(TEMPLATES_STORE);
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const rec = getReq.result as RawTemplateRecord | undefined;
      if (!rec) return;
      store.put({
        ...rec,
        name: patch.name?.trim() || rec.name,
        category: patch.category ?? rec.category,
      });
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("更新版式失败"));
  });
}

export async function deleteCustomLayoutTemplate(
  accountId: string,
  id: string
): Promise<void> {
  const db = await openLayoutDb(accountId);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(TEMPLATES_STORE, "readwrite");
    tx.objectStore(TEMPLATES_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("删除版式失败"));
  });
}

export async function clearCustomLayoutTemplates(
  accountId: string
): Promise<void> {
  const db = await openLayoutDb(accountId);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(TEMPLATES_STORE, "readwrite");
    tx.objectStore(TEMPLATES_STORE).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("清空版式库失败"));
  });
}

async function urlToBlob(url: string): Promise<Blob | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return await res.blob();
  } catch {
    return null;
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result || ""));
    fr.onerror = () => reject(new Error("读取身份照失败"));
    fr.readAsDataURL(blob);
  });
}

/**
 * 保存某张特色版成片对应的 1–5 张孩子身份照，以便刷新后「改文案 / 调配色」仍可自动锁脸。
 */
export async function saveDeliverableIdentityRefs(
  accountId: string,
  deliverableId: string,
  imageUrls: string[]
): Promise<void> {
  const unique = Array.from(new Set(imageUrls.filter(Boolean))).slice(0, 5);
  if (unique.length === 0) return;
  try {
    const blobs = (await Promise.all(unique.map(urlToBlob))).filter(
      (b): b is Blob => b !== null && b.size > 0
    );
    if (blobs.length === 0) return;

    const db = await openLayoutDb(accountId);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDENTITIES_STORE, "readwrite");
      const store = tx.objectStore(IDENTITIES_STORE);
      store.put({
        deliverableId,
        blobs,
        updatedAt: Date.now(),
      } satisfies CardIdentityRecord);
      const allReq = store.getAll();
      allReq.onsuccess = () => {
        const rows = ((allReq.result as CardIdentityRecord[]) || []).sort(
          (a, b) => b.updatedAt - a.updatedAt
        );
        for (const stale of rows.slice(MAX_IDENTITY_CARDS)) {
          store.delete(stale.deliverableId);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // 非关键持久化，空间不足时静默降级为 originFaceUrl + identityCard
  }
}

export async function loadDeliverableIdentityRefs(
  accountId: string,
  deliverableId: string
): Promise<string[]> {
  try {
    const db = await openLayoutDb(accountId);
    const rec = await new Promise<CardIdentityRecord | undefined>(
      (resolve, reject) => {
        const tx = db.transaction(IDENTITIES_STORE, "readonly");
        const req = tx.objectStore(IDENTITIES_STORE).get(deliverableId);
        req.onsuccess = () =>
          resolve(req.result as CardIdentityRecord | undefined);
        req.onerror = () => reject(req.error);
      }
    );
    if (!rec?.blobs?.length) return [];
    return await Promise.all(rec.blobs.slice(0, 5).map(blobToDataUrl));
  } catch {
    return [];
  }
}
