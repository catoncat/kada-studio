import {
  SHIGUANG_SIGNATURE_FONTS,
  SHIGUANG_SIGNATURE_PRESETS,
  type ShiguangSignatureFontId,
  type ShiguangSignaturePresetId,
} from "@/data/shiguang-catalog";
import { releaseCanvas } from "@/lib/image-memory";
import { loadHtmlImage } from "@/lib/shiguang-matting";

const loadedFontIds = new Set<ShiguangSignatureFontId>();
const loadingFontPromises = new Map<ShiguangSignatureFontId, Promise<string>>();

export function isSignatureFontLoaded(fontId: ShiguangSignatureFontId): boolean {
  return loadedFontIds.has(fontId);
}

export function prefetchSignatureFont(fontId: ShiguangSignatureFontId): void {
  if (typeof document === "undefined" || typeof FontFace === "undefined") return;
  if (loadedFontIds.has(fontId) || loadingFontPromises.has(fontId)) return;
  void ensureSignatureFontLoaded(fontId).catch(() => {});
}

function boxMax1D(src: Float32Array, dst: Float32Array, w: number, h: number, radius: number, horiz: boolean): void {
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let best = -1e9;
      if (horiz) {
        const x0 = Math.max(0, x - radius);
        const x1 = Math.min(w - 1, x + radius);
        const row = y * w;
        for (let k = x0; k <= x1; k += 1) {
          const v = src[row + k];
          if (v > best) best = v;
        }
      } else {
        const y0 = Math.max(0, y - radius);
        const y1 = Math.min(h - 1, y + radius);
        for (let k = y0; k <= y1; k += 1) {
          const v = src[k * w + x];
          if (v > best) best = v;
        }
      }
      dst[y * w + x] = best;
    }
  }
}

/**
 * 白纸手写签名拍照自动去纸底阴影提墨（同时兼容已是透明 PNG 的原签）。
 */
