import type { NormalizedPoint, ShiguangEdgeRefine } from "@/data/shiguang-catalog";
import { releaseCanvas } from "@/lib/image-memory";

// Preserve native 4K cutout pixels (up to 3840px long edge) before cropping transparent margins.
const MAX_CUTOUT_WORK_SIDE = 3840;

export function loadHtmlImage(srcUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (!srcUrl) {
      reject(new Error("图片地址为空，请重新上传照片。"));
      return;
    }
    const img = new Image();
    img.decoding = "async";
    if (!srcUrl.startsWith("data:") && !srcUrl.startsWith("blob:")) {
      img.crossOrigin = "anonymous";
    }
    img.onload = () => {
      if ((img.naturalWidth || img.width) <= 0 || (img.naturalHeight || img.height) <= 0) {
        reject(new Error("图片尺寸无效，文件可能已损坏，请更换标准 JPG / PNG / WebP 文件。"));
        return;
      }
      resolve(img);
    };
    img.onerror = () => reject(new Error("图片读取失败，请更换清晰的 JPG / PNG / WebP 文件。"));
    img.src = srcUrl;
  });
}

export async function samplePhotoAverageRgb(
  srcUrl: string,
): Promise<readonly [number, number, number]> {
  const img = await loadHtmlImage(srcUrl);
  const canvas = document.createElement("canvas");
  canvas.width = 24;
  canvas.height = 24;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    releaseCanvas(canvas);
    return [179, 147, 110];
  }
  try {
    ctx.drawImage(img, 0, 0, 24, 24);
    const { data } = ctx.getImageData(0, 0, 24, 24);
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      const luma = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      if (luma < 14 || luma > 246) continue;
      rSum += data[i];
      gSum += data[i + 1];
      bSum += data[i + 2];
      count += 1;
    }
    if (count === 0) return [179, 147, 110];
    return [Math.round(rSum / count), Math.round(gSum / count), Math.round(bSum / count)];
  } finally {
    releaseCanvas(canvas);
  }
}

export interface CutoutResult {
  readonly dataUrl: string;
  readonly width: number;
  readonly height: number;
  readonly aspectRatio: number;
  readonly hasGroundedFeet: boolean;
  readonly needsAiCompletion: boolean;
  readonly reasonSummary: string;
}

function inspectFeetAndCompleteness(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
): { hasGroundedFeet: boolean; needsAiCompletion: boolean; reasonSummary: string } {
  const aspect = h / Math.max(1, w);
  const bottomBandStart = Math.max(0, Math.floor(h * 0.92));
  let bottomOpaque = 0;
  let midOpaque = 0;
  const midRow = Math.floor(h * 0.55);
  for (let x = 0; x < w; x += 1) {
    if (rgba[(midRow * w + x) * 4 + 3] > 80) midOpaque += 1;
  }
  for (let y = bottomBandStart; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (rgba[(y * w + x) * 4 + 3] > 80) bottomOpaque += 1;
    }
  }
  const avgBottomRowWidth = bottomOpaque / Math.max(1, h - bottomBandStart);
  // Half-body cutouts typically span wide across the very bottom edge and have low height/width ratio
  const looksTruncatedWaist = avgBottomRowWidth > Math.max(12, midOpaque * 0.72) && aspect < 1.85;
  const tooShort = aspect < 1.42;
  const hasGroundedFeet = !looksTruncatedWaist && !tooShort;
  const needsAiCompletion = !hasGroundedFeet;
  const reasonSummary = needsAiCompletion
    ? looksTruncatedWaist
      ? "检测到下半身疑似半身截断，建议点击「AI 补齐全身对望人物」自动补腿配鞋并转向画框"
      : "人物竖向比例偏短，建议用 AI 补齐完整站立全身与对望眼神"
    : "已具备完整站立全身比例，可直接调节站位或微调对望视线";
  return { hasGroundedFeet, needsAiCompletion, reasonSummary };
}

