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
import { openShiguangAgent } from "@/lib/shiguang-agent-client";
import {
  editionFor, frameFor, lookPatch, planLooks,
  type ShiguangAutoPlan, type ShiguangClothing, type ShiguangFigureTry, type ShiguangLook,
} from "@/lib/shiguang-auto-plan";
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

/** 这一单正在做什么，制作过程和各处的等待提示都看它。 */
export interface ShiguangAutoActivity {
  readonly agent?: "pick" | "judge";
  readonly figure?: { readonly step: "make" | "check"; readonly since: number; readonly status?: string };
}

const AUTO_CUTOUT_LABEL = "AI 自动出片";
const GAZE_ISSUE = "眼神没有看向画框";

/** 衣服颜色以框外人物为准；它是黑白灰时，用框内照片里的彩色衣服来定背景色调。 */
function mergeClothing(outside: ShiguangClothing | null, framed: ShiguangClothing | null): ShiguangClothing | null {
  if (!outside) return framed;
  if (outside.hue !== null || !framed || framed.hue === null) return outside;
  return { ...outside, hue: framed.hue, chroma: framed.chroma };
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
    auto: { read, clothing, looks, trace: { figures: [] } },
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

/** 人自己动过墙、颜色、画框或文案，AI 就不再改这一单的版面。 */
function layoutKey({ wall, wallTone, mount, copy, framePresetId, frameTone }: ShiguangOrderState): string {
  return JSON.stringify([wall, wallTone, mount, copy, framePresetId, frameTone]);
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
  // 头部要裁出来单独看眼神，画布太小会糊。
  canvas.width = 3200;
  canvas.height = 1600;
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
    const issues = [
      (cutout.garmentEatenProb ?? 0) >= 0.5 && "衣服或头发有缺损",
      (cutout.backdropRemnantProb ?? 0) >= 0.5 && "边缘残留了原来的背景",
      (cutout.feetGroundedProb ?? 1) < 0.5 && "脚没有完整露出",
      (cutout.samePersonProb ?? 1) < 0.5 && "长相和原片不够像",
      gaze && ((gaze.lookingAtCameraProb ?? 0) >= 0.55 || (gaze.gazeTowardFrameProb ?? 1) < 0.5) && GAZE_ISSUE,
    ].filter((issue) => typeof issue === "string");
    // 有一项没查成时，另一项查出的问题照样算；什么都没查出就不能说没问题。
    const complete = cutout.available && (!gaze || gaze.available);
    return { issues: complete || issues.length > 0 ? issues : null, thumb };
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
  const [activities, setActivities] = useState<Readonly<Record<string, ShiguangAutoActivity | undefined>>>({});
  const running = useRef(new Set<string>());
  const agentRuns = useRef(new Map<string, Promise<void>>());
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const latest = useRef({ order, projects });
  useEffect(() => {
    latest.current = { order, projects };
  }, [order, projects]);
  const showActivity = useCallback((projectId: string, patch: ShiguangAutoActivity) => {
    setActivities((prev) => ({ ...prev, [projectId]: { ...prev[projectId], ...patch } }));
  }, []);

  const readProject = useCallback(async (projectId: string) => {
    const open = latest.current.order;
    return open.projectId === projectId ? open : loadShiguangProject(accountId, projectId);
  }, [accountId]);

  /** 生成要等一会儿，期间可能已经切到下一单，所以按制作单编号写回；选墙和出人物同时在跑，写回要排队。 */
  const updateProject = useCallback((
    projectId: string,
    update: (current: ShiguangOrderState) => { cutoutUrl?: string; patch?: Partial<ShiguangOrderState> } | null,
    thumb = "",
  ) => {
    const write = async () => {
      const current = await readProject(projectId);
      const next = current && update(current);
      if (!current || !next) return;
      const saved = {
        ...current, ...next.patch,
        ...(next.cutoutUrl
          ? { cutoutDataUrl: next.cutoutUrl, cutoutSourceLabel: AUTO_CUTOUT_LABEL, edgeRefine: { shrinkPx: 0, featherPx: 0 }, eyesOut: null }
          : {}),
      };
      if (latest.current.order.projectId === projectId) {
        if (next.cutoutUrl) setFreshCutout(next.cutoutUrl, AUTO_CUTOUT_LABEL, next.patch);
        else if (next.patch) setOrder((prev) => (prev.projectId === projectId ? { ...prev, ...next.patch } : prev));
        latest.current = { ...latest.current, order: saved };
      }
      // 打开着的单子也直接存一次：人可能停在首页，那里不会自动保存。
      const known = latest.current.projects.find((item) => item.projectId === projectId)?.previewThumbUrl;
      onProjectSaved(await saveShiguangProject(accountId, saved, thumb || known || ""));
    };
    const task = saving.current.then(write);
    saving.current = task.catch(() => {});
    return task;
  }, [accountId, onProjectSaved, readProject, setFreshCutout, setOrder]);
  const updatePlan = useCallback((projectId: string, patch: (plan: ShiguangAutoPlan) => Partial<ShiguangAutoPlan>) =>
    updateProject(projectId, ({ auto }) => (auto ? { patch: { auto: { ...auto, ...patch(auto) } } } : null)).catch(() => {}),
  [updateProject]);

  /** AI 看图选墙、配色、选文案，再看真实小样定一套。没有结果时保留搭配表排好的版面。 */
  const runAgent = useCallback((from: ShiguangOrderState) => {
    const { projectId, auto: plan } = from;
    if (!library || !plan) return;
    const isLatest = () => agentRuns.current.get(projectId) === run;
    const work = async () => {
      const agent = openShiguangAgent(from, plan, library, (order) => loadSceneAssets(order, ""));
      const pick = await agent.pick();
      if (!pick || !isLatest()) return;
      const looks = pick.looks.map((look): ShiguangLook => ({
        ...look,
        framePresetId: frameFor(plan.read, library.cards.find((card) => card.style.id === look.wallId)?.tone ?? "light"),
      }));
      if (looks.length > 1) showActivity(projectId, { agent: "judge" });
      const verdict = looks.length > 1 ? await agent.judge(looks).catch(() => null) : null;
      if (!isLatest()) return;
      const chosen = looks[verdict?.choice ?? 0];
      // 等待期间又把照片类型改回去了，这次的结果就不用了。
      await updateProject(projectId, (current) => current.auto?.read?.scene === plan.read?.scene && current.auto ? {
        patch: {
          ...(layoutKey(current) === layoutKey(from) ? lookPatch(chosen) : {}),
          auto: {
            ...current.auto,
            looks: [chosen, ...looks.filter((look) => look !== chosen)],
            trace: {
              figures: [], ...current.auto.trace,
              saw: pick.saw || undefined,
              compared: verdict ? { count: looks.length, why: verdict.why } : undefined,
            },
          },
        },
      } : null);
    };
    showActivity(projectId, { agent: "pick" });
    const run: Promise<void> = Promise.resolve().then(work).catch(() => {}).finally(() => {
      if (isLatest()) showActivity(projectId, { agent: undefined });
    });
    agentRuns.current.set(projectId, run);
  }, [library, showActivity, updateProject]);

  const runFigure = useCallback(async (start: ShiguangOrderState, mayRedo: boolean, startedAt?: number) => {
    const { projectId } = start;
    if (running.current.has(projectId)) return;
    running.current.add(projectId);
    let work = start;
    let delivered: { readonly issues: readonly string[] | null } | null = null;
    let note: string | undefined;
    let tries: readonly ShiguangFigureTry[] = [];
    const record = (last: ShiguangFigureTry, isNew = false) => {
      tries = isNew ? [...tries, last] : [...tries.slice(0, -1), { ...tries.at(-1), ...last }];
      const figures = tries;
      return updatePlan(projectId, ({ trace }) => ({ trace: { ...trace, figures } }));
    };
    try {
      const gaze = computeGazeVectorSummary(start, await loadSceneAssets(start, ""));
      for (const attempt of mayRedo ? [1, 2] : [1]) {
        const since = Date.now();
        const show = (status?: string) => showActivity(projectId, { figure: { step: "make", since, status } });
        show();
        await record({}, true);
        const onStatus = (status: string | undefined) => show(status === "正在生成" ? undefined : status);
        const result = work.figureSource === "ai-matting"
          ? await generateAiStrictMattingCutout(work, settings, onStatus)
          : await generateAiOutsideFigureCutout(work, gaze, settings, onStatus);
        const cutoutUrl = promoteImageUrlToObjectUrl(result.dataUrl) || result.dataUrl;
        // 第一张先放上去让人看到，检查在后面跑。
        if (attempt === 1) await updateProject(projectId, () => ({ cutoutUrl }));
        showActivity(projectId, { figure: { step: "check", since: Date.now() } });
        await record({ seconds: Math.round((Date.now() - since) / 1000) });
        // 人物要放在最终的墙上检查。
        await agentRuns.current.get(projectId);
        const current = await readProject(projectId) ?? work;
        const checked = await checkFigure({
          ...current, cutoutDataUrl: cutoutUrl, figureSource: work.figureSource,
          placement: { ...current.placement, mirror: work.placement.mirror },
        });
        await record({ issues: checked.issues });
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
        note = kept.issues === null ? "人物未能检查，请确认效果"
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
        note = delivered ? "重新生成的结果待确认" : "人物结果待确认";
        await record({ failed: "unknown" });
      } else {
        const reason = error instanceof Error ? error.message : "请稍后再试";
        note = delivered ? `重新生成失败。${note ?? ""}` : `人物生成失败：${reason}`;
        await record({ failed: "failed" });
      }
    }
    await agentRuns.current.get(projectId);
    const seconds = startedAt && !tries.at(-1)?.failed ? Math.round((Date.now() - startedAt) / 1000) : undefined;
    await updatePlan(projectId, ({ trace }) => ({
      figureNote: note, ...(trace && seconds ? { trace: { ...trace, seconds } } : {}),
    }));
    running.current.delete(projectId);
    showActivity(projectId, { figure: undefined });
  }, [onFigureUnknown, readProject, settings, showActivity, updatePlan, updateProject]);

  const start = useCallback(async (
    photos: readonly [AutoPhoto, AutoPhoto], assignRoles: boolean, customerName: string, projectId?: string,
  ) => {
    if (!library || reading) return;
    const startedAt = Date.now();
    setReading(true);
    try {
      const next = await buildAutoOrder(photos, assignRoles, customerName.trim(), library, projectId);
      onProjectSaved(await saveShiguangProject(accountId, next, ""));
      resetOrderClean(next);
      latest.current = { ...latest.current, order: next };
      onReady();
      runAgent(next);
      void runFigure(next, true, startedAt);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "照片读取失败，请换一张再试");
    } finally {
      setReading(false);
    }
  }, [accountId, library, onProjectSaved, onReady, reading, resetOrderClean, runAgent, runFigure]);

  const activity = activities[order.projectId];
  const figure = activity?.figure;
  const runLabel = reading ? "正在出片"
    : figure ? (figure.step === "check" ? "正在检查人物" : `正在生成人物${figure.status ? `（${figure.status}）` : ""}`)
      : activity?.agent && "正在选墙配色";
  return { reading, start, runFigure, runAgent, activity, runLabel };
}
