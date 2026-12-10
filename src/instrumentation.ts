import type { Instrumentation } from "next";

export const onRequestError: Instrumentation.onRequestError = async (
  err,
  request,
  context,
) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const { reportServerErrorAsync } = await import("./lib/server/shipbox-errors");
  const requestIdHeader = request.headers["x-request-id"];
  const requestId = Array.isArray(requestIdHeader)
    ? requestIdHeader[0]
    : requestIdHeader;

  await reportServerErrorAsync({
    route: context.routePath || request.path || "/",
    method: request.method,
    status: 500,
    kind: "unhandled_error",
    error: err,
    messagePrefix: `[${context.routeType}]`,
    requestId,
  });
};
