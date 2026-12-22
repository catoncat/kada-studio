import type { AspectRatioOption } from "@/types/kada";

const STANDARD_GPT_SIZES = ["1024x1024", "1024x1536", "1536x1024"];

// Exact presets within the custom-size constraints documented for GPT Image 2–2.6
// (multiples of 16, max edge 3840, max total pixels 3840x2160 = 8,294,400).
// 4K sizes are ordered first per aspect ratio so 4K is the default selection.
const FLEXIBLE_GPT_SIZES = [
  "2448x3264", "1152x1536",
  "3264x2448", "1536x1152",
  "2304x3456", "1024x1536",
  "3456x2304", "1536x1024",
  "2880x2880", "1024x1024",
  "2160x3840", "864x1536",
  "3840x2160", "1536x864",
  "3840x1920", "1536x768",
];

export function parseImageSize(value: unknown) {
  const match = typeof value === "string" && /^(\d{1,5})x(\d{1,5})$/i.exec(value.trim());
  if (!match) return;
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (width < 1 || height < 1) return;
  return { width, height, size: `${width}x${height}` };
}

export function normalizeImageSizes(value: unknown) {
  if (!Array.isArray(value)) return [];
  const sizes = new Set<string>();
  for (const item of value) {
    const dimensions = parseImageSize(item);
    if (dimensions) sizes.add(dimensions.size);
    if (sizes.size === 64) break;
  }
  return [...sizes];
}

export function imageSizesForModel(modelId: string, declared: string[] = []) {
  if (declared.length) return declared;
  if (/(?:^|\/)gpt-image-(?:2(?:-\d{4}-\d{2}-\d{2})?|2\.[56]-(?:flare|sunburst)(?:-\d{4}-\d{2}-\d{2})?)$/i.test(modelId)) {
    return FLEXIBLE_GPT_SIZES;
  }
  if (/(?:^|\/)gpt-image-1(?:\.5|-mini)?$/i.test(modelId)) return STANDARD_GPT_SIZES;
  return [];
}

export function imageRatio(width: number, height: number): Exclude<AspectRatioOption, "auto"> {
  let divisor = width;
  let remainder = height;
  while (remainder) [divisor, remainder] = [remainder, divisor % remainder];
  return `${width / divisor}:${height / divisor}`;
}

const GEMINI_ASPECT_RATIOS = ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"];

export function nearestGeminiAspectRatio(width: number, height: number): string {
  const target = Math.log(width / height);
  let best = GEMINI_ASPECT_RATIOS[0];
  let bestDistance = Infinity;
  for (const ratio of GEMINI_ASPECT_RATIOS) {
    const [w, h] = ratio.split(":").map(Number);
    const distance = Math.abs(Math.log(w / h) - target);
    if (distance < bestDistance) [best, bestDistance] = [ratio, distance];
  }
  return best;
}

export function sizesForRatio(sizes: string[], ratio: string) {
  return sizes.filter((size) => {
    const dimensions = parseImageSize(size);
    return dimensions && imageRatio(dimensions.width, dimensions.height) === ratio;
  });
}

export function resolutionTierForSize(size?: string): "1K" | "2K" | "4K" | undefined {
  const dimensions = parseImageSize(size);
  if (!dimensions) return;
  const maxEdge = Math.max(dimensions.width, dimensions.height);
  if (maxEdge >= 2880) return "4K";
  if (maxEdge >= 1440) return "2K";
  return "1K";
}

export function formatImageSizeLabel(size: string) {
  const tier = resolutionTierForSize(size);
  const pretty = size.replace("x", " × ");
  return tier ? `${pretty}（${tier}）` : pretty;
}

export function pickSizeForTier(
  sizes: string[],
  tier: "1K" | "2K" | "4K" = "4K",
): string | undefined {
  if (!sizes.length) return;
  const exact = sizes.find((size) => resolutionTierForSize(size) === tier);
  if (exact) return exact;
  const parsed = sizes
    .map((size) => parseImageSize(size))
    .filter((item): item is NonNullable<ReturnType<typeof parseImageSize>> => Boolean(item));
  if (!parsed.length) return sizes[0];
  parsed.sort((a, b) => a.width * a.height - b.width * b.height);
  if (tier === "4K") return parsed[parsed.length - 1].size;
  if (tier === "1K") return parsed[0].size;
  return parsed[Math.floor((parsed.length - 1) / 2)].size;
}

export function pickAutoSizeForDimensions(
  sizes: string[],
  width: number,
  height: number,
  tier: "1K" | "2K" | "4K" = "4K",
): string | undefined {
  if (!sizes.length || width < 1 || height < 1) return;
  const targetRatio = width / height;
  const candidates = sizes
    .map((size) => parseImageSize(size))
    .filter((item): item is NonNullable<ReturnType<typeof parseImageSize>> => Boolean(item))
    .map((item) => ({
      ...item,
      diff: Math.abs(Math.log(item.width / item.height / targetRatio)),
    }));
  if (!candidates.length) return;
  const minDiff = Math.min(...candidates.map((c) => c.diff));
  const bestRatioSizes = candidates
    .filter((c) => c.diff <= minDiff + 1e-6)
    .map((c) => c.size);
  return pickSizeForTier(bestRatioSizes, tier);
}

/**
 * 为透明抠图（shiguang-cutout）选择与目标比例最接近且不窄于目标比例的输出尺寸，
 * 避免宽裙摆、头纱或双人合影在窄竖幅画布边缘被直切截断。
 */
export function pickCutoutSizeForDimensions(
  sizes: string[],
  width: number,
  height: number,
  tier: "1K" | "2K" | "4K" = "4K",
  minRatio = 0,
): string | undefined {
  if (!sizes.length || width < 1 || height < 1) return;
  const targetRatio = Math.max(width / height, minRatio);
  const candidates = sizes
    .map((size) => parseImageSize(size))
    .filter((item): item is NonNullable<ReturnType<typeof parseImageSize>> => Boolean(item))
    .map((item) => ({
      ...item,
      ratio: item.width / item.height,
      diff: Math.abs(Math.log(item.width / item.height / targetRatio)),
    }));
  if (!candidates.length) return;
  const nonNarrowing = candidates.filter((c) => c.ratio >= targetRatio * 0.96);
  const pool = nonNarrowing.length > 0 ? nonNarrowing : candidates;
  const minDiff = Math.min(...pool.map((c) => c.diff));
  const bestRatioSizes = pool
    .filter((c) => c.diff <= minDiff + 1e-6)
    .map((c) => c.size);
  return pickSizeForTier(bestRatioSizes, tier);
}
