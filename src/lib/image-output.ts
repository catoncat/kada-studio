import type { AspectRatioOption } from "@/types/kada";

const STANDARD_GPT_SIZES = ["1024x1024", "1024x1536", "1536x1024"];

// Exact presets within the custom-size constraints documented for GPT Image 2–2.6.
const FLEXIBLE_GPT_SIZES = [
  "1152x1536", "1536x1152", "1024x1536", "1536x1024",
  "1024x1024", "864x1536", "1536x864",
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
