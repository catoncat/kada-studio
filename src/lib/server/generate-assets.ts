import fs from "node:fs/promises";
import path from "node:path";
import { imageSize } from "image-size";
import { readSharedLayoutTemplateFile } from "@/lib/server/layout-templates";
import { UpstreamTimeoutError } from "@/lib/server/generate-upstream";

export class InvalidStaticAssetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidStaticAssetError";
  }
}

function isPrivateOrLoopbackIpv4(ip: string): boolean {
  const parts = ip.split(".");
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = nums;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateOrLoopbackIpv6(host: string): boolean {
  const normalized = host.toLowerCase().split("%")[0];
  if (
    normalized === "::" ||
    normalized === "::1" ||
    normalized === "0:0:0:0:0:0:0:0" ||
    normalized === "0:0:0:0:0:0:0:1"
  ) {
    return true;
  }
  if (normalized.startsWith("::ffff:")) {
    const tail = normalized.slice(7);
    if (tail.includes(".")) return isPrivateOrLoopbackIpv4(tail);
    const hexParts = tail.split(":");
    if (hexParts.length === 2) {
      const hi = parseInt(hexParts[0], 16);
      const lo = parseInt(hexParts[1], 16);
      if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
        const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isPrivateOrLoopbackIpv4(ipv4);
      }
    }
  }
  if (/^f[cd][0-9a-f]{0,2}:/i.test(normalized)) return true;
  if (/^fe[89ab][0-9a-f]?:/i.test(normalized)) return true;
  return false;
}

function assertSafePublicHttpUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new InvalidStaticAssetError("非法的外部图片 URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new InvalidStaticAssetError("仅允许 http/https 协议的外部图片 URL");
  }
  const hostname = parsed.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");
  if (!hostname) {
    throw new InvalidStaticAssetError("外部图片 URL 缺少主机名");
  }
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    throw new InvalidStaticAssetError("禁止访问本地或内网图片地址");
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname)) {
    if (isPrivateOrLoopbackIpv4(hostname)) {
      throw new InvalidStaticAssetError("禁止访问内网或回环 IPv4 图片地址");
    }
  } else if (hostname.includes(":")) {
    if (isPrivateOrLoopbackIpv6(hostname)) {
      throw new InvalidStaticAssetError("禁止访问内网或回环 IPv6 图片地址");
    }
  }
  return parsed;
}

export function createCombinedSignal(
  reqSignal: AbortSignal,
  timeoutMs: number
): { signal: AbortSignal; cleanup: () => void; didTimeout: () => boolean } {
  const timeoutController = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    timeoutController.abort(new UpstreamTimeoutError());
  }, timeoutMs);
  const signal =
    typeof AbortSignal.any === "function"
      ? AbortSignal.any([reqSignal, timeoutController.signal])
      : timeoutController.signal;

  if (typeof AbortSignal.any !== "function") {
    if (reqSignal.aborted) {
      timeoutController.abort(reqSignal.reason);
    } else {
      reqSignal.addEventListener("abort", () => timeoutController.abort(reqSignal.reason), {
        once: true,
      });
    }
  }

  return {
    signal,
    cleanup: () => clearTimeout(timer),
    didTimeout: () => timedOut,
  };
}

