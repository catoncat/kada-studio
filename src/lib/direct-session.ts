import { sessionFetch } from "@/lib/authenticated-fetch";

export interface DirectModel {
  modelId: string;
  baseUrl: string;
  apiKey: string;
  outputSizes?: string[];
}

export interface DirectSession {
  id: number;
  model: DirectModel;
  meter: {
    response: (response: Response, data?: unknown) => void;
    complete: (images: number) => void;
  };
  finish: () => Promise<void>;
}

export async function openDirectSession(kind: "image" | "agent", modelId = "", signal?: AbortSignal): Promise<DirectSession | null> {
  // Credentials only live in this request's closure. Never persist them or include them in telemetry.
  const response = await sessionFetch("/api/inference", {
    method: "POST", signal, cache: "no-store",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, modelId }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "无法连接模型");
  if (!data.model) return null;
  const report: Record<string, unknown> = { id: data.id, success: false };
  return {
    id: data.id, model: data.model,
    meter: {
      response(upstream, payload) {
        report.upstreamStatus = upstream.status;
        const result = payload as { id?: unknown; usage?: Record<string, unknown> } | null;
        report.requestId = upstream.headers.get("x-request-id") || (typeof result?.id === "string" ? result.id : "");
        const usage = result?.usage;
        report.inputTokens = usage?.prompt_tokens ?? usage?.input_tokens;
        report.outputTokens = usage?.completion_tokens ?? usage?.output_tokens;
        report.totalTokens = usage?.total_tokens;
      },
      complete(images) { report.success = true; report.images = images; },
    },
    async finish() {
      // This is client-reported activity, not a billing or quota enforcement source.
      try {
        await sessionFetch("/api/inference", {
          method: "PATCH", keepalive: true, signal: AbortSignal.timeout(5_000),
          headers: { "Content-Type": "application/json" }, body: JSON.stringify(report),
        });
      } catch { /* A lost report must not discard an already downloaded image. */ }
    },
  };
}