function floodMatteBorderBackdrop(rgba: Uint8ClampedArray, w: number, h: number): void {
  // Sample border pixels to estimate seamless backdrop RGB
  const rSamples: number[] = [];
  const gSamples: number[] = [];
  const bSamples: number[] = [];
  const stepX = Math.max(1, Math.floor(w / 40));
  const stepY = Math.max(1, Math.floor(h / 40));
  for (let x = 0; x < w; x += stepX) {
    const topIdx = x * 4;
    rSamples.push(rgba[topIdx]);
    gSamples.push(rgba[topIdx + 1]);
    bSamples.push(rgba[topIdx + 2]);
  }
  for (let y = 0; y < h; y += stepY) {
    const leftIdx = y * w * 4;
    const rightIdx = (y * w + (w - 1)) * 4;
    rSamples.push(rgba[leftIdx], rgba[rightIdx]);
    gSamples.push(rgba[leftIdx + 1], rgba[rightIdx + 1]);
    bSamples.push(rgba[leftIdx + 2], rgba[rightIdx + 2]);
  }
  rSamples.sort((a, b) => a - b);
  gSamples.sort((a, b) => a - b);
  bSamples.sort((a, b) => a - b);
  const mid = Math.floor(rSamples.length / 2);
  const bgR = rSamples[mid] ?? 245;
  const bgG = gSamples[mid] ?? 245;
  const bgB = bSamples[mid] ?? 245;

  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;

  const colorDist = (idx4: number) => {
    const dr = rgba[idx4] - bgR;
    const dg = rgba[idx4 + 1] - bgG;
    const db = rgba[idx4 + 2] - bgB;
    return Math.sqrt(dr * dr * 0.3 + dg * dg * 0.5 + db * db * 0.2);
  };

  const trySeed = (px: number, py: number) => {
    const p = py * w + px;
    if (visited[p]) return;
    if (colorDist(p * 4) <= 44) {
      visited[p] = 1;
      queue[tail] = p;
      tail += 1;
    }
  };

  for (let x = 0; x < w; x += 1) {
    trySeed(x, 0);
    trySeed(x, h - 1);
  }
  for (let y = 0; y < h; y += 1) {
    trySeed(0, y);
    trySeed(w - 1, y);
  }

  while (head < tail) {
    const p = queue[head];
    head += 1;
    const idx4 = p * 4;
    const d = colorDist(idx4);
    if (d <= 24) {
      rgba[idx4 + 3] = 0;
    } else {
      const ramp = Math.min(1, Math.max(0, (d - 24) / 22));
      rgba[idx4 + 3] = Math.round(rgba[idx4 + 3] * ramp);
    }

    if (d <= 38) {
      const x = p % w;
      const y = (p - x) / w;
      if (x > 0 && !visited[p - 1] && colorDist((p - 1) * 4) <= 46) {
        visited[p - 1] = 1;
        queue[tail++] = p - 1;
      }
      if (x + 1 < w && !visited[p + 1] && colorDist((p + 1) * 4) <= 46) {
        visited[p + 1] = 1;
        queue[tail++] = p + 1;
      }
      if (y > 0 && !visited[p - w] && colorDist((p - w) * 4) <= 46) {
        visited[p - w] = 1;
        queue[tail++] = p - w;
      }
      if (y + 1 < h && !visited[p + w] && colorDist((p + w) * 4) <= 46) {
        visited[p + w] = 1;
        queue[tail++] = p + w;
      }
    }
  }
}

/**
 * 标准化框外人物素材：若已是透明 PNG 直接去毛刺裁紧边界；若为纯色棚拍背景则执行边缘连通抠图并评估全身完整性。
 */