function sniffImageMime(buf: Buffer, headerType?: string | null): string {
  if (
    buf.length >= 4 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return "image/png";
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xd8) {
    return "image/jpeg";
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  if (buf.length >= 4 && buf.subarray(0, 3).toString("ascii") === "GIF") {
    return "image/gif";
  }
  const cleanHeader = (headerType || "").split(";")[0].trim().toLowerCase();
  if (cleanHeader.startsWith("image/")) {
    return cleanHeader === "image/jpg" ? "image/jpeg" : cleanHeader;
  }
  return "image/png";
}

function extFromMime(mime: string): string {
  const m = mime.toLowerCase();
  if (m.includes("png")) return "png";
  if (m.includes("webp")) return "webp";
  if (m.includes("gif")) return "gif";
  return "jpg";
}

export async function resolveStaticAssetToDataUrl(urlOrData?: string): Promise<string> {
  if (urlOrData !== undefined && typeof urlOrData !== "string") {
    throw new InvalidStaticAssetError("图片素材格式无效");
  }
  const trimmed = urlOrData?.trim() ?? "";
  if (!trimmed) return "";
  if (trimmed.startsWith("data:image/")) {
    return trimmed;
  }
  const sharedMatch = /^\/api\/layout-refs\/([a-f0-9-]{36})$/i.exec(
    trimmed.split("?")[0]
  );
  if (sharedMatch) {
    const file = await readSharedLayoutTemplateFile(sharedMatch[1]);
    if (!file) throw new InvalidStaticAssetError("共享特色版模板不存在或已被删除");
    return `data:${file.mime};base64,${file.buffer.toString("base64")}`;
  }
  if (
    trimmed.startsWith("/preset-assets/") ||
    trimmed.startsWith("/test-samples/") ||
    trimmed.startsWith("/layout-refs/")
  ) {
    let cleanPath: string;
    try {
      cleanPath = decodeURIComponent(trimmed.split("?")[0]);
    } catch {
      throw new InvalidStaticAssetError("非法的本地静态资源路径");
    }
    const publicDir = path.resolve(process.cwd(), "public");
    const allowedRoots = [
      path.join(publicDir, "preset-assets") + path.sep,
      path.join(publicDir, "test-samples") + path.sep,
      path.join(publicDir, "layout-refs") + path.sep,
    ];
    const absPath = path.resolve(publicDir, "." + cleanPath);
    if (!allowedRoots.some((root) => absPath.startsWith(root))) {
      throw new InvalidStaticAssetError("非法的本地静态资源路径");
    }
    const buf = await fs.readFile(absPath);
    const ext = path.extname(absPath).toLowerCase();
    const mime =
      ext === ".webp"
        ? "image/webp"
        : ext === ".png"
          ? "image/png"
          : ext === ".gif"
            ? "image/gif"
            : "image/jpeg";
    return `data:${mime};base64,${buf.toString("base64")}`;
  }

  throw new InvalidStaticAssetError("请使用有效的图片素材");
}

async function fetchSafeExternalImage(
  rawUrl: string,
  reqSignal: AbortSignal,
  timeoutMs: number,
  errorPrefix: string
): Promise<{ buf: Buffer; mime: string }> {
  const safeUrl = assertSafePublicHttpUrl(rawUrl);
  const { signal, cleanup } = createCombinedSignal(reqSignal, timeoutMs);
  try {
    const res = await fetch(safeUrl.toString(), { signal, redirect: "error" });
    if (!res.ok) {
      throw new Error(`${errorPrefix} (HTTP ${res.status})`);
    }
    const headerType = res.headers.get("content-type");
    const cleanHeader = (headerType || "").split(";")[0].trim().toLowerCase();
    if (!cleanHeader.startsWith("image/")) {
      throw new InvalidStaticAssetError("外部图片 URL 响应 Content-Type 非 image/*");
    }
    const ab = await res.arrayBuffer();
    const buf = Buffer.from(ab);
    const mime = sniffImageMime(buf, headerType);
    return { buf, mime };
  } finally {
    cleanup();
  }
}

export function imageInputToBlob(src: string): { blob: Blob; ext: string } {
  const dataMatch = src.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,([\s\S]+)$/i);
  if (dataMatch) {
    const rawMime = dataMatch[1].toLowerCase();
    const mime = rawMime === "image/jpg" ? "image/jpeg" : rawMime;
    const buf = Buffer.from(dataMatch[2].replace(/[\r\n\s]+/g, ""), "base64");
    return {
      blob: new Blob([new Uint8Array(buf)], { type: mime }),
      ext: extFromMime(mime),
    };
  }

  throw new InvalidStaticAssetError("不支持的输入图像格式");
}

export async function inlineRemoteImageAsDataUrl(
  urlOrData: string,
  reqSignal: AbortSignal
): Promise<string> {
  const trimmed = (urlOrData || "").trim();
  if (!trimmed) return trimmed;
  const dataMatch = /^data:(image\/[a-zA-Z0-9+.-]+);base64,([\s\S]+)$/i.exec(trimmed);
  if (dataMatch) {
    const cleanB64 = dataMatch[2].replace(/[\r\n\s]+/g, "");
    const headBuf = Buffer.from(cleanB64.slice(0, 32), "base64");
    const actualMime = sniffImageMime(headBuf, dataMatch[1]);
    return `data:${actualMime};base64,${cleanB64}`;
  }
  if (trimmed.startsWith("data:image/")) {
    return trimmed;
  }
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    const { buf, mime } = await fetchSafeExternalImage(
      trimmed,
      reqSignal,
      45_000,
      "下载上游生成结果图失败"
    );
    return `data:${mime};base64,${buf.toString("base64")}`;
  }
  return trimmed;
}

export function readDataUrlDimensions(dataUrl?: string) {
  if (!dataUrl) return;
  const data = /^data:image\/[a-zA-Z0-9+.-]+;base64,([\s\S]+)$/.exec(dataUrl)?.[1];
  if (!data) return;
  try {
    const dimensions = imageSize(Buffer.from(data, "base64"));
    if (dimensions.width && dimensions.height) {
      const rotated =
        typeof dimensions.orientation === "number" &&
        dimensions.orientation >= 5 &&
        dimensions.orientation <= 8;
      return rotated
        ? { width: dimensions.height, height: dimensions.width }
        : { width: dimensions.width, height: dimensions.height };
    }
  } catch {
    return;
  }
}
