import { throwIfSignalAborted } from "@/lib/abort-signal";
import { releaseCanvas } from "@/lib/image-memory";

export interface RegionBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface RegionEditPlan {
  sourceWidth: number;
  sourceHeight: number;
  bounds: RegionBounds;
  crop: RegionBounds;
  width: number;
  height: number;
  selection: RegionBounds;
}

export interface PreparedRegionEdit {
  plan: RegionEditPlan;
  pixels: ImageData;
  maskPixels: ImageData;
  /** 裁切（或整幅）后的 PNG DataURL，仅作为单图发给模型 */
  image: string;
}

/**
 * 测量透明选区（alpha < 255）在源图像像素坐标系中的包围盒。
 */
export function selectionBounds(
  width: number,
  height: number,
  rgba: Uint8ClampedArray | Uint8Array
): RegionBounds {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    rgba.length !== width * height * 4
  ) {
    throw new Error("选区尺寸无效。");
  }
  let left = width;
  let top = height;
  let right = 0;
  let bottom = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (rgba[(y * width + x) * 4 + 3] < 255) {
        if (x < left) left = x;
        if (y < top) top = y;
        if (x + 1 > right) right = x + 1;
        if (y + 1 > bottom) bottom = y + 1;
      }
    }
  }
  if (right <= left) {
    throw new Error("没有有效选区，请重新涂抹需要修改的位置。");
  }
  return { left, top, right, bottom };
}

/**
 * 规划局部编辑裁切框：小选区按外扩上下文裁切以提升模型细节精度；大选区/分散选区保留整幅上下文。
 */
export function planRegion(
  width: number,
  height: number,
  rgba: Uint8ClampedArray | Uint8Array
): RegionEditPlan {
  const bounds = selectionBounds(width, height, rgba);
  const bw = bounds.right - bounds.left;
  const bh = bounds.bottom - bounds.top;
  const padX = Math.max(48, Math.ceil(bw * 0.3));
  const padY = Math.max(48, Math.ceil(bh * 0.3));
  const crop: RegionBounds =
    bw < width * 0.45 && bh < height * 0.75
      ? {
          left: Math.max(0, bounds.left - padX),
          top: Math.max(0, bounds.top - padY),
          right: Math.min(width, bounds.right + padX),
          bottom: Math.min(height, bounds.bottom + padY),
        }
      : { left: 0, top: 0, right: width, bottom: height };
  return {
    sourceWidth: width,
    sourceHeight: height,
    bounds,
    crop,
    width: crop.right - crop.left,
    height: crop.bottom - crop.top,
    selection: {
      left: bounds.left - crop.left,
      top: bounds.top - crop.top,
      right: bounds.right - crop.left,
      bottom: bounds.bottom - crop.top,
    },
  };
}

/**
 * 生成基于实际提交画幅像素坐标与归一化坐标的局部编辑指令（无需远端 mask 接口支持）。
 */
export function buildRegionPrompt(
  instruction: string,
  plan: RegionEditPlan
): string {
  const trimmed = instruction.trim();
  if (!trimmed) {
    throw new Error("请描述想修改的内容。");
  }
  const { width, height, selection: b } = plan;
  const cx = (b.left + b.right) / 2 / width;
  const cy = (b.top + b.bottom) / 2 / height;
  const position =
    (cy < 1 / 3 ? "上方" : cy > 2 / 3 ? "下方" : "中部") +
    (cx < 1 / 3 ? "左侧" : cx > 2 / 3 ? "右侧" : "中央");
  return [
    `本次任务：对输入的第一张图片做局部编辑。用户要求：${trimmed}`,
    `输入图片实际尺寸：宽 ${width} 像素，高 ${height} 像素。坐标原点在左上角，x 向右增加，y 向下增加。`,
    `用户选区位于${position}。像素范围：x=${b.left}～${b.right}，y=${b.top}～${b.bottom}（右、下边界不包含）。归一化范围：x=${(
      b.left / width
    ).toFixed(4)}～${(b.right / width).toFixed(4)}，y=${(
      b.top / height
    ).toFixed(4)}～${(b.bottom / height).toFixed(4)}。`,
    "只对该范围内与用户要求有关的对象做修改，不要改动其他相似的人物或物体。未要求修改的内容保持原样。",
    "要求删除或去除对象时，将该对象完整移除并用周围背景自然填补，不保留或重新生成被删除对象。人物身份保留规则只适用于最终保留的人物。",
    "要求换衣、改色或修改姿势时，允许指定部位按本次任务改变，保留该人物的面部身份及未涉及细节；不要把保留身份理解成禁止修改衣服或姿势。",
    `输出完整输入画幅，保持 ${width}:${height} 的宽高比、位置和缩放，不裁切、不移动主体。输出不透明背景，不添加坐标、标记、边框或说明文字。`,
  ].join("\n");
}

