import { randomUUID } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { imageSize } from "image-size";
import { db } from "./database";
import {
  LAYOUT_TEMPLATE_CATEGORIES,
  type LayoutTemplateCategory,
} from "@/data/layout-templates";

export const MAX_SHARED_LAYOUT_TEMPLATES = 500;
export const MAX_SHARED_LAYOUT_FILE_BYTES = 8 * 1024 * 1024;

const VALID_ID_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const CATEGORY_SET = new Set<string>(LAYOUT_TEMPLATE_CATEGORIES);

export class LayoutTemplateError extends Error {}

export interface SharedLayoutTemplateRecord {
  id: string;
  name: string;
  category: LayoutTemplateCategory;
  mime: string;
  sizeBytes: number;
  width: number;
  height: number;
  uploadedBy: string;
  createdAt: number;
  imageUrl: string;
}

interface SqlRow {
  id: string;
  name: string;
  category: string;
  filename: string;
  mime: string;
  size_bytes: number;
  width: number;
  height: number;
  uploaded_by: string;
  created_at: number;
}

export function layoutRefsStorageDir(): string {
  const dbFilename = path.resolve(
    /* turbopackIgnore: true */ process.env.KADA_DB_PATH || ".kada/kada.sqlite"
  );
  const dir = path.join(path.dirname(dbFilename), "layout-refs");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

export function normalizeTemplateCategory(value: unknown): LayoutTemplateCategory {
  if (typeof value === "string" && CATEGORY_SET.has(value.trim())) {
    return value.trim() as LayoutTemplateCategory;
  }
  return "门店自建";
}

function normalizeTemplateName(raw: string): string {
  const cleaned = raw
    .replace(/\.[^/.]+$/, "")
    .replace(/[\r\n\t]+/g, " ")
    .trim()
    .slice(0, 60);
  return cleaned || "未命名款式";
}

export function sniffAllowedMime(buf: Buffer): { mime: string; ext: string } | null {
  if (
    buf.length >= 3 &&
    buf[0] === 0xff &&
    buf[1] === 0xd8 &&
    buf[2] === 0xff
  ) {
    return { mime: "image/jpeg", ext: "jpg" };
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return { mime: "image/png", ext: "png" };
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { mime: "image/webp", ext: "webp" };
  }
  return null;
}

function mapRow(row: SqlRow): SharedLayoutTemplateRecord {
  return {
    id: row.id,
    name: row.name,
    category: normalizeTemplateCategory(row.category),
    mime: row.mime,
    sizeBytes: row.size_bytes,
    width: row.width,
    height: row.height,
    uploadedBy: row.uploaded_by,
    createdAt: row.created_at,
    imageUrl: `/api/layout-refs/${row.id}`,
  };
}

export function listSharedLayoutTemplates(): {
  items: SharedLayoutTemplateRecord[];
  totalBytes: number;
} {
  const rows = db()
    .prepare(
      `SELECT id, name, category, filename, mime, size_bytes, width, height, uploaded_by, created_at
       FROM layout_templates`
    )
    .all() as unknown as SqlRow[];

  const items = rows
    .map(mapRow)
    .sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true }));
  const totalBytes = items.reduce((sum, item) => sum + item.sizeBytes, 0);
  return { items, totalBytes };
}

