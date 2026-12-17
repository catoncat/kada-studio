import { NextRequest } from "next/server";
import { authorizeInference, inferenceInput, inferenceJson as json, inferenceError } from "@/lib/server/inference-http";
import { saveInferenceReports } from "@/lib/server/inference-records";
import { RequestInputError } from "@/lib/server/http";
export const dynamic = "force-dynamic";
export async function POST(req: NextRequest) {
  try {
    const account = await authorizeInference(req);
    if (!account) return json({ error: "请先登录" }, 401);
    const input = await inferenceInput(req);
    if (input.accountId !== account.id) return json({ error: "记录属于其他账号" }, 403);
    if (!Array.isArray(input.reports)) throw new RequestInputError("记录格式无效");
    return json({ accepted: saveInferenceReports(account, input.reports) });
  } catch (error) { return inferenceError(error, "/api/inference/reports"); }
}