export async function extractPaperSignatureToPng(srcUrl: string): Promise<string> {
  const img = await loadHtmlImage(srcUrl);
  const natW = Math.max(1, img.naturalWidth || img.width);
  const natH = Math.max(1, img.naturalHeight || img.height);
  const scale = Math.min(1, 2400 / Math.max(natW, natH));
  const w = Math.max(1, Math.round(natW * scale));
  const h = Math.max(1, Math.round(natH * scale));

  const work = document.createElement("canvas");
  work.width = w;
  work.height = h;
  const ctx = work.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    releaseCanvas(work);
    throw new Error("画布初始化失败。");
  }

  try {
    ctx.drawImage(img, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const { data } = imgData;

    let transparentPixels = 0;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 245) transparentPixels += 1;
    }

    if (transparentPixels > w * h * 0.03) {
      // Already transparent PNG signature: preserve original stroke RGB & alpha, crop tight bbox
      let minX = w;
      let minY = h;
      let maxX = -1;
      let maxY = -1;
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const a = data[(y * w + x) * 4 + 3];
          if (a >= 12) {
            if (x < minX) minX = x;
            if (y < minY) minY = y;
            if (x > maxX) maxX = x;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX < minX) throw new Error("透明签名原稿为空白，请重新选择文件。");
      const cw = maxX - minX + 1;
      const ch = maxY - minY + 1;
      const out = document.createElement("canvas");
      out.width = cw;
      out.height = ch;
      const octx = out.getContext("2d");
      if (!octx) {
        releaseCanvas(out);
        throw new Error("无法导出透明签名。");
      }
      try {
        octx.drawImage(work, minX, minY, cw, ch, 0, 0, cw, ch);
        return out.toDataURL("image/png");
      } finally {
        releaseCanvas(out);
      }
    }

    // Morphological closing on downscaled grayscale to estimate uneven paper lighting
    const ds = Math.min(1, 360 / Math.max(w, h));
    const sw = Math.max(8, Math.round(w * ds));
    const sh = Math.max(8, Math.round(h * ds));
    const small = document.createElement("canvas");
    small.width = sw;
    small.height = sh;
    const sctx = small.getContext("2d", { willReadFrequently: true });
    if (!sctx) {
      releaseCanvas(small);
      throw new Error("签名背景估计失败。");
    }

    let bgFullData: Uint8ClampedArray;
    try {
      sctx.drawImage(work, 0, 0, sw, sh);
      const sd = sctx.getImageData(0, 0, sw, sh).data;
      const gSmall = new Float32Array(sw * sh);
      for (let i = 0; i < sw * sh; i += 1) {
        gSmall[i] = 0.2126 * sd[i * 4] + 0.7152 * sd[i * 4 + 1] + 0.0722 * sd[i * 4 + 2];
      }
      const radius = Math.max(4, Math.round(Math.min(sw, sh) * 0.04));
      const tmp1 = new Float32Array(sw * sh);
      const dilated = new Float32Array(sw * sh);
      boxMax1D(gSmall, tmp1, sw, sh, radius, true);
      boxMax1D(tmp1, dilated, sw, sh, radius, false);
      // Erosion = -max(-dilated)
      for (let i = 0; i < dilated.length; i += 1) dilated[i] = -dilated[i];
      boxMax1D(dilated, tmp1, sw, sh, radius, true);
      const closed = new Float32Array(sw * sh);
      boxMax1D(tmp1, closed, sw, sh, radius, false);

      const bgSmallImg = sctx.createImageData(sw, sh);
      for (let i = 0; i < sw * sh; i += 1) {
        const v = Math.max(1, Math.min(255, Math.round(-closed[i])));
        bgSmallImg.data[i * 4] = v;
        bgSmallImg.data[i * 4 + 1] = v;
        bgSmallImg.data[i * 4 + 2] = v;
        bgSmallImg.data[i * 4 + 3] = 255;
      }
      sctx.putImageData(bgSmallImg, 0, 0);

      const bgFull = document.createElement("canvas");
      bgFull.width = w;
      bgFull.height = h;
      const bfCtx = bgFull.getContext("2d", { willReadFrequently: true });
      if (!bfCtx) {
        releaseCanvas(bgFull);
        throw new Error("签名照明校正失败。");
      }
      try {
        bfCtx.filter = "blur(4px)";
        bfCtx.drawImage(small, 0, 0, w, h);
        bgFullData = bfCtx.getImageData(0, 0, w, h).data;
      } finally {
        releaseCanvas(bgFull);
      }
    } finally {
      releaseCanvas(small);
    }

    let minX = w;
    let minY = h;
    let maxX = -1;
    let maxY = -1;
    const marginX = Math.round(w * 0.02);
    const marginY = Math.round(h * 0.02);

    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = (y * w + x) * 4;
        if (x < marginX || x >= w - marginX || y < marginY || y >= h - marginY) {
          data[idx + 3] = 0;
          continue;
        }
        const lum = 0.2126 * data[idx] + 0.7152 * data[idx + 1] + 0.0722 * data[idx + 2];
        const bg = Math.max(48, bgFullData[idx]);
        const darkness = (bg - lum) / bg;
        const alpha = darkness <= 0.14 ? 0 : Math.min(255, Math.round(((darkness - 0.14) / 0.34) * 255));
        data[idx] = 28;
        data[idx + 1] = 20;
        data[idx + 2] = 16;
        data[idx + 3] = alpha;
        if (alpha >= 28) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (maxX < minX || maxY < minY) {
      throw new Error("未识别到清晰手写笔迹，请用深色笔在浅色白纸上书写后重新拍照上传。");
    }

    ctx.putImageData(imgData, 0, 0);
    const pad = 6;
    const x0 = Math.max(0, minX - pad);
    const y0 = Math.max(0, minY - pad);
    const cw = Math.min(w - x0, maxX - minX + 1 + pad * 2);
    const ch = Math.min(h - y0, maxY - minY + 1 + pad * 2);
    const out = document.createElement("canvas");
    out.width = cw;
    out.height = ch;
    const octx = out.getContext("2d");
    if (!octx) {
      releaseCanvas(out);
      throw new Error("签名裁切失败。");
    }
    try {
      octx.drawImage(work, x0, y0, cw, ch, 0, 0, cw, ch);
      return out.toDataURL("image/png");
    } finally {
      releaseCanvas(out);
    }
  } finally {
    releaseCanvas(work);
  }
}

/**
 * 提取自备白底深字或透明底排版定稿为纯墨迹蒙版（严格对标 V4.2 artLayer 规范）。
 */
