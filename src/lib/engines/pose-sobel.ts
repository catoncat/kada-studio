import {
  type EngineImageMime,
  canvasToSafeDataUrl,
  clamp,
  clampByte,
  computeSafeCanvasSize,
  loadHtmlImage,
} from "./_shared";

export interface PosePoint {
  id: number;
  label: string;
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  color: string;
}

export interface BoneConnection {
  from: number;
  to: number;
  color: string;
}

export type PosePresetId = "standing" | "sitting" | "side" | "walking";

export interface PoseTemplate {
  id: PosePresetId;
  label: string;
  coords: readonly (readonly [number, number])[];
}

export interface RenderPoseSkeletonOptions {
  width?: number;
  height?: number;
  bgImageUrl?: string | null;
  bgImage?: HTMLImageElement | null;
  bgMode?: "black" | "overlay";
  overlayOpacity?: number; // 0..1
  lineWidth?: number;
  pointRadius?: number;
  activePointId?: number | null;
  hoverPointId?: number | null;
  showLabels?: boolean;
  showGrid?: boolean;
  outputMime?: EngineImageMime;
}

export interface SobelLineArtOptions {
  threshold?: number; // 10..255, default 65
  thickness?: number; // 1..5, default 2
  invert?: boolean;   // false = black bg white lines, true = white bg black lines
  smooth?: boolean;   // true = 3x3 Gaussian blur before Sobel
  maxDim?: number;    // default 1024
  outputMime?: EngineImageMime;
}

export const POSE_KEYPOINT_META: readonly {
  id: number;
  label: string;
  color: string;
}[] = [
  { id: 0, label: "头部/鼻尖", color: "#ff0055" },
  { id: 1, label: "颈部", color: "#ff5500" },
  { id: 2, label: "右肩", color: "#ffaa00" },
  { id: 3, label: "右肘", color: "#aaff00" },
  { id: 4, label: "右腕", color: "#55ff00" },
  { id: 5, label: "左肩", color: "#00ff55" },
  { id: 6, label: "左肘", color: "#00ffaa" },
  { id: 7, label: "左腕", color: "#00ffff" },
  { id: 8, label: "右髋", color: "#00aaff" },
  { id: 9, label: "右膝", color: "#0055ff" },
  { id: 10, label: "右踝", color: "#5500ff" },
  { id: 11, label: "左髋", color: "#aa00ff" },
  { id: 12, label: "左膝", color: "#ff00ff" },
  { id: 13, label: "左踝", color: "#ff00aa" },
  { id: 14, label: "右眼", color: "#ff3388" },
  { id: 15, label: "左眼", color: "#3388ff" },
  { id: 16, label: "骨盆中心", color: "#00d4ff" },
];

export const POSE_BONE_CONNECTIONS: readonly BoneConnection[] = [
  { from: 0, to: 1, color: "#ff0055" },
  { from: 0, to: 14, color: "#ff3388" },
  { from: 0, to: 15, color: "#3388ff" },
  { from: 1, to: 2, color: "#ff7700" },
  { from: 2, to: 3, color: "#ffbb00" },
  { from: 3, to: 4, color: "#88ff00" },
  { from: 1, to: 5, color: "#00ff55" },
  { from: 5, to: 6, color: "#00ffaa" },
  { from: 6, to: 7, color: "#00ffff" },
  { from: 1, to: 16, color: "#0099ff" },
  { from: 16, to: 8, color: "#0077ff" },
  { from: 8, to: 9, color: "#2244ff" },
  { from: 9, to: 10, color: "#6600ff" },
  { from: 16, to: 11, color: "#aa00ff" },
  { from: 11, to: 12, color: "#ee00ff" },
  { from: 12, to: 13, color: "#ff0099" },
];

