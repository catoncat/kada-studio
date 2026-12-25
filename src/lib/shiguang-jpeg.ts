import JSZip from "jszip";
import { generateVerifiedZipBlob } from "@/lib/export-save";
import { releaseCanvas } from "@/lib/image-memory";

// CC0 compact sRGB ICC profile (identical to V4.2 print specification)
const SRGB_ICC_BASE64 =
  "AAAB4GxjbXMEIAAAbW50clJHQiBYWVogB+IAAwAUAAkADgAdYWNzcE1TRlQAAAAAc2F3c2N0cmwAAAAAAAAAAAAAAAAAAPbWAAEAAAAA0y1oYW5keem/Vlo+AbaDI4VVRvdPqgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAKZGVzYwAAAPwAAAAkY3BydAAAASAAAAAid3RwdAAAAUQAAAAUY2hhZAAAAVgAAAAsclhZWgAAAYQAAAAUZ1hZWgAAAZgAAAAUYlhZWgAAAawAAAAUclRSQwAAAcAAAAAgZ1RSQwAAAcAAAAAgYlRSQwAAAcAAAAAgbWx1YwAAAAAAAAABAAAADGVuVVMAAAAIAAAAHABzAFIARwBCbWx1YwAAAAAAAAABAAAADGVuVVMAAAAGAAAAHABDAEMAMAAAWFlaIAAAAAAAAPbWAAEAAAAA0y1zZjMyAAAAAAABDD8AAAXd///zJgAAB5AAAP2S///7of///aIAAAPcAADAcVhZWiAAAAAAAABvoAAAOPIAAAOPWFlaIAAAAAAAAGKWAAC3iQAAGNpYWVogAAAAAAAAJKAAAA+FAAC2xHBhcmEAAAAAAAMAAAACZmkAAPKnAAANWQAAE9AAAApb";

function decodeBase64Bytes(b64: string): Uint8Array {
  if (typeof atob === "function") {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }
  return new Uint8Array(Buffer.from(b64, "base64"));
}

const REFERENCE_ICC_PROFILE = decodeBase64Bytes(SRGB_ICC_BASE64);

function buildIccSegment(): Uint8Array {
  const label = new TextEncoder().encode("ICC_PROFILE");
  const seg = new Uint8Array(18 + REFERENCE_ICC_PROFILE.length);
  const lengthField = 16 + REFERENCE_ICC_PROFILE.length;
  seg[0] = 0xff;
  seg[1] = 0xe2;
  seg[2] = (lengthField >> 8) & 0xff;
  seg[3] = lengthField & 0xff;
  seg.set(label, 4);
  seg[15] = 0;
  seg[16] = 1;
  seg[17] = 1;
  seg.set(REFERENCE_ICC_PROFILE, 18);
  return seg;
}

// APP0 JFIF 1.02, units=2 (dots per cm), Xdensity=120, Ydensity=120 (304.8 PPI)
const JFIF_120_DPCM_SEGMENT = Uint8Array.of(
  0xff, 0xe0, 0x00, 0x10,
  0x4a, 0x46, 0x49, 0x46, 0x00,
  0x01, 0x02, 0x02,
  0x00, 120, 0x00, 120,
  0x00, 0x00,
);

// APP1 Exif 304.8 PPI (1524 / 5 inch) for EXIF-only print RIP viewers
const EXIF_304_8_PPI_SEGMENT = Uint8Array.of(
  255, 225, 0, 74, 69, 120, 105, 102, 0, 0,
  73, 73, 42, 0, 8, 0, 0, 0, 3, 0,
  26, 1, 5, 0, 1, 0, 0, 0, 50, 0, 0, 0,
  27, 1, 5, 0, 1, 0, 0, 0, 58, 0, 0, 0,
  40, 1, 3, 0, 1, 0, 0, 0, 2, 0, 0, 0,
  0, 0, 0, 0, 244, 5, 0, 0, 5, 0, 0, 0, 244, 5, 0, 0, 5, 0, 0, 0,
);

const ICC_SRGB_SEGMENT = buildIccSegment();

function matchesAscii(bytes: Uint8Array, offset: number, ascii: string): boolean {
  if (offset + ascii.length > bytes.length) return false;
  for (let i = 0; i < ascii.length; i += 1) {
    if (bytes[offset + i] !== ascii.charCodeAt(i)) return false;
  }
  return true;
}

