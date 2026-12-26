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

function modelIdentity(model: ManagedModelOption): string {
  return model.upstreamModelId || model.modelId;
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

function supportsRequestedRatio(model: ManagedModelOption, ratio?: string): boolean {
  if (!ratio || ratio === "auto") return true;
  if (!model.outputSizes?.length) return true;
  return supportsRatio(model, ratio);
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
    const match = pool.find((m) => matchesPriorityId(modelIdentity(m), preferredId));
    if (match) return match;
  }

  if (tier === "4K") {
    const with4k = pool.find(has4kOutputSize);
    if (with4k) return with4k;
  }

  return pool[0];
}

// Cutouts only need a clean transparent PNG, so among healthy candidates take the lowest
// per-image price (non-4K variants first); priority order only breaks price ties.
function pickCheapestAutoModel(
  candidates: ManagedModelOption[],
  tier: ResolutionOption,
  deprioritized: ReadonlySet<string>,
): ManagedModelOption | undefined {
  if (!candidates.length) return undefined;
  const healthy = candidates.filter((m) => !deprioritized.has(m.modelId.trim().toLowerCase()));
  const base = healthy.length > 0 ? healthy : candidates;
  const non4k = base.filter((m) => !is4kModelVariant(m.modelId));
  const pool = non4k.length > 0 ? non4k : base;
  const priced = pool.filter((m) => typeof m.pricePerImageMicroCny === "number");
  if (priced.length === 0) return pickBestAutoModel(pool, tier);
  const lowest = Math.min(...priced.map((m) => m.pricePerImageMicroCny as number));
  return pickBestAutoModel(priced.filter((m) => m.pricePerImageMicroCny === lowest), tier);
}

function pickAutoWithHealth(
  candidates: ManagedModelOption[],
  tier: ResolutionOption,
  deprioritized: ReadonlySet<string>,
): ManagedModelOption | undefined {
  if (!candidates.length) return undefined;
  if (deprioritized.size > 0) {
    const healthy = candidates.filter(
      (m) => !deprioritized.has(m.modelId.trim().toLowerCase()),
    );
    if (healthy.length > 0) {
      return pickBestAutoModel(healthy, tier);
    }
  }
  return pickBestAutoModel(candidates, tier);
}

export function resolveImageModelForSpec(options: {
  requestedModelId?: string;
  resolution?: string;
  ratio?: string;
  mode?: string;
  models: ManagedModelOption[];
  excludeModelIds?: readonly string[];
  deprioritizeModelIds?: readonly string[];
}): ManagedModelOption | undefined {
  const images = options.models.filter((m) => m.kind === "image");
  if (!images.length) return undefined;

  const tier = normalizeResolutionTier(options.resolution);
  const isAuto = isAutoImageModelId(options.requestedModelId);
  const excluded = isAuto
    ? new Set((options.excludeModelIds ?? []).map((id) => id.trim().toLowerCase()).filter(Boolean))
    : new Set<string>();
  const deprioritized = isAuto
    ? new Set([
        ...(options.deprioritizeModelIds ?? []).map((id) => id.trim().toLowerCase()).filter(Boolean),
        ...images.filter((m) => m.coolingDown).map((m) => m.modelId.trim().toLowerCase()),
      ])
    : new Set<string>();
  const availableImages = excluded.size > 0
    ? images.filter((m) => !excluded.has(m.modelId.trim().toLowerCase()))
    : images;
  if (!availableImages.length) return undefined;

  // Transparent RGBA cutouts require OpenAI gpt-image-* native background=transparent support.
  if (options.mode === "shiguang-cutout") {
    const gptImages = availableImages.filter((m) => GPT_IMAGE_MODEL_RE.test(modelIdentity(m)));
    if (gptImages.length > 0) {
      if (!isAuto) {
        const requested = options.requestedModelId!.trim();
        const candidateId = is4kModelVariant(requested) ? strip4kSuffix(requested) : requested;
        const matched = gptImages.find(
          (m) => m.modelId.trim().toLowerCase() === candidateId.toLowerCase(),
        );
        if (matched) return matched;
      }
      return pickCheapestAutoModel(gptImages, tier, deprioritized);
    }
    if (isAuto && excluded.size > 0) {
      return undefined;
    }
  }

  if (!isAuto) {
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
    const exact2to1 = availableImages.filter((m) => supportsRatio(m, "2:1"));
    if (exact2to1.length > 0) {
      return pickAutoWithHealth(exact2to1, tier, deprioritized);
    }
  }

  if (isAuto && options.ratio && options.ratio !== "auto") {
    const ratioCompatible = availableImages.filter((m) => supportsRequestedRatio(m, options.ratio));
    if (ratioCompatible.length > 0) {
      return pickAutoWithHealth(ratioCompatible, tier, deprioritized);
    }
    if (excluded.size > 0) {
      return undefined;
    }
  }

  return pickAutoWithHealth(availableImages, tier, deprioritized);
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

export function formatModelDisplayName(
  modelId: string | undefined,
  models: readonly ManagedModelOption[],
): string {
  const cleaned = (modelId || "").trim();
  if (!cleaned || isAutoImageModelId(cleaned)) return "";
  const lower = cleaned.toLowerCase();
  const matched = models.find((m) => m.modelId.trim().toLowerCase() === lower);
  return matched?.name || cleaned;
}

export function formatModelImagePrice(microCny?: number | null): string {
  if (typeof microCny !== "number" || !Number.isFinite(microCny) || microCny < 0) return "";
  const value = microCny / 1_000_000;
  return `¥${value.toFixed(value === 0 || value >= 0.1 ? 2 : value >= 0.01 ? 3 : 4)}/张`;
}
