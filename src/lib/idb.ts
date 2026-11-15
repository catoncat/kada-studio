import {
  BUILTIN_IMAGE_MODELS,
  DEFAULT_KADA_SETTINGS,
  MODEL_ALIAS_MAP,
  type AspectRatioOption,
  type CustomCommercialTheme,
  type CustomCommercialThemeVariant,
  type DeliverableCard,
  type KadaSessionSnapshot,
  type KadaSettings,
  type KadaThemeBundleFile,
  type OutputFormatOption,
  type PoseTag,
  type RawPhotoItem,
  type ThemeIntentMode,
} from "@/types/kada";
import { ensurePortableImageDataUrl } from "@/lib/ai-client";

const DB_NAME = "kada_studio_db";
const DB_VERSION = 1;

export const SESSION_STORE_NAME = "kada_session_v1";
export const CUSTOM_THEMES_STORE_NAME = "kada_custom_themes_v1";
export const DIR_HANDLES_STORE_NAME = "kada_dir_handles_v1";
export const SETTINGS_STORAGE_KEY = "kada_settings_v1";
export const CURRENT_SETTINGS_SCHEMA_VERSION = 6;

export const MAX_PERSISTED_DELIVERABLES = 80;

export type DirHandleSlot = "output" | "watch";

interface ExtendedDirectoryHandle extends FileSystemDirectoryHandle {
  queryPermission?: (descriptor?: {
    mode?: "read" | "readwrite";
  }) => Promise<PermissionState>;
  requestPermission?: (descriptor?: {
    mode?: "read" | "readwrite";
  }) => Promise<PermissionState>;
  values?: () => AsyncIterable<FileSystemHandle>;
}

interface WindowWithDirectoryPicker extends Window {
  showDirectoryPicker?: (options?: {
    id?: string;
    mode?: "read" | "readwrite";
  }) => Promise<FileSystemDirectoryHandle>;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openKadaDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("IndexedDB unavailable"));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SESSION_STORE_NAME)) {
        db.createObjectStore(SESSION_STORE_NAME, { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains(CUSTOM_THEMES_STORE_NAME)) {
        db.createObjectStore(CUSTOM_THEMES_STORE_NAME, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(DIR_HANDLES_STORE_NAME)) {
        db.createObjectStore(DIR_HANDLES_STORE_NAME, { keyPath: "slot" });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error("打开 KADA IndexedDB 失败"));
    };
    req.onblocked = () => {
      dbPromise = null;
      reject(new Error("打开 KADA IndexedDB 被阻塞"));
    };
  });

  return dbPromise;
}

export async function saveKadaSession(
  snapshot: KadaSessionSnapshot
): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openKadaDb();
  const trimmedDeliverables: DeliverableCard[] = snapshot.deliverables.slice(
    0,
    MAX_PERSISTED_DELIVERABLES
  );
  const record = {
    key: "active_order",
    orderName: snapshot.orderName,
    rawPool: snapshot.rawPool,
    identityCard: snapshot.identityCard,
    deliverables: trimmedDeliverables,
    updatedAt: Date.now(),
  };
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(SESSION_STORE_NAME, "readwrite");
    tx.objectStore(SESSION_STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error ?? new Error("IndexedDB 会话快照写入失败"));
    tx.onabort = () =>
      reject(tx.error ?? new Error("IndexedDB 写入事务中止"));
  });
}

export async function loadKadaSession(): Promise<KadaSessionSnapshot | null> {
  try {
    const db = await openKadaDb();
    const row = await new Promise<
      (KadaSessionSnapshot & { key: string }) | undefined
    >((resolve, reject) => {
      const tx = db.transaction(SESSION_STORE_NAME, "readonly");
      const req = tx.objectStore(SESSION_STORE_NAME).get("active_order");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("读取会话快照失败"));
      tx.onabort = () =>
        reject(tx.error ?? new Error("IndexedDB 读取事务中止"));
    });
    if (!row) return null;
    return {
      orderName: row.orderName || "未命名客单",
      rawPool: Array.isArray(row.rawPool) ? row.rawPool : [],
      identityCard: row.identityCard || {},
      deliverables: Array.isArray(row.deliverables) ? row.deliverables : [],
      updatedAt: row.updatedAt || Date.now(),
    };
  } catch {
    return null;
  }
}

export async function clearKadaSession(): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openKadaDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(SESSION_STORE_NAME, "readwrite");
    tx.objectStore(SESSION_STORE_NAME).delete("active_order");
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error ?? new Error("清空 IndexedDB 会话失败"));
    tx.onabort = () =>
      reject(tx.error ?? new Error("IndexedDB 写入事务中止"));
  });
}

