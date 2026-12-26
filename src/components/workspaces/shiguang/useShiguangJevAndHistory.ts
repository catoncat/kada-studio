"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  acceptsRecommendedFigureSource,
  createInitialShiguangOrder,
  type ShiguangCutoutVersion,
  type ShiguangEdgeRefine,
  type ShiguangOrderState,
  type ShiguangWizardStepId,
} from "@/data/shiguang-catalog";
import type { ShiguangPairRead } from "@/lib/shiguang-auto-plan";
import { computeSceneGeometry, type ResolvedShiguangAssets } from "@/lib/shiguang-compositor";
import { collectShiguangOrderManagedBlobIds } from "@/lib/shiguang-idb";
import { getManagedBlobEntry, promoteImageUrlToObjectUrl } from "@/lib/image-memory";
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

const MAX_HISTORY_STEPS = 25;
const COALESCE_WINDOW_MS = 450;

function isSamePairRead(a: ShiguangPairRead | null, b: ShiguangPairRead | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.scene === b.scene && a.age === b.age && a.female === b.female && a.isGroup === b.isGroup && a.hasBaby === b.hasBaby;
}

const isCutoutRefined = (order: ShiguangOrderState) =>
  (order.edgeRefine?.shrinkPx ?? 0) > 0 || (order.edgeRefine?.featherPx ?? 0) > 0;

/** Derive the un-feathered source cutout without ever fabricating one for refined legacy cutouts. */
function deriveRawCutoutUrl(order: ShiguangOrderState, explicitRaw = ""): string {
  if (explicitRaw) return explicitRaw;
  if (order.activeCutoutVersionId && order.cutoutVersions?.length) {
    const active = order.cutoutVersions.find((v) => v.id === order.activeCutoutVersionId);
    if (active) return active.rawCutoutUrl;
  }
  return isCutoutRefined(order) ? "" : order.cutoutDataUrl;
}

