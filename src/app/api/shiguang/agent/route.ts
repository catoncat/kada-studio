import { NextRequest } from "next/server";
import { isShiguangSceneId } from "@/data/shiguang-wall-cards";
import { authorizeInference, inferenceJson } from "@/lib/server/inference-http";
import { runShiguangAgentPick } from "@/lib/server/shiguang-agent";
import { getShiguangWallLibrary } from "@/lib/server/shiguang-walls";
import { SHIGUANG_AGES, type ShiguangClothing, type ShiguangPairRead } from "@/lib/shiguang-auto-plan";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 6_000_000;
const MAX_IMAGES = 6;
const IMAGE_RE = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

const record = (raw: unknown): Record<string, unknown> | null =>
  raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;

function parseRead(raw: unknown): ShiguangPairRead | null {
  const value = record(raw);
  const age = SHIGUANG_AGES.find((item) => item === value?.age);
  if (!value || !age || !isShiguangSceneId(value.scene)) return null;
  return {
    scene: value.scene, age, female: value.female === true, isGroup: value.isGroup === true, hasBaby: value.hasBaby === true,
  };
}

function parseClothing(raw: unknown): ShiguangClothing | null {
  const value = record(raw);
  if (!value || typeof value.lightness !== "number" || typeof value.chroma !== "number") return null;
  return {
    tone: value.tone === "dark" ? "dark" : "light", lightness: value.lightness, chroma: value.chroma,
    hue: typeof value.hue === "number" ? value.hue : null,
  };
}

/** AI 看图选方案。没有结果时返回 null，前端改用搭配表。 */
export async function POST(req: NextRequest) {
  if (!await authorizeInference(req)) return inferenceJson({ error: "请先登录" }, 401);
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return inferenceJson({ result: null });
  const text = await req.text();
  let body: Record<string, unknown> | null = null;
  try { body = text.length <= MAX_BODY_BYTES ? record(JSON.parse(text)) : null; } catch { /* 无效内容按没有结果处理 */ }
  const images = Array.isArray(body?.images) ? body.images.filter((url): url is string => typeof url === "string" && IMAGE_RE.test(url)) : [];
  if (body?.step !== "pick" || images.length < 2 || images.length > MAX_IMAGES) return inferenceJson({ result: null });

  return inferenceJson({
    result: await runShiguangAgentPick(getShiguangWallLibrary(), parseRead(body.read), parseClothing(body.clothing), images),
  });
}
