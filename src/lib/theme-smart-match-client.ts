import { sessionFetch } from "@/lib/authenticated-fetch";
import { releaseCanvas } from "@/lib/image-memory";
import {
  solveThemeSmartMatch,
  type SmartMatchCandidate,
  type SmartMatchPhotoScores,
} from "@/lib/theme-smart-match-solver";

export interface SmartMatchPhotoRef {
  readonly id: string;
  readonly name: string;
  readonly imageUrl: string;
}

export interface SmartMatchVariantRef {
  readonly id: string;
  readonly name: string;
  readonly imageUrl: string;
}

export interface SmartMatchResolvedItem {
  readonly photoId: string;
  readonly variantId: string;
  readonly variantIndex: number;
  readonly score: number;
  readonly reason: string;
  readonly reused: boolean;
}

export interface SmartMatchBatchOutcome {
  readonly assignments: readonly SmartMatchResolvedItem[];
  readonly uniqueVariantCount: number;
  readonly reusedCount: number;
  readonly model?: string;
}

const SHEET_COLS = 4;
const SHEET_ROWS = 3;
const TILES_PER_SHEET = SHEET_COLS * SHEET_ROWS;
const TILE_W = 240;
const TILE_H = 320;
const GAP = 8;
const HEADER_H = 34;
const MAX_PHOTOS_PER_REQUEST = 18;

function loadImageForSheet(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    if (!url.startsWith("data:") && !url.startsWith("blob:")) {
      img.crossOrigin = "anonymous";
    }
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function drawBadge(
  ctx: CanvasRenderingContext2D,
  label: string,
  x: number,
  y: number,
  accent: "photo" | "variant"
): void {
  ctx.font = "bold 20px sans-serif";
  const textW = ctx.measureText(label).width;
  const padX = 8;
  const boxW = textW + padX * 2;
  const boxH = 28;
  ctx.fillStyle = accent === "photo" ? "#C89352" : "rgba(17, 17, 19, 0.88)";
  ctx.fillRect(x, y, boxW, boxH);
  ctx.fillStyle = accent === "photo" ? "#111113" : "#F4F4F6";
  ctx.textBaseline = "middle";
  ctx.fillText(label, x + padX, y + boxH / 2 + 1);
}

/**
 * Draws contact sheets using contain-fit framing so full pose, framing,
 * person count, and camera angle remain intact without cropping.
 */
async function renderContactSheets(options: {
  readonly items: readonly { readonly label: string; readonly imageUrl: string }[];
  readonly titlePrefix: string;
  readonly accent: "photo" | "variant";
}): Promise<string[]> {
  const { items, titlePrefix, accent } = options;
  const sheets: string[] = [];

  for (let start = 0; start < items.length; start += TILES_PER_SHEET) {
    const slice = items.slice(start, start + TILES_PER_SHEET);
    const loaded = await Promise.all(
      slice.map((item) => loadImageForSheet(item.imageUrl))
    );
    const cols = Math.min(SHEET_COLS, slice.length);
    const rows = Math.ceil(slice.length / SHEET_COLS);
    const width = cols * TILE_W + (cols + 1) * GAP;
    const height = HEADER_H + rows * TILE_H + (rows + 1) * GAP;

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    try {
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas 2D 上下文不可用");

      ctx.fillStyle = "#18181B";
      ctx.fillRect(0, 0, width, height);

      // Sheet header strip to prevent photo/variant confusion
      ctx.fillStyle = accent === "photo" ? "#2E2316" : "#111113";
      ctx.fillRect(0, 0, width, HEADER_H);
      ctx.font = "bold 15px sans-serif";
      ctx.fillStyle = accent === "photo" ? "#E8C088" : "#DCDCE0";
      ctx.textBaseline = "middle";
      const firstLabel = slice[0]?.label ?? "";
      const lastLabel = slice[slice.length - 1]?.label ?? "";
      const rangeText = firstLabel === lastLabel ? firstLabel : `${firstLabel}–${lastLabel}`;
      ctx.fillText(`${titlePrefix} (${rangeText})`, GAP, HEADER_H / 2 + 1);

      slice.forEach((item, idx) => {
        const col = idx % SHEET_COLS;
        const row = Math.floor(idx / SHEET_COLS);
        const x = GAP + col * (TILE_W + GAP);
        const y = HEADER_H + GAP + row * (TILE_H + GAP);

        ctx.fillStyle = "#232327";
        ctx.fillRect(x, y, TILE_W, TILE_H);

        const img = loaded[idx];
        if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
          const scale = Math.min(TILE_W / img.naturalWidth, TILE_H / img.naturalHeight);
          const drawW = img.naturalWidth * scale;
          const drawH = img.naturalHeight * scale;
          const drawX = x + (TILE_W - drawW) / 2;
          const drawY = y + (TILE_H - drawH) / 2;
          ctx.drawImage(img, drawX, drawY, drawW, drawH);
        }

        drawBadge(ctx, item.label, x + 4, y + 4, accent);
      });

      sheets.push(canvas.toDataURL("image/jpeg", 0.82));
    } finally {
      releaseCanvas(canvas);
    }
  }

  return sheets;
}

