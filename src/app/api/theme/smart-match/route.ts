import { NextRequest } from "next/server";
import { authorizeInference, inferenceJson } from "@/lib/server/inference-http";
import { runThemeSmartMatchScore } from "@/lib/server/theme-smart-match";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 8_000_000;
const MAX_PHOTO_SHEETS = 3;
const MAX_VARIANT_SHEETS = 6;
const MAX_PHOTOS_PER_BATCH = 24;
const MAX_VARIANTS = 60;
const IMAGE_RE = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

const record = (raw: unknown): Record<string, unknown> | null =>
  raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : null;

function filterImages(raw: unknown, maxCount: number): string[] {
  if (!Array.isArray(raw)) return [];
  const valid: string[] = [];
  for (const item of raw) {
    if (typeof item === "string" && IMAGE_RE.test(item)) {
      valid.push(item);
      if (valid.length > maxCount) return [];
    }
  }
  return valid;
}

export async function POST(req: NextRequest) {
  if (!(await authorizeInference(req))) {
    return inferenceJson({ ok: false, error: "请先登录" }, 401);
  }

  const contentLength = Number(req.headers.get("content-length") ?? 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return inferenceJson({ ok: false, error: "图片体积超出限制，请分批匹配" }, 413);
  }

  let body: Record<string, unknown> | null = null;
  try {
    const text = await req.text();
    if (text.length > MAX_BODY_BYTES) {
      return inferenceJson({ ok: false, error: "图片体积超出限制，请分批匹配" }, 413);
    }
    body = record(JSON.parse(text));
  } catch {
    return inferenceJson({ ok: false, error: "请求参数格式无效" }, 400);
  }

  const themeName =
    typeof body?.themeName === "string" && body.themeName.trim()
      ? body.themeName.trim().slice(0, 60)
      : "当前主题";
  const photoCount = Number(body?.photoCount);
  const variantCount = Number(body?.variantCount);
  const photoImages = filterImages(body?.photoImages, MAX_PHOTO_SHEETS);
  const variantImages = filterImages(body?.variantImages, MAX_VARIANT_SHEETS);

  if (
    !Number.isInteger(photoCount) ||
    photoCount < 1 ||
    photoCount > MAX_PHOTOS_PER_BATCH ||
    !Number.isInteger(variantCount) ||
    variantCount < 2 ||
    variantCount > MAX_VARIANTS ||
    photoImages.length === 0 ||
    variantImages.length === 0
  ) {
    return inferenceJson({ ok: false, error: "匹配参数不完整或超出单次上限" }, 400);
  }

  const outcome = await runThemeSmartMatchScore({
    themeName,
    photoCount,
    variantCount,
    photoImages,
    variantImages,
  });

  if (!outcome.ok) {
    const errorMessage =
      outcome.reason === "ai_gateway_unconfigured"
        ? "多模态识别服务未配置，请联系管理员在管理后台配置"
        : outcome.reason === "timeout"
          ? "智能匹配响应超时，请稍后重试"
          : "智能匹配暂时不可用，请稍后重试";
    return inferenceJson(
      { ok: false, error: errorMessage, reason: outcome.reason },
      200
    );
  }

  return inferenceJson(outcome, 200);
}
