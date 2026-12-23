import type { NormalizedPoint, NormalizedRect } from "@/data/shiguang-catalog";
import { releaseCanvas } from "@/lib/image-memory";
import type { ShiguangClothing } from "@/lib/shiguang-auto-plan";
import { loadHtmlImage } from "@/lib/shiguang-matting";
import { hueGap, rgbToLab } from "@/lib/shiguang-tone";

const SAMPLE_SIDE = 320;
/** 米白、奶油色布料本身就偏黄，要更鲜艳才算有颜色；浅蓝、淡粉纱裙则很淡就看得出来。 */
const isColored = (chroma: number, hue: number) => chroma >= (hue >= 50 && hue < 110 ? 14 : 6);
const DEFAULT_BOX: NormalizedRect = { left: 0.2, top: 0.08, right: 0.8, bottom: 0.98 };

const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1] ?? 0;

function describe(lightness: number, chroma: number, hue: number | null): string {
  if (hue === null) return lightness > 72 ? "白色或浅色" : lightness < 32 ? "黑色或深色" : "灰色";
  const depth = lightness > 72 ? "浅" : lightness < 38 ? "深" : "";
  const name =
    hue < 20 || hue >= 345 ? (lightness > 62 ? "粉色" : "红色")
      : hue < 50 ? (chroma > 45 ? "橙红色" : lightness > 62 ? "粉色" : "棕红色")
      : hue < 80 ? (chroma > 45 ? "橙色" : "棕色")
      : hue < 110 ? (chroma > 40 ? "黄色" : "米黄色")
      : hue < 175 ? "绿色"
      : hue < 230 ? "青色"
      : hue < 295 ? "蓝色"
      : "紫色";
  return `${depth}${name}`;
}

/** 只看人物躯干中间一条，避开影棚背景；用脸颊的颜色排除露出的皮肤。 */
export function measureClothingPixels(
  data: Uint8ClampedArray, w: number, h: number,
  subjectBox: NormalizedRect | null, eyes: NormalizedPoint | null,
): ShiguangClothing | null {
  const box = subjectBox ?? DEFAULT_BOX;
  const boxW = box.right - box.left;
  const boxH = box.bottom - box.top;
  const eyeDrop = eyes && eyes.v > box.top ? eyes.v - box.top : 0;
  const top = Math.max(box.top + boxH * 0.3, eyes ? eyes.v + eyeDrop * 1.6 : 0);
  const bottom = box.bottom > 0.97 ? 1 : box.top + boxH * 0.82;
  if (bottom - top < 0.06) return null;

  const labAt = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    return rgbToLab([data[i], data[i + 1], data[i + 2]]);
  };
  const collect = (l: number, t: number, r: number, b: number) => {
    const out: (readonly [number, number, number])[] = [];
    for (let y = Math.floor(t * h); y < Math.min(h, b * h); y += 1) {
      for (let x = Math.floor(l * w); x < Math.min(w, r * w); x += 1) out.push(labAt(x, y));
    }
    return out;
  };

  let pixels = collect(box.left + boxW * 0.25, top, box.right - boxW * 0.25, bottom);
  if (pixels.length < 50) return null;
  if (eyes && eyeDrop > 0) {
    const cheek = collect(eyes.u - boxW * 0.04, eyes.v + eyeDrop * 0.25, eyes.u + boxW * 0.04, eyes.v + eyeDrop * 0.6);
    const skin = [0, 1, 2].map((c) => median(cheek.map((p) => p[c])));
    if (cheek.length > 0 && skin[1] > 4 && skin[2] > 4) {
      const cloth = pixels.filter((p) => Math.hypot((p[0] - skin[0]) * 0.35, p[1] - skin[1], p[2] - skin[2]) > 9);
      // 裸粉、香槟色衣服和皮肤接近，排除后所剩无几时保留全部像素。
      if (cloth.length > pixels.length * 0.2) pixels = cloth;
    }
  }

  const lightness = median(pixels.map((p) => p[0]));
  const colored = pixels
    .map(([l, a, b]) => ({ l, c: Math.hypot(a, b), h: ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360 }))
    .filter((p) => isColored(p.c, p.h));
  const bins = new Array<number>(24).fill(0);
  for (const p of colored) bins[Math.floor(p.h / 15) % 24] += 1;
  const score = (i: number) => bins[(i + 23) % 24] + bins[i] + bins[(i + 1) % 24];
  const peak = bins.reduce((best, _, i) => (score(i) > score(best) ? i : best), 0);
  const cluster = colored.filter((p) => hueGap(p.h, peak * 15 + 7.5) <= 24);
  const tone = lightness < 45 ? "dark" : "light";
  if (cluster.length < pixels.length * 0.3) {
    return { label: describe(lightness, 0, null), tone, lightness, chroma: 0, hue: null };
  }
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const hue = ((Math.atan2(
    cluster.reduce((s, p) => s + Math.sin(rad(p.h)), 0),
    cluster.reduce((s, p) => s + Math.cos(rad(p.h)), 0),
  ) * 180) / Math.PI + 360) % 360;
  const chroma = median(cluster.map((p) => p.c));
  return { label: describe(median(cluster.map((p) => p.l)), chroma, hue), tone, lightness, chroma, hue };
}

export async function measureClothing(
  srcUrl: string, subjectBox: NormalizedRect | null, eyes: NormalizedPoint | null,
): Promise<ShiguangClothing | null> {
  const img = await loadHtmlImage(srcUrl);
  const scale = Math.min(1, SAMPLE_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  try {
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return measureClothingPixels(data, canvas.width, canvas.height, subjectBox, eyes);
  } finally {
    releaseCanvas(canvas);
  }
}
