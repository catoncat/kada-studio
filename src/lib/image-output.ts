import type { AspectRatioOption } from "@/types/kada";

const STANDARD_GPT_SIZES = ["1024x1024", "1024x1536", "1536x1024"];

// Exact presets within the custom-size constraints documented for GPT Image 2–2.6
// (multiples of 16, max edge 3840, max total pixels 3840x2160 = 8,294,400).
const FLEXIBLE_GPT_SIZES = [
  "1152x1536", "2448x3264",
  "1536x1152", "3264x2448",
  "1024x1536", "2304x3456",
  "1536x1024", "3456x2304",
  "1024x1024", "2880x2880",
  "864x1536", "2160x3840",
  "1536x864", "3840x2160",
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
  if (/^gpt-image-(?:2(?:-\d{4}-\d{2}-\d{2})?|2\.[56]-(?:flare|sunburst)(?:-\d{4}-\d{2}-\d{2})?)$/i.test(modelId)) {
    return FLEXIBLE_GPT_SIZES;
  }
  if (/^gpt-image-1(?:\.5|-mini)?$/i.test(modelId)) return STANDARD_GPT_SIZES;
  return [];
}

export function imageRatio(width: number, height: number): Exclude<AspectRatioOption, "auto"> {
  let divisor = width;
  let remainder = height;
  while (remainder) [divisor, remainder] = [remainder, divisor % remainder];
  return `${width / divisor}:${height / divisor}`;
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
