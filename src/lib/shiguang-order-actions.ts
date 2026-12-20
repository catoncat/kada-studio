import { executeKadaGenerate } from "@/lib/ai-client";
import { triggerBrowserDownload } from "@/lib/idb";
import { releaseCanvas } from "@/lib/image-memory";
import type { ShiguangOrderState } from "@/data/shiguang-catalog";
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
  type GazeVectorSummary,
} from "@/lib/shiguang-prompts";
import type { KadaSettings, TaskScope } from "@/types/kada";
import type { CreateDeliverableInput } from "@/store/kada-store";

export async function generateAiOutsideFigureCutout(
  order: ShiguangOrderState,
  gazeSummary: GazeVectorSummary | null,
  settings: KadaSettings,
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
      ratio: "2:3",
      resolution: "2K",
      telemetry: { workspace: "shiguang", mode: "shiguang-cutout" },
    },
    settings,
  );
  if (!res.success || !res.resultUrl) {
    throw new Error(res.error || "AI 框外人物生成未返回有效图像");
  }
  return normalizeOutsideCutout(res.resultUrl);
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
      ratio: "2:3",
      resolution: "2K",
      telemetry: { workspace: "shiguang", mode: "shiguang-cutout" },
    },
    settings,
  );
  if (!res.success || !res.resultUrl) {
    throw new Error(res.error || "AI 视线纠偏未返回有效图像");
  }
  return normalizeOutsideCutout(res.resultUrl);
}

export async function renderVerifiedPrintDualBlobs(
  order: ShiguangOrderState,
  assets: ResolvedShiguangAssets,
): Promise<{ readonly verticalBlob: Blob; readonly crossPageBlob: Blob }> {
  const vCanvas = document.createElement("canvas");
  vCanvas.width = 2400;
  vCanvas.height = 3000;
  const hCanvas = document.createElement("canvas");
  hCanvas.width = 7200;
  hCanvas.height = 3600;
  try {
    renderShiguangSceneToCanvas(vCanvas, "vertical", order, assets, {
      showGazeGuide: false,
      showSeamGuide: false,
    });
    renderShiguangSceneToCanvas(hCanvas, "crosspage", order, assets, {
      showGazeGuide: false,
      showSeamGuide: false,
    });
    const [verticalBlob, crossPageBlob] = await Promise.all([
      encodeShiguangPrintJpeg(vCanvas),
      encodeShiguangPrintJpeg(hCanvas),
    ]);
    await Promise.all([
      verifyShiguangPrintJpeg(verticalBlob, 2400, 3000),
      verifyShiguangPrintJpeg(crossPageBlob, 7200, 3600),
    ]);
    return { verticalBlob, crossPageBlob };
  } finally {
    releaseCanvas(vCanvas);
    releaseCanvas(hCanvas);
  }
}

export async function downloadPrintDualZip(
  order: ShiguangOrderState,
  assets: ResolvedShiguangAssets,
): Promise<void> {
  const { verticalBlob, crossPageBlob } = await renderVerifiedPrintDualBlobs(order, assets);
  const zipBlob = await buildShiguangDeliveryZip({ verticalBlob, crossPageBlob });
  const url = URL.createObjectURL(zipBlob);
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12);
  triggerBrowserDownload(url, `时光对望-${order.title.replace(/\s+/g, "")}-${stamp}.zip`);
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export async function downloadPrintSingleJpeg(
  kind: "vertical" | "crosspage",
  order: ShiguangOrderState,
  assets: ResolvedShiguangAssets,
): Promise<string> {
  const { verticalBlob, crossPageBlob } = await renderVerifiedPrintDualBlobs(order, assets);
  const blob = kind === "vertical" ? verticalBlob : crossPageBlob;
  const filename = kind === "vertical" ? "01-无字摆台-20x25cm.jpg" : "02-相册跨页-60x30cm.jpg";
  const url = URL.createObjectURL(blob);
  triggerBrowserDownload(url, filename);
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return filename;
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
  return [
    {
      title: `时光对望摆台 · ${order.title}`,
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
      title: `时光对望跨页 · ${order.title}`,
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