export async function saveSharedLayoutTemplate(input: {
  name: string;
  category: unknown;
  buffer: Buffer;
  uploadedBy: string;
}): Promise<SharedLayoutTemplateRecord> {
  const { buffer } = input;
  if (!buffer.length) {
    throw new LayoutTemplateError("图片文件为空");
  }
  if (buffer.length > MAX_SHARED_LAYOUT_FILE_BYTES) {
    throw new LayoutTemplateError("单张模板文件不能超过 8 MB");
  }
  const detected = sniffAllowedMime(buffer);
  if (!detected) {
    throw new LayoutTemplateError("仅支持 JPG、PNG 或 WebP 图片");
  }

  let dims: ReturnType<typeof imageSize>;
  try {
    dims = imageSize(buffer);
  } catch {
    throw new LayoutTemplateError("无法识别图片尺寸，请检查文件是否损坏");
  }
  if (!dims.width || !dims.height) {
    throw new LayoutTemplateError("图片尺寸无效");
  }

  const countRow = db()
    .prepare("SELECT COUNT(*) AS cnt FROM layout_templates")
    .get() as { cnt: number };
  if (countRow.cnt >= MAX_SHARED_LAYOUT_TEMPLATES) {
    throw new LayoutTemplateError(
      `共享模板库已达上限（${MAX_SHARED_LAYOUT_TEMPLATES} 款），请先清理闲置款式`
    );
  }

  const id = randomUUID();
  const filename = `${id}.${detected.ext}`;
  const category = normalizeTemplateCategory(input.category);
  const name = normalizeTemplateName(input.name);
  const createdAt = Date.now();
  const filePath = path.join(layoutRefsStorageDir(), filename);

  await fsp.writeFile(filePath, buffer, { mode: 0o600 });
  try {
    db()
      .prepare(
        `INSERT INTO layout_templates
         (id, name, category, filename, mime, size_bytes, width, height, uploaded_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        name,
        category,
        filename,
        detected.mime,
        buffer.length,
        dims.width,
        dims.height,
        input.uploadedBy,
        createdAt
      );
  } catch (err) {
    await fsp.unlink(filePath).catch(() => {});
    throw err;
  }

  return {
    id,
    name,
    category,
    mime: detected.mime,
    sizeBytes: buffer.length,
    width: dims.width,
    height: dims.height,
    uploadedBy: input.uploadedBy,
    createdAt,
    imageUrl: `/api/layout-refs/${id}`,
  };
}

export function updateSharedLayoutTemplate(
  id: string,
  patch: { name?: unknown; category?: unknown }
): SharedLayoutTemplateRecord {
  if (!VALID_ID_RE.test(id)) {
    throw new LayoutTemplateError("无效的模板 ID");
  }
  const existing = db()
    .prepare(
      `SELECT id, name, category, filename, mime, size_bytes, width, height, uploaded_by, created_at
       FROM layout_templates WHERE id = ?`
    )
    .get(id) as unknown as SqlRow | undefined;
  if (!existing) {
    throw new LayoutTemplateError("模板不存在或已被删除");
  }
  const nextName =
    typeof patch.name === "string" && patch.name.trim()
      ? normalizeTemplateName(patch.name)
      : existing.name;
  const nextCategory =
    patch.category !== undefined
      ? normalizeTemplateCategory(patch.category)
      : normalizeTemplateCategory(existing.category);

  db()
    .prepare("UPDATE layout_templates SET name = ?, category = ? WHERE id = ?")
    .run(nextName, nextCategory, id);

  return mapRow({ ...existing, name: nextName, category: nextCategory });
}

export async function deleteSharedLayoutTemplate(id: string): Promise<void> {
  if (!VALID_ID_RE.test(id)) {
    throw new LayoutTemplateError("无效的模板 ID");
  }
  const row = db()
    .prepare("SELECT filename FROM layout_templates WHERE id = ?")
    .get(id) as { filename: string } | undefined;
  if (!row) return;
  db().prepare("DELETE FROM layout_templates WHERE id = ?").run(id);
  const filePath = path.join(layoutRefsStorageDir(), path.basename(row.filename));
  await fsp.unlink(filePath).catch(() => {});
}

export async function clearSharedLayoutTemplates(): Promise<number> {
  const rows = db()
    .prepare("SELECT filename FROM layout_templates")
    .all() as unknown as Array<{ filename: string }>;
  db().prepare("DELETE FROM layout_templates").run();
  const dir = layoutRefsStorageDir();
  await Promise.all(
    rows.map((r) => fsp.unlink(path.join(dir, path.basename(r.filename))).catch(() => {}))
  );
  return rows.length;
}

export async function readSharedLayoutTemplateFile(
  id: string
): Promise<{ buffer: Buffer; mime: string } | null> {
  if (!VALID_ID_RE.test(id)) return null;
  const row = db()
    .prepare("SELECT filename, mime FROM layout_templates WHERE id = ?")
    .get(id) as { filename: string; mime: string } | undefined;
  if (!row) return null;
  const filePath = path.join(layoutRefsStorageDir(), path.basename(row.filename));
  try {
    const buffer = await fsp.readFile(filePath);
    return { buffer, mime: row.mime };
  } catch {
    return null;
  }
}
