export class RequestInputError extends Error {}

export async function jsonObject(request: Request): Promise<Record<string, unknown>> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new RequestInputError("请求必须使用 JSON");
  }
  const value: unknown = await request.json().catch(() => null);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new RequestInputError("请求格式无效");
  return value as Record<string, unknown>;
}

export function apiError(
  error: string,
  status: number,
  requestId?: string,
  extra?: Record<string, unknown>,
) {
  return Response.json(
    { success: false, error, ...(requestId ? { requestId } : {}), ...extra },
    {
      status,
      ...(requestId ? { headers: { "X-Request-Id": requestId } } : {}),
    },
  );
}
