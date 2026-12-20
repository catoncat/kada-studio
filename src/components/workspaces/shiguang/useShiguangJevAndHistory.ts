"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createInitialShiguangOrder,
  type ShiguangEdgeRefine,
  type ShiguangOrderState,
  type ShiguangWizardStepId,
} from "@/data/shiguang-catalog";
import { computeSceneGeometry, type ResolvedShiguangAssets } from "@/lib/shiguang-compositor";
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

const MAX_HISTORY_STEPS = 25;
const COALESCE_WINDOW_MS = 450;

function isTextEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

export function useShiguangJevAndHistory({
  isActiveWorkspace,
  navMode,
  stepId,
  assetsRef,
  crossCanvasRef,
}: {
  readonly isActiveWorkspace: boolean;
  readonly navMode: "samples" | "projects" | "editor";
  readonly stepId: ShiguangWizardStepId;
  readonly assetsRef: React.RefObject<ResolvedShiguangAssets>;
  readonly crossCanvasRef: React.RefObject<HTMLCanvasElement | null>;
}) {
  const [order, setOrder] = useState<ShiguangOrderState>(() => createInitialShiguangOrder("01"));
  const [past, setPast] = useState<ShiguangOrderState[]>([]);
  const [future, setFuture] = useState<ShiguangOrderState[]>([]);
  const [rawCutoutUrl, setRawCutoutUrl] = useState("");
  const [jevState, setJevState] = useState<ShiguangJevOrderState>(INITIAL_SHIGUANG_JEV_STATE);
  const [riskAckChecked, setRiskAckChecked] = useState(false);

  const lastPatchAtRef = useRef(0);
  const manualFieldsRef = useRef<Set<string>>(new Set());

  const resetOrderClean = useCallback((nextOrder: ShiguangOrderState, nextRawCutout = "") => {
    manualFieldsRef.current.clear();
    lastPatchAtRef.current = 0;
    setPast([]);
    setFuture([]);
    setRiskAckChecked(false);
    setRawCutoutUrl(nextRawCutout || nextOrder.cutoutDataUrl);
    setJevState(INITIAL_SHIGUANG_JEV_STATE);
    setOrder(nextOrder);
  }, []);

  const patchOrder = useCallback((patch: Partial<ShiguangOrderState>) => {
    if ("mainPhotoUrl" in patch) {
      manualFieldsRef.current.clear();
    } else {
      if ("peopleKind" in patch) manualFieldsRef.current.add("peopleKind");
      if ("faceDirection" in patch) manualFieldsRef.current.add("faceDirection");
      if ("eyesIn" in patch) manualFieldsRef.current.add("eyesIn");
      if ("figureSource" in patch) manualFieldsRef.current.add("figureSource");
    }
    setRiskAckChecked(false);
    const now = Date.now();
    const shouldCoalesce = now - lastPatchAtRef.current < COALESCE_WINDOW_MS;
    lastPatchAtRef.current = now;

    setOrder((prev) => {
      if (!shouldCoalesce) {
        setPast((p) => [...p.slice(-(MAX_HISTORY_STEPS - 1)), prev]);
      }
      setFuture([]);
      return { ...prev, ...patch, updatedAt: now };
    });
  }, []);

  const setFreshCutout = useCallback(
    (cutoutUrl: string, label: string, extraPatch?: Partial<ShiguangOrderState>) => {
      setRawCutoutUrl(cutoutUrl);
      patchOrder({
        ...extraPatch,
        cutoutDataUrl: cutoutUrl,
        cutoutSourceLabel: label,
        edgeRefine: { shrinkPx: 0, featherPx: 0 },
        eyesOut: null,
      });
    },
    [patchOrder],
  );

  const handleChangeEdgeRefine = useCallback(
    async (nextRefine: ShiguangEdgeRefine) => {
      patchOrder({ edgeRefine: nextRefine });
      const baseUrl = rawCutoutUrl || order.cutoutDataUrl;
      if (!baseUrl) return;
      try {
        const refined = await applyCutoutEdgeRefine(baseUrl, nextRefine);
        setOrder((prev) => ({ ...prev, cutoutDataUrl: refined, updatedAt: Date.now() }));
      } catch {
        // Keep current cutout if browser canvas fails
      }
    },
    [order.cutoutDataUrl, patchOrder, rawCutoutUrl],
  );

  const handleUndo = useCallback(() => {
    setPast((p) => {
      if (p.length === 0) return p;
      const previous = p[p.length - 1];
      setOrder((cur) => {
        setFuture((f) => [cur, ...f.slice(0, MAX_HISTORY_STEPS - 1)]);
        return previous;
      });
      return p.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setFuture((f) => {
      if (f.length === 0) return f;
      const [next, ...rest] = f;
      setOrder((cur) => {
        setPast((p) => [...p.slice(-(MAX_HISTORY_STEPS - 1)), cur]);
        return next;
      });
      return rest;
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
    Promise.resolve().then(() => {
      if (!ctrl.signal.aborted) {
        setJevState((prev) => ({ ...prev, prefillLoading: true }));
      }
    });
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
    return () => ctrl.abort();
  }, [order.mainPhotoUrl]);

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
  }, [activeCutoutForQc, order.mainPhotoUrl, order.secondRefUrl]);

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
    riskAckChecked,
    setRiskAckChecked,
  };
}