export async function normalizeOutsideCutout(
  srcUrl: string,
  options?: { forceBackdropMatte?: boolean },
): Promise<CutoutResult> {
  const img = await loadHtmlImage(srcUrl);
  const natW = Math.max(1, img.naturalWidth || img.width);
  const natH = Math.max(1, img.naturalHeight || img.height);
  const scale = Math.min(1, MAX_CUTOUT_WORK_SIDE / Math.max(natW, natH));
  const w = Math.max(1, Math.round(natW * scale));
  const h = Math.max(1, Math.round(natH * scale));

  const work = document.createElement("canvas");
  work.width = w;
  work.height = h;
  const ctx = work.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    releaseCanvas(work);
    throw new Error("浏览器画布不可用。");
  }

  try {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const { data } = imgData;

    let transparentCount = 0;
    const totalPixels = w * h;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 242) transparentCount += 1;
    }
    const alreadyTransparent = transparentCount > totalPixels * 0.025;
    if (!alreadyTransparent || options?.forceBackdropMatte) {
      floodMatteBorderBackdrop(data, w, h);
    }

    let minX = w;
    let minY = h;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i4 = (y * w + x) * 4;
        if (data[i4 + 3] < 12) {
          data[i4 + 3] = 0;
        } else if (data[i4 + 3] >= 24) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (maxX < minX || maxY < minY) {
      throw new Error("未检测到有效人物主体，请换用主体清晰的照片或使用「AI 生成全身人物」。");
    }

    ctx.putImageData(imgData, 0, 0);
    const cw = maxX - minX + 1;
    const ch = maxY - minY + 1;
    const cropped = document.createElement("canvas");
    cropped.width = cw;
    cropped.height = ch;
    const cctx = cropped.getContext("2d", { willReadFrequently: true });
    if (!cctx) {
      releaseCanvas(cropped);
      throw new Error("无法创建裁切画布。");
    }
    try {
      cctx.drawImage(work, minX, minY, cw, ch, 0, 0, cw, ch);
      const croppedData = cctx.getImageData(0, 0, cw, ch).data;
      const check = inspectFeetAndCompleteness(croppedData, cw, ch);
      return {
        dataUrl: cropped.toDataURL("image/png"),
        width: cw,
        height: ch,
        aspectRatio: Number((ch / Math.max(1, cw)).toFixed(3)),
        ...check,
      };
    } finally {
      releaseCanvas(cropped);
    }
  } finally {
    releaseCanvas(work);
  }
}

/**
 * 手动多边形轮廓取人（对应「在原片/第二张上取人」），带轻微边缘柔化。
 */
export async function cropPolygonLassoCutout(
  srcUrl: string,
  points: readonly NormalizedPoint[],
): Promise<CutoutResult> {
  if (points.length < 3) {
    throw new Error("请至少点击 3 个轮廓点以闭合选区。");
  }
  const img = await loadHtmlImage(srcUrl);
  const natW = Math.max(1, img.naturalWidth || img.width);
  const natH = Math.max(1, img.naturalHeight || img.height);
  const scale = Math.min(1, MAX_CUTOUT_WORK_SIDE / Math.max(natW, natH));
  const w = Math.max(1, Math.round(natW * scale));
  const h = Math.max(1, Math.round(natH * scale));

  const maskCanvas = document.createElement("canvas");
  maskCanvas.width = w;
  maskCanvas.height = h;
  const mctx = maskCanvas.getContext("2d");
  const outCanvas = document.createElement("canvas");
  outCanvas.width = w;
  outCanvas.height = h;
  const octx = outCanvas.getContext("2d");
  if (!mctx || !octx) {
    releaseCanvas(maskCanvas);
    releaseCanvas(outCanvas);
    throw new Error("无法初始化轮廓抠图画布。");
  }

  try {
    mctx.filter = "blur(1.2px)";
    mctx.fillStyle = "#ffffff";
    mctx.beginPath();
    points.forEach((pt, idx) => {
      const px = pt.u * w;
      const py = pt.v * h;
      if (idx === 0) mctx.moveTo(px, py);
      else mctx.lineTo(px, py);
    });
    mctx.closePath();
    mctx.fill();

    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = "high";
    octx.drawImage(img, 0, 0, w, h);
    octx.globalCompositeOperation = "destination-in";
    octx.drawImage(maskCanvas, 0, 0);
    const rawPng = outCanvas.toDataURL("image/png");
    return await normalizeOutsideCutout(rawPng);
  } finally {
    releaseCanvas(maskCanvas);
    releaseCanvas(outCanvas);
  }
}

/**
 * 对抠图边缘执行精修：先按 shrinkPx 腐蚀 Alpha 去掉白底毛边，再对边缘像素去白边色污，最后按 featherPx 羽化 Alpha。
 */
