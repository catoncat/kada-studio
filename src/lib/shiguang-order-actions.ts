import { executeKadaGenerate, type KadaGenerateResult } from "@/lib/ai-client";
import { readDataUrlDimensions } from "@/lib/direct-assets";
import { readImageDimensions } from "@/lib/idb";
import {
  discardUnusedSaveTarget,
  pickSaveTarget,
  writeBlobToSaveTarget,
} from "@/lib/export-save";
import { releaseCanvas } from "@/lib/image-memory";
import {
  DEFAULT_SHIGUANG_FRAME_CROP,
  getShiguangStyleById,
  type ShiguangOrderState,
  type ShiguangShopRecipe,
} from "@/data/shiguang-catalog";
import {
  renderShiguangSceneToCanvas,
  type ResolvedShiguangAssets,
} from "@/lib/shiguang-compositor";
import { normalizeOutsideCutout, type CutoutResult } from "@/lib/shiguang-matting";
import {
  buildShiguangDeliveryZip,
  encodeShiguangPrintJpeg,
  verifyShiguangPrintJpeg,
} from "@/lib/shiguang-jpeg";
import {
  buildInAppGazeFixPrompt,
  buildInAppOutsideFigurePrompt,
  buildInAppStrictMattingPrompt,
  buildInAppTextEditPrompt,
  type GazeVectorSummary,
} from "@/lib/shiguang-prompts";
import type { AspectRatioOption, KadaSettings, TaskScope } from "@/types/kada";
import type { CreateDeliverableInput } from "@/store/kada-store";