/** 撤销/重做只退回人的修改；同一制作单内保留最新不可变版本列表与同次识别的 AI 记录。 */
function mergeImmutableVersionsIntoSnapshot(
  target: EditSnapshot,
  currentOrder: ShiguangOrderState,
): EditSnapshot {
  if (target.order.projectId !== currentOrder.projectId) return target;
  const cutoutVersions = currentOrder.cutoutVersions ?? target.order.cutoutVersions;
  const from = target.order.auto;
  const now = currentOrder.auto;
  const nextAuto = from && now && isSamePairRead(from.read, now.read)
    ? { ...now, figureNote: from.figureNote }
    : from;
  const matchedVersion = target.order.activeCutoutVersionId && cutoutVersions?.length
    ? cutoutVersions.find((v) => v.id === target.order.activeCutoutVersionId)
    : undefined;
  const nextOrder: ShiguangOrderState = {
    ...target.order,
    cutoutVersions,
    ...(currentOrder.orderRevision !== undefined ? { orderRevision: currentOrder.orderRevision } : {}),
    ...(currentOrder.inputRevision !== undefined ? { inputRevision: currentOrder.inputRevision } : {}),
    ...(currentOrder.lastExportedRevision !== undefined ? { lastExportedRevision: currentOrder.lastExportedRevision } : {}),
    ...(currentOrder.lastExportedVersionId !== undefined ? { lastExportedVersionId: currentOrder.lastExportedVersionId } : {}),
    ...(currentOrder.missingAssetFields !== undefined ? { missingAssetFields: currentOrder.missingAssetFields } : {}),
    ...(nextAuto !== undefined ? { auto: nextAuto } : {}),
  };
  return {
    order: nextOrder,
    rawCutoutUrl: matchedVersion ? matchedVersion.rawCutoutUrl : target.rawCutoutUrl,
  };
}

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
  suppressAutoJev = false,
  enableGazeQc,
  onPersistJevPatch,
}: {
  readonly isActiveWorkspace: boolean;
  readonly navMode: ShiguangNavMode;
  readonly stepId: ShiguangWizardStepId;
  readonly assetsRef: React.RefObject<ResolvedShiguangAssets>;
  readonly crossCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  readonly suppressAutoJev?: boolean;
  readonly enableGazeQc?: boolean;
  readonly onPersistJevPatch?: (
    projectId: string,
    guard: { readonly mainPhotoUrl?: string; readonly cutoutDataUrl?: string },
    patch: Partial<ShiguangOrderState>,
  ) => void;
}) {
  const [{ current: { order, rawCutoutUrl }, past, future }, setHistory] = useState(() => ({
    current: { order: createInitialShiguangOrder("01"), rawCutoutUrl: "" },
    past: Array<EditSnapshot>(),
    future: Array<EditSnapshot>(),
  }));
  const [jevState, setJevState] = useState<ShiguangJevOrderState>(INITIAL_SHIGUANG_JEV_STATE);

  const lastPatch = useRef<{ time: number; gesture?: symbol; field: string } | null>(null);
  const manualFieldsRef = useRef<Set<string>>(new Set());
  const activeProjectIdRef = useRef<string>(order.projectId);
  const latestOrderRef = useRef<ShiguangOrderState>(order);
  const onPersistJevPatchRef = useRef(onPersistJevPatch);
  const refineSeqRef = useRef<number>(0);
  useEffect(() => {
    activeProjectIdRef.current = order.projectId;
    latestOrderRef.current = order;
  }, [order]);
  useEffect(() => { onPersistJevPatchRef.current = onPersistJevPatch; }, [onPersistJevPatch]);

  const setOrder = useCallback((next: React.SetStateAction<ShiguangOrderState>) => {
    setHistory((state) => {
      const updated = typeof next === "function" ? next(state.current.order) : next;
      return { ...state, current: { ...state.current, order: updated } };
    });
  }, []);

  const resetOrderClean = useCallback((nextOrder: ShiguangOrderState, nextRawCutout = "") => {
    // 自动出片已经按两张照片定好这几项，单看框内照片的识别不再覆盖；仅入框模式也不得被识别改成有人像。
    const initialManual = new Set<string>(
      nextOrder.auto ? ["peopleKind", "faceDirection", "eyesIn", "figureSource"] : [],
    );
    if (nextOrder.figureSource === "none") initialManual.add("figureSource");
    manualFieldsRef.current = initialManual;
    lastPatch.current = null;
    refineSeqRef.current += 1;
    activeProjectIdRef.current = nextOrder.projectId;
    const derivedRaw = deriveRawCutoutUrl(nextOrder, nextRawCutout);
    setHistory({ current: { order: nextOrder, rawCutoutUrl: derivedRaw }, past: [], future: [] });
    setJevState(INITIAL_SHIGUANG_JEV_STATE);
  }, []);

  /** Sync only committed store revision / export metadata without touching undo/redo stacks. */
  const syncOrderRevisions = useCallback(
    (
      projectId: string,
      revisions: {
        readonly orderRevision?: number;
        readonly inputRevision?: number;
        readonly lastExportedRevision?: number;
        readonly lastExportedVersionId?: string;
      },
    ) => {
      setHistory((state) => {
        const cur = state.current.order;
        if (cur.projectId !== projectId) return state;
        const nextOrderRevision = revisions.orderRevision !== undefined ? revisions.orderRevision : cur.orderRevision;
        const nextInputRevision = revisions.inputRevision !== undefined ? revisions.inputRevision : cur.inputRevision;
        const nextLastExportedRevision = revisions.lastExportedRevision !== undefined ? revisions.lastExportedRevision : cur.lastExportedRevision;
        const nextLastExportedVersionId = revisions.lastExportedVersionId !== undefined ? revisions.lastExportedVersionId : cur.lastExportedVersionId;
        if (
          nextOrderRevision === cur.orderRevision &&
          nextInputRevision === cur.inputRevision &&
          nextLastExportedRevision === cur.lastExportedRevision &&
          nextLastExportedVersionId === cur.lastExportedVersionId
        ) {
          return state;
        }
        return {
          ...state,
          current: {
            ...state.current,
            order: {
              ...cur,
              ...(revisions.orderRevision !== undefined ? { orderRevision: nextOrderRevision } : {}),
              ...(revisions.inputRevision !== undefined ? { inputRevision: nextInputRevision } : {}),
              ...(revisions.lastExportedRevision !== undefined ? { lastExportedRevision: nextLastExportedRevision } : {}),
              ...(revisions.lastExportedVersionId !== undefined ? { lastExportedVersionId: nextLastExportedVersionId } : {}),
            },
          },
        };
      });
    },
    [],
  );

  /** Sync background store updates (e.g. new cutoutVersion or auto trace) without clearing undo/redo stacks. */
  const syncFromExternalStore = useCallback((nextOrder: ShiguangOrderState) => {
    setHistory((state) => {
      if (state.current.order.projectId !== nextOrder.projectId) return state;
      const activeVersion = nextOrder.activeCutoutVersionId && nextOrder.cutoutVersions?.length
        ? nextOrder.cutoutVersions.find((v) => v.id === nextOrder.activeCutoutVersionId)
        : undefined;
      const nextRawCutoutUrl = activeVersion
        ? activeVersion.rawCutoutUrl
        : nextOrder.cutoutDataUrl === state.current.order.cutoutDataUrl
          ? state.current.rawCutoutUrl
          : deriveRawCutoutUrl(nextOrder);
      return {
        ...state,
        current: { order: nextOrder, rawCutoutUrl: nextRawCutoutUrl },
      };
    });
  }, []);

  const patchOrder = useCallback((patch: Partial<ShiguangOrderState>, gesture?: symbol) => {
    if ("mainPhotoUrl" in patch) manualFieldsRef.current.clear();
    else {
      for (const k of ["peopleKind", "faceDirection", "eyesIn", "figureSource"] as const) {
        if (k in patch) manualFieldsRef.current.add(k);
      }
    }
    if ("cutoutDataUrl" in patch) refineSeqRef.current += 1;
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
    (cutoutUrl: string, label: string, extraPatch?: Partial<ShiguangOrderState>, version?: ShiguangCutoutVersion) => {
      const compactUrl = promoteImageUrlToObjectUrl(cutoutUrl) || cutoutUrl;
      if (version) {
        manualFieldsRef.current.add("figureSource");
        refineSeqRef.current += 1;
        lastPatch.current = null;
        setHistory((state) => {
          const existing = state.current.order.cutoutVersions ?? [];
          const nextVersions = existing.some((v) => v.id === version.id)
            ? existing.map((v) => (v.id === version.id ? version : v))
            : [...existing, version];
          const nextOrder: ShiguangOrderState = {
            ...state.current.order,
            ...extraPatch,
            cutoutVersions: nextVersions,
            activeCutoutVersionId: version.id,
            cutoutDataUrl: compactUrl,
            cutoutSourceLabel: label,
            edgeRefine: { shrinkPx: 0, featherPx: 0 },
            eyesOut: null,
            inputRevision: (state.current.order.inputRevision ?? 1) + 1,
            updatedAt: Date.now(),
          };
          return {
            current: { order: nextOrder, rawCutoutUrl: compactUrl },
            past: [...state.past.slice(1 - MAX_HISTORY_STEPS), state.current],
            future: [],
          };
        });
        return;
      }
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

  const selectVersion = useCallback((versionId: string) => {
    lastPatch.current = null;
    refineSeqRef.current += 1;
    setHistory((state) => {
      const target = state.current.order.cutoutVersions?.find((v) => v.id === versionId);
      if (!target || state.current.order.activeCutoutVersionId === versionId) return state;
      manualFieldsRef.current.add("figureSource");
      const now = Date.now();
      const nextOrder: ShiguangOrderState = {
        ...state.current.order,
        activeCutoutVersionId: target.id,
        cutoutDataUrl: target.displayCutoutUrl,
        cutoutSourceLabel: target.label,
        figureSource: target.figureSource,
        placement: { ...state.current.order.placement, mirror: target.mirror },
        eyesOut: target.defaultEyesOut,
        edgeRefine: { shrinkPx: 0, featherPx: 0 },
        updatedAt: now,
      };
      return {
        current: { order: nextOrder, rawCutoutUrl: target.rawCutoutUrl },
        past: [...state.past.slice(1 - MAX_HISTORY_STEPS), state.current],
        future: [],
      };
    });
  }, []);

  const handleChangeEdgeRefine = useCallback(
    async (nextRefine: ShiguangEdgeRefine, gesture?: symbol) => {
      const effectiveRaw = deriveRawCutoutUrl(order, rawCutoutUrl);
      if (!effectiveRaw) {
        if (order.cutoutDataUrl) {
          toast.warning("该历史版本缺少未羽化原图，已保留当前边缘效果，避免重复虚化");
        }
        return;
      }
      const reqProjectId = order.projectId;
      const reqSeq = ++refineSeqRef.current;
      patchOrder({ edgeRefine: nextRefine }, gesture);
      try {
        const refinedRaw = await applyCutoutEdgeRefine(effectiveRaw, nextRefine);
        if (refineSeqRef.current !== reqSeq || activeProjectIdRef.current !== reqProjectId) return;
        const refined = promoteImageUrlToObjectUrl(refinedRaw) || refinedRaw;
        const apply = (snapshot: EditSnapshot): EditSnapshot => {
          if (snapshot.order.projectId !== reqProjectId || snapshot.order.edgeRefine !== nextRefine) return snapshot;
          return {
            ...snapshot,
            rawCutoutUrl: snapshot.rawCutoutUrl || effectiveRaw,
            order: { ...snapshot.order, cutoutDataUrl: refined },
          };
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
    [order, patchOrder, rawCutoutUrl],
  );

  const handleUndo = useCallback(() => {
    lastPatch.current = null;
    refineSeqRef.current += 1;
    setHistory((state) => {
      const previous = state.past.at(-1);
      if (!previous) return state;
      return {
        current: mergeImmutableVersionsIntoSnapshot(previous, state.current.order),
        past: state.past.slice(0, -1),
        future: [state.current, ...state.future],
      };
    });
  }, []);

  const handleRedo = useCallback(() => {
    lastPatch.current = null;
    refineSeqRef.current += 1;
    setHistory((state) => {
      const [next, ...rest] = state.future;
      if (!next) return state;
      return {
        current: mergeImmutableVersionsIntoSnapshot(next, state.current.order),
        past: [...state.past, state.current],
        future: rest,
      };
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
    const reqProjectId = order.projectId;
    if (suppressAutoJev || !mainUrl) return;
    const ctrl = new AbortController();
    // Let the newly replaced photo paint to the canvas first before downscaling for JEV.
    const timer = window.setTimeout(() => {
      if (ctrl.signal.aborted || activeProjectIdRef.current !== reqProjectId) return;
      setJevState((prev) => ({ ...prev, prefillLoading: true }));
      requestJevPhotoPrefill(mainUrl, ctrl.signal)
        .then((res) => {
          if (ctrl.signal.aborted || activeProjectIdRef.current !== reqProjectId) return;
          setJevState((prev) => ({ ...prev, prefillLoading: false, prefill: res }));
          if (!res.available) return;
          const prev = latestOrderRef.current;
          if (prev.projectId !== reqProjectId || prev.mainPhotoUrl !== mainUrl) return;
          const touched = manualFieldsRef.current;
          const jevPatch: { -readonly [K in keyof ShiguangOrderState]?: ShiguangOrderState[K] } = {};
          const nextPeople = !touched.has("peopleKind") && res.peopleKind ? res.peopleKind : prev.peopleKind;
          if (!touched.has("peopleKind")) {
            if (nextPeople !== prev.peopleKind) jevPatch.peopleKind = nextPeople;
            const nextFit = nextPeople === "group" ? "contain" : "cover";
            if (nextFit !== prev.frameFit) jevPatch.frameFit = nextFit;
          }
          if (!touched.has("faceDirection") && res.suggestedDirection && res.suggestedDirection !== prev.faceDirection) {
            jevPatch.faceDirection = res.suggestedDirection;
          }
          if (!touched.has("eyesIn") && !prev.eyesIn && res.mainEyesCenter) {
            jevPatch.eyesIn = res.mainEyesCenter;
          }
          if (!touched.has("figureSource") && acceptsRecommendedFigureSource(prev.figureSource) && res.recommendedFigureSource && res.recommendedFigureSource !== prev.figureSource) {
            jevPatch.figureSource = res.recommendedFigureSource;
          }
          if (Object.keys(jevPatch).length === 0) return;
          setOrder((cur) => {
            if (cur.projectId !== reqProjectId || cur.mainPhotoUrl !== mainUrl) return cur;
            const curTouched = manualFieldsRef.current;
            const safe: { -readonly [K in keyof ShiguangOrderState]?: ShiguangOrderState[K] } = {};
            if (!curTouched.has("peopleKind")) {
              if (jevPatch.peopleKind !== undefined) safe.peopleKind = jevPatch.peopleKind;
              if (jevPatch.frameFit !== undefined) safe.frameFit = jevPatch.frameFit;
            }
            if (!curTouched.has("faceDirection") && jevPatch.faceDirection !== undefined) {
              safe.faceDirection = jevPatch.faceDirection;
            }
            if (!curTouched.has("eyesIn") && !cur.eyesIn && jevPatch.eyesIn !== undefined) {
              safe.eyesIn = jevPatch.eyesIn;
            }
            if (!curTouched.has("figureSource") && acceptsRecommendedFigureSource(cur.figureSource) && jevPatch.figureSource !== undefined) {
              safe.figureSource = jevPatch.figureSource;
            }
            return Object.keys(safe).length > 0 ? { ...cur, ...safe } : cur;
          });
          onPersistJevPatchRef.current?.(reqProjectId, { mainPhotoUrl: mainUrl }, jevPatch);
        })
        .catch(() => {
          if (!ctrl.signal.aborted && activeProjectIdRef.current === reqProjectId) {
            setJevState((prev) => ({ ...prev, prefillLoading: false }));
          }
        });
    }, 120);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [order.mainPhotoUrl, order.projectId, setOrder, suppressAutoJev]);

  const activeCutoutForQc = order.figureSource === "none" ? "" : deriveRawCutoutUrl(order, rawCutoutUrl) || order.cutoutDataUrl;
  useEffect(() => {
    const reqProjectId = order.projectId;
    const reqVersionId = order.activeCutoutVersionId;
    if (suppressAutoJev || !activeCutoutForQc) return;
    const ctrl = new AbortController();
    Promise.resolve().then(() => {
      if (!ctrl.signal.aborted && activeProjectIdRef.current === reqProjectId) {
        setJevState((prev) => ({ ...prev, cutoutQcLoading: true }));
      }
    });
    const refPhoto = order.secondRefUrl || order.mainPhotoUrl || undefined;
    requestJevCutoutQc(activeCutoutForQc, refPhoto, ctrl.signal)
      .then((res) => {
        if (ctrl.signal.aborted || activeProjectIdRef.current !== reqProjectId) return;
        setJevState((prev) => ({ ...prev, cutoutQcLoading: false, cutoutQc: res }));
        if (res.available && res.outsideEyesCenter) {
          const prev = latestOrderRef.current;
          if (prev.projectId === reqProjectId && prev.activeCutoutVersionId === reqVersionId && !prev.eyesOut) {
            const eyesOut = res.outsideEyesCenter;
            setOrder((cur) =>
              cur.projectId !== reqProjectId || cur.activeCutoutVersionId !== reqVersionId || cur.eyesOut
                ? cur
                : { ...cur, eyesOut },
            );
            onPersistJevPatchRef.current?.(reqProjectId, { cutoutDataUrl: activeCutoutForQc }, { eyesOut });
          }
        }
      })
      .catch(() => {
        if (!ctrl.signal.aborted && activeProjectIdRef.current === reqProjectId) {
          setJevState((prev) => ({ ...prev, cutoutQcLoading: false }));
        }
      });
    return () => ctrl.abort();
  }, [activeCutoutForQc, order.activeCutoutVersionId, order.mainPhotoUrl, order.projectId, order.secondRefUrl, setOrder, suppressAutoJev]);

  const shouldRunGazeQc = enableGazeQc ?? (
    navMode === "editor" && (stepId === "gaze-shadow" || stepId === "export" || stepId === "result")
  );
  useEffect(() => {
    const reqProjectId = order.projectId;
    if (suppressAutoJev || !shouldRunGazeQc || order.figureSource === "none" || !order.cutoutDataUrl) {
      return;
    }
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      if (ctrl.signal.aborted || activeProjectIdRef.current !== reqProjectId) return;
      const c = crossCanvasRef.current;
      const curAssets = assetsRef.current;
      if (!c || !curAssets?.cutoutImg || !curAssets.mainPhotoImg) return;
      const geom = computeSceneGeometry(c.width, c.height, order, curAssets);
      setJevState((prev) => ({ ...prev, gazeQcLoading: true }));
      requestJevGazeQc(c, geom, ctrl.signal)
        .then((res) => {
          if (!ctrl.signal.aborted && activeProjectIdRef.current === reqProjectId) {
            setJevState((prev) => ({ ...prev, gazeQcLoading: false, gazeQc: res }));
          }
        })
        .catch(() => {
          if (!ctrl.signal.aborted && activeProjectIdRef.current === reqProjectId) {
            setJevState((prev) => ({ ...prev, gazeQcLoading: false }));
          }
        });
    }, 380);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [assetsRef, crossCanvasRef, order, shouldRunGazeQc, suppressAutoJev]);

  const protectedVersionIds = useMemo<ReadonlySet<string>>(() => {
    const ids = new Set<string>();
    for (const snap of [order, ...past.map((s) => s.order), ...future.map((s) => s.order)]) {
      if (snap.activeCutoutVersionId) ids.add(snap.activeCutoutVersionId);
    }
    return ids;
  }, [future, order, past]);

  const protectedBlobIds = useMemo<ReadonlySet<string>>(() => {
    const ids = new Set<string>();
    for (const snap of [...past, ...future]) {
      for (const id of collectShiguangOrderManagedBlobIds(snap.order)) ids.add(id);
      if (snap.rawCutoutUrl) {
        const entry = getManagedBlobEntry(snap.rawCutoutUrl);
        if (entry) ids.add(entry.id);
      }
    }
    return ids;
  }, [future, past]);

  const effectiveJevState = useMemo<ShiguangJevOrderState>(
    () => (suppressAutoJev ? { ...jevState, prefillLoading: false, cutoutQcLoading: false, gazeQcLoading: false } : jevState),
    [jevState, suppressAutoJev],
  );

  const recommendationReasons = useMemo(() => {
    const map: Record<string, string> = {};
    for (const item of effectiveJevState.prefill?.wallRecommendations ?? []) map[item.styleId] = item.reason;
    return map;
  }, [effectiveJevState.prefill]);

  return {
    order, setOrder, patchOrder, resetOrderClean, syncFromExternalStore, syncOrderRevisions, setFreshCutout, selectVersion,
    rawCutoutExists: Boolean(deriveRawCutoutUrl(order, rawCutoutUrl)),
    handleChangeEdgeRefine, canUndo: past.length > 0, canRedo: future.length > 0,
    handleUndo, handleRedo, protectedVersionIds, protectedBlobIds, jevState: effectiveJevState, recommendationReasons,
  };
}
