import { NextResponse } from "next/server";
import { isShiguangEdition } from "@/lib/edition";
import { getAccount } from "@/lib/server/accounts";
import { apiError } from "@/lib/server/http";
import { readSharedLayoutTemplateFile } from "@/lib/server/layout-templates";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (isShiguangEdition()) {
    return new Response(JSON.stringify({ error: "Not found" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }
  const account = await getAccount();
  if (!account) return apiError("请先登录", 401);

  const { id } = await context.params;
  const file = await readSharedLayoutTemplateFile(id);
  if (!file) return apiError("模板图片不存在", 404);

  return new NextResponse(new Uint8Array(file.buffer), {
    status: 200,
    headers: {
      "Content-Type": file.mime,
      "Content-Length": String(file.buffer.length),
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
