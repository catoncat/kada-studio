import { NextRequest } from "next/server";
import { isShiguangSceneId } from "@/data/shiguang-wall-cards";
import { apiError, jsonObject, RequestInputError } from "@/lib/server/http";
import { authorizeInference, inferenceJson } from "@/lib/server/inference-http";
import { createRequestId, reportServerError } from "@/lib/server/shipbox-errors";
import {
  editShiguangWall,
  getShiguangWallLibrary,
  saveShiguangWallImage,
  setShiguangSceneFirstPick,
  ShiguangWallError,
} from "@/lib/server/shiguang-walls";

export const runtime = "nodejs";

function failure(error: unknown, method: string) {
  if (error instanceof ShiguangWallError || error instanceof RequestInputError) return apiError(error.message, 400);
  const requestId = createRequestId();
  reportServerError({ route: "/api/shiguang/walls", method, status: 500, error, requestId });
  return apiError("墙模板保存失败，请重试", 500, requestId);
}

/** 墙模板全员共用，任何登录账号都可以查看和维护。 */
export async function GET(req: NextRequest) {
  if (!await authorizeInference(req)) return apiError("请先登录", 401);
  return inferenceJson(getShiguangWallLibrary());
}

export async function POST(req: NextRequest) {
  const account = await authorizeInference(req);
  if (!account) return apiError("请先登录", 401);
  try {
    const form = await req.formData().catch(() => { throw new RequestInputError("上传内容无效"); });
    const wall = form.get("wall");
    const thumb = form.get("thumb");
    const id = form.get("id");
    if (!(wall instanceof File) || !(thumb instanceof File)) throw new RequestInputError("请选择一张空墙图");
    const saved = await saveShiguangWallImage({
      id: typeof id === "string" && id ? id : undefined,
      name: wall.name,
      wall: Buffer.from(await wall.arrayBuffer()),
      thumb: Buffer.from(await thumb.arrayBuffer()),
      measurement: form.get("measurement"),
      username: account.username,
    });
    return inferenceJson({ ...saved, library: getShiguangWallLibrary() });
  } catch (error) {
    return failure(error, "POST");
  }
}

export async function PATCH(req: NextRequest) {
  const account = await authorizeInference(req);
  if (!account) return apiError("请先登录", 401);
  try {
    const input = await jsonObject(req);
    if (typeof input.id !== "string") throw new RequestInputError("缺少墙编号");
    if (input.firstPickFor !== undefined) {
      if (!isShiguangSceneId(input.firstPickFor)) throw new RequestInputError("照片类型无效");
      setShiguangSceneFirstPick(input.firstPickFor, input.id, account.username);
    } else {
      editShiguangWall(input.id, input, account.username);
    }
    return inferenceJson({ library: getShiguangWallLibrary() });
  } catch (error) {
    return failure(error, "PATCH");
  }
}