function computeFeatheredStrengths(
  mask: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  radius: number
): Float32Array {
  const n = width * height;
  const a = new Float32Array(n);
  const tmp = new Float32Array(n);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    a[i] = (255 - mask[i * 4 + 3]) / 255;
  }
  if (radius <= 0) {
    out.set(a);
    return out;
  }
  for (let y = 0; y < height; y++) {
    let sum = 0;
    const row = y * width;
    for (let x = 0; x <= Math.min(radius, width - 1); x++) sum += a[row + x];
    for (let x = 0; x < width; x++) {
      const span = Math.min(width - 1, x + radius) - Math.max(0, x - radius) + 1;
      tmp[row + x] = sum / span;
      if (x - radius >= 0) sum -= a[row + x - radius];
      if (x + radius + 1 < width) sum += a[row + x + radius + 1];
    }
  }
  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let y = 0; y <= Math.min(radius, height - 1); y++) sum += tmp[y * width + x];
    for (let y = 0; y < height; y++) {
      const span = Math.min(height - 1, y + radius) - Math.max(0, y - radius) + 1;
      const idx = y * width + x;
      // 羽化严格裁剪在原始笔刷 support 内，保证选区外 100% 原始像素零改动
      out[idx] = Math.min(a[idx], sum / span);
      if (y - radius >= 0) sum -= tmp[(y - radius) * width + x];
      if (y + radius + 1 < height) sum += tmp[(y + radius + 1) * width + x];
    }
  }
  return out;
}

/**
 * 仅在原始笔刷 support 内羽化混合修改像素，选区外 RGBA 原样保留。
 * 同时拦截透明空洞和几乎无变化的无效返回。
 */
export function blendRegionPixels(
  source: Uint8ClampedArray | Uint8Array,
  edited: Uint8ClampedArray | Uint8Array,
  mask: Uint8ClampedArray | Uint8Array,
  plan: RegionEditPlan,
  radius = 4
): Uint8ClampedArray {
  const { sourceWidth: w, sourceHeight: h, crop, width: cw, height: ch } = plan;
  if (
    source.length !== w * h * 4 ||
    mask.length !== source.length ||
    edited.length !== cw * ch * 4
  ) {
    throw new Error("修改图与选区尺寸不一致。");
  }
  const out = new Uint8ClampedArray(source);
  const clampedRadius = Math.max(0, Math.min(16, Math.round(radius)));
  const strength = computeFeatheredStrengths(mask, w, h, clampedRadius);
  let change = 0;
  let weight = 0;

  for (let y = crop.top; y < crop.bottom; y++) {
    for (let x = crop.left; x < crop.right; x++) {
      const i = y * w + x;
      const t = strength[i];
      if (t <= 0) continue;
      const s = i * 4;
      const e = ((y - crop.top) * cw + (x - crop.left)) * 4;
      if (t > 0.5 && source[s + 3] > 250 && edited[e + 3] < 250) {
        throw new Error(
          "模型返回的选区含透明空洞，已保留原版本。请重试或调整选区范围。"
        );
      }
      for (let c = 0; c < 4; c++) {
        out[s + c] = Math.round(source[s + c] * (1 - t) + edited[e + c] * t);
        if (c < 3) change += Math.abs(source[s + c] - out[s + c]);
      }
      weight += t * 3;
    }
  }

  if (!weight || change / weight < 0.25) {
    throw new Error(
      "选区内没有明显变化，已保留原版本。请把修改要求写得更具体后重试。"
    );
  }
  return out;
}

