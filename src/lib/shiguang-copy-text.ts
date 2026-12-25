import type { ShiguangCopyPlacement } from "@/data/shiguang-catalog";
import {
  getShiguangCopyTextLayout,
  type ShiguangCopyTextLayout,
  type ShiguangCopyTextOverride,
  type ShiguangCopyTextRect,
} from "@/data/shiguang-copy-text";
import type { ShiguangLayerImage } from "@/lib/shiguang-wall-warp";

/** 与预设文案墨稿一致的宋体系字面，导出时由浏览器本地字体渲染。 */
export const SHIGUANG_COPY_TEXT_FONT = '"Songti SC","STSong","Noto Serif CJK SC","Source Han Serif SC","SimSun",serif';

/** 汉字墨迹高度与字号的经验比，用于把墨稿实测高度换算成字号。 */
const INK_HEIGHT_RATIO = 0.88;

const maskCache = new WeakMap<ShiguangLayerImage, { readonly key: string; readonly canvas: HTMLCanvasElement }>();

/** 用户改动是否属于这款文案（换款后旧的改字作废）。 */
function overrideBelongsTo(layout: ShiguangCopyTextLayout, override?: ShiguangCopyTextOverride): boolean {
  return Boolean(override) && (override?.copyNo == null || override.copyNo === layout.no);
}

/** 某款预设文案的行文字（已应用用户改动，不属于这款或长度不匹配时回退原版）。 */
export function resolveShiguangCopyTextRows(
  layout: ShiguangCopyTextLayout,
  override?: ShiguangCopyTextOverride,
): readonly string[] {
  const defaults = layout.rows.map(([text]) => text);
  if (!override || !overrideBelongsTo(layout, override) || override.rows.length !== layout.rows.length) return defaults;
  return override.rows.map((text, index) => (typeof text === "string" ? text : defaults[index]));
}

/** 当前行文字是否与原版墨稿不同。 */
export function isShiguangCopyTextEdited(
  layout: ShiguangCopyTextLayout,
  override?: ShiguangCopyTextOverride,
): boolean {
  if (!override || !overrideBelongsTo(layout, override) || override.rows.length !== layout.rows.length) return false;
  return layout.rows.some(([text], index) => (override.rows[index] ?? text) !== text);
}

/** 修改过的行收集成可落盘的文案改动；没有实际改动时返回 undefined。 */
export function buildShiguangCopyTextOverride(
  layout: ShiguangCopyTextLayout,
  rows: readonly string[],
): ShiguangCopyTextOverride | undefined {
  if (rows.length !== layout.rows.length) return undefined;
  const changed = layout.rows.some(([text], index) => rows[index] !== text);
  return changed ? { copyNo: layout.no, rows: [...rows] } : undefined;
}

/** 点击位置（相对文案块）落在哪一行文字上，用于就地编辑时聚焦对应输入框。 */
export function findShiguangCopyTextRowAt(
  layout: ShiguangCopyTextLayout,
  xNormInBlock: number,
  yNormInBlock: number,
): number {
  const mx = xNormInBlock * layout.width;
  const my = yNormInBlock * layout.height;
  let nearest = 0;
  let nearestDistance = Number.POSITIVE_INFINITY;
  layout.rows.forEach(([, [x0, y0, x1, y1]], index) => {
    const inside = mx >= x0 && mx <= x1 && my >= y0 && my <= y1;
    const dy = my < y0 ? y0 - my : my > y1 ? my - y1 : 0;
    const dx = mx < x0 ? x0 - mx : mx > x1 ? mx - x1 : 0;
    const distance = inside ? -1 : Math.hypot(dx, dy);
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearest = index;
    }
  });
  return nearest;
}

interface FittedText {
  readonly fontSize: number;
  readonly letterSpacing: number;
  readonly ascent: number;
  readonly descent: number;
  readonly width: number;
}