interface SmartMatchApiResponse {
  readonly ok?: boolean;
  readonly error?: string;
  readonly model?: string;
  readonly matches?: ReadonlyArray<{
    readonly photoIndex: number;
    readonly candidates: readonly SmartMatchCandidate[];
  }>;
}

/**
 * Runs multimodal smart matching for unlocked photos within the selected theme,
 * then executes global min-cost max-flow assignment to avoid repeating variants.
 */
export async function runThemeSmartMatchClient(options: {
  readonly themeName: string;
  readonly photos: readonly SmartMatchPhotoRef[];
  readonly variants: readonly SmartMatchVariantRef[];
  readonly lockedVariantIds?: readonly string[];
  readonly signal?: AbortSignal;
  readonly onProgress?: (message: string) => void;
}): Promise<SmartMatchBatchOutcome> {
  const { themeName, photos, variants, lockedVariantIds, signal, onProgress } = options;
  if (photos.length === 0 || variants.length < 2) {
    return { assignments: [], uniqueVariantCount: 0, reusedCount: 0 };
  }

  onProgress?.("正在整理客片与主题参考图...");
  const variantSheets = await renderContactSheets({
    items: variants.map((v, idx) => ({ label: `V${idx + 1}`, imageUrl: v.imageUrl })),
    titlePrefix: `参考场景 · ${themeName}`,
    accent: "variant",
  });

  if (signal?.aborted) {
    throw new DOMException("已取消智能匹配", "AbortError");
  }

  const totalBatches = Math.ceil(photos.length / MAX_PHOTOS_PER_REQUEST);
  const allPhotoScores: SmartMatchPhotoScores[] = [];
  let usedModel: string | undefined;

  for (let batchIdx = 0; batchIdx < totalBatches; batchIdx += 1) {
    if (signal?.aborted) {
      throw new DOMException("已取消智能匹配", "AbortError");
    }

    const batchStart = batchIdx * MAX_PHOTOS_PER_REQUEST;
    const batchPhotos = photos.slice(batchStart, batchStart + MAX_PHOTOS_PER_REQUEST);
    onProgress?.(
      totalBatches > 1
        ? `AI 正在分析构图与角度（第 ${batchIdx + 1}/${totalBatches} 批）...`
        : `AI 正在分析 ${photos.length} 张客片的构图、姿势与角度...`
    );

    const photoSheets = await renderContactSheets({
      items: batchPhotos.map((p, idx) => ({ label: `P${idx + 1}`, imageUrl: p.imageUrl })),
      titlePrefix: "客片原图",
      accent: "photo",
    });

    if (signal?.aborted) {
      throw new DOMException("已取消智能匹配", "AbortError");
    }

    const response = await sessionFetch("/api/theme/smart-match", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        themeName,
        photoCount: batchPhotos.length,
        variantCount: variants.length,
        photoImages: photoSheets,
        variantImages: variantSheets,
      }),
      cache: "no-store",
      signal,
    });

    const data = (await response.json().catch(() => null)) as SmartMatchApiResponse | null;
    if (!response.ok || !data?.ok || !Array.isArray(data.matches)) {
      throw new Error(data?.error || "智能匹配失败，请稍后重试");
    }

    usedModel = data.model ?? usedModel;
    const batchMatchMap = new Map<number, readonly SmartMatchCandidate[]>();
    for (const entry of data.matches) {
      batchMatchMap.set(entry.photoIndex, entry.candidates);
    }

    batchPhotos.forEach((photo, localIdx) => {
      allPhotoScores.push({
        photoId: photo.id,
        candidates: batchMatchMap.get(localIdx) ?? [],
      });
    });
  }

  // Count already manually locked variants in the current theme so unlocked photos avoid them too.
  const variantIndexById = new Map<string, number>();
  variants.forEach((v, idx) => variantIndexById.set(v.id, idx));
  const lockedVariantCounts = new Map<number, number>();
  for (const variantId of lockedVariantIds ?? []) {
    const idx = variantIndexById.get(variantId);
    if (idx !== undefined) {
      lockedVariantCounts.set(idx, (lockedVariantCounts.get(idx) ?? 0) + 1);
    }
  }

  onProgress?.("正在为整组客片分配不重复参考场景...");
  const solved = solveThemeSmartMatch({
    photos: allPhotoScores,
    variantCount: variants.length,
    lockedVariantCounts,
  });

  const usedVariantSet = new Set<number>();
  let reusedCount = 0;
  const assignments: SmartMatchResolvedItem[] = solved.map((item) => {
    usedVariantSet.add(item.variantIndex);
    if (item.reused) reusedCount += 1;
    const variant = variants[item.variantIndex] ?? variants[0];
    return {
      photoId: item.photoId,
      variantId: variant.id,
      variantIndex: item.variantIndex,
      score: item.score,
      reason: item.reason,
      reused: item.reused,
    };
  });

  return {
    assignments,
    uniqueVariantCount: usedVariantSet.size,
    reusedCount,
    model: usedModel,
  };
}
