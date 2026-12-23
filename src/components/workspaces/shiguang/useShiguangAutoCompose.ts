"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  createInitialShiguangOrder,
  createInitialShiguangOrderForEdition,
  getShiguangCopyByNo,
  getShiguangStyleById,
  type ShiguangOrderState,
} from "@/data/shiguang-catalog";
import type { ShiguangWallLibrary } from "@/data/shiguang-wall-cards";
import { promoteImageUrlToObjectUrl, releaseCanvas } from "@/lib/image-memory";
import { editionFor, lookPatch, planLooks, type ShiguangClothing } from "@/lib/shiguang-auto-plan";
import { measureClothing } from "@/lib/shiguang-clothing";
import {
  computeGazeVectorSummary,
  computeSceneGeometry,
  renderShiguangSceneToCanvas,
  type ResolvedShiguangAssets,
} from "@/lib/shiguang-compositor";
import { computeSubjectCenteredFrameCrop, getShiguangFrameInnerAspect } from "@/lib/shiguang-frame-crop";
import {
  captureShiguangPreviewThumb,
  loadShiguangProject,
  saveShiguangProject,
  type SavedShiguangProjectSummary,
} from "@/lib/shiguang-idb";
import {
  requestJevCutoutQc,
  requestJevGazeQc,
  requestJevPairRead,
  requestJevPhotoPrefill,
} from "@/lib/shiguang-jev-client";
import { loadHtmlImage } from "@/lib/shiguang-matting";
import {
  generateAiOutsideFigureCutout,
  generateAiStrictMattingCutout,
  ShiguangFigureResultUnknown,
} from "@/lib/shiguang-order-actions";
import { renderFontSignatureToPng } from "@/lib/shiguang-typography";
import type { KadaSettings } from "@/types/kada";
import type { ShiguangJevPhotoPrefillResponse } from "@/types/shiguang-jev";

export interface AutoPhoto {
  readonly url: string;
  readonly name: string;
  readonly rawId?: string;
}

const AUTO_CUTOUT_LABEL = "AI 自动出片";
const GAZE_ISSUE = "眼神没有看向画框";

/** 衣服颜色以框外人物为准；它是黑白灰时，用框内照片里的彩色衣服来定背景色调。 */
function mergeClothing(outside: ShiguangClothing | null, framed: ShiguangClothing | null): ShiguangClothing | null {
  if (!outside) return framed;
  if (outside.hue !== null || !framed || framed.hue === null) return outside;
  return { ...outside, label: `${outside.label}配${framed.label}`, hue: framed.hue, chroma: framed.chroma };
}

