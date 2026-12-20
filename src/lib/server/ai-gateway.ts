export interface AiGatewayConfig {
  readonly originBaseUrl: string;
  readonly chatCompletionsUrl: string;
  readonly systemOneUrl: string;
  readonly apiKey: string;
}

export function normalizeGatewayOrigin(rawBaseUrl: string): string {
  const clean = rawBaseUrl.trim().replace(/\/+$/, "");
  if (!clean) return "";
  return clean.replace(/\/v1(?:\/systemone)?$/i, "");
}

export function normalizeSystemOneUrl(rawBaseUrl: string): string {
  const origin = normalizeGatewayOrigin(rawBaseUrl);
  return origin ? `${origin}/v1/systemone` : "";
}

/**
 * Shared server-only gateway configuration backed by KADA_JEV_BASE_URL / KADA_JEV_API_KEY.
 * Never expose apiKey to browser responses.
 */
export function getAiGatewayConfig(): AiGatewayConfig | null {
  const originBaseUrl = normalizeGatewayOrigin(process.env.KADA_JEV_BASE_URL ?? "");
  const apiKey = (process.env.KADA_JEV_API_KEY ?? "").trim();
  if (!originBaseUrl || !apiKey) return null;
  return {
    originBaseUrl,
    chatCompletionsUrl: `${originBaseUrl}/v1/chat/completions`,
    systemOneUrl: `${originBaseUrl}/v1/systemone`,
    apiKey,
  };
}
