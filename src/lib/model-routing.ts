import { imageRatio, parseImageSize, resolutionTierForSize } from "@/lib/image-output";
import type { ManagedModelOption, ResolutionOption } from "@/types/kada";

export const AUTO_IMAGE_MODEL_ID = "auto";

// Verified against https://api.centos.hk/v1 on 2026-12-20:
// - gemini-nano-banana-3 via native /v1beta/models/gemini-nano-banana-3:generateContent
//   returns true 4K 3504x4672 (~16.4MP), 2K 1752x2336, 1K 864x1152 (supports WebP refs).
// - Base gpt-image-2.6-sunburst & gpt-image-2.6-flare return exact 2448x3264 PNG (~8MP)
//   and are used for transparent cutouts (shiguang-cutout) and exact 2:1 album spreads.
// - *-4k variants reject quality/input_fidelity with HTTP 400 and fall back to 1024x1024.
const AUTO_4K_PRIORITY = [
  "gemini-nano-banana-3",
  "gpt-image-2.6-sunburst",
  "gpt-image-2.6-flare",
  "gpt-image-2.5-sunburst",
  "gpt-image-2.5-flare",
  "gpt-image-2",
] as const;

const AUTO_FAST_PRIORITY = [
  "gpt-image-2.6-flare",
  "gemini-nano-banana-3",
  "gpt-image-2.6-sunburst",
  "gpt-image-2.5-flare",
  "gpt-image-2.5-sunburst",
  "gpt-image-2",
] as const;

const GPT_IMAGE_MODEL_RE = /(?:^|\/)gpt-image-/i;

const BROKEN_4K_SUFFIX_RE = /(?:^|\/)gpt-image-.*-4k(?:-\d{4}-\d{2}-\d{2})?$/i;
const STRIP_4K_SUFFIX_RE = /-4k(?=(?:-\d{4}-\d{2}-\d{2})?$)/i;

export function isAutoImageModelId(modelId?: string): boolean {
  const cleaned = (modelId || "").trim().toLowerCase();
  return !cleaned || cleaned === AUTO_IMAGE_MODEL_ID;
}

export function is4kModelVariant(modelId?: string): boolean {
  return BROKEN_4K_SUFFIX_RE.test((modelId || "").trim());
}

export function strip4kSuffix(modelId: string): string {
  return modelId.trim().replace(STRIP_4K_SUFFIX_RE, "");
}

function normalizeResolutionTier(resolution?: string): ResolutionOption {
  const raw = (resolution || "").trim().toUpperCase();
  if (raw === "1K" || raw === "2K" || raw === "4K") return raw;
  return "4K";
}

function matchesPriorityId(modelId: string, candidateId: string): boolean {
  const normalized = modelId.trim().toLowerCase();
  const target = candidateId.toLowerCase();
  return normalized === target || normalized.endsWith(`/${target}`);
}

function supportsRatio(model: ManagedModelOption, ratio: string): boolean {
  const sizes = model.outputSizes ?? [];
  return sizes.some((size) => {
    const dims = parseImageSize(size);
    return dims ? imageRatio(dims.width, dims.height) === ratio : false;
  });
}

function has4kOutputSize(model: ManagedModelOption): boolean {
  const sizes = model.outputSizes ?? [];
  return sizes.some((size) => resolutionTierForSize(size) === "4K");
}

function pickBestAutoModel(
  candidates: ManagedModelOption[],
  tier: ResolutionOption,
): ManagedModelOption | undefined {
  if (!candidates.length) return undefined;
  const non4k = candidates.filter((m) => !is4kModelVariant(m.modelId));
  const pool = non4k.length > 0 ? non4k : candidates;
  const priority = tier === "4K" ? AUTO_4K_PRIORITY : AUTO_FAST_PRIORITY;

  for (const preferredId of priority) {
    const match = pool.find((m) => matchesPriorityId(m.modelId, preferredId));
    if (match) return match;
  }

  if (tier === "4K") {
    const with4k = pool.find(has4kOutputSize);
    if (with4k) return with4k;
  }

  return pool[0];
}

export function resolveImageModelForSpec(options: {
  requestedModelId?: string;
  resolution?: string;
  ratio?: string;
  mode?: string;
  models: ManagedModelOption[];
}): ManagedModelOption | undefined {
  const images = options.models.filter((m) => m.kind === "image");
  if (!images.length) return undefined;

  const tier = normalizeResolutionTier(options.resolution);

  // Transparent RGBA cutouts require OpenAI gpt-image-* native background=transparent support.
  if (options.mode === "shiguang-cutout") {
    const gptImages = images.filter((m) => GPT_IMAGE_MODEL_RE.test(m.modelId));
    if (gptImages.length > 0) {
      if (!isAutoImageModelId(options.requestedModelId)) {
        const requested = options.requestedModelId!.trim();
        const candidateId = is4kModelVariant(requested) ? strip4kSuffix(requested) : requested;
        const matched = gptImages.find(
          (m) => m.modelId.trim().toLowerCase() === candidateId.toLowerCase(),
        );
        if (matched) return matched;
      }
      return pickBestAutoModel(gptImages, tier);
    }
  }

  if (!isAutoImageModelId(options.requestedModelId)) {
    const requested = options.requestedModelId!.trim();
    if (is4kModelVariant(requested)) {
      const baseId = strip4kSuffix(requested).toLowerCase();
      const baseMatch = images.find((m) => m.modelId.trim().toLowerCase() === baseId);
      if (baseMatch) return baseMatch;
    }
    const exact = images.find((m) => m.modelId === requested);
    if (exact) return exact;
  }

  if (options.ratio === "2:1") {
    const exact2to1 = images.filter((m) => supportsRatio(m, "2:1"));
    if (exact2to1.length > 0) {
      return pickBestAutoModel(exact2to1, tier);
    }
  }

  return pickBestAutoModel(images, tier);
}

export function listSelectableImageModels(models: ManagedModelOption[]): ManagedModelOption[] {
  const images = models.filter((m) => m.kind === "image");
  const baseIds = new Set(
    images
      .filter((m) => !is4kModelVariant(m.modelId))
      .map((m) => m.modelId.trim().toLowerCase()),
  );
  return images.filter((m) => {
    if (!is4kModelVariant(m.modelId)) return true;
    return !baseIds.has(strip4kSuffix(m.modelId).toLowerCase());
  });
}

export function normalizeSelectableModelId(
  modelId: string | undefined,
  models: ManagedModelOption[],
): string {
  if (isAutoImageModelId(modelId)) return AUTO_IMAGE_MODEL_ID;
  const cleaned = modelId!.trim();
  const selectable = listSelectableImageModels(models);
  if (is4kModelVariant(cleaned)) {
    const baseId = strip4kSuffix(cleaned).toLowerCase();
    const baseMatch = selectable.find((m) => m.modelId.trim().toLowerCase() === baseId);
    if (baseMatch) return baseMatch.modelId;
  }
  if (selectable.some((m) => m.modelId === cleaned)) {
    return cleaned;
  }
  return AUTO_IMAGE_MODEL_ID;
}
