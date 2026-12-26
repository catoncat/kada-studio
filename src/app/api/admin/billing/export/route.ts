import { getAccount } from "@/lib/server/accounts";
import { exportBillingCsv } from "@/lib/server/billing";
import { apiError } from "@/lib/server/http";
import { createRequestId, reportServerError } from "@/lib/server/shipbox-errors";
import type { BillingOwner, ServiceCategory } from "@/types/billing";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

function adminError(message: string, status: number, requestId?: string) {
  const response = apiError(message, status, requestId);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

function parseUtc8Day(value: string | null): string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  const parsed = new Date(`${value}T00:00:00+08:00`);
  return Number.isFinite(+parsed) && new Date(+parsed + 28_800_000).toISOString().slice(0, 10) === value ? value : "";
}

function todayStampUtc8(): string {
  return new Date(Date.now() + 28_800_000).toISOString().slice(0, 10).replaceAll("-", "");
}

function parseBillingOwner(value: string | null): BillingOwner | "" {
  return value === "provider" || value === "customer" ? value : "";
}

function parseServiceCategory(value: string | null): ServiceCategory | "" {
  return value === "image" || value === "jev" || value === "multimodal" || value === "agent" ? value : "";
}

export async function GET(request: Request) {
  const account = await getAccount();
  if (!account) return adminError("请先登录", 401);
  if (account.role !== "admin") return adminError("需要管理员权限", 403);
  try {
    const { searchParams } = new URL(request.url);
    const start = parseUtc8Day(searchParams.get("start"));
    const end = parseUtc8Day(searchParams.get("end"));
    if (start && end && start > end) {
      return adminError("结束日期不能早于开始日期", 400);
    }
    const userId = (searchParams.get("user") ?? "").trim();
    const csv = exportBillingCsv({
      from: start ? Date.parse(`${start}T00:00:00+08:00`) : 0,
      until: end ? Date.parse(`${end}T00:00:00+08:00`) + 86_400_000 : Number.MAX_SAFE_INTEGER,
      userId: userId || undefined,
      billingOwner: parseBillingOwner(searchParams.get("billingOwner")),
      serviceCategory: parseServiceCategory(searchParams.get("serviceCategory")),
    });
    const stamp = todayStampUtc8();
    return new Response(csv, {
      status: 200,
      headers: {
        ...NO_STORE_HEADERS,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="shiguang-billing-${stamp}.csv"`,
      },
    });
  } catch (error) {
    const requestId = createRequestId();
    console.error("[admin/billing/export] failed", requestId);
    reportServerError({ route: "/api/admin/billing/export", method: "GET", status: 500, error, requestId, actorRole: account.role });
    return adminError("导出账单失败，请重试", 500, requestId);
  }
}
