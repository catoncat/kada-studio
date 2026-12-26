import { randomUUID } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { imageSize } from "image-size";
import type { ShiguangWallStyle } from "@/data/shiguang-catalog";
import {
  BUILTIN_SHIGUANG_WALL_CARDS,
  DEFAULT_SHIGUANG_FIRST_PICKS,
  isShiguangSceneId,
  SHIGUANG_WALL_CARD_FIELDS,
  toneOfRgb,
  type ShiguangSceneId,
  type ShiguangWallCard,
  type ShiguangWallCardField,
  type ShiguangWallCardValues,
  type ShiguangWallLibrary,
} from "@/data/shiguang-wall-cards";
import { normalizeHexColor } from "@/lib/shiguang-tone";
import type { ShiguangWallMeasurement } from "@/lib/shiguang-wall-measure";
import { db, transaction } from "./database";
import { sniffAllowedMime } from "./layout-templates";
import { runShiguangJevWallScenes } from "./shiguang-jev";

const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_THUMB_BYTES = 1_500_000;
const MAX_WALLS = 300;
const MAX_SCENES = 3;

export class ShiguangWallError extends Error {}

type CardEdits = Partial<ShiguangWallCardValues>;
type WallImageKind = "wall" | "thumb";

/** 上传的墙：AI 与程序填的值，加上图片文件名。 */
interface UploadedBase extends ShiguangWallCardValues, ShiguangWallMeasurement {
  readonly files: Readonly<Record<WallImageKind, string>>;
}

interface WallRow {
  id: string;
  base_json: string | null;
  edited_json: string;
  updated_by: string;
  updated_at: number;
}

function storageDir(): string {
  const dbFilename = path.resolve(/* turbopackIgnore: true */ process.env.KADA_DB_PATH || ".kada/kada.sqlite");
  const dir = path.join(path.dirname(dbFilename), "shiguang-walls");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function readRow(id: string): WallRow | undefined {
  return db().prepare("SELECT * FROM shiguang_walls WHERE id = ?").get(id) as unknown as WallRow | undefined;
}

function uploadedStyle(id: string, base: UploadedBase): ShiguangWallStyle {
  const url = (kind: WallImageKind) => `/api/shiguang/walls/${id}/${kind}?v=${encodeURIComponent(base.files[kind])}`;
  return {
    id,
    label: base.label,
    group: "门店自建",
    title: base.label,
    recommendedCopyNo: "01",
    angle: 0,
    curve: base.curve,
    perspective: base.perspective,
    ink: base.ink,
    foot: base.foot,
    horizon: base.horizon,
    // 从图片判断光向不可靠，内置墙多数从右侧来光，统一按右侧投影
    lightSide: "right",
    wallToneRgb: base.wallToneRgb,
    hint: "门店上传的光影墙",
    desc: base.label,
    wallUrl: url("wall"),
    thumbUrl: url("thumb"),
    sampleUrl: url("thumb"),
    sampleThumbUrl: url("thumb"),
  };
}

function buildCard(row: WallRow | undefined, builtin: ShiguangWallCard | undefined): ShiguangWallCard {
  let base = builtin;
  if (!base) {
    if (!row?.base_json) throw new ShiguangWallError("这面墙不存在");
    const stored = JSON.parse(row.base_json) as UploadedBase;
    base = {
      style: uploadedStyle(row.id, stored),
      scenes: stored.scenes, tone: stored.tone, enabled: stored.enabled,
      builtin: false, editedFields: [], updatedBy: "", updatedAt: 0,
    };
  }
  if (!row) return base;
  const edits = JSON.parse(row.edited_json) as CardEdits;
  const { style } = base;
  return {
    ...base,
    style: {
      ...style,
      label: edits.label ?? style.label,
      horizon: edits.horizon ?? style.horizon,
      foot: edits.foot ?? style.foot,
      ink: edits.ink ?? style.ink,
    },
    scenes: edits.scenes ?? base.scenes,
    tone: edits.tone ?? base.tone,
    enabled: edits.enabled ?? base.enabled,
    editedFields: SHIGUANG_WALL_CARD_FIELDS.filter((field) => field in edits),
    updatedBy: row.updated_by,
    updatedAt: row.updated_at,
  };
}

function builtinById(id: string): ShiguangWallCard | undefined {
  return BUILTIN_SHIGUANG_WALL_CARDS.find((card) => card.style.id === id);
}

export function getShiguangWallLibrary(): ShiguangWallLibrary {
  const rows = db().prepare("SELECT * FROM shiguang_walls").all() as unknown as WallRow[];
  const byId = new Map(rows.map((row) => [row.id, row]));
  const uploaded = rows
    .filter((row) => row.base_json)
    .sort((a, b) => Number(a.id) - Number(b.id))
    .map((row) => buildCard(row, undefined));
  const picks = db().prepare("SELECT scene, wall_id FROM shiguang_scene_first_picks").all() as unknown as
    { scene: string; wall_id: string }[];
  return {
    cards: [...BUILTIN_SHIGUANG_WALL_CARDS.map((card) => buildCard(byId.get(card.style.id), card)), ...uploaded],
    firstPicks: {
      ...DEFAULT_SHIGUANG_FIRST_PICKS,
      ...Object.fromEntries(picks.map((pick) => [pick.scene, pick.wall_id])),
    },
  };
}

function parseField(field: ShiguangWallCardField, value: unknown): CardEdits {
  switch (field) {
    case "label": {
      const label = typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 20) : "";
      if (!label) throw new ShiguangWallError("请填写墙的名称");
      return { label };
    }
    case "scenes": {
      const scenes = Array.isArray(value) ? [...new Set(value.filter(isShiguangSceneId))] : [];
      if (scenes.length < 1 || scenes.length > MAX_SCENES) {
        throw new ShiguangWallError(`适合的照片类型请选 1 到 ${MAX_SCENES} 类`);
      }
      return { scenes };
    }
    case "tone":
      if (value !== "dark" && value !== "light") throw new ShiguangWallError("请选择深墙或浅墙");
      return { tone: value };
    case "ink": {
      const ink = normalizeHexColor(typeof value === "string" ? value : null);
      if (!ink) throw new ShiguangWallError("文字颜色无效");
      return { ink };
    }
    case "horizon":
    case "foot":
      if (typeof value !== "number" || !(value >= 0.6 && value <= 0.988)) throw new ShiguangWallError("地面位置超出范围");
      return { [field]: value };
    case "enabled":
      if (typeof value !== "boolean") throw new ShiguangWallError("启用状态无效");
      return { enabled: value };
  }
}