function fitTextToBox(
  ctx: CanvasRenderingContext2D,
  text: string,
  box: ShiguangCopyTextRect,
  maxWidth: number,
): FittedText | null {
  const chars = [...text];
  if (chars.length === 0) return null;
  const boxW = Math.max(1, box[2] - box[0]);
  const boxH = Math.max(1, box[3] - box[1]);
  let fontSize = boxH / INK_HEIGHT_RATIO;

  const measure = (size: number) => {
    ctx.font = `${size}px ${SHIGUANG_COPY_TEXT_FONT}`;
    ctx.letterSpacing = "0px";
    const metrics = ctx.measureText(text);
    const ascent = metrics.actualBoundingBoxAscent || size * INK_HEIGHT_RATIO;
    const descent = metrics.actualBoundingBoxDescent || 0;
    return { ascent, descent, width: metrics.width };
  };

  let m = measure(fontSize);
  const inkHeight = Math.max(1, m.ascent + m.descent);
  fontSize = (fontSize * boxH) / inkHeight;
  m = measure(fontSize);

  let letterSpacing = 0;
  const gaps = Math.max(1, chars.length - 1);
  const naturalWidth = m.width;
  // 字少了沿用原稿字距撑满原行宽；字多了占用周围空白，只有超出整幅墨稿容差时才压小字号。
  if (naturalWidth < boxW) letterSpacing = Math.min(boxW - naturalWidth, gaps * fontSize * 0.55) / gaps;
  else if (naturalWidth > maxWidth) {
    fontSize = (fontSize * maxWidth) / naturalWidth;
    m = measure(fontSize);
  }

  return { fontSize, letterSpacing, ascent: m.ascent, descent: m.descent, width: m.width };
}

function drawRowText(
  ctx: CanvasRenderingContext2D,
  text: string,
  box: ShiguangCopyTextRect,
  layoutWidth: number,
): void {
  const fitted = fitTextToBox(ctx, text, box, Math.max(1, box[2] - box[0], layoutWidth * 0.9));
  if (!fitted) return;
  const lineWidth = fitted.width;
  const margin = layoutWidth * 0.02;
  const centerX = Math.min(
    Math.max((box[0] + box[2]) / 2, margin + lineWidth / 2),
    layoutWidth - margin - lineWidth / 2,
  );
  const centerY = (box[1] + box[3]) / 2;
  ctx.save();
  ctx.font = `${fitted.fontSize}px ${SHIGUANG_COPY_TEXT_FONT}`;
  ctx.letterSpacing = `${fitted.letterSpacing.toFixed(2)}px`;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#000000";
  ctx.fillText(text, centerX, centerY + (fitted.ascent - fitted.descent) / 2);
  ctx.restore();
}

/**
 * 用改过的文字重绘预设文案墨稿：只抹掉被改行的原字，其余墨迹与装饰保持像素级不变。
 */
