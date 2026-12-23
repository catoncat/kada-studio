/** 上传空墙时由程序量出的值，人可以在模板卡片里再改。 */
export interface ShiguangWallMeasurement {
  readonly wallToneRgb: readonly [number, number, number];
  readonly ink: string;
  readonly horizon: number;
  readonly foot: number;
  readonly curve: number;
  readonly perspective: number;
}

const DEFAULT_HORIZON = 0.87;

const lumaAt = (data: Uint8ClampedArray, i: number) =>
  0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];

function averageRgb(
  data: Uint8ClampedArray, w: number, h: number,
  left: number, top: number, right: number, bottom: number,
): readonly [number, number, number] {
  const sum = [0, 0, 0];
  let count = 0;
  for (let y = Math.round(top * h); y < Math.round(bottom * h); y += 1) {
    for (let x = Math.round(left * w); x < Math.round(right * w); x += 1) {
      const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c += 1) sum[c] += data[i + c];
      count += 1;
    }
  }
  return [Math.round(sum[0] / count), Math.round(sum[1] / count), Math.round(sum[2] / count)];
}

/**
 * 找右侧墙面与地面的交界线：逐列取底部明暗变化最大的位置，再取中位数，
 * 避免个别光斑或倒影带偏。交界不明显时用常见位置，由人在卡片里校正。
 */
function findHorizon(data: Uint8ClampedArray, w: number, h: number): number {
  const hits: number[] = [];
  for (let x = Math.round(w * 0.55); x < Math.round(w * 0.97); x += 2) {
    let bestY = 0;
    let bestStep = 0;
    for (let y = Math.round(h * 0.78); y < Math.round(h * 0.955); y += 1) {
      const step = Math.abs(lumaAt(data, ((y + 2) * w + x) * 4) - lumaAt(data, ((y - 2) * w + x) * 4));
      if (step > bestStep) { bestStep = step; bestY = y; }
    }
    if (bestStep >= 6) hits.push(bestY / h);
  }
  if (hits.length < 20) return DEFAULT_HORIZON;
  hits.sort((a, b) => a - b);
  return hits[Math.floor(hits.length / 2)];
}

export function measureWallPixels(
  data: Uint8ClampedArray, w: number, h: number,
): Omit<ShiguangWallMeasurement, "curve" | "perspective"> {
  const horizon = Number(findHorizon(data, w, h).toFixed(3));
  const [r, g, b] = averageRgb(data, w, h, 0.17, 0.22, 0.31, 0.64);
  const luma = (rgb: readonly [number, number, number]) => 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  return {
    wallToneRgb: averageRgb(data, w, h, 0.55, 0.15, 0.95, 0.8),
    ink: luma([r, g, b]) > 131 ? "#201812" : "#FFF2DD",
    horizon,
    foot: Number((horizon + (1 - horizon) * 0.5).toFixed(3)),
  };
}
