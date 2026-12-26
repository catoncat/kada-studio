import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { ModelInputError } from "./model-input";

const BLOCKED_HOST_RE = /^(?:localhost|.*\.localhost|.*\.local|.*\.internal|.*\.lan|.*\.home\.arpa)$/i;

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // link-local & cloud metadata 169.254.169.254
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 192 && b === 0 && (parts[2] === 0 || parts[2] === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmark
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateIpv6(raw: string): boolean {
  const ip = raw.toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  if (!ip || ip === "::" || ip === "::1") return true;
  const v4Mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (v4Mapped) return isPrivateIpv4(v4Mapped[1]);
  const firstHex = parseInt(ip.split(":")[0] || "0", 16);
  if ((firstHex & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
  if ((firstHex & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((firstHex & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (ip.startsWith("64:ff9b:")) return true; // NAT64
  return false;
}

export function isNonPublicIp(address: string): boolean {
  const clean = address.replace(/^\[|\]$/g, "");
  const version = isIP(clean);
  if (version === 4) return isPrivateIpv4(clean);
  if (version === 6) return isPrivateIpv6(clean);
  return true;
}

/**
 * 同步基础校验：个人网关必须为公网 HTTPS 地址，禁止 localhost / 内网字面量 IP。
 */
export function assertPublicHttpsUrlSyntax(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ModelInputError("网关地址格式无效");
  }
  if (parsed.protocol !== "https:") {
    throw new ModelInputError("个人网关仅支持 HTTPS 公网地址");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new ModelInputError("网关地址不能包含账号密码、查询参数或片段");
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host || BLOCKED_HOST_RE.test(host)) {
    throw new ModelInputError("个人网关不允许指向本机或内网地址");
  }
  if (isIP(host) && isNonPublicIp(host)) {
    throw new ModelInputError("个人网关不允许指向内网或保留 IP 地址");
  }
  return parsed;
}

/**
 * 异步完整校验：在服务端发起出站请求前做 DNS 解析，拦截解析到内网/回环/云元数据 IP 的域名（防 SSRF）。
 */
export async function assertSafePublicGatewayUrl(rawUrl: string): Promise<void> {
  const parsed = assertPublicHttpsUrlSyntax(rawUrl);
  const host = parsed.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) return;
  let records: Array<{ address: string }>;
  try {
    records = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new ModelInputError("无法解析该网关域名，请检查地址是否正确");
  }
  if (!records.length || records.some((r) => isNonPublicIp(r.address))) {
    throw new ModelInputError("该网关域名解析到了内网或保留地址，已拦截");
  }
}