function loadBrowserImage(
  url: string,
  signal?: AbortSignal
): Promise<HTMLImageElement> {
  throwIfSignalAborted(signal);
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (!url.startsWith("data:") && !url.startsWith("blob:")) {
      img.crossOrigin = "anonymous";
    }
    const onAbort = () => {
      img.src = "";
      reject(new DOMException("请求已取消", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    const cleanup = () => signal?.removeEventListener("abort", onAbort);
    img.onload = () => {
      cleanup();
      resolve(img);
    };
    img.onerror = () => {
      cleanup();
      reject(new Error("图片无法读取，请检查资源地址或重试。"));
    };
    img.src = url;
  });
}

function makeCanvas(width: number, height: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  return c;
}

export async function prepareRegionEdit(
  sourceUrl: string,
  maskUrl: string,
  options?: { signal?: AbortSignal }
): Promise<PreparedRegionEdit> {
  const [source, mask] = await Promise.all([
    loadBrowserImage(sourceUrl, options?.signal),
    loadBrowserImage(maskUrl, options?.signal),
  ]);
  throwIfSignalAborted(options?.signal);
  const w = source.naturalWidth;
  const h = source.naturalHeight;
  if (mask.naturalWidth !== w || mask.naturalHeight !== h) {
    throw new Error("选区与原图尺寸不一致，请重新涂抹选区。");
  }

  const work = makeCanvas(w, h);
  const input = makeCanvas(1, 1);
  try {
    const ctx = work.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("浏览器 Canvas 上下文不可用。");
    ctx.drawImage(source, 0, 0);
    const pixels = ctx.getImageData(0, 0, w, h);
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(mask, 0, 0);
    const maskPixels = ctx.getImageData(0, 0, w, h);
    const plan = planRegion(w, h, maskPixels.data);

    input.width = plan.width;
    input.height = plan.height;
    const ictx = input.getContext("2d");
    if (!ictx) throw new Error("浏览器 Canvas 上下文不可用。");
    ictx.drawImage(
      source,
      plan.crop.left,
      plan.crop.top,
      plan.width,
      plan.height,
      0,
      0,
      plan.width,
      plan.height
    );
    return { plan, pixels, maskPixels, image: input.toDataURL("image/png") };
  } finally {
    releaseCanvas(work);
    releaseCanvas(input);
  }
}

export async function composeRegionEdit(
  prepared: PreparedRegionEdit,
  resultUrl: string,
  options?: { signal?: AbortSignal; featherRadius?: number }
): Promise<string> {
  const result = await loadBrowserImage(resultUrl, options?.signal);
  throwIfSignalAborted(options?.signal);
  const { plan, pixels, maskPixels } = prepared;
  const returnedRatio = result.naturalWidth / result.naturalHeight;
  const expectedRatio = plan.width / plan.height;
  if (Math.abs(returnedRatio / expectedRatio - 1) > 0.03) {
    throw new Error(
      `模型返回的画幅比例不符（预期 ${plan.width}×${plan.height}，实际 ${result.naturalWidth}×${result.naturalHeight}），无法准确合回选区，已保留原版本。`
    );
  }

  const work = makeCanvas(plan.width, plan.height);
  const outCanvas = makeCanvas(plan.sourceWidth, plan.sourceHeight);
  try {
    const ctx = work.getContext("2d", { willReadFrequently: true });
    const fctx = outCanvas.getContext("2d");
    if (!ctx || !fctx) throw new Error("浏览器 Canvas 上下文不可用。");
    ctx.drawImage(result, 0, 0, plan.width, plan.height);
    const edited = ctx.getImageData(0, 0, plan.width, plan.height);
    const blended = blendRegionPixels(
      pixels.data,
      edited.data,
      maskPixels.data,
      plan,
      options?.featherRadius ?? 6
    );
    throwIfSignalAborted(options?.signal);
    const outImg = fctx.createImageData(plan.sourceWidth, plan.sourceHeight);
    outImg.data.set(blended);
    fctx.putImageData(outImg, 0, 0);
    return outCanvas.toDataURL("image/png");
  } finally {
    releaseCanvas(work);
    releaseCanvas(outCanvas);
  }
}