function formatLocalTimestamp(d = new Date()): string {
  const pad2 = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}${pad2(d.getHours())}${pad2(d.getMinutes())}`;
}

function sanitizeFileTag(raw: string): string {
  return raw.trim().replace(/[\\/:*?"<>|\s]+/g, "").slice(0, 24);
}

export function hasOrderMeaningfulChanges(order: ShiguangOrderState): boolean {
  return Boolean(
    order.mainPhotoUrl ||
      order.secondaryPhotoUrl ||
      order.secondRefUrl ||
      order.cutoutDataUrl ||
      order.customerName.trim() ||
      (order.signature.kind === "font" && order.signature.text.trim()) ||
      (order.signature.kind === "uploaded" && order.signature.imageDataUrl),
  );
}

export function buildShopRecipeFromOrder(
  order: ShiguangOrderState,
  name: string,
): ShiguangShopRecipe {
  const styleId =
    order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId;
  const style = getShiguangStyleById(styleId);
  const copyNo =
    order.copy.kind === "stock" ? order.copy.copyNo : style.recommendedCopyNo;
  const sigFontId =
    order.signature.kind === "font" ? order.signature.fontId : "zhimangxing";
  const sigPresetId =
    order.signature.kind === "font" ? order.signature.presetId : "A03";
  return {
    id: `rcp_${Date.now().toString(36)}`,
    name: name.trim() || `${style.id} ${style.label} 配方`,
    createdAt: Date.now(),
    wallStyleId: styleId,
    wallTone: order.wallTone ? { ...order.wallTone } : undefined,
    framePresetId: order.framePresetId,
    frameLayout: order.frameLayout ?? "single",
    frameShape: order.frameShape ?? "rect",
    frameTone: order.frameTone ? { ...order.frameTone } : undefined,
    frameFit: order.frameFit,
    copyNo,
    figureSource: order.figureSource,
    placement: { ...order.placement },
    shadows: { ...order.shadows },
    signatureFontId: sigFontId,
    signaturePresetId: sigPresetId,
    mount: { ...order.mount },
  };
}

export function applyShopRecipeToOrder(
  prev: ShiguangOrderState,
  recipe: ShiguangShopRecipe,
  forNextCustomer = false,
  nextOrderNo = "",
): ShiguangOrderState {
  const style = getShiguangStyleById(recipe.wallStyleId);
  const now = Date.now();
  return {
    ...prev,
    projectId: forNextCustomer ? `sg_${now.toString(36)}` : prev.projectId,
    auto: forNextCustomer ? undefined : prev.auto,
    title: `${style.id} ${style.label}`,
    customerName: forNextCustomer ? "" : prev.customerName,
    orderNo: forNextCustomer ? nextOrderNo.trim() : prev.orderNo,
    createdAt: forNextCustomer ? now : prev.createdAt,
    updatedAt: now,
    mainPhotoUrl: forNextCustomer ? "" : prev.mainPhotoUrl,
    mainPhotoName: forNextCustomer ? "" : prev.mainPhotoName,
    mainPhotoRawId: forNextCustomer ? undefined : prev.mainPhotoRawId,
    secondaryPhotoUrl: forNextCustomer ? "" : prev.secondaryPhotoUrl,
    secondaryPhotoName: forNextCustomer ? "" : prev.secondaryPhotoName,
    secondaryPhotoRawId: forNextCustomer ? undefined : prev.secondaryPhotoRawId,
    secondaryFrameCrop: forNextCustomer ? { ...DEFAULT_SHIGUANG_FRAME_CROP } : prev.secondaryFrameCrop,
    frameLayout: recipe.frameLayout ?? prev.frameLayout ?? "single",
    frameShape: recipe.frameShape ?? prev.frameShape ?? "rect",
    frameFit: recipe.frameFit,
    frameCrop: forNextCustomer ? { ...DEFAULT_SHIGUANG_FRAME_CROP } : prev.frameCrop,
    wall: { kind: "builtin", styleId: style.id },
    wallTone: recipe.wallTone ? { ...recipe.wallTone } : undefined,
    framePresetId: recipe.framePresetId,
    frameTone: recipe.frameTone ? { ...recipe.frameTone } : undefined,
    copy: { kind: "stock", copyNo: recipe.copyNo },
    figureSource: recipe.figureSource,
    secondRefUrl: forNextCustomer ? "" : prev.secondRefUrl,
    secondRefName: forNextCustomer ? "" : prev.secondRefName,
    cutoutDataUrl: forNextCustomer ? "" : prev.cutoutDataUrl,
    cutoutSourceLabel: forNextCustomer ? "" : prev.cutoutSourceLabel,
    edgeRefine: { shrinkPx: 0, featherPx: 0 },
    placement: { ...recipe.placement },
    eyesIn: forNextCustomer ? null : prev.eyesIn,
    eyesOut: forNextCustomer ? null : prev.eyesOut,
    shadows: { ...recipe.shadows },
    signature: {
      kind: "font",
      text: forNextCustomer || prev.signature.kind !== "font" ? "" : prev.signature.text,
      fontId: recipe.signatureFontId,
      presetId: recipe.signaturePresetId,
      renderedDataUrl: forNextCustomer || prev.signature.kind !== "font" ? "" : prev.signature.renderedDataUrl,
      followCopyInk: true,
    },
    mount: { ...recipe.mount },
  };
}

function isWideShiguangFigure(order: ShiguangOrderState): boolean {
  return (
    order.edition === "newborn-wedding" ||
    order.edition === "newborn-maternity" ||
    order.placement.standingZone === "couple"
  );
}

async function resolveShiguangMattingRatio(
  order: ShiguangOrderState,
  sourceDataUrl: string,
): Promise<AspectRatioOption> {
  if (!isWideShiguangFigure(order)) return "auto";
  const parsed = readDataUrlDimensions(sourceDataUrl);
  const dims = parsed ?? (await readImageDimensions(sourceDataUrl));
  if (!dims || dims.width <= 0 || dims.height <= 0 || dims.width / dims.height < 0.75) {
    return order.edition === "newborn-wedding" ? "1:1" : "3:4";
  }
  return "auto";
}

function resolveShiguangOutsideFigureRatio(order: ShiguangOrderState): AspectRatioOption {
  if (order.edition === "newborn-wedding") return "1:1";
  if (isWideShiguangFigure(order)) return "3:4";
  return "2:3";
}

export class ShiguangFigureResultUnknown extends Error {
  constructor(readonly requestId: string | undefined, cause?: unknown) {
    super("本次全身照结果待确认", { cause });
  }
}

async function normalizeGeneratedFigure(res: KadaGenerateResult, fallbackMessage: string): Promise<CutoutResult> {
  if (res.code === "RESULT_UNKNOWN") throw new ShiguangFigureResultUnknown(res.requestId, res.error);
  if (!res.success || !res.resultUrl) throw new Error(res.error || fallbackMessage);
  try {
    return await normalizeOutsideCutout(res.resultUrl);
  } catch (error) {
    throw new ShiguangFigureResultUnknown(res.requestId, error);
  }
}

export async function generateAiOutsideFigureCutout(
  order: ShiguangOrderState,
  gazeSummary: GazeVectorSummary | null,
  settings: KadaSettings,
  onStatusChange?: (status: string | undefined) => void,
): Promise<CutoutResult> {
  const primarySource = order.secondRefUrl || order.mainPhotoUrl;
  if (!primarySource) {
    throw new Error("请先在「01 原片」导入主照片，或上传第二张客片");
  }
  const hasSecond = Boolean(order.secondRefUrl && order.mainPhotoUrl);
  const prompt = buildInAppOutsideFigurePrompt(order, gazeSummary, hasSecond);
  const res = await executeKadaGenerate(
    {
      mode: "shiguang-cutout",
      sourceDataUrl: primarySource,
      referenceDataUrls: hasSecond ? [order.mainPhotoUrl] : [],
      prompt,
      ratio: resolveShiguangOutsideFigureRatio(order),
      resolution: "4K",
      onStatusChange,
      telemetry: { workspace: "shiguang", mode: "shiguang-cutout" },
    },
    settings,
  );
  return normalizeGeneratedFigure(res, "AI 框外人物生成未返回有效图像");
}

export async function generateAiStrictMattingCutout(
  order: ShiguangOrderState,
  settings: KadaSettings,
  onStatusChange?: (status: string | undefined) => void,
): Promise<CutoutResult> {
  const primarySource = order.secondRefUrl || order.mainPhotoUrl;
  if (!primarySource) {
    throw new Error("请先在「01 原片」导入主照片，或上传第二张全身客片");
  }
  const prompt = buildInAppStrictMattingPrompt(order);
  const res = await executeKadaGenerate(
    {
      mode: "shiguang-cutout",
      sourceDataUrl: primarySource,
      prompt,
      ratio: await resolveShiguangMattingRatio(order, primarySource),
      resolution: "4K",
      onStatusChange,
      telemetry: { workspace: "shiguang", mode: "shiguang-cutout" },
    },
    settings,
  );
  return normalizeGeneratedFigure(res, "AI 锁姿高保真精抠未返回有效图像");
}

export async function generateAiGazeFixedCutout(
  order: ShiguangOrderState,
  gazeSummary: GazeVectorSummary | null,
  settings: KadaSettings,
): Promise<CutoutResult> {
  if (!order.cutoutDataUrl) {
    throw new Error("请先生成或导入框外人物");
  }
  const prompt = buildInAppGazeFixPrompt(order, gazeSummary);
  const res = await executeKadaGenerate(
    {
      mode: "shiguang-cutout",
      sourceDataUrl: order.cutoutDataUrl,
      prompt,
      ratio: "auto",
      resolution: "4K",
      telemetry: { workspace: "shiguang", mode: "shiguang-cutout" },
    },
    settings,
  );
  if (!res.success || !res.resultUrl) {
    throw new Error(res.error || "AI 视线纠偏未返回有效图像");
  }
  return normalizeOutsideCutout(res.resultUrl);
}

export async function renderShiguangCompositeReference(
  order: ShiguangOrderState,
  assets: ResolvedShiguangAssets,
): Promise<string> {
  if (typeof document === "undefined") return "";
  const canvas = document.createElement("canvas");
  canvas.width = 1600;
  canvas.height = 800;
  try {
    renderShiguangSceneToCanvas(canvas, "crosspage", order, assets, {
      showGazeGuide: false,
      showSeamGuide: false,
      previewBg: "wall",
    });
    return canvas.toDataURL("image/jpeg", 0.9);
  } catch {
    return "";
  } finally {
    releaseCanvas(canvas);
  }
}

export async function generateAiTextEditCutout(
  order: ShiguangOrderState,
  instruction: string,
  sceneDataUrl: string,
  settings: KadaSettings,
  onStatusChange?: (status: string | undefined) => void,
): Promise<CutoutResult> {
  if (!order.cutoutDataUrl) {
    throw new Error("请先生成或导入框外人物");
  }
  const trimmed = instruction.trim();
  if (!trimmed) {
    throw new Error("请先填写要修改的内容");
  }
  const prompt = buildInAppTextEditPrompt(order, trimmed);
  const res = await executeKadaGenerate(
    {
      mode: "shiguang-cutout",
      sourceDataUrl: order.cutoutDataUrl,
      referenceDataUrls: sceneDataUrl ? [sceneDataUrl] : [],
      prompt,
      ratio: "auto",
      resolution: "4K",
      onStatusChange,
      telemetry: { workspace: "shiguang", mode: "shiguang-cutout" },
    },
    settings,
  );
  if (!res.success || !res.resultUrl) {
    throw new Error(res.error || "AI 文字调整未返回有效图像");
  }
  return normalizeOutsideCutout(res.resultUrl);
}

export const SHIGUANG_PRINT_SIZE = {
  vertical: { width: 2400, height: 3000 },
  crosspage: { width: 7200, height: 3600 },
};

export async function renderVerifiedPrintSingleBlob(
  kind: "vertical" | "crosspage",
  order: ShiguangOrderState,
  assets: ResolvedShiguangAssets,
): Promise<Blob> {
  const size = SHIGUANG_PRINT_SIZE[kind];
  const canvas = document.createElement("canvas");
  Object.assign(canvas, size);
  try {
    renderShiguangSceneToCanvas(canvas, kind, order, assets, {
      showGazeGuide: false,
      showSeamGuide: false,
      previewBg: "wall",
    });
    const blob = await encodeShiguangPrintJpeg(canvas);
    await verifyShiguangPrintJpeg(blob, size.width, size.height);
    return blob;
  } finally {
    releaseCanvas(canvas);
  }
}

export async function renderVerifiedPrintDualBlobs(
  order: ShiguangOrderState,
  assets: ResolvedShiguangAssets,
): Promise<{ readonly verticalBlob: Blob; readonly crossPageBlob: Blob }> {
  const verticalBlob = await renderVerifiedPrintSingleBlob("vertical", order, assets);
  const crossPageBlob = await renderVerifiedPrintSingleBlob("crosspage", order, assets);
  return { verticalBlob, crossPageBlob };
}

export async function downloadPrintDualZip(
  order: ShiguangOrderState,
  assets: ResolvedShiguangAssets,
  options?: { readonly askLocation?: boolean },
): Promise<string | null> {
  const rawTagParts = [order.orderNo.trim(), order.customerName.trim()].filter(
    (part, idx, arr) => Boolean(part) && arr.indexOf(part) === idx,
  );
  const customerTag = sanitizeFileTag(rawTagParts.join("-"));
  const styleTag = sanitizeFileTag(order.title) || "时光对望";
  const stamp = formatLocalTimestamp();
  const suggestedName = customerTag
    ? `时光对望-${customerTag}-${styleTag}-${stamp}.zip`
    : `时光对望-${styleTag}-${stamp}.zip`;
  const target = await pickSaveTarget(suggestedName, {
    askLocation: options?.askLocation,
  });
  if (target.status === "cancelled") return null;

  try {
    const { verticalBlob, crossPageBlob } = await renderVerifiedPrintDualBlobs(order, assets);
    const zipBlob = await buildShiguangDeliveryZip({ verticalBlob, crossPageBlob });
    const saved = await writeBlobToSaveTarget(target, zipBlob);
    const vMb = (verticalBlob.size / (1024 * 1024)).toFixed(2);
    const hMb = (crossPageBlob.size / (1024 * 1024)).toFixed(2);
    return `已导出 ${saved.filename}（竖版 2400×3000 ${vMb}MB · 跨页 7200×3600 ${hMb}MB · sRGB 120px/cm）`;
  } catch (err) {
    await discardUnusedSaveTarget(target);
    throw err;
  }
}

export async function downloadPrintSingleJpeg(
  kind: "vertical" | "crosspage",
  order: ShiguangOrderState,
  assets: ResolvedShiguangAssets,
  options?: { readonly askLocation?: boolean },
): Promise<string | null> {
  const suggestedName =
    kind === "vertical" ? "01-无字摆台-20x25cm.jpg" : "02-相册跨页-60x30cm.jpg";
  const target = await pickSaveTarget(suggestedName, {
    askLocation: options?.askLocation,
  });
  if (target.status === "cancelled") return null;

  try {
    const blob = await renderVerifiedPrintSingleBlob(kind, order, assets);
    const saved = await writeBlobToSaveTarget(target, blob);
    return saved.filename;
  } catch (err) {
    await discardUnusedSaveTarget(target);
    throw err;
  }
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("读取成片数据失败"));
    reader.readAsDataURL(blob);
  });
}

export async function buildShiguangDeliverableInputs(
  order: ShiguangOrderState,
  assets: ResolvedShiguangAssets,
  scope: TaskScope,
): Promise<CreateDeliverableInput[]> {
  const { verticalBlob, crossPageBlob } = await renderVerifiedPrintDualBlobs(order, assets);
  const [vUrl, hUrl] = await Promise.all([blobToDataUrl(verticalBlob), blobToDataUrl(crossPageBlob)]);
  const identity = [order.orderNo.trim(), order.customerName.trim()]
    .filter((part, idx, arr) => Boolean(part) && arr.indexOf(part) === idx)
    .join(" · ");
  const tag = identity ? `${identity} · ${order.title}` : order.title;
  return [
    {
      title: `时光对望摆台 · ${tag}`,
      sourceName: "01-无字摆台-20x25cm.jpg",
      sourceWorkspace: "shiguang",
      scope,
      dataUrl: vUrl,
      width: 2400,
      height: 3000,
      stage: "e1-gen",
      label: "20×25 无字摆台",
      recipe: { workspace: "shiguang", mode: "shiguang-vertical", ratio: "4:5" },
      originRawId: order.mainPhotoRawId,
      originFaceUrl: order.mainPhotoUrl,
    },
    {
      title: `时光对望跨页 · ${tag}`,
      sourceName: "02-相册跨页-60x30cm.jpg",
      sourceWorkspace: "shiguang",
      scope,
      dataUrl: hUrl,
      width: 7200,
      height: 3600,
      stage: "e1-gen",
      label: "60×30 相册跨页",
      recipe: { workspace: "shiguang", mode: "shiguang-crosspage", ratio: "2:1" },
      originRawId: order.mainPhotoRawId,
      originFaceUrl: order.mainPhotoUrl,
    },
  ];
}
