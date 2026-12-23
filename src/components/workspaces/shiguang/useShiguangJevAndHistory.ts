"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createInitialShiguangOrder,
  type ShiguangEdgeRefine,
  type ShiguangOrderState,
  type ShiguangWizardStepId,
} from "@/data/shiguang-catalog";
import { computeSceneGeometry, type ResolvedShiguangAssets } from "@/lib/shiguang-compositor";
import { promoteImageUrlToObjectUrl } from "@/lib/image-memory";
import { applyCutoutEdgeRefine } from "@/lib/shiguang-matting";
import {
  requestJevCutoutQc,
  requestJevGazeQc,
  requestJevPhotoPrefill,
} from "@/lib/shiguang-jev-client";
import {
  INITIAL_SHIGUANG_JEV_STATE,
  type ShiguangJevOrderState,
} from "@/types/shiguang-jev";

import type { ShiguangNavMode } from "./ShiguangEditorShell";

interface EditSnapshot {
  readonly order: ShiguangOrderState;
  readonly rawCutoutUrl: string;
}

/** 撤销只退回人的修改；同一次识别下，AI 的方案和制作过程不跟着退。 */
function keepTrace(target: EditSnapshot, current: EditSnapshot): EditSnapshot {
  const from = target.order.auto;
  const now = current.order.auto;
  if (!from || !now || from.read !== now.read) return target;
  return { ...target, order: { ...target.order, auto: { ...now, figureNote: from.figureNote } } };
}

const MAX_HISTORY_STEPS = 25;
const COALESCE_WINDOW_MS = 450;

function isTextEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLInputElement) return target.type !== "range" && target.type !== "checkbox";
  return target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable;
}

