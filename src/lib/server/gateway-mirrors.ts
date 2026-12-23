// Some OpenAI-compatible gateways expose the same account/models on a second
// mainland-friendly edge host. Keep mirrors explicit so arbitrary base URLs
// are never redirected to another domain.
const GATEWAY_HOST_MIRRORS: Record<string, string[]> = {
  "ai.centos.hk": ["api.centos.hk"],
  "api.centos.hk": ["ai.centos.hk"],
};

export function gatewayFallbackBaseUrls(baseUrl: string): string[] {
  try {
    const url = new URL(baseUrl);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return [];
    const primary = url.href.replace(/\/+$/, "");
    return (GATEWAY_HOST_MIRRORS[url.hostname.toLowerCase()] ?? [])
      .map((host) => {
        const mirror = new URL(url.href);
        mirror.hostname = host;
        return mirror.href.replace(/\/+$/, "");
      })
      .filter((candidate) => candidate !== primary);
  } catch {
    return [];
  }
}
