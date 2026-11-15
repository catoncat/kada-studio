export async function postJson(url: string, method: "POST" | "PATCH" | "DELETE", data: Record<string, unknown>) {
  const response = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!response.ok) {
    if (response.status === 401 && url !== "/api/session") window.location.replace("/login");
    const result = await response.json().catch(() => null);
    throw new Error(result?.error || `请求失败（HTTP ${response.status}）`);
  }
}

export const SESSION_CHANGE_KEY = "kada:session-change";

export function announceSessionChange() {
  try {
    localStorage.setItem(SESSION_CHANGE_KEY, String(Date.now()));
  } catch {
    // Sign-in still works when browser storage is unavailable.
  }
}

export async function sessionFetch(url: string, options?: RequestInit) {
  const response = await fetch(url, options);
  if (response.status === 401) window.location.replace("/login");
  return response;
}
