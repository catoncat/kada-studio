/**
 * Safely decode a URI component while preserving literal `+` characters
 * (unlike `URLSearchParams`, which converts `+` into spaces and breaks base64 tokens).
 */
function safeDecodeToken(raw: string): string {
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return raw.trim();
  }
}

/**
 * Extract an access code from either a raw passcode string OR a pasted full unlock URL
 * such as `https://example.com/#unlock=xxx` or `http://localhost:3000/?token=xxx`.
 */
export function extractAccessCodeFromInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";

  const urlParamMatch = trimmed.match(/(?:[#?&])(?:unlock|token)=([^&#\s]*)/i);
  if (urlParamMatch) {
    return safeDecodeToken(urlParamMatch[1] ?? "");
  }

  const barePrefixMatch = trimmed.match(/^(?:unlock|token)=([^&#\s]+)$/i);
  if (barePrefixMatch) {
    return safeDecodeToken(barePrefixMatch[1] ?? "");
  }

  return trimmed;
}

function stripTokenSegments(rawPart: string): {
  found: boolean;
  code: string;
  remaining: string;
} {
  if (!rawPart) {
    return { found: false, code: "", remaining: "" };
  }

  const segments = rawPart.split("&");
  let found = false;
  let extractedCode = "";
  const kept: string[] = [];

  for (const seg of segments) {
    if (!seg) continue;
    const m = seg.match(/^(?:unlock|token)=(.*)$/i);
    if (m) {
      found = true;
      if (!extractedCode) {
        extractedCode = safeDecodeToken(m[1] ?? "");
      }
    } else {
      kept.push(seg);
    }
  }

  return {
    found,
    code: extractedCode,
    remaining: kept.join("&"),
  };
}

/**
 * Read `#unlock=<code>` / `#token=<code>` or `?unlock=<code>` / `?token=<code>`
 * from `window.location` and scrub the token from the address bar via `history.replaceState`.
 */
export function consumeUnlockCodeFromWindowLocation(): string | null {
  if (typeof window === "undefined") return null;

  const rawHash = window.location.hash.startsWith("#")
    ? window.location.hash.slice(1)
    : window.location.hash;
  const rawSearch = window.location.search.startsWith("?")
    ? window.location.search.slice(1)
    : window.location.search;

  const hashResult = stripTokenSegments(rawHash);
  const searchResult = stripTokenSegments(rawSearch);

  if (!hashResult.found && !searchResult.found) {
    return null;
  }

  const nextSearch = searchResult.remaining ? `?${searchResult.remaining}` : "";
  const nextHash = hashResult.remaining ? `#${hashResult.remaining}` : "";
  const cleanedUrl = `${window.location.pathname}${nextSearch}${nextHash}`;
  window.history.replaceState(null, "", cleanedUrl);

  const code = hashResult.code || searchResult.code;
  return code || null;
}
