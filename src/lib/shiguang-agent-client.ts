import type { ShiguangOrderState } from "@/data/shiguang-catalog";
import type { ShiguangWallCard, ShiguangWallLibrary } from "@/data/shiguang-wall-cards";
import { sessionFetch } from "@/lib/authenticated-fetch";
import { releaseCanvas } from "@/lib/image-memory";
import type { ShiguangAutoPlan } from "@/lib/shiguang-auto-plan";
import { allowedWalls } from "@/lib/shiguang-auto-plan";
import { loadHtmlImage } from "@/lib/shiguang-matting";
import type { ShiguangAgentPick } from "@/types/shiguang-agent";

const PHOTO_HEIGHT = 768;
const GAP = 8;
const WALLS_PER_SHEET = 15;
const WALL_COLUMNS = 3;
const WALL_W = 420;
const WALL_H = 210;

/** 画一张给 AI 看的拼图，画完就释放画布。 */
async function toJpeg(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void | Promise<void>): Promise<string> {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w);
  canvas.height = Math.round(h);
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context unavailable");
    ctx.fillStyle = "#777777";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await draw(ctx);
    return canvas.toDataURL("image/jpeg", 0.85);
  } finally {
    releaseCanvas(canvas);
  }
}

function drawTag(ctx: CanvasRenderingContext2D, text: string, x: number, y: number) {
  ctx.font = "bold 24px sans-serif";
  ctx.fillStyle = "rgba(0,0,0,0.8)";
  ctx.fillRect(x, y, ctx.measureText(text).width + 18, 34);
  ctx.fillStyle = "#ffffff";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x + 9, y + 18);
}

/** 左边框内照片，右边框外人物。 */
async function drawPhotoPair(framedUrl: string, outsideUrl: string): Promise<string> {
  const photos = await Promise.all([framedUrl, outsideUrl].map(loadHtmlImage));
  const widths = photos.map((img) => (img.naturalWidth / img.naturalHeight) * PHOTO_HEIGHT);
  return toJpeg(widths[0] + widths[1] + GAP, PHOTO_HEIGHT, (ctx) => {
    ctx.drawImage(photos[0], 0, 0, widths[0], PHOTO_HEIGHT);
    ctx.drawImage(photos[1], widths[0] + GAP, 0, widths[1], PHOTO_HEIGHT);
  });
}

async function drawWallSheets(cards: readonly ShiguangWallCard[]): Promise<readonly string[]> {
  const styles = cards.map((card) => card.style);
  const groups = Array.from({ length: Math.ceil(styles.length / WALLS_PER_SHEET) }, (_, i) =>
    styles.slice(i * WALLS_PER_SHEET, (i + 1) * WALLS_PER_SHEET));
  return Promise.all(groups.map(async (group) => {
    const images = await Promise.all(group.map((style) => loadHtmlImage(style.thumbUrl)));
    const rows = Math.ceil(group.length / WALL_COLUMNS);
    return toJpeg(WALL_COLUMNS * (WALL_W + GAP) - GAP, rows * (WALL_H + GAP) - GAP, (ctx) => {
      images.forEach((img, i) => {
        const x = (i % WALL_COLUMNS) * (WALL_W + GAP);
        const y = Math.floor(i / WALL_COLUMNS) * (WALL_H + GAP);
        ctx.drawImage(img, x, y, WALL_W, WALL_H);
        drawTag(ctx, group[i].id, x, y);
      });
    });
  }));
}

/** AI 看两张照片和所有可用的墙，配出最多三套，第一套直接用于成片。 */
export async function requestShiguangPick(
  order: ShiguangOrderState, plan: ShiguangAutoPlan, library: ShiguangWallLibrary,
): Promise<ShiguangAgentPick | null> {
  const [pair, sheets] = await Promise.all([
    drawPhotoPair(order.mainPhotoUrl, order.secondRefUrl), drawWallSheets(allowedWalls(library, plan.read)),
  ]);
  const response = await sessionFetch("/api/shiguang/agent", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ step: "pick", read: plan.read, clothing: plan.clothing, images: [pair, ...sheets] }),
    cache: "no-store",
  });
  if (!response.ok) return null;
  const data: { readonly result?: ShiguangAgentPick | null } = await response.json();
  return data.result ?? null;
}
