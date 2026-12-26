export type AppEdition = "kada" | "shiguang";

export function getAppEdition(): AppEdition {
  return process.env.KADA_APP_EDITION?.trim().toLowerCase() === "shiguang" ? "shiguang" : "kada";
}

export function isShiguangEdition(): boolean {
  return getAppEdition() === "shiguang";
}

export function getSessionCookieName(): string {
  const override = process.env.KADA_SESSION_COOKIE?.trim();
  if (override && /^[a-zA-Z0-9_-]{1,64}$/.test(override)) return override;
  return isShiguangEdition() ? "shiguang_session" : "kada_session";
}