export const POSE_TEMPLATES: Record<PosePresetId, PoseTemplate> = {
  standing: {
    id: "standing",
    label: "标准站姿",
    coords: [
      [0.5, 0.14], // 0 head
      [0.5, 0.23], // 1 neck
      [0.41, 0.25], // 2 r-shoulder
      [0.36, 0.39], // 3 r-elbow
      [0.34, 0.52], // 4 r-wrist
      [0.59, 0.25], // 5 l-shoulder
      [0.64, 0.39], // 6 l-elbow
      [0.66, 0.52], // 7 l-wrist
      [0.44, 0.51], // 8 r-hip
      [0.44, 0.71], // 9 r-knee
      [0.44, 0.89], // 10 r-ankle
      [0.56, 0.51], // 11 l-hip
      [0.56, 0.71], // 12 l-knee
      [0.56, 0.89], // 13 l-ankle
      [0.47, 0.12], // 14 r-eye
      [0.53, 0.12], // 15 l-eye
      [0.5, 0.5], // 16 pelvis
    ],
  },
  sitting: {
    id: "sitting",
    label: "优雅坐姿",
    coords: [
      [0.49, 0.19],
      [0.5, 0.28],
      [0.41, 0.3],
      [0.35, 0.44],
      [0.43, 0.54],
      [0.59, 0.3],
      [0.64, 0.44],
      [0.57, 0.54],
      [0.45, 0.55],
      [0.36, 0.69],
      [0.41, 0.87],
      [0.56, 0.55],
      [0.62, 0.7],
      [0.57, 0.87],
      [0.46, 0.17],
      [0.52, 0.17],
      [0.5, 0.55],
    ],
  },
  side: {
    id: "side",
    label: "侧身回眸",
    coords: [
      [0.46, 0.14],
      [0.52, 0.23],
      [0.47, 0.26],
      [0.43, 0.4],
      [0.38, 0.51],
      [0.58, 0.25],
      [0.63, 0.39],
      [0.6, 0.51],
      [0.49, 0.51],
      [0.46, 0.71],
      [0.46, 0.89],
      [0.56, 0.51],
      [0.58, 0.71],
      [0.61, 0.89],
      [0.44, 0.13],
      [0.49, 0.13],
      [0.52, 0.5],
    ],
  },
  walking: {
    id: "walking",
    label: "动态行走",
    coords: [
      [0.51, 0.13],
      [0.5, 0.22],
      [0.41, 0.25],
      [0.34, 0.37],
      [0.29, 0.48],
      [0.59, 0.25],
      [0.66, 0.38],
      [0.71, 0.49],
      [0.45, 0.5],
      [0.38, 0.69],
      [0.33, 0.88],
      [0.55, 0.5],
      [0.62, 0.69],
      [0.68, 0.88],
      [0.48, 0.11],
      [0.54, 0.11],
      [0.5, 0.49],
    ],
  },
};

export function buildPoseTemplatePoints(presetId: PosePresetId): PosePoint[] {
  const tpl = POSE_TEMPLATES[presetId];
  return POSE_KEYPOINT_META.map((meta, idx) => {
    const coord = tpl.coords[idx] ?? [0.5, 0.5];
    return {
      id: meta.id,
      label: meta.label,
      color: meta.color,
      x: coord[0],
      y: coord[1],
    };
  });
}

export function mirrorPosePoints(points: PosePoint[]): PosePoint[] {
  return points.map((p) => ({ ...p, x: clamp(1 - p.x, 0.02, 0.98) }));
}

/**
 * Draw 17-point OpenPose skeleton onto an existing 2D canvas context.
 */