/**
 * 将 Canvas 编码为内嵌标准 CC0 sRGB ICC 配置、JFIF 120 像素/厘米（304.8 PPI）的高清印刷级 JPG，
 * 原封保留底层 JPEG 扫描流，不发生二次有损重编码。
 */
export async function encodeShiguangPrintJpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  if (!canvas.width || !canvas.height) {
    throw new Error("画布为空，请先放入原片后再导出。");
  }

  let sourceCanvas = canvas;
  let tempCanvas: HTMLCanvasElement | null = null;
  const ctx = canvas.getContext("2d");
  const space = ctx?.getContextAttributes?.().colorSpace;
  if (!ctx || (space && space !== "srgb")) {
    tempCanvas = document.createElement("canvas");
    tempCanvas.width = canvas.width;
    tempCanvas.height = canvas.height;
    const srgbCtx = tempCanvas.getContext("2d", { colorSpace: "srgb" });
    if (!srgbCtx) {
      releaseCanvas(tempCanvas);
      throw new Error("无法创建 sRGB 印刷色彩画布。");
    }
    srgbCtx.drawImage(canvas, 0, 0);
    sourceCanvas = tempCanvas;
  }

  let rawBlob: Blob | null = null;
  try {
    rawBlob = await new Promise<Blob | null>((resolve) => {
      sourceCanvas.toBlob((b) => resolve(b), "image/jpeg", 0.97);
    });
  } finally {
    if (tempCanvas) releaseCanvas(tempCanvas);
  }

  if (!rawBlob || rawBlob.type !== "image/jpeg") {
    throw new Error("浏览器无法编码该高分辨率 JPG，请使用桌面版 Chrome 或 Edge。");
  }

  const bytes = new Uint8Array(await rawBlob.arrayBuffer());
  if (bytes.length < 8 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw new Error("导出的 JPG SOI 头无效。");
  }

  const parts: BlobPart[] = [
    rawBlob.slice(0, 2),
    JFIF_120_DPCM_SEGMENT.slice(),
    EXIF_304_8_PPI_SEGMENT.slice(),
    ICC_SRGB_SEGMENT.slice(),
  ];

  let keep = 2;
  for (let p = 2; p + 3 < bytes.length && bytes[p] === 0xff; ) {
    const marker = bytes[p + 1];
    if (marker === 0xda) {
      parts.push(rawBlob.slice(keep));
      return new Blob(parts, { type: "image/jpeg" });
    }
    if (marker === 0xff) {
      p += 1;
      continue;
    }
    const segSize = bytes[p + 2] * 256 + bytes[p + 3];
    const segEnd = p + 2 + segSize;
    if (segSize < 2 || segEnd > bytes.length) break;

    const isOldMeta =
      (marker === 0xe0 && matchesAscii(bytes, p + 4, "JFIF")) ||
      (marker === 0xe1 && matchesAscii(bytes, p + 4, "Exif")) ||
      (marker === 0xe2 && matchesAscii(bytes, p + 4, "ICC_PROFILE"));
    if (isOldMeta) {
      if (p > keep) parts.push(rawBlob.slice(keep, p));
      keep = segEnd;
    }
    p = segEnd;
  }

  throw new Error("JPG 压缩扫描流不完整，请重试导出。");
}

export interface PrintVerificationResult {
  readonly ok: boolean;
  readonly width: number;
  readonly height: number;
  readonly densityPxPerCm: number;
  readonly hasSrgbIcc: boolean;
  readonly byteSize: number;
}

/**
 * 字节级复检实际导出的 JPG 文件头（尺寸、120 px/cm 印刷密度、sRGB ICC 字节一致性与解码完整性）。
 */
