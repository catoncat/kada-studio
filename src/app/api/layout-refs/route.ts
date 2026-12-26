import fs from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { isShiguangEdition } from "@/lib/edition";
import { getAccount } from "@/lib/server/accounts";
import { apiError } from "@/lib/server/http";
import { listSharedLayoutTemplates } from "@/lib/server/layout-templates";

const IMAGE_EXT_RE = /\.(?:jpe?g|png|webp)$/i;

/**
 * 返回管理员在后台配置的全店共享特色版模板（持久目录 + SQLite），
 * 同时兼容自托管直接放入 `public/layout-refs/` 的静态图片。
 */
export async function GET() {
  if (isShiguangEdition()) {
    return new Response(JSON.stringify({ error: "Not found" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }
  const account = await getAccount();
  if (!account) return apiError("请先登录", 401);

  const { items: dbItems, totalBytes } = listSharedLayoutTemplates();

  const staticItems: Array<{
    id: string;
    name: string;
    category: string;
    imageUrl: string;
    width: number;
    height: number;
    sizeBytes: number;
  }> = [];

  const dir = path.resolve(process.cwd(), "public", "layout-refs");
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const files = entries
      .filter((entry) => entry.isFile() && IMAGE_EXT_RE.test(entry.name))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b, "zh-CN", { numeric: true }))
      .slice(0, 300);

    for (const filename of files) {
      staticItems.push({
        id: `srv-${filename}`,
        name: filename.replace(IMAGE_EXT_RE, ""),
        category: "门店自建",
        imageUrl: `/layout-refs/${encodeURIComponent(filename)}`,
        width: 0,
        height: 0,
        sizeBytes: 0,
      });
    }
  } catch {
    // public/layout-refs 不存在时忽略
  }

  return NextResponse.json({
    items: [
      ...dbItems.map((item) => ({
        id: item.id,
        name: item.name,
        category: item.category,
        imageUrl: item.imageUrl,
        width: item.width,
        height: item.height,
        sizeBytes: item.sizeBytes,
      })),
      ...staticItems,
    ],
    totalBytes,
  });
}