export async function loadCustomThemes(): Promise<CustomCommercialTheme[]> {
  try {
    const db = await openKadaDb();
    return await new Promise<CustomCommercialTheme[]>((resolve, reject) => {
      const tx = db.transaction(CUSTOM_THEMES_STORE_NAME, "readonly");
      const req = tx.objectStore(CUSTOM_THEMES_STORE_NAME).getAll();
      req.onsuccess = () => {
        const list = (req.result as CustomCommercialTheme[]) || [];
        list.sort((a, b) => b.createdAt - a.createdAt);
        resolve(list);
      };
      req.onerror = () => reject(req.error ?? new Error("读取门店主题失败"));
      tx.onabort = () =>
        reject(tx.error ?? new Error("IndexedDB 读取事务中止"));
    });
  } catch {
    return [];
  }
}

export async function putCustomTheme(
  theme: CustomCommercialTheme
): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openKadaDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(CUSTOM_THEMES_STORE_NAME, "readwrite");
    tx.objectStore(CUSTOM_THEMES_STORE_NAME).put(theme);
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(
        tx.error ?? new Error("保存门店主题失败（浏览器存储配额可能已满）")
      );
    tx.onabort = () =>
      reject(tx.error ?? new Error("IndexedDB 写入事务中止"));
  });
}

export async function putManyCustomThemes(
  themes: CustomCommercialTheme[]
): Promise<void> {
  if (themes.length === 0 || typeof indexedDB === "undefined") return;
  const db = await openKadaDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(CUSTOM_THEMES_STORE_NAME, "readwrite");
    const store = tx.objectStore(CUSTOM_THEMES_STORE_NAME);
    for (const theme of themes) {
      store.put(theme);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(
        tx.error ?? new Error("批量导入门店主题写入失败（浏览器存储配额可能已满）")
      );
    tx.onabort = () =>
      reject(tx.error ?? new Error("IndexedDB 写入事务中止"));
  });
}

export async function removeCustomThemeFromIdb(id: string): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openKadaDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(CUSTOM_THEMES_STORE_NAME, "readwrite");
    tx.objectStore(CUSTOM_THEMES_STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error ?? new Error("删除门店主题失败"));
    tx.onabort = () =>
      reject(tx.error ?? new Error("IndexedDB 写入事务中止"));
  });
}

export async function saveDirHandle(
  slot: DirHandleSlot,
  handle: FileSystemDirectoryHandle
): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openKadaDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(DIR_HANDLES_STORE_NAME, "readwrite");
    tx.objectStore(DIR_HANDLES_STORE_NAME).put({
      slot,
      handle,
      updatedAt: Date.now(),
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error ?? new Error("保存本地目录授权句柄失败"));
    tx.onabort = () =>
      reject(tx.error ?? new Error("IndexedDB 写入事务中止"));
  });
}

export async function loadDirHandle(
  slot: DirHandleSlot
): Promise<FileSystemDirectoryHandle | null> {
  try {
    const db = await openKadaDb();
    const row = await new Promise<
      { slot: DirHandleSlot; handle: FileSystemDirectoryHandle } | undefined
    >((resolve, reject) => {
      const tx = db.transaction(DIR_HANDLES_STORE_NAME, "readonly");
      const req = tx.objectStore(DIR_HANDLES_STORE_NAME).get(slot);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("读取目录句柄失败"));
      tx.onabort = () =>
        reject(tx.error ?? new Error("IndexedDB 读取事务中止"));
    });
    return row?.handle || null;
  } catch {
    return null;
  }
}

export async function clearDirHandle(slot: DirHandleSlot): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openKadaDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(DIR_HANDLES_STORE_NAME, "readwrite");
    tx.objectStore(DIR_HANDLES_STORE_NAME).delete(slot);
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error ?? new Error("清理目录授权句柄失败"));
    tx.onabort = () =>
      reject(tx.error ?? new Error("IndexedDB 写入事务中止"));
  });
}

export function saveKadaSettings(settings: KadaSettings): void {
  if (typeof window === "undefined") return;
  try {
    const payload: KadaSettings = {
      ...settings,
      settingsSchemaVersion: CURRENT_SETTINGS_SCHEMA_VERSION,
    };
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage quota errors on localStorage settings
  }
}

