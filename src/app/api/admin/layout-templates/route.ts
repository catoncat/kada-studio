import { NextResponse } from "next/server";
import { isShiguangEdition } from "@/lib/edition";
import { getAccount } from "@/lib/server/accounts";
import { apiError, jsonObject, RequestInputError } from "@/lib/server/http";
import { createRequestId, reportServerError } from "@/lib/server/shipbox-errors";
import {
  LayoutTemplateError,
  MAX_SHARED_LAYOUT_TEMPLATES,
  clearSharedLayoutTemplates,
  deleteSharedLayoutTemplate,
  listSharedLayoutTemplates,
  saveSharedLayoutTemplate,
  updateSharedLayoutTemplate,
} from "@/lib/server/layout-templates";

async function requireAdminAccount() {
  const account = await getAccount();
  if (!account) return { error: apiError("请先登录", 401) };
  if (account.role !== "admin") return { error: apiError("需要管理员权限", 403) };
  return { account };
}

function notFoundInShiguang(): Response {
  return new Response(JSON.stringify({ error: "Not found" }), {
    status: 404,
    headers: { "Content-Type": "application/json" },
  });
}

export async function GET() {
  if (isShiguangEdition()) return notFoundInShiguang();
  const auth = await requireAdminAccount();
  if (auth.error) return auth.error;
  const { items, totalBytes } = listSharedLayoutTemplates();
  return NextResponse.json({
    items,
    totalBytes,
    maxCount: MAX_SHARED_LAYOUT_TEMPLATES,
  });
}

export async function POST(request: Request) {
  if (isShiguangEdition()) return notFoundInShiguang();
  const auth = await requireAdminAccount();
  if (auth.error) return auth.error;

  try {
    const form = await request.formData();
    const category = form.get("category");
    const customName = form.get("name");
    const files = [
      ...form.getAll("files"),
      ...form.getAll("file"),
    ].filter((entry): entry is File => entry instanceof File);

    if (files.length === 0) {
      return apiError("请至少上传 1 张模板图片", 400);
    }
    if (files.length > 20) {
      return apiError("单次请求最多上传 20 张图片，请分批上传", 400);
    }

    const created = [];
    const failed: Array<{ name: string; error: string }> = [];
    for (const file of files) {
      try {
        const buffer = Buffer.from(await file.arrayBuffer());
        const name =
          files.length === 1 && typeof customName === "string" && customName.trim()
            ? customName.trim()
            : file.name;
        const record = await saveSharedLayoutTemplate({
          name,
          category,
          buffer,
          uploadedBy: auth.account.username,
        });
        created.push(record);
      } catch (err) {
        failed.push({
          name: file.name,
          error: err instanceof LayoutTemplateError ? err.message : "上传失败",
        });
      }
    }

    if (created.length === 0) {
      return apiError(failed[0]?.error || "上传模板失败", 400);
    }

    const { totalBytes } = listSharedLayoutTemplates();
    return NextResponse.json(
      { success: true, created, failed, totalBytes },
      { status: 201 }
    );
  } catch (err) {
    if (err instanceof LayoutTemplateError) {
      return apiError(err.message, 400);
    }
    const requestId = createRequestId();
    console.error("[admin/layout-templates] upload failed", requestId);
    reportServerError({ route: "/api/admin/layout-templates", method: "POST", status: 500, error: err, requestId, actorRole: auth.account.role });
    return apiError("上传模板失败，请重试", 500, requestId);
  }
}

export async function PATCH(request: Request) {
  if (isShiguangEdition()) return notFoundInShiguang();
  const auth = await requireAdminAccount();
  if (auth.error) return auth.error;
  try {
    const input = await jsonObject(request);
    if (typeof input.id !== "string") return apiError("缺少模板 ID", 400);
    const updated = updateSharedLayoutTemplate(input.id, {
      name: input.name,
      category: input.category,
    });
    return NextResponse.json({ success: true, item: updated });
  } catch (err) {
    if (err instanceof RequestInputError || err instanceof LayoutTemplateError) {
      return apiError(err.message, 400);
    }
    const requestId = createRequestId();
    console.error("[admin/layout-templates] update failed", requestId);
    reportServerError({ route: "/api/admin/layout-templates", method: "PATCH", status: 500, error: err, requestId, actorRole: auth.account.role });
    return apiError("更新模板失败，请重试", 500, requestId);
  }
}

export async function DELETE(request: Request) {
  if (isShiguangEdition()) return notFoundInShiguang();
  const auth = await requireAdminAccount();
  if (auth.error) return auth.error;
  try {
    const input = await jsonObject(request);
    if (input.all === true) {
      const removed = await clearSharedLayoutTemplates();
      return NextResponse.json({ success: true, removed, totalBytes: 0 });
    }
    if (typeof input.id !== "string") return apiError("缺少模板 ID", 400);
    await deleteSharedLayoutTemplate(input.id);
    const { totalBytes } = listSharedLayoutTemplates();
    return NextResponse.json({ success: true, totalBytes });
  } catch (err) {
    if (err instanceof RequestInputError || err instanceof LayoutTemplateError) {
      return apiError(err.message, 400);
    }
    const requestId = createRequestId();
    console.error("[admin/layout-templates] delete failed", requestId);
    reportServerError({ route: "/api/admin/layout-templates", method: "DELETE", status: 500, error: err, requestId, actorRole: auth.account.role });
    return apiError("删除模板失败，请重试", 500, requestId);
  }
}