export function drawPoseSkeletonCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  points: PosePoint[],
  options: Omit<RenderPoseSkeletonOptions, "width" | "height" | "bgImageUrl" | "outputMime"> = {}
): void {
  const {
    bgImage = null,
    bgMode = "black",
    overlayOpacity = 0.35,
    lineWidth = Math.max(4, Math.round(Math.min(width, height) * 0.013)),
    pointRadius = Math.max(4, Math.round(Math.min(width, height) * 0.013)),
    activePointId = null,
    hoverPointId = null,
    showLabels = false,
    showGrid = false,
  } = options;

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, width, height);

  if (bgImage && bgMode === "overlay") {
    ctx.save();
    ctx.globalAlpha = clamp(overlayOpacity, 0, 1);
    ctx.drawImage(bgImage, 0, 0, width, height);
    ctx.restore();
  }

  if (showGrid) {
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,0.06)";
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo((width * i) / 4, 0);
      ctx.lineTo((width * i) / 4, height);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, (height * i) / 4);
      ctx.lineTo(width, (height * i) / 4);
      ctx.stroke();
    }
    ctx.restore();
  }

  const pointMap = new Map<number, PosePoint>();
  for (const p of points) {
    pointMap.set(p.id, p);
  }

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const bone of POSE_BONE_CONNECTIONS) {
    const a = pointMap.get(bone.from);
    const b = pointMap.get(bone.to);
    if (!a || !b) continue;
    ctx.strokeStyle = bone.color;
    ctx.lineWidth = lineWidth;
    ctx.globalAlpha = 0.88;
    ctx.beginPath();
    ctx.moveTo(a.x * width, a.y * height);
    ctx.lineTo(b.x * width, b.y * height);
    ctx.stroke();
  }
  ctx.restore();

  for (const pt of points) {
    const cx = pt.x * width;
    const cy = pt.y * height;
    const isHighlighted = activePointId === pt.id || hoverPointId === pt.id;
    ctx.save();
    ctx.beginPath();
    ctx.arc(
      cx,
      cy,
      isHighlighted ? pointRadius + 3 : pointRadius,
      0,
      Math.PI * 2
    );
    ctx.fillStyle = pt.color;
    ctx.fill();
    ctx.lineWidth = isHighlighted ? 2.5 : 1.5;
    ctx.strokeStyle = isHighlighted ? "#ffffff" : "rgba(0,0,0,0.8)";
    ctx.stroke();
    ctx.restore();

    if (showLabels && isHighlighted) {
      ctx.save();
      ctx.font = "600 12px sans-serif";
      const text = pt.label;
      const metrics = ctx.measureText(text);
      const padX = 6;
      const bx = Math.min(width - metrics.width - padX * 2 - 4, cx + 10);
      const by = Math.max(22, cy - 10);
      ctx.fillStyle = "rgba(9,9,11,0.88)";
      ctx.fillRect(bx, by - 14, metrics.width + padX * 2, 20);
      ctx.fillStyle = "#f4f4f5";
      ctx.fillText(text, bx + padX, by);
      ctx.restore();
    }
  }
}

/**
 * Render an OpenPose 17-keypoint skeleton map onto a black (or overlaid) canvas and return DataURL.
 */
export async function renderPoseSkeletonDataUrl(
  points: PosePoint[],
  options: RenderPoseSkeletonOptions = {}
): Promise<string> {
  const bgImg =
    options.bgImage ??
    (options.bgImageUrl ? await loadHtmlImage(options.bgImageUrl) : null);

  let outW = options.width ?? 768;
  let outH = options.height ?? 1024;
  if (!options.width && !options.height && bgImg && bgImg.naturalWidth > 0 && bgImg.naturalHeight > 0) {
    outW = Math.min(1024, Math.max(512, bgImg.naturalWidth));
    outH = Math.round((outW * bgImg.naturalHeight) / bgImg.naturalWidth);
  }
  const safeSize = computeSafeCanvasSize(outW, outH);

  const canvas = document.createElement("canvas");
  canvas.width = safeSize.width;
  canvas.height = safeSize.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 初始化失败");

  drawPoseSkeletonCanvas(ctx, safeSize.width, safeSize.height, points, {
    ...options,
    bgImage: bgImg,
    showLabels: false,
    showGrid: false,
  });

  return canvasToSafeDataUrl(canvas, options.outputMime ?? "image/png", 0.95);
}

/**
 * Render 3x3 Gaussian-smoothed Sobel edge contour map onto a 2D canvas context.
 */