export async function applyCutoutEdgeRefine(
  rawCutoutUrl: string,
  refine: ShiguangEdgeRefine,
): Promise<string> {
  const shrink = Math.min(6, Math.max(0, Math.round(refine.shrinkPx || 0)));
  const feather = Math.min(6, Math.max(0, Number(refine.featherPx || 0)));
  if (shrink <= 0 && feather <= 0) return rawCutoutUrl;

  const img = await loadHtmlImage(rawCutoutUrl);
  const natW = Math.max(1, img.naturalWidth || img.width);
  const natH = Math.max(1, img.naturalHeight || img.height);
  const scale = Math.min(1, MAX_CUTOUT_WORK_SIDE / Math.max(natW, natH));
  const w = Math.max(1, Math.round(natW * scale));
  const h = Math.max(1, Math.round(natH * scale));

  const work = document.createElement("canvas");
  work.width = w;
  work.height = h;
  const ctx = work.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    releaseCanvas(work);
    return rawCutoutUrl;
  }

  try {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;

    // 1. Separable morphological alpha erosion
    if (shrink > 0) {
      const srcAlpha = new Uint8Array(w * h);
      for (let i = 0; i < w * h; i += 1) srcAlpha[i] = data[i * 4 + 3];
      const tempAlpha = new Uint8Array(w * h);

      for (let y = 0; y < h; y += 1) {
        const row = y * w;
        for (let x = 0; x < w; x += 1) {
          let m = 255;
          const x0 = Math.max(0, x - shrink);
          const x1 = Math.min(w - 1, x + shrink);
          for (let kx = x0; kx <= x1; kx += 1) {
            const a = srcAlpha[row + kx];
            if (a < m) m = a;
            if (m === 0) break;
          }
          tempAlpha[row + x] = m;
        }
      }

      for (let y = 0; y < h; y += 1) {
        const y0 = Math.max(0, y - shrink);
        const y1 = Math.min(h - 1, y + shrink);
        for (let x = 0; x < w; x += 1) {
          let m = 255;
          for (let ky = y0; ky <= y1; ky += 1) {
            const a = tempAlpha[ky * w + x];
            if (a < m) m = a;
            if (m === 0) break;
          }
          data[(y * w + x) * 4 + 3] = m;
        }
      }
    }

    // 2. Decontaminate semi-transparent & border RGB from nearby interior opaque pixels
    const rad = Math.max(2, Math.min(4, shrink + 1));
    const copyRgb = new Uint8ClampedArray(data);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i4 = (y * w + x) * 4;
        const a = copyRgb[i4 + 3];
        if (a === 0 || a >= 250) continue;
        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let cnt = 0;
        const y0 = Math.max(0, y - rad);
        const y1 = Math.min(h - 1, y + rad);
        const x0 = Math.max(0, x - rad);
        const x1 = Math.min(w - 1, x + rad);
        for (let ky = y0; ky <= y1; ky += 1) {
          for (let kx = x0; kx <= x1; kx += 1) {
            const k4 = (ky * w + kx) * 4;
            if (copyRgb[k4 + 3] >= 245) {
              rSum += copyRgb[k4];
              gSum += copyRgb[k4 + 1];
              bSum += copyRgb[k4 + 2];
              cnt += 1;
            }
          }
        }
        if (cnt > 0) {
          data[i4] = Math.round(rSum / cnt);
          data[i4 + 1] = Math.round(gSum / cnt);
          data[i4 + 2] = Math.round(bSum / cnt);
        }
      }
    }

    ctx.putImageData(imgData, 0, 0);

    // 3. Feather alpha edge while preserving decontaminated RGB
    if (feather > 0) {
      const alphaMask = document.createElement("canvas");
      alphaMask.width = w;
      alphaMask.height = h;
      const mctx = alphaMask.getContext("2d");
      const blurredMask = document.createElement("canvas");
      blurredMask.width = w;
      blurredMask.height = h;
      const bctx = blurredMask.getContext("2d", { willReadFrequently: true });
      if (mctx && bctx) {
        try {
          mctx.drawImage(work, 0, 0);
          bctx.filter = `blur(${(feather * 0.65).toFixed(2)}px)`;
          bctx.drawImage(alphaMask, 0, 0);
          const bData = bctx.getImageData(0, 0, w, h).data;
          const outData = ctx.getImageData(0, 0, w, h);
          const od = outData.data;
          for (let i = 3; i < od.length; i += 4) {
            const ba = bData[i];
            od[i] = ba < 4 ? 0 : Math.min(od[i], ba);
          }
          ctx.putImageData(outData, 0, 0);
        } finally {
          releaseCanvas(alphaMask);
          releaseCanvas(blurredMask);
        }
      } else {
        releaseCanvas(alphaMask);
        releaseCanvas(blurredMask);
      }
    }

    return work.toDataURL("image/png");
  } finally {
    releaseCanvas(work);
  }
}