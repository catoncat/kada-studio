import { NextRequest } from "next/server";
import { authorizeInference, inferenceJson } from "@/lib/server/inference-http";
import {
  runShiguangJevCutoutQc,
  runShiguangJevGazeQc,
  runShiguangJevPairRead,
  runShiguangJevPhotoPrefill,
} from "@/lib/server/shiguang-jev";
import type { ShiguangJevRequestPayload } from "@/types/shiguang-jev";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 4_000_000;

type JevScene = ShiguangJevRequestPayload["scene"];

function parseScene(raw: unknown): JevScene {
  if (raw === "cutout-qc" || raw === "gaze-qc" || raw === "photo-prefill" || raw === "pair-read") return raw;
  return "photo-prefill";
}

export async function POST(req: NextRequest) {
  const account = await authorizeInference(req);
  if (!account) {
    return inferenceJson({ error: "请先登录" }, 401);
  }

  let body: Record<string, unknown> | null = null;
  try {
    const contentLength = Number(req.headers.get("content-length") ?? 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
      return inferenceJson({ scene: "photo-prefill", available: false }, 200);
    }
    const rawText = await req.text();
    if (new TextEncoder().encode(rawText).length > MAX_BODY_BYTES) {
      return inferenceJson({ scene: "photo-prefill", available: false }, 200);
    }
    const parsed: unknown = JSON.parse(rawText);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      body = parsed as Record<string, unknown>;
    }
  } catch {
    return inferenceJson({ scene: "photo-prefill", available: false }, 200);
  }

  const scene = parseScene(body?.scene);
  if (!body || body.scene !== scene) {
    return inferenceJson({ scene, available: false }, 200);
  }

  try {
    if (scene === "photo-prefill") {
      if (typeof body.mainPhotoDataUrl !== "string" || !body.mainPhotoDataUrl) {
        return inferenceJson({ scene, available: false }, 200);
      }
      const res = await runShiguangJevPhotoPrefill(body.mainPhotoDataUrl);
      return inferenceJson(res, 200);
    }

    if (scene === "pair-read") {
      const photos: readonly unknown[] = Array.isArray(body.photoDataUrls) ? body.photoDataUrls : [];
      return inferenceJson(await runShiguangJevPairRead(photos), 200);
    }

    if (scene === "cutout-qc") {
      if (typeof body.diagnosticBoardDataUrl !== "string" || !body.diagnosticBoardDataUrl) {
        return inferenceJson({ scene, available: false }, 200);
      }
      const sourcePhotoDataUrl =
        typeof body.sourcePhotoDataUrl === "string" && body.sourcePhotoDataUrl
          ? body.sourcePhotoDataUrl
          : undefined;
      const res = await runShiguangJevCutoutQc(body.diagnosticBoardDataUrl, sourcePhotoDataUrl);
      return inferenceJson(res, 200);
    }

    if (
      typeof body.pairCropDataUrl !== "string" ||
      !body.pairCropDataUrl ||
      typeof body.headCropDataUrl !== "string" ||
      !body.headCropDataUrl
    ) {
      return inferenceJson({ scene, available: false }, 200);
    }
    const res = await runShiguangJevGazeQc(body.pairCropDataUrl, body.headCropDataUrl);
    return inferenceJson(res, 200);
  } catch {
    return inferenceJson({ scene, available: false }, 200);
  }
}