export function loadKadaSettings(
  fallback: KadaSettings = DEFAULT_KADA_SETTINGS
): KadaSettings {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<KadaSettings>;
    const concurrency = Math.max(
      1,
      Math.min(6, Math.round(Number(parsed.concurrency) || fallback.concurrency))
    );

    const prevVersion =
      typeof parsed.settingsSchemaVersion === "number"
        ? parsed.settingsSchemaVersion
        : 1;
    const cleanEndpoint = (parsed.endpoint || "").trim().replace(/\/+$/, "");
    const hasCustomEndpoint =
      Boolean(cleanEndpoint) && cleanEndpoint !== DEFAULT_KADA_SETTINGS.endpoint;

    let cleanCustomModels = Array.isArray(parsed.customModels)
      ? parsed.customModels
          .map((x) => (typeof x === "string" ? x.trim() : ""))
          .filter(Boolean)
      : fallback.customModels;

    let cleanCustomTextModels = Array.isArray(parsed.customTextModels)
      ? parsed.customTextModels
          .map((x) => (typeof x === "string" ? x.trim() : ""))
          .filter(Boolean)
      : fallback.customTextModels ?? [];

    const rawTextModelId = (parsed.textModelId || fallback.textModelId).trim();
    if (
      prevVersion < CURRENT_SETTINGS_SCHEMA_VERSION &&
      rawTextModelId &&
      cleanCustomModels.includes(rawTextModelId)
    ) {
      if (!cleanCustomTextModels.includes(rawTextModelId)) {
        cleanCustomTextModels = [...cleanCustomTextModels, rawTextModelId];
      }
      if ((parsed.imageModelId || "").trim() !== rawTextModelId) {
        cleanCustomModels = cleanCustomModels.filter(
          (id) => id !== rawTextModelId
        );
      }
    }

    const rawModelId = (parsed.imageModelId || fallback.imageModelId).trim();
    let migratedImageModelId = MODEL_ALIAS_MAP[rawModelId] || rawModelId;
    let shouldPersistMigration = prevVersion < CURRENT_SETTINGS_SCHEMA_VERSION;

    const isKnownBuiltinImage = BUILTIN_IMAGE_MODELS.some(
      (m) => m.id === migratedImageModelId
    );
    const hasCallerKey = Boolean((parsed.apiKey || "").trim());
    const migratedEndpoint =
      prevVersion < CURRENT_SETTINGS_SCHEMA_VERSION && !hasCallerKey
        ? fallback.endpoint
        : cleanEndpoint;

    if (
      prevVersion < CURRENT_SETTINGS_SCHEMA_VERSION &&
      !hasCustomEndpoint &&
      !hasCallerKey &&
      !isKnownBuiltinImage
    ) {
      migratedImageModelId = DEFAULT_KADA_SETTINGS.imageModelId;
      shouldPersistMigration = true;
    } else if (migratedImageModelId !== parsed.imageModelId) {
      shouldPersistMigration = true;
    }

    const nextSettings: KadaSettings = {
      ...fallback,
      ...parsed,
      endpoint: migratedEndpoint,
      accessCode:
        typeof parsed.accessCode === "string"
          ? parsed.accessCode
          : fallback.accessCode,
      imageModelId: migratedImageModelId,
      concurrency,
      customModels: cleanCustomModels,
      customTextModels: cleanCustomTextModels,
      settingsSchemaVersion: CURRENT_SETTINGS_SCHEMA_VERSION,
    };

    if (shouldPersistMigration) {
      saveKadaSettings(nextSettings);
    }

    return nextSettings;
  } catch {
    return fallback;
  }
}

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error(`读取文件失败: ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export function readImageDimensions(
  src: string
): Promise<{ width: number; height: number }> {
  if (typeof Image === "undefined" || !src) {
    return Promise.resolve({ width: 0, height: 0 });
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () =>
      resolve({
        width: img.naturalWidth || img.width || 0,
        height: img.naturalHeight || img.height || 0,
      });
    img.onerror = () => resolve({ width: 0, height: 0 });
    img.src = src;
  });
}

export function createKadaId(prefix = "kada"): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function fileToRawPhotoItem(file: File): Promise<RawPhotoItem> {
  const dataUrl = await fileToDataUrl(file);
  const dims = await readImageDimensions(dataUrl);
  return {
    id: createKadaId("raw"),
    name: file.name,
    dataUrl,
    width: dims.width,
    height: dims.height,
    createdAt: Date.now(),
  };
}

export async function urlToRawPhotoItem(
  url: string,
  displayName?: string
): Promise<RawPhotoItem> {
  const dataUrl = await ensurePortableImageDataUrl(url);
  const dims = await readImageDimensions(dataUrl || url);
  const fallbackName =
    displayName || decodeURIComponent(url.split("/").pop() || "sample.jpg");
  return {
    id: createKadaId("raw"),
    name: fallbackName,
    dataUrl: dataUrl || url,
    width: dims.width,
    height: dims.height,
    createdAt: Date.now(),
  };
}

export async function pickDirectoryHandle(
  mode: "read" | "readwrite" = "readwrite",
  pickerId = "kada-dir"
): Promise<FileSystemDirectoryHandle | null> {
  if (typeof window === "undefined") return null;
  const win = window as WindowWithDirectoryPicker;
  if (typeof win.showDirectoryPicker !== "function") {
    throw new Error("当前浏览器不支持本地文件夹直写 API（建议使用桌面版 Chrome / Edge）");
  }
  try {
    return await win.showDirectoryPicker({ id: pickerId, mode });
  } catch {
    return null;
  }
}

export async function verifyDirectoryPermission(
  handle: FileSystemDirectoryHandle,
  readWrite = true
): Promise<boolean> {
  const ext = handle as ExtendedDirectoryHandle;
  const opts = { mode: readWrite ? ("readwrite" as const) : ("read" as const) };
  try {
    if (typeof ext.queryPermission === "function") {
      const current = await ext.queryPermission(opts);
      if (current === "granted") return true;
    }
    if (typeof ext.requestPermission === "function") {
      const granted = await ext.requestPermission(opts);
      return granted === "granted";
    }
    return true;
  } catch {
    return false;
  }
}

export async function listImageFilesInDirectory(
  handle: FileSystemDirectoryHandle
): Promise<File[]> {
  const ext = handle as ExtendedDirectoryHandle;
  if (typeof ext.values !== "function") return [];
  const files: File[] = [];
  try {
    for await (const entry of ext.values()) {
      if (entry.kind === "file" && /\.(jpe?g|png|webp)$/i.test(entry.name)) {
        const fileEntry = entry as FileSystemFileHandle;
        const file = await fileEntry.getFile();
        files.push(file);
      }
    }
  } catch {
    // 权限撤回或目录移动时安全返回空列表
  }
  return files;
}

async function convertDataUrlToBlob(
  dataUrl: string,
  format?: OutputFormatOption
): Promise<Blob> {
  if (
    !format ||
    typeof document === "undefined" ||
    typeof Image === "undefined"
  ) {
    const res = await fetch(dataUrl);
    return await res.blob();
  }

  const targetMime =
    format === "jpg"
      ? "image/jpeg"
      : format === "webp"
        ? "image/webp"
        : "image/png";

  if (dataUrl.startsWith(`data:${targetMime};`)) {
    const res = await fetch(dataUrl);
    return await res.blob();
  }

  return new Promise<Blob>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const w = img.naturalWidth || img.width || 1024;
      const h = img.naturalHeight || img.height || 1024;
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("Canvas 初始化失败"));
        return;
      }
      if (format === "jpg") {
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, w, h);
      }
      ctx.drawImage(img, 0, 0, w, h);
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error("编码输出图像失败"));
        },
        targetMime,
        0.95
      );
    };
    img.onerror = () => reject(new Error("加载待导出图像失败"));
    img.src = dataUrl;
  });
}

function sanitizeFileName(rawName: string, ext: OutputFormatOption): string {
  const base = rawName
    .replace(/\.[a-zA-Z0-9]+$/, "")
    .replace(/[\\/:*?"<>|]+/g, "_")
    .trim();
  return `${base || "KADA_Output"}.${ext}`;
}

export async function saveDataUrlToDirectory(
  dirHandle: FileSystemDirectoryHandle,
  dataUrl: string,
  filename: string,
  format: OutputFormatOption = "png"
): Promise<boolean> {
  try {
    const permitted = await verifyDirectoryPermission(dirHandle, true);
    if (!permitted) return false;
    const blob = await convertDataUrlToBlob(dataUrl, format);
    const safeName = sanitizeFileName(filename, format);
    const fileHandle = await dirHandle.getFileHandle(safeName, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(blob);
    await writable.close();
    return true;
  } catch {
    return false;
  }
}

export function triggerBrowserDownload(dataUrl: string, filename: string): void {
  if (typeof document === "undefined") return;
  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

export function exportCustomThemesToFile(
  themes: CustomCommercialTheme[],
  filename = `KADA_门店主题包_${new Date().toISOString().slice(0, 10)}.kada-theme.json`
): void {
  if (typeof document === "undefined") return;
  const payload: KadaThemeBundleFile = {
    format: "kada-theme-v1",
    exportedAt: Date.now(),
    themes,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  triggerBrowserDownload(url, filename);
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

const VALID_INTENTS: ReadonlySet<ThemeIntentMode> = new Set([
  "smart-blend",
  "one-click",
  "light-color-match",
  "color-match",
]);

const VALID_POSES: ReadonlySet<PoseTag> = new Set([
  "standing",
  "sitting",
  "closeup",
  "any",
]);

export function parseCustomThemesJson(rawJson: string): CustomCommercialTheme[] {
  const parsed = JSON.parse(rawJson) as unknown;
  const rawList: unknown[] = Array.isArray(parsed)
    ? parsed
    : parsed &&
        typeof parsed === "object" &&
        Array.isArray((parsed as { themes?: unknown }).themes)
      ? ((parsed as { themes: unknown[] }).themes ?? [])
      : parsed && typeof parsed === "object"
        ? [parsed]
        : [];

  const validThemes: CustomCommercialTheme[] = [];

  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const name = typeof obj.name === "string" ? obj.name.trim() : "";
    if (!name) continue;

    const intentRaw = typeof obj.intentMode === "string" ? obj.intentMode : "one-click";
    const intentMode: ThemeIntentMode = VALID_INTENTS.has(intentRaw as ThemeIntentMode)
      ? (intentRaw as ThemeIntentMode)
      : "one-click";

    const poseRaw = typeof obj.poseTag === "string" ? obj.poseTag : "any";
    const poseTag: PoseTag = VALID_POSES.has(poseRaw as PoseTag)
      ? (poseRaw as PoseTag)
      : "any";

    const rawVariants = Array.isArray(obj.variants) ? obj.variants : [];
    const variants: CustomCommercialThemeVariant[] = rawVariants
      .map((v, idx): CustomCommercialThemeVariant | null => {
        if (!v || typeof v !== "object") return null;
        const vr = v as Record<string, unknown>;
        const imageUrl =
          typeof vr.imageUrl === "string"
            ? vr.imageUrl
            : typeof vr.referenceDataUrl === "string"
              ? vr.referenceDataUrl
              : "";
        const referenceDataUrl =
          typeof vr.referenceDataUrl === "string" && vr.referenceDataUrl
            ? vr.referenceDataUrl
            : imageUrl;
        if (!imageUrl && !referenceDataUrl) return null;

        const vPoseRaw = typeof vr.poseTag === "string" ? vr.poseTag : undefined;
        const vPose: PoseTag | undefined =
          vPoseRaw && VALID_POSES.has(vPoseRaw as PoseTag)
            ? (vPoseRaw as PoseTag)
            : undefined;

        return {
          id:
            typeof vr.id === "string" && vr.id.trim()
              ? vr.id.trim()
              : createKadaId(`var-${idx + 1}`),
          name:
            typeof vr.name === "string" && vr.name.trim()
              ? vr.name.trim()
              : `方案${idx + 1}`,
          imageUrl: imageUrl || referenceDataUrl,
          referenceDataUrl: referenceDataUrl || imageUrl,
          prompt: typeof vr.prompt === "string" ? vr.prompt : "",
          poseTag: vPose,
        };
      })
      .filter((v): v is CustomCommercialThemeVariant => v !== null);

    if (variants.length === 0) continue;

    validThemes.push({
      id:
        typeof obj.id === "string" && obj.id.trim()
          ? obj.id.trim()
          : createKadaId("theme"),
      name,
      category:
        typeof obj.category === "string" && obj.category.trim()
          ? obj.category.trim()
          : "门店自建",
      intentMode,
      poseTag,
      preferredRatio:
        typeof obj.preferredRatio === "string"
          ? (obj.preferredRatio as AspectRatioOption)
          : undefined,
      variants,
      createdAt:
        typeof obj.createdAt === "number" && obj.createdAt > 0
          ? obj.createdAt
          : Date.now(),
    });
  }

  return validThemes;
}

export async function getStorageUsageEstimate(): Promise<{
  usedBytes: number;
  quotaBytes: number;
}> {
  if (typeof navigator !== "undefined" && navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate();
      return {
        usedBytes: est.usage || 0,
        quotaBytes: est.quota || 1024 * 1024 * 1024,
      };
    } catch {
      // fallback
    }
  }
  return { usedBytes: 0, quotaBytes: 1024 * 1024 * 1024 };
}