export function buildShiguangCopyTextMask(
  base: ShiguangLayerImage,
  layout: ShiguangCopyTextLayout,
  rows: readonly string[],
): ShiguangLayerImage {
  const changed = layout.rows
    .map(([text], index) => (rows[index] ?? text) !== text)
    .some(Boolean);
  if (!changed) return base;

  const key = `${layout.no}|${rows.join("\u0001")}`;
  const hit = maskCache.get(base);
  if (hit && hit.key === key) return hit.canvas;

  const natW = base instanceof HTMLCanvasElement ? base.width : Math.max(1, base.naturalWidth || base.width);
  const natH = base instanceof HTMLCanvasElement ? base.height : Math.max(1, base.naturalHeight || base.height);
  const canvas = document.createElement("canvas");
  canvas.width = natW;
  canvas.height = natH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return base;

  const sx = natW / layout.width;
  const sy = natH / layout.height;
  ctx.drawImage(base, 0, 0, natW, natH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  layout.rows.forEach(([text, box, erase], index) => {
    const next = rows[index] ?? text;
    if (next === text) return;
    ctx.save();
    ctx.globalCompositeOperation = "destination-out";
    erase.forEach(([x0, y0, x1, y1]) => {
      ctx.fillRect(x0 * sx, y0 * sy, (x1 - x0) * sx, (y1 - y0) * sy);
    });
    ctx.restore();
    const scaled: ShiguangCopyTextRect = [box[0] * sx, box[1] * sy, box[2] * sx, box[3] * sy];
    drawRowText(ctx, next, scaled, layout.width);
  });

  maskCache.set(base, { key, canvas });
  return canvas;
}

const verticalMaskCache = new Map<string, HTMLCanvasElement>();

const VERTICAL_ROTATED_PUNCT = new Set(["「", "」", "『", "』", "（", "）", "—", "…"]);
const VERTICAL_CORNER_PUNCT = new Set(["，", "。", "、", "；", "：", "！", "？"]);

/**
 * 将预设文案排成传统竖排墨稿（右列大字竖排标题 + 细竖分割线 + 从右向左排列的竖排诗句列）。
 * 黑色纯墨迹输出，由合成器按墙面墨色统一着色并贴合墙面弧度透视。
 */
export function buildShiguangVerticalCopyMask(
  layout: ShiguangCopyTextLayout,
  rows: readonly string[],
): HTMLCanvasElement {
  const key = `${layout.no}|${rows.join("\u0001")}`;
  const hit = verticalMaskCache.get(key);
  if (hit) return hit;

  const titleText = rows
    .slice(0, Math.max(1, layout.titleRows))
    .map((s) => s.trim())
    .filter(Boolean)
    .join("");
  const bodyLines = rows
    .slice(Math.max(1, layout.titleRows))
    .map((s) => s.trim())
    .filter(Boolean);

  const titleChars = [...titleText];
  const bodyCharCols = bodyLines.map((line) => [...line]);
  const maxBodyLen = Math.max(1, ...bodyCharCols.map((c) => c.length));

  const titleFontSize = titleChars.length <= 2 ? 176 : titleChars.length <= 4 ? 144 : 118;
  const titleStepY = Math.round(titleFontSize * 1.18);
  const titleColW = Math.round(titleFontSize * 1.15);

  const bodyFontSize = maxBodyLen <= 8 ? 58 : maxBodyLen <= 11 ? 52 : 46;
  const bodyStepY = Math.round(bodyFontSize * 1.24);
  const bodyColStepX = Math.round(bodyFontSize * 1.72);

  const padX = 48;
  const padY = 48;
  const dividerGap = 64;
  const bodyBlockW = bodyCharCols.length > 0 ? (bodyCharCols.length - 1) * bodyColStepX + bodyFontSize : 0;
  const canvasW = Math.max(320, Math.round(padX * 2 + bodyBlockW + (bodyBlockW > 0 ? dividerGap : 0) + titleColW));

  const titleH = titleChars.length * titleStepY;
  const bodyH = maxBodyLen * bodyStepY;
  const canvasH = Math.max(640, Math.round(padY * 2 + Math.max(titleH, bodyH)));

  const canvas = document.createElement("canvas");
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = "#000000";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  // Rightmost column: vertical title
  const titleCenterX = canvasW - padX - titleColW / 2;
  const titleTopY = padY + Math.max(0, (canvasH - padY * 2 - titleH) * 0.12);
  ctx.font = `400 ${titleFontSize}px ${SHIGUANG_COPY_TEXT_FONT}`;
  titleChars.forEach((ch, idx) => {
    const cy = titleTopY + idx * titleStepY + titleStepY / 2;
    ctx.fillText(ch, titleCenterX, cy);
  });

  // Delicate vertical hairline divider
  if (bodyCharCols.length > 0) {
    const lineX = canvasW - padX - titleColW - dividerGap * 0.45;
    const lineTop = padY + 12;
    const lineBottom = canvasH - padY - 12;
    ctx.save();
    ctx.strokeStyle = "#000000";
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(lineX, lineTop);
    ctx.lineTo(lineX, lineBottom);
    ctx.stroke();
    ctx.restore();

    // Body columns right-to-left
    const firstBodyColX = canvasW - padX - titleColW - dividerGap - bodyFontSize / 2;
    const bodyTopY = padY + Math.max(0, (canvasH - padY * 2 - bodyH) * 0.16);
    ctx.font = `400 ${bodyFontSize}px ${SHIGUANG_COPY_TEXT_FONT}`;
    bodyCharCols.forEach((chars, colIdx) => {
      const cx = firstBodyColX - colIdx * bodyColStepX;
      chars.forEach((ch, charIdx) => {
        const cy = bodyTopY + charIdx * bodyStepY + bodyStepY / 2;
        if (VERTICAL_ROTATED_PUNCT.has(ch)) {
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(Math.PI / 2);
          ctx.fillText(ch, 0, 0);
          ctx.restore();
        } else if (VERTICAL_CORNER_PUNCT.has(ch)) {
          ctx.fillText(ch, cx + bodyFontSize * 0.28, cy - bodyFontSize * 0.18);
        } else {
          ctx.fillText(ch, cx, cy);
        }
      });
    });
  }

  if (verticalMaskCache.size >= 48) {
    const oldest = verticalMaskCache.keys().next().value;
    if (oldest) verticalMaskCache.delete(oldest);
  }
  verticalMaskCache.set(key, canvas);
  return canvas;
}

/** 预设文案在某单里当前应使用的墨稿（未改字且左墙/左下时就是原版图，竖排时按排版生成竖排墨稿）。 */
export function resolveShiguangCopyMask(
  base: ShiguangLayerImage | null,
  copyNo: string,
  override?: ShiguangCopyTextOverride,
  copyPlacement: ShiguangCopyPlacement = "left-wall",
): ShiguangLayerImage | null {
  if (!base) return null;
  const layout = getShiguangCopyTextLayout(copyNo);
  if (copyPlacement === "vertical" && layout) {
    return buildShiguangVerticalCopyMask(layout, resolveShiguangCopyTextRows(layout, override));
  }
  if (!override || !layout || !isShiguangCopyTextEdited(layout, override)) return base;
  return buildShiguangCopyTextMask(base, layout, resolveShiguangCopyTextRows(layout, override));
}