export function useShiguangJevAndHistory({
  isActiveWorkspace,
  navMode,
  stepId,
  assetsRef,
  crossCanvasRef,
}: {
  readonly isActiveWorkspace: boolean;
  readonly navMode: ShiguangNavMode;
  readonly stepId: ShiguangWizardStepId;
  readonly assetsRef: React.RefObject<ResolvedShiguangAssets>;
  readonly crossCanvasRef: React.RefObject<HTMLCanvasElement | null>;
}) {
  const [{ current: { order, rawCutoutUrl }, past, future }, setHistory] = useState(() => ({
    current: { order: createInitialShiguangOrder("01"), rawCutoutUrl: "" },
    past: Array<EditSnapshot>(),
    future: Array<EditSnapshot>(),
  }));
  const setOrder = useCallback((next: React.SetStateAction<ShiguangOrderState>) => {
    setHistory((state) => {
      const updated = typeof next === "function" ? next(state.current.order) : next;
      return { ...state, current: { ...state.current, order: updated } };
    });
  }, []);
  const [jevState, setJevState] = useState<ShiguangJevOrderState>(INITIAL_SHIGUANG_JEV_STATE);

  const lastPatch = useRef<{ time: number; gesture?: symbol; field: string } | null>(null);
  const manualFieldsRef = useRef<Set<string>>(new Set());

  const resetOrderClean = useCallback((nextOrder: ShiguangOrderState, nextRawCutout = "") => {
    // 自动出片已经按两张照片定好这几项，单看框内照片的识别不再覆盖。
    manualFieldsRef.current = new Set(nextOrder.auto ? ["peopleKind", "faceDirection", "eyesIn", "figureSource"] : []);
    lastPatch.current = null;
    const current = { order: nextOrder, rawCutoutUrl: nextRawCutout || nextOrder.cutoutDataUrl };
    setHistory({ current, past: [], future: [] });
    setJevState(INITIAL_SHIGUANG_JEV_STATE);
  }, []);

  const patchOrder = useCallback((patch: Partial<ShiguangOrderState>, gesture?: symbol) => {
    if ("mainPhotoUrl" in patch) {
      manualFieldsRef.current.clear();
    } else {
      if ("peopleKind" in patch) manualFieldsRef.current.add("peopleKind");
      if ("faceDirection" in patch) manualFieldsRef.current.add("faceDirection");
      if ("eyesIn" in patch) manualFieldsRef.current.add("eyesIn");
      if ("figureSource" in patch) manualFieldsRef.current.add("figureSource");
    }
    const now = Date.now();
    const previous = lastPatch.current;
    const field = Object.keys(patch).join(",");
    const shouldCoalesce = gesture !== undefined
      ? previous?.gesture === gesture
      : previous && !previous.gesture && previous.field === field && now - previous.time < COALESCE_WINDOW_MS;
    lastPatch.current = { time: now, gesture, field };
    setHistory((state) => ({
      current: {
        order: { ...state.current.order, ...patch, updatedAt: now },
        rawCutoutUrl: patch.cutoutDataUrl ?? state.current.rawCutoutUrl,
      },
      past: shouldCoalesce ? state.past : [...state.past.slice(1 - MAX_HISTORY_STEPS), state.current],
      future: [],
    }));
  }, []);

  const setFreshCutout = useCallback(
    (cutoutUrl: string, label: string, extraPatch?: Partial<ShiguangOrderState>) => {
      const compactUrl = promoteImageUrlToObjectUrl(cutoutUrl) || cutoutUrl;
      patchOrder({
        ...extraPatch,
        cutoutDataUrl: compactUrl,
        cutoutSourceLabel: label,
        edgeRefine: { shrinkPx: 0, featherPx: 0 },
        eyesOut: null,
      });
    },
    [patchOrder],
  );

  const handleChangeEdgeRefine = useCallback(
    async (nextRefine: ShiguangEdgeRefine, gesture?: symbol) => {
      const baseUrl = rawCutoutUrl || order.cutoutDataUrl;
      if (!baseUrl) return;
      patchOrder({ edgeRefine: nextRefine }, gesture);
      try {
        const refinedRaw = await applyCutoutEdgeRefine(baseUrl, nextRefine);
        const refined = promoteImageUrlToObjectUrl(refinedRaw) || refinedRaw;
        const apply = (snapshot: EditSnapshot): EditSnapshot => {
          if (snapshot.order.edgeRefine !== nextRefine) return snapshot;
          return { ...snapshot, order: { ...snapshot.order, cutoutDataUrl: refined } };
        };
        setHistory((state) => ({
          current: apply(state.current),
          past: state.past.map(apply),
          future: state.future.map(apply),
        }));
      } catch {
        // Keep current cutout if browser canvas fails
      }
    },
    [order.cutoutDataUrl, patchOrder, rawCutoutUrl],
  );

  const handleUndo = useCallback(() => {
    lastPatch.current = null;
    setHistory((state) => {
      const previous = state.past.at(-1);
      if (!previous) return state;
      return { current: keepTrace(previous, state.current), past: state.past.slice(0, -1), future: [state.current, ...state.future] };
    });
  }, []);

  const handleRedo = useCallback(() => {
    lastPatch.current = null;
    setHistory((state) => {
      const [next, ...rest] = state.future;
      if (!next) return state;
      return { current: keepTrace(next, state.current), past: [...state.past, state.current], future: rest };
    });
  }, []);

  useEffect(() => {
    if (!isActiveWorkspace || navMode !== "editor") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTextEditableElement(e.target)) return;
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleRedo, handleUndo, isActiveWorkspace, navMode]);

  useEffect(() => {
    const mainUrl = order.mainPhotoUrl;
    if (!mainUrl) return;
    const ctrl = new AbortController();
    // Let the newly replaced photo paint to the canvas first before downscaling for JEV.
    const timer = window.setTimeout(() => {
      if (ctrl.signal.aborted) return;
      setJevState((prev) => ({ ...prev, prefillLoading: true }));
      requestJevPhotoPrefill(mainUrl, ctrl.signal)
        .then((res) => {
          if (ctrl.signal.aborted) return;
          setJevState((prev) => ({ ...prev, prefillLoading: false, prefill: res }));
          if (!res.available) return;
          setOrder((prev) => {
            if (prev.mainPhotoUrl !== mainUrl) return prev;
            const touched = manualFieldsRef.current;
            const nextPeople = !touched.has("peopleKind") && res.peopleKind ? res.peopleKind : prev.peopleKind;
            return {
              ...prev,
              peopleKind: nextPeople,
              frameFit: !touched.has("peopleKind") ? (nextPeople === "group" ? "contain" : "cover") : prev.frameFit,
              faceDirection: !touched.has("faceDirection") && res.suggestedDirection ? res.suggestedDirection : prev.faceDirection,
              eyesIn: !touched.has("eyesIn") && !prev.eyesIn && res.mainEyesCenter ? res.mainEyesCenter : prev.eyesIn,
              figureSource:
                !touched.has("figureSource") && res.recommendedFigureSource
                  ? res.recommendedFigureSource
                  : prev.figureSource,
            };
          });
        })
        .catch(() => {
          if (!ctrl.signal.aborted) {
            setJevState((prev) => ({ ...prev, prefillLoading: false }));
          }
        });
    }, 120);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [order.mainPhotoUrl, setOrder]);

  const activeCutoutForQc = order.figureSource === "none" ? "" : rawCutoutUrl || order.cutoutDataUrl;
  useEffect(() => {
    if (!activeCutoutForQc) return;
    const ctrl = new AbortController();
    Promise.resolve().then(() => {
      if (!ctrl.signal.aborted) {
        setJevState((prev) => ({ ...prev, cutoutQcLoading: true }));
      }
    });
    const refPhoto = order.secondRefUrl || order.mainPhotoUrl || undefined;
    requestJevCutoutQc(activeCutoutForQc, refPhoto, ctrl.signal)
      .then((res) => {
        if (ctrl.signal.aborted) return;
        setJevState((prev) => ({ ...prev, cutoutQcLoading: false, cutoutQc: res }));
        if (res.available && res.outsideEyesCenter) {
          setOrder((prev) =>
            prev.eyesOut ? prev : { ...prev, eyesOut: res.outsideEyesCenter ?? null },
          );
        }
      })
      .catch(() => {
        if (!ctrl.signal.aborted) {
          setJevState((prev) => ({ ...prev, cutoutQcLoading: false }));
        }
      });
    return () => ctrl.abort();
  }, [activeCutoutForQc, order.mainPhotoUrl, order.secondRefUrl, setOrder]);

  useEffect(() => {
    if (
      navMode !== "editor" ||
      (stepId !== "gaze-shadow" && stepId !== "export") ||
      order.figureSource === "none" ||
      !order.cutoutDataUrl
    ) {
      return;
    }
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      const c = crossCanvasRef.current;
      const curAssets = assetsRef.current;
      if (!c || !curAssets?.cutoutImg || !curAssets.mainPhotoImg) return;
      const geom = computeSceneGeometry(c.width, c.height, order, curAssets);
      setJevState((prev) => ({ ...prev, gazeQcLoading: true }));
      requestJevGazeQc(c, geom, ctrl.signal)
        .then((res) => {
          if (!ctrl.signal.aborted) {
            setJevState((prev) => ({ ...prev, gazeQcLoading: false, gazeQc: res }));
          }
        })
        .catch(() => {
          if (!ctrl.signal.aborted) {
            setJevState((prev) => ({ ...prev, gazeQcLoading: false }));
          }
        });
    }, 380);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [assetsRef, crossCanvasRef, navMode, order, stepId]);

  const recommendationReasons = useMemo(() => {
    const map: Record<string, string> = {};
    for (const item of jevState.prefill?.wallRecommendations ?? []) {
      map[item.styleId] = item.reason;
    }
    return map;
  }, [jevState.prefill]);

  return {
    order,
    setOrder,
    patchOrder,
    resetOrderClean,
    setFreshCutout,
    rawCutoutExists: Boolean(rawCutoutUrl || order.cutoutDataUrl),
    handleChangeEdgeRefine,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    handleUndo,
    handleRedo,
    jevState,
    recommendationReasons,
  };
}