export async function verifyShiguangPrintJpeg(
  blob: Blob,
  expectedWidth: number,
  expectedHeight: number,
): Promise<PrintVerificationResult> {
  if (blob.type !== "image/jpeg") {
    throw new Error("成片必须为 image/jpeg 格式。");
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (
    bytes.length < 32 ||
    bytes[0] !== 0xff ||
    bytes[1] !== 0xd8 ||
    bytes[bytes.length - 2] !== 0xff ||
    bytes[bytes.length - 1] !== 0xd9
  ) {
    throw new Error("成片 JPG 头尾标记不完整，请重新导出。");
  }

  const readU16 = (idx: number) => bytes[idx] * 256 + bytes[idx + 1];
  let hasJfif120 = false;
  let hasValidIcc = false;
  let sofW = 0;
  let sofH = 0;
  let hasScan = false;

  for (let p = 2; p + 3 < bytes.length; ) {
    if (bytes[p] !== 0xff) throw new Error("JPG 段标记损坏。");
    while (p < bytes.length && bytes[p] === 0xff) p += 1;
    if (p >= bytes.length) break;
    const marker = bytes[p];
    p += 1;
    if (marker === 0xd9 || marker === 0x00) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (p + 2 > bytes.length) break;
    const segSize = readU16(p);
    const start = p + 2;
    const end = p + segSize;
    if (segSize < 2 || end > bytes.length) throw new Error("JPG 段长度越界。");

    if (marker === 0xe0 && segSize >= 16 && matchesAscii(bytes, start, "JFIF\0")) {
      if (bytes[start + 7] === 2 && readU16(start + 8) === 120 && readU16(start + 10) === 120) {
        hasJfif120 = true;
      }
    } else if (marker === 0xe2 && segSize >= 16 && matchesAscii(bytes, start, "ICC_PROFILE\0")) {
      if (
        segSize === 16 + REFERENCE_ICC_PROFILE.length &&
        bytes[start + 12] === 1 &&
        bytes[start + 13] === 1
      ) {
        let match = true;
        for (let i = 0; i < REFERENCE_ICC_PROFILE.length; i += 1) {
          if (bytes[start + 14 + i] !== REFERENCE_ICC_PROFILE[i]) {
            match = false;
            break;
          }
        }
        hasValidIcc = match;
      }
    } else if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      const precision = bytes[start];
      sofH = readU16(start + 1);
      sofW = readU16(start + 3);
      const comps = bytes[start + 5];
      if (precision !== 8 || comps !== 3) {
        throw new Error("成片色彩通道异常，须为 8-bit 3 通道 sRGB。");
      }
    } else if (marker === 0xda) {
      hasScan = true;
      break;
    }
    p = end;
  }

  if (!hasScan || !sofW || !sofH) {
    throw new Error("成片缺少有效图像扫描数据。");
  }
  if (sofW !== expectedWidth || sofH !== expectedHeight) {
    throw new Error(`成片像素为 ${sofW}×${sofH}，应为 ${expectedWidth}×${expectedHeight}。`);
  }
  if (!hasJfif120) {
    throw new Error("印刷密度校验未通过：横向与纵向均须为 120 像素/厘米。");
  }
  if (!hasValidIcc) {
    throw new Error("色彩配置校验未通过：未嵌入标准 sRGB ICC Profile。");
  }

  if (typeof createImageBitmap === "function") {
    const bmp = await createImageBitmap(blob);
    const bw = bmp.width;
    const bh = bmp.height;
    bmp.close();
    if (bw !== expectedWidth || bh !== expectedHeight) {
      throw new Error("成片解码尺寸与头部不一致，请关闭多余标签页后重试。");
    }
  }

  return {
    ok: true,
    width: sofW,
    height: sofH,
    densityPxPerCm: 120,
    hasSrgbIcc: true,
    byteSize: blob.size,
  };
}

export async function buildShiguangDeliveryZip(options: {
  verticalBlob: Blob;
  crossPageBlob: Blob;
}): Promise<Blob> {
  const [verticalBytes, crossPageBytes] = await Promise.all([
    options.verticalBlob.arrayBuffer().then((buf) => new Uint8Array(buf)),
    options.crossPageBlob.arrayBuffer().then((buf) => new Uint8Array(buf)),
  ]);
  if (verticalBytes.byteLength === 0 || crossPageBytes.byteLength === 0) {
    throw new Error("成片图像数据为空，无法打包压缩包");
  }
  const zip = new JSZip();
  zip.file("01-无字摆台-20x25cm.jpg", verticalBytes, { compression: "STORE" });
  zip.file("02-相册跨页-60x30cm.jpg", crossPageBytes, { compression: "STORE" });
  return generateVerifiedZipBlob(zip);
}
