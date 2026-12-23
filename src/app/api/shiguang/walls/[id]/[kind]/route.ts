import { getAccount } from "@/lib/server/accounts";
import { apiError } from "@/lib/server/http";
import { readShiguangWallImage } from "@/lib/server/shiguang-walls";

export const runtime = "nodejs";

export async function GET(_req: Request, context: { params: Promise<{ id: string; kind: string }> }) {
  if (!await getAccount()) return apiError("请先登录", 401);
  const { id, kind } = await context.params;
  const file = await readShiguangWallImage(id, kind);
  if (!file) return apiError("墙图不存在", 404);
  return new Response(new Uint8Array(file.buffer), {
    headers: {
      "Content-Type": file.mime,
      "Content-Length": String(file.buffer.length),
      // 换图后地址里的 v 会变，可以长期缓存
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