/** 逐项合并，避免两个人同时改同一面墙的不同项时互相覆盖；值为 null 表示恢复成 AI 的判断。 */
export function editShiguangWall(id: string, input: Record<string, unknown>, username: string): void {
  transaction((connection) => {
    const row = readRow(id);
    const builtin = builtinById(id);
    if (!row && !builtin) throw new ShiguangWallError("这面墙不存在");
    const edits: Record<string, unknown> = row ? JSON.parse(row.edited_json) : {};
    for (const field of SHIGUANG_WALL_CARD_FIELDS) {
      if (!(field in input)) continue;
      if (input[field] === null) delete edits[field];
      else Object.assign(edits, parseField(field, input[field]));
    }
    const next: WallRow = {
      id, base_json: row?.base_json ?? null, edited_json: JSON.stringify(edits),
      updated_by: username, updated_at: Date.now(),
    };
    const card = buildCard(next, builtin);
    if (card.style.foot < card.style.horizon) throw new ShiguangWallError("站立位置不能高于墙脚线");
    if (card.enabled && card.scenes.length === 0) throw new ShiguangWallError("请先选择适合的照片类型，再启用");
    connection.prepare(`
      INSERT INTO shiguang_walls (id, base_json, edited_json, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET edited_json = excluded.edited_json,
        updated_by = excluded.updated_by, updated_at = excluded.updated_at
    `).run(next.id, next.base_json, next.edited_json, next.updated_by, next.updated_at);
    if (!getShiguangWallLibrary().cards.some((item) => item.enabled)) {
      throw new ShiguangWallError("至少要保留一面启用的墙");
    }
  });
}

export function setShiguangSceneFirstPick(scene: ShiguangSceneId, wallId: string, username: string): void {
  transaction((connection) => {
    const card = getShiguangWallLibrary().cards.find((item) => item.style.id === wallId);
    if (!card?.enabled || !card.scenes.includes(scene)) throw new ShiguangWallError("首选墙须已启用，并且适合这类照片");
    connection.prepare(`
      INSERT INTO shiguang_scene_first_picks (scene, wall_id, updated_by, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (scene) DO UPDATE SET wall_id = excluded.wall_id,
        updated_by = excluded.updated_by, updated_at = excluded.updated_at
    `).run(scene, wallId, username, Date.now());
  });
}