export function renderSobelEdgeCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  bgImage: HTMLImageElement,
  options: Pick<SobelLineArtOptions, "threshold" | "thickness" | "invert" | "smooth"> = {}
): void {
  const threshold = clamp(options.threshold ?? 65, 5, 255);
  const thickness = clamp(Math.round(options.thickness ?? 2), 1, 6);
  const invert = Boolean(options.invert);
  const smooth = options.smooth ?? true;

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = invert ? "#ffffff" : "#000000";
  ctx.fillRect(0, 0, width, height);

  const off = document.createElement("canvas");
  off.width = width;
  off.height = height;
  const offCtx = off.getContext("2d");
  if (!offCtx) return;
  offCtx.drawImage(bgImage, 0, 0, width, height);
  const data = offCtx.getImageData(0, 0, width, height).data;

  const gray = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const p = i * 4;
    gray[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  }

  // Optional 3x3 Gaussian blur: [1,2,1; 2,4,2; 1,2,1] / 16
  let smoothed = gray;
  if (smooth && width >= 3 && height >= 3) {
    smoothed = new Float32Array(width * height);
    for (let y = 0; y < height; y++) {
      const ym1 = Math.max(0, y - 1);
      const yp1 = Math.min(height - 1, y + 1);
      for (let x = 0; x < width; x++) {
        const xm1 = Math.max(0, x - 1);
        const xp1 = Math.min(width - 1, x + 1);
        const val =
          gray[ym1 * width + xm1] +
          2 * gray[ym1 * width + x] +
          gray[ym1 * width + xp1] +
          2 * gray[y * width + xm1] +
          4 * gray[y * width + x] +
          2 * gray[y * width + xp1] +
          gray[yp1 * width + xm1] +
          2 * gray[yp1 * width + x] +
          gray[yp1 * width + xp1];
        smoothed[y * width + x] = val / 16;
      }
    }
  }

  const edges = new Uint8Array(width * height);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = y * width + x;
      const gx =
        -smoothed[(y - 1) * width + (x - 1)] +
        smoothed[(y - 1) * width + (x + 1)] -
        2 * smoothed[y * width + (x - 1)] +
        2 * smoothed[y * width + (x + 1)] -
        smoothed[(y + 1) * width + (x - 1)] +
        smoothed[(y + 1) * width + (x + 1)];
      const gy =
        -smoothed[(y - 1) * width + (x - 1)] -
        2 * smoothed[(y - 1) * width + x] -
        smoothed[(y - 1) * width + (x + 1)] +
        smoothed[(y + 1) * width + (x - 1)] +
        2 * smoothed[(y + 1) * width + x] +
        smoothed[(y + 1) * width + (x + 1)];
      const mag = Math.sqrt(gx * gx + gy * gy);
      if (mag >= threshold) {
        edges[idx] = clampByte(mag);
      }
    }
  }

  const rad = Math.max(0, thickness - 1);
  const out = ctx.createImageData(width, height);
  const outData = out.data;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let maxVal = edges[y * width + x];
      if (rad > 0 && maxVal < 255) {
        for (let dy = -rad; dy <= rad; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= height) continue;
          for (let dx = -rad; dx <= rad; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= width) continue;
            const v = edges[ny * width + nx];
            if (v > maxVal) maxVal = v;
          }
        }
      }
      const pIdx = (y * width + x) * 4;
      const intensity = maxVal > 0 ? Math.min(255, Math.max(180, maxVal)) : 0;
      const c = invert ? 255 - intensity : intensity;
      outData[pIdx] = c;
      outData[pIdx + 1] = c;
      outData[pIdx + 2] = c;
      outData[pIdx + 3] = 255;
    }
  }

  ctx.putImageData(out, 0, 0);
}

/**
 * Extract Sobel structural contour line art from an image URL.
 */
export async function extractSobelLineArt(
  imageUrl: string,
  options: SobelLineArtOptions = {}
): Promise<{ dataUrl: string; width: number; height: number }> {
  const img = await loadHtmlImage(imageUrl);
  const { width, height } = computeSafeCanvasSize(
    img.naturalWidth || 800,
    img.naturalHeight || 800,
    options.maxDim ?? 1024
  );

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 初始化失败");

  renderSobelEdgeCanvas(ctx, width, height, img, options);

  return {
    dataUrl: canvasToSafeDataUrl(canvas, options.outputMime ?? "image/png", 0.95),
    width,
    height,
  };
}