async function buildAutoOrder(
  photos: readonly [AutoPhoto, AutoPhoto],
  assignRoles: boolean,
  customerName: string,
  library: ShiguangWallLibrary,
  projectId: string | undefined,
): Promise<ShiguangOrderState> {
  const [reads, read] = await Promise.all([
    Promise.all(photos.map((photo) => requestJevPhotoPrefill(photo.url))),
    requestJevPairRead(photos[0].url, photos[1].url),
  ]);
  const isFullBody = (res: ShiguangJevPhotoPrefillResponse) => res.recommendedFigureSource === "ai-matting";
  // 两张一起拖进来时，露出全身的那张放框外。
  const swap = assignRoles && isFullBody(reads[0]) && !isFullBody(reads[1]);
  const [framed, outside] = swap ? [photos[1], photos[0]] : photos;
  const [framedRead, outsideRead] = swap ? [reads[1], reads[0]] : reads;

  const [framedImg, outsideCloth, framedCloth] = await Promise.all([
    loadHtmlImage(framed.url),
    measureClothing(outside.url, outsideRead.mainSubjectBox ?? null, outsideRead.mainEyesCenter ?? null),
    measureClothing(framed.url, framedRead.mainSubjectBox ?? null, framedRead.mainEyesCenter ?? null),
  ]);
  const clothing = mergeClothing(outsideCloth, framedCloth);
  const looks = planLooks(library, read, clothing);

  const outsideIsGroup = outsideRead.peopleKind === "group";
  const edition = editionFor(read, outsideIsGroup);
  const base = edition === "standard"
    ? createInitialShiguangOrder("01", projectId)
    : createInitialShiguangOrderForEdition(edition, looks[0].wallId, projectId);
  const peopleKind = framedRead.peopleKind ?? "single";
  const eyesIn = framedRead.mainEyesCenter ?? null;
  const direction = framedRead.suggestedDirection ?? "front";
  // 已经侧身看向一边的全身照直接抠图；正对镜头的要重摆姿势，否则怎么抠都不会对望。
  const outsideTurn = outsideRead.suggestedDirection;
  const canKeepPose = isFullBody(outsideRead) &&
    (edition !== "standard" || outsideTurn === "left" || (outsideTurn === "right" && !outsideRead.hasReadableTextRisk));
  const patch = lookPatch(looks[0]);
  const frameFit = edition === "standard" && peopleKind === "group" ? "contain" : "cover";
  const signaturePng = customerName && base.signature.kind === "font"
    ? await renderFontSignatureToPng(customerName, base.signature.fontId, base.signature.presetId)
    : "";

  return {
    ...base,
    ...patch,
    edition,
    auto: { read, clothing, looks },
    customerName,
    mainPhotoUrl: framed.url,
    mainPhotoName: framed.name,
    mainPhotoRawId: framed.rawId,
    secondRefUrl: outside.url,
    secondRefName: outside.name,
    peopleKind,
    faceDirection: direction === "left" && framedRead.hasReadableTextRisk ? "front" : direction,
    frameFit,
    frameCrop: (frameFit === "cover" && computeSubjectCenteredFrameCrop({
      mainPhotoW: framedImg.naturalWidth,
      mainPhotoH: framedImg.naturalHeight,
      frameAspect: getShiguangFrameInnerAspect(looks[0].framePresetId),
      subjectBox: framedRead.mainSubjectBox,
      eyesIn,
    })) || base.frameCrop,
    eyesIn,
    figureSource: canKeepPose ? "ai-matting" : "ai",
    placement: {
      ...base.placement,
      mirror: canKeepPose && edition === "standard" && outsideTurn === "right",
      standingZone: outsideIsGroup ? "couple" : "single",
    },
    signature: base.signature.kind === "font"
      ? { ...base.signature, text: customerName, renderedDataUrl: signaturePng }
      : base.signature,
  };
}

async function loadSceneAssets(order: ShiguangOrderState, cutoutUrl: string): Promise<ResolvedShiguangAssets> {
  const style = getShiguangStyleById(order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId);
  const [wallImg, mainPhotoImg, cutoutImg, copyMaskImg] = await Promise.all([
    loadHtmlImage(style.wallUrl),
    loadHtmlImage(order.mainPhotoUrl),
    cutoutUrl ? loadHtmlImage(cutoutUrl) : null,
    order.copy.kind === "stock" ? loadHtmlImage(getShiguangCopyByNo(order.copy.copyNo).maskUrl) : null,
  ]);
  return { wallImg, mainPhotoImg, cutoutImg, copyMaskImg, signatureImg: null };
}

interface FigureCheck {
  /** null 表示 Jev 没能检查。 */
  readonly issues: readonly string[] | null;
  readonly thumb: string;
}