function parseMeasurement(raw: unknown): ShiguangWallMeasurement {
  let value: Partial<ShiguangWallMeasurement> | null = null;
  try { value = JSON.parse(typeof raw === "string" ? raw : ""); } catch { /* rejected below */ }
  const inRange = (n: unknown, min: number, max: number): n is number => typeof n === "number" && n >= min && n <= max;
  const rgb = value?.wallToneRgb;
  const ink = normalizeHexColor(value?.ink);
  if (
    !value || !ink || !Array.isArray(rgb) || rgb.length !== 3 || !rgb.every((n) => inRange(n, 0, 255)) ||
    !inRange(value.horizon, 0.6, 0.988) || !inRange(value.foot, value.horizon, 0.988) ||
    !inRange(value.curve, -18, 18) || !inRange(value.perspective, -18, 18)
  ) {
    throw new ShiguangWallError("墙图分析结果无效，请重新上传");
  }
  return {
    wallToneRgb: [rgb[0], rgb[1], rgb[2]], ink, horizon: value.horizon, foot: value.foot,
    curve: value.curve, perspective: value.perspective,
  };
}

function checkImage(buffer: Buffer, maxBytes: number): { readonly mime: string; readonly ext: string } {
  const detected = buffer.length <= maxBytes ? sniffAllowedMime(buffer) : null;
  if (!detected) throw new ShiguangWallError("图片过大或格式不支持，请使用 JPG、PNG 或 WebP");
  let size: ReturnType<typeof imageSize>;
  try { size = imageSize(buffer); } catch { throw new ShiguangWallError("无法识别图片尺寸，请检查文件是否损坏"); }
  if (Math.abs(size.width / size.height - 2) > 0.02) throw new ShiguangWallError("墙图需为 2:1 横图");
  return detected;
}

/** 新增一面墙，或给已上传的墙换图。人改过的项保留，其余由 AI 和程序重填。 */
export async function saveShiguangWallImage(input: {
  readonly id?: string;
  readonly name: string;
  readonly wall: Buffer;
  readonly thumb: Buffer;
  readonly measurement: unknown;
  readonly username: string;
}): Promise<{ readonly id: string; readonly recognized: boolean }> {
  const measured = parseMeasurement(input.measurement);
  const wallType = checkImage(input.wall, MAX_FILE_BYTES);
  const thumbType = checkImage(input.thumb, MAX_THUMB_BYTES);
  if (input.id && !readRow(input.id)?.base_json) {
    throw new ShiguangWallError("内置墙不能换图，请上传一面新墙，再停用这面");
  }
  const scenes = await runShiguangJevWallScenes(`data:${thumbType.mime};base64,${input.thumb.toString("base64")}`);

  const stem = randomUUID();
  const files = { wall: `${stem}-wall.${wallType.ext}`, thumb: `${stem}-thumb.${thumbType.ext}` };
  const dir = storageDir();
  try {
    await fsp.writeFile(path.join(dir, files.wall), input.wall, { mode: 0o600 });
    await fsp.writeFile(path.join(dir, files.thumb), input.thumb, { mode: 0o600 });
    const id = transaction((connection) => {
      const row = input.id ? readRow(input.id) : undefined;
      const previous = row?.base_json ? JSON.parse(row.base_json) as UploadedBase : undefined;
      const { cards } = getShiguangWallLibrary();
      if (!previous && cards.length >= MAX_WALLS) throw new ShiguangWallError(`墙模板已达上限（${MAX_WALLS} 面）`);
      const nextId = input.id ?? String(Math.max(...cards.map((card) => Number(card.style.id))) + 1).padStart(2, "0");
      const base: UploadedBase = {
        ...measured,
        ...(previous
          ? { label: previous.label, enabled: previous.enabled }
          : { ...parseField("label", input.name.replace(/\.[^.]+$/, "") || "未命名墙") as { label: string }, enabled: false }),
        scenes: scenes ?? previous?.scenes ?? [],
        tone: toneOfRgb(measured.wallToneRgb),
        files,
      };
      connection.prepare(`
        INSERT INTO shiguang_walls (id, base_json, updated_by, updated_at) VALUES (?, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET base_json = excluded.base_json,
          updated_by = excluded.updated_by, updated_at = excluded.updated_at
      `).run(nextId, JSON.stringify(base), input.username, Date.now());
      return nextId;
    });
    return { id, recognized: scenes !== null };
  } catch (error) {
    await Promise.all(Object.values(files).map((file) => fsp.unlink(path.join(dir, file)).catch(() => {})));
    throw error;
  }
}

export async function readShiguangWallImage(
  id: string,
  kind: string,
): Promise<{ readonly buffer: Buffer; readonly mime: string } | null> {
  if (kind !== "wall" && kind !== "thumb") return null;
  const row = readRow(id);
  if (!row?.base_json) return null;
  const file = (JSON.parse(row.base_json) as UploadedBase).files[kind];
  const buffer = await fsp.readFile(path.join(storageDir(), path.basename(file))).catch(() => null);
  const mime = buffer && sniffAllowedMime(buffer)?.mime;
  return buffer && mime ? { buffer, mime } : null;
}