export async function extractCustomCopyMask(
  srcUrl: string,
): Promise<{ maskDataUrl: string; width: number; height: number }> {
  const img = await loadHtmlImage(srcUrl);
  const w = Math.max(1, img.naturalWidth || img.width);
  const h = Math.max(1, img.naturalHeight || img.height);
  const work = document.createElement("canvas");
  work.width = w;
  work.height = h;
  const ctx = work.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    releaseCanvas(work);
    throw new Error("画布不可用。");
  }

  try {
    ctx.drawImage(img, 0, 0);
    const imgData = ctx.getImageData(0, 0, w, h);
    const { data } = imgData;
    let transparentCount = 0;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 245) transparentCount += 1;
    }
    const useAlpha = transparentCount > w * h * 0.03;

    let minX = w;
    let minY = h;
    let maxX = -1;
    let maxY = -1;

    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = (y * w + x) * 4;
        const ink = useAlpha
          ? data[i + 3]
          : 255 - Math.round((54 * data[i] + 183 * data[i + 1] + 19 * data[i + 2]) / 256);
        data[i] = 0;
        data[i + 1] = 0;
        data[i + 2] = 0;
        data[i + 3] = ink < 6 ? 0 : ink;
        if (ink >= 14) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (maxX < minX || maxY < minY) {
      throw new Error("未检测到文案字迹，请导入白底深字或透明底单色文案原稿。");
    }
    if (!useAlpha && minX === 0 && minY === 0 && maxX === w - 1 && maxY === h - 1) {
      throw new Error("请导入白底深字或透明底的文案定稿，勿直接导入带背景的照片或海报。");
    }

    ctx.putImageData(imgData, 0, 0);
    const cw = maxX - minX + 1;
    const ch = maxY - minY + 1;
    const out = document.createElement("canvas");
    out.width = cw;
    out.height = ch;
    const octx = out.getContext("2d");
    if (!octx) {
      releaseCanvas(out);
      throw new Error("无法生成文案图层。");
    }
    try {
      octx.drawImage(work, minX, minY, cw, ch, 0, 0, cw, ch);
      return { maskDataUrl: out.toDataURL("image/png"), width: cw, height: ch };
    } finally {
      releaseCanvas(out);
    }
  } finally {
    releaseCanvas(work);
  }
}

export async function ensureSignatureFontLoaded(fontId: ShiguangSignatureFontId): Promise<string> {
  const meta =
    SHIGUANG_SIGNATURE_FONTS.find((f) => f.id === fontId) ?? SHIGUANG_SIGNATURE_FONTS[0];
  if (typeof document === "undefined" || typeof FontFace === "undefined") {
    return meta.family;
  }
  if (loadedFontIds.has(meta.id)) {
    return meta.family;
  }
  const existing = loadingFontPromises.get(meta.id);
  if (existing) {
    return existing;
  }
  const promise = (async () => {
    const face = new FontFace(meta.family, `url(${meta.url})`, {
      style: "normal",
      weight: "400",
    });
    const loaded = await face.load();
    document.fonts.add(loaded);
    loadedFontIds.add(meta.id);
    return meta.family;
  })().finally(() => {
    loadingFontPromises.delete(meta.id);
  });
  loadingFontPromises.set(meta.id, promise);
  return promise;
}

/**
 * 将输入的客户姓名按所选书法字体与签名款型（A01–A04）实时渲染为高分辨率透明墨迹 PNG。
 */
export async function renderFontSignatureToPng(
  rawText: string,
  fontId: ShiguangSignatureFontId,
  presetId: ShiguangSignaturePresetId,
): Promise<string> {
  const text = rawText.trim();
  if (!text) return "";
  const family = await ensureSignatureFontLoaded(fontId);
  const preset =
    SHIGUANG_SIGNATURE_PRESETS.find((p) => p.id === presetId) ?? SHIGUANG_SIGNATURE_PRESETS[2];

  const W = 2400;
  const H = 840;
  const work = document.createElement("canvas");
  work.width = W;
  work.height = H;
  const ctx = work.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    releaseCanvas(work);
    return "";
  }

  try {
    const fontSize = Math.round(312 * preset.scaleBoost);
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.rotate((preset.slantDeg * Math.PI) / 180);
    ctx.font = `400 ${fontSize}px "${family}", cursive`;
    ctx.fillStyle = "#1E1612";
    ctx.textBaseline = "middle";

    const chars = Array.from(text);
    const stepAdvance = preset.letterSpacingEm * fontSize;
    const widths = chars.map((ch) => ctx.measureText(ch).width);
    const totalW = widths.reduce((a, b) => a + b, 0) + Math.max(0, chars.length - 1) * stepAdvance;
    let cursorX = -totalW / 2;
    chars.forEach((ch, idx) => {
      const yJitter = idx % 2 === 1 ? -fontSize * 0.025 : fontSize * 0.015;
      ctx.fillText(ch, cursorX, yJitter);
      cursorX += widths[idx] + stepAdvance;
    });
    ctx.restore();

    const { data } = ctx.getImageData(0, 0, W, H);
    let minX = W;
    let minY = H;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        if (data[(y * W + x) * 4 + 3] >= 12) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < minX) return "";
    const pad = 16;
    const x0 = Math.max(0, minX - pad);
    const y0 = Math.max(0, minY - pad);
    const cw = Math.min(W - x0, maxX - minX + 1 + pad * 2);
    const ch = Math.min(H - y0, maxY - minY + 1 + pad * 2);

    const out = document.createElement("canvas");
    out.width = cw;
    out.height = ch;
    const octx = out.getContext("2d");
    if (!octx) {
      releaseCanvas(out);
      return "";
    }
    try {
      octx.drawImage(work, x0, y0, cw, ch, 0, 0, cw, ch);
      return out.toDataURL("image/png");
    } finally {
      releaseCanvas(out);
    }
  } finally {
    releaseCanvas(work);
  }
}