async function checkFigure(order: ShiguangOrderState): Promise<FigureCheck> {
  const assets = await loadSceneAssets(order, order.cutoutDataUrl);
  const canvas = document.createElement("canvas");
  canvas.width = 1600;
  canvas.height = 800;
  try {
    renderShiguangSceneToCanvas(canvas, "crosspage", order, assets, {
      showGazeGuide: false, showSeamGuide: false, previewBg: "wall",
    });
    const thumb = captureShiguangPreviewThumb(canvas);
    const [cutout, gaze] = await Promise.all([
      requestJevCutoutQc(order.cutoutDataUrl, order.secondRefUrl),
      // 上门新生儿的合影本来就看镜头，不查眼神。
      order.edition === "standard"
        ? requestJevGazeQc(canvas, computeSceneGeometry(canvas.width, canvas.height, order, assets))
        : null,
    ]);
    if (!cutout.available || (gaze && !gaze.available)) return { issues: null, thumb };
    const issues = [
      (cutout.garmentEatenProb ?? 0) >= 0.5 && "衣服或头发有缺损",
      (cutout.backdropRemnantProb ?? 0) >= 0.5 && "边缘残留了原来的背景",
      (cutout.feetGroundedProb ?? 1) < 0.5 && "脚没有完整露出",
      (cutout.samePersonProb ?? 1) < 0.5 && "长相和原片不够像",
      gaze && ((gaze.lookingAtCameraProb ?? 0) >= 0.55 || (gaze.gazeTowardFrameProb ?? 1) < 0.5) && GAZE_ISSUE,
    ].filter((issue) => typeof issue === "string");
    return { issues, thumb };
  } finally {
    releaseCanvas(canvas);
  }
}

/**
 * 两张照片进、成片出：先排好墙、背景色、文案、画框，让人马上看到效果，
 * 再生成框外人物；检查不通过自动重做一次，仍不通过就说明问题，由人决定。
 */
export function useShiguangAutoCompose({
  accountId, settings, library, order, resetOrderClean, setFreshCutout, setOrder,
  onFigureUnknown, onProjectSaved, projects, onReady,
}: {
  readonly accountId: string;
  readonly settings: KadaSettings;
  readonly library: ShiguangWallLibrary | null;
  readonly order: ShiguangOrderState;
  readonly resetOrderClean: (next: ShiguangOrderState) => void;
  readonly setFreshCutout: (url: string, label: string, extra?: Partial<ShiguangOrderState>) => void;
  readonly setOrder: React.Dispatch<React.SetStateAction<ShiguangOrderState>>;
  readonly onFigureUnknown: (projectId: string, requestId: string | undefined) => void;
  readonly onProjectSaved: (summary: SavedShiguangProjectSummary) => void;
  readonly projects: readonly SavedShiguangProjectSummary[];
  readonly onReady: () => void;
}) {
  const [reading, setReading] = useState(false);
  const [runs, setRuns] = useState<Readonly<Record<string, string | undefined>>>({});
  const running = useRef(new Set<string>());
  const latest = useRef({ order, projects });
  useEffect(() => {
    latest.current = { order, projects };
  }, [order, projects]);

  /** 生成要等一会儿，期间可能已经切到下一单，所以按制作单编号写回。 */
  const updateProject = useCallback(async (
    projectId: string,
    update: (current: ShiguangOrderState) => { cutoutUrl?: string; patch?: Partial<ShiguangOrderState> } | null,
    thumb: string,
  ) => {
    const open = latest.current.order;
    const isOpen = open.projectId === projectId;
    const current = isOpen ? open : await loadShiguangProject(accountId, projectId);
    const next = current && update(current);
    if (!current || !next) return;
    if (isOpen && next.cutoutUrl) setFreshCutout(next.cutoutUrl, AUTO_CUTOUT_LABEL, next.patch);
    else if (isOpen && next.patch) setOrder((prev) => (prev.projectId === projectId ? { ...prev, ...next.patch } : prev));
    // 打开着的单子也直接存一次：人可能停在首页，那里不会自动保存。
    const saved = {
      ...current, ...next.patch,
      ...(next.cutoutUrl
        ? { cutoutDataUrl: next.cutoutUrl, cutoutSourceLabel: AUTO_CUTOUT_LABEL, edgeRefine: { shrinkPx: 0, featherPx: 0 }, eyesOut: null }
        : {}),
    };
    const known = latest.current.projects.find((item) => item.projectId === projectId)?.previewThumbUrl;
    onProjectSaved(await saveShiguangProject(accountId, saved, thumb || known || ""));
  }, [accountId, onProjectSaved, setFreshCutout, setOrder]);

  const runFigure = useCallback(async (start: ShiguangOrderState, mayRedo: boolean) => {
    const { projectId } = start;
    if (running.current.has(projectId)) return;
    running.current.add(projectId);
    const show = (label: string | undefined) => setRuns((prev) => ({ ...prev, [projectId]: label }));
    let work = start;
    let delivered: { readonly issues: readonly string[] | null } | null = null;
    let note: string | undefined;
    try {
      const gaze = computeGazeVectorSummary(start, await loadSceneAssets(start, ""));
      for (const attempt of mayRedo ? [1, 2] : [1]) {
        const stage = attempt === 1 ? "正在生成框外人物" : "检查没通过，正在重做一次";
        show(stage);
        const onStatus = (status: string | undefined) => {
          if (status && status !== "正在生成") show(`${stage}（${status}）`);
        };
        const result = work.figureSource === "ai-matting"
          ? await generateAiStrictMattingCutout(work, settings, onStatus)
          : await generateAiOutsideFigureCutout(work, gaze, settings, onStatus);
        const cutoutUrl = promoteImageUrlToObjectUrl(result.dataUrl) || result.dataUrl;
        // 第一张先放上去让人看到，检查在后面跑。
        if (attempt === 1) await updateProject(projectId, () => ({ cutoutUrl }), "");
        show("AI 正在检查人物");
        const checked = await checkFigure({ ...work, cutoutDataUrl: cutoutUrl });
        const better = !delivered?.issues || !checked.issues || checked.issues.length <= delivered.issues.length;
        const kept: { readonly issues: readonly string[] | null } = delivered && !better ? delivered : checked;
        if (better) {
          await updateProject(projectId, (current) =>
            // 人已经自己换了人物图时不覆盖。
            current.cutoutSourceLabel === AUTO_CUTOUT_LABEL
              ? attempt === 1 ? {} : { cutoutUrl, patch: { figureSource: work.figureSource, placement: { ...current.placement, mirror: work.placement.mirror } } }
              : null, checked.thumb);
        }
        delivered = kept;
        note = kept.issues === null ? "AI 没能检查人物，请自己看一眼"
          : kept.issues.length > 0 ? `请留意：${kept.issues.join("、")}` : undefined;
        if (!checked.issues?.length) break;
        const repose = checked.issues.includes(GAZE_ISSUE);
        work = {
          ...work,
          ...(repose ? { figureSource: "ai" as const, placement: { ...work.placement, mirror: false } } : {}),
          extraFigureNotes: [start.extraFigureNotes.trim(), `上一次生成的问题：${checked.issues.join("、")}，这次务必避免`]
            .filter(Boolean).join("；"),
        };
      }
    } catch (error) {
      if (error instanceof ShiguangFigureResultUnknown) {
        onFigureUnknown(projectId, error.requestId);
        note = delivered ? "重做的结果待确认，先保留第一次的人物" : "人物结果待确认，请先核对是否已出片";
      } else {
        const reason = error instanceof Error ? error.message : "请稍后再试";
        note = delivered ? `重做没有成功，先保留第一次的人物。${note ?? ""}` : `人物没有生成：${reason}`;
      }
    } finally {
      running.current.delete(projectId);
      show(undefined);
    }
    await updateProject(projectId, (current) =>
      current.auto ? { patch: { auto: { ...current.auto, figureNote: note } } } : null, "").catch(() => {});
  }, [onFigureUnknown, settings, updateProject]);

  const start = useCallback(async (
    photos: readonly [AutoPhoto, AutoPhoto], assignRoles: boolean, customerName: string, projectId?: string,
  ) => {
    if (!library || reading) return;
    setReading(true);
    try {
      const next = await buildAutoOrder(photos, assignRoles, customerName.trim(), library, projectId);
      onProjectSaved(await saveShiguangProject(accountId, next, ""));
      resetOrderClean(next);
      latest.current = { ...latest.current, order: next };
      onReady();
      void runFigure(next, true);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "照片读取失败，请换一张再试");
    } finally {
      setReading(false);
    }
  }, [accountId, library, onProjectSaved, onReady, reading, resetOrderClean, runFigure]);

  return { reading, start, runFigure, runLabel: reading ? "AI 正在看照片" : runs[order.projectId] };
}
