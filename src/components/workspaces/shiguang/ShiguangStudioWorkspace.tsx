"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useKadaStore } from "@/store/kada-store";
import { fileToDataUrl } from "@/lib/idb";
import { ensureOwnedManagedBlob, primeThumbnailFromImage, promoteImageUrlToObjectUrl, registerManagedBlob } from "@/lib/image-memory";
import { prepareShiguangUploadedPhoto } from "@/lib/shiguang-photo-file";
import type { RawPhotoItem } from "@/types/kada";
import {
  acceptsRecommendedFigureSource, createDefaultLeftMount, createInitialShiguangOrder, createInitialShiguangOrderForEdition,
  DEFAULT_SHIGUANG_FRAME_CROP, getShiguangStyleById, SHIGUANG_ORDER_SCHEMA_VERSION, SHIGUANG_WIZARD_STEPS,
  type ShiguangCutoutVersion, type ShiguangCutoutVersionSource,
  type ShiguangEditionId, type ShiguangOrderState, type ShiguangShopRecipe, type ShiguangWallStyle, type ShiguangWizardStepId,
} from "@/data/shiguang-catalog";
import { computeCrossPageMountedBounds, computeGazeVectorSummary, runShiguangPreflight, type ResolvedShiguangAssets } from "@/lib/shiguang-compositor";
import { cropPolygonLassoCutout, loadHtmlImage, normalizeOutsideCutout, type CutoutResult } from "@/lib/shiguang-matting";
import { estimateCustomWallMountPreset, getDefaultLeftMountForOrder } from "@/lib/shiguang-wall-warp";
import { applyShopRecipeToOrder, buildShopRecipeFromOrder, hasOrderMeaningfulChanges } from "@/lib/shiguang-order-actions";
import { captureShiguangPreviewThumb, listShiguangShopRecipes, loadShiguangProject, saveShiguangShopRecipe } from "@/lib/shiguang-idb";
import { getShiguangTaskQueue, useShiguangTaskQueue } from "@/lib/shiguang-task-queue";
import {
  buildShiguangUrl, commitBrowserUrl, createNavSeqGuard, getNavigationHistoryMode,
  parseShiguangRouteFromSearch, type ShiguangOrderPanel, type ShiguangRouteState,
} from "@/lib/shiguang-route";
import { ShiguangDualStage } from "./ShiguangDualStage";
import { ShiguangEditorTopChrome, ShiguangLeftNavRail, type ShiguangNavMode, type ShiguangQueueSummary } from "./ShiguangEditorShell";
import { ShiguangModals, type ActiveShiguangModal } from "./ShiguangModals";
import { ShiguangNewOrderView } from "./ShiguangNewOrderView";
import { ShiguangProjectsView } from "./ShiguangProjectsView";
import { deriveShiguangProjectLiveStatuses, pickShiguangQueueTargetJob, ShiguangStatusBanners } from "./ShiguangStatusBanners";
import { ShiguangStepControls, type ShiguangNextOrderMode, type ShiguangRefineSection, type ShiguangWorkbenchPanel } from "./ShiguangStepControls";
import { ShiguangWallManager } from "./ShiguangWallManager";
import { useShiguangAutoCompose } from "./useShiguangAutoCompose";
import { useShiguangJevAndHistory } from "./useShiguangJevAndHistory";
import { useShiguangStudioActions } from "./useShiguangStudioActions";
import { useShiguangUiTheme } from "./useShiguangTheme";
import { useRecommendedWallIds, useSavedShiguangProjects, useShiguangResolvedAssets, useShiguangWallLibrary } from "./useShiguangWorkspaceData";

const NEXT_ORDER_MODE_KEY = "kada_sg_next_order_mode";
const IMMUTABLE_KEYS: readonly (keyof ShiguangOrderState)[] = ["projectId", "schemaVersion", "orderRevision", "inputRevision", "cutoutVersions", "lastExportedRevision", "lastExportedVersionId", "missingAssetFields", "createdAt", "updatedAt"];
const pickEditableFields = (ord: ShiguangOrderState): Partial<ShiguangOrderState> => {
  const copy = { ...ord } as Partial<Record<keyof ShiguangOrderState, unknown>>;
  for (const k of IMMUTABLE_KEYS) delete copy[k];
  return copy as Partial<ShiguangOrderState>;
};
const routeFromNavMode = (mode: ShiguangNavMode, ord: ShiguangOrderState, p: ShiguangWorkbenchPanel): ShiguangRouteState =>
  mode === "projects" ? { view: "orders" } : mode === "walls" ? { view: "walls" }
    : mode === "editor" ? { view: "order", projectId: ord.projectId, ...(p === "refine" ? { panel: "refine" as const } : {}) } : { view: "new" };
const isNextOrderMode = (v: string | null): v is ShiguangNextOrderMode =>
  v === "same-customer" || v === "next-customer-keep-layout" || v === "fresh-new";
const isRefineSection = (s: ShiguangWizardStepId): s is ShiguangRefineSection =>
  s === "photo" || s === "wall-copy" || s === "figure" || s === "gaze-shadow" || s === "signature-mount";

function buildSameCustomerOrder(cur: ShiguangOrderState): ShiguangOrderState {
  const styleId = cur.wall.kind === "builtin" ? cur.wall.styleId : cur.wall.baseStyleId;
  const base = cur.edition && cur.edition !== "standard" ? createInitialShiguangOrderForEdition(cur.edition, styleId) : createInitialShiguangOrder(styleId);
  return {
    ...base,
    projectId: `sg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    schemaVersion: SHIGUANG_ORDER_SCHEMA_VERSION, orderRevision: 1, inputRevision: 1,
    customerName: cur.customerName, orderNo: cur.orderNo, frameLayout: cur.frameLayout,
    mainPhotoUrl: cur.mainPhotoUrl, mainPhotoName: cur.mainPhotoName, mainPhotoRawId: cur.mainPhotoRawId,
    secondaryPhotoUrl: cur.secondaryPhotoUrl, secondaryPhotoName: cur.secondaryPhotoName, secondaryPhotoRawId: cur.secondaryPhotoRawId,
    secondRefUrl: cur.secondRefUrl, secondRefName: cur.secondRefName,
    peopleKind: cur.peopleKind, faceDirection: cur.faceDirection, eyesIn: cur.eyesIn,
    auto: undefined, cutoutDataUrl: "", cutoutSourceLabel: "",
    cutoutVersions: [], activeCutoutVersionId: undefined, lastExportedRevision: undefined, lastExportedVersionId: undefined,
  };
}

export function ShiguangStudioWorkspace({ standalone }: { readonly standalone?: boolean } = {}) {
  const {
    accountId, activeWorkspace, rawPool, settings, orderName, isOrderBound, outputDirHandle,
    resolveRawFullUrl, addDeliverablesBatch, saveDeliverableCardsToDirectory,
  } = useKadaStore();
  const isShiguangActive = Boolean(standalone || activeWorkspace === "shiguang");
  const boundOrderNo = isOrderBound ? (orderName || outputDirHandle?.name || "").trim() : "";
  const [navMode, setNavMode] = useState<ShiguangNavMode>("start");
  const [stepId, setStepId] = useState<ShiguangWizardStepId>("photo");
  const [panel, setPanel] = useState<ShiguangWorkbenchPanel>("result");
  const [focusedSection, setFocusedSection] = useState<ShiguangRefineSection>("photo");
  const [lastNextOrderMode, setLastNextOrderMode] = useState<ShiguangNextOrderMode>("next-customer-keep-layout");
  const [showSeamGuide, setShowSeamGuide] = useState(false);
  const [showGazeGuide, setShowGazeGuide] = useState(true);
  const [modal, setModal] = useState<ActiveShiguangModal>({ kind: "none" });
  const [savedRecipes, setSavedRecipes] = useState<ShiguangShopRecipe[]>([]);
  const [initialOrderId, setInitialOrderId] = useState("");
  const crossCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const hiddenMainInputRef = useRef<HTMLInputElement | null>(null);
  const hiddenSecondaryInputRef = useRef<HTMLInputElement | null>(null);
  const navSeqGuardRef = useRef(createNavSeqGuard());
  const routeHydratedRef = useRef(false);
  const currentRouteRef = useRef<ShiguangRouteState>({ view: "new" });
  const activeProjectIdRef = useRef("");
  const lastSyncedOrderRevRef = useRef<{ projectId: string; rev: number }>({ projectId: "", rev: 0 });
  const pendingUserCommitsRef = useRef<Map<string, number>>(new Map());
  const registeredIdsRef = useRef<Set<string>>(new Set());
  const needsUndoSyncRef = useRef(false);
  const localAsyncSeqRef = useRef({ second: 0, customWall: 0, lasso: 0, masked: 0 });
  const lastReadonlyToastAtRef = useRef(0);
  const thumbRafRef = useRef<{ projectId: string; timer: number | null; outer: number | null; inner: number | null } | null>(null);
  const syncOrderRevisionsRef = useRef<((
    projectId: string,
    revisions: {
      readonly orderRevision?: number;
      readonly inputRevision?: number;
      readonly lastExportedRevision?: number;
      readonly lastExportedVersionId?: string;
    },
  ) => void) | null>(null);
  const assetsRef = useRef<ResolvedShiguangAssets>({ wallImg: null, mainPhotoImg: null, secondaryPhotoImg: null, cutoutImg: null, copyMaskImg: null, signatureImg: null });
  const [wallLibrary, setWallLibrary] = useShiguangWallLibrary(isShiguangActive);
  const wallStyles = useMemo(() => (wallLibrary?.cards ?? []).filter((c) => c.enabled).map((c) => c.style), [wallLibrary]);
  const { projects, refreshProjects, upsertProjectSummary, store, tabRole, takeoverEpoch, retentionWarning, lastSaveError, requestTabTakeover } = useSavedShiguangProjects(accountId);
  const prevTakeoverEpochRef = useRef(takeoverEpoch);
  const queue = useMemo(() => getShiguangTaskQueue(accountId), [accountId]);
  const queueSnapshot = useShiguangTaskQueue(accountId);
  const activeProjTask = queueSnapshot.projectStates[initialOrderId];
  const suppressAutoJev = Boolean(activeProjTask?.activeKind === "auto-compose" && (activeProjTask.status === "queued" || activeProjTask.status === "inflight"));
  const handlePersistJevPatch = useCallback(
    (projectId: string, guard: { readonly mainPhotoUrl?: string; readonly cutoutDataUrl?: string }, patch: Partial<ShiguangOrderState>) => {
      if (!store || store.tabLock.getRole() === "readonly") return;
      if (!store.getCachedOrder(projectId) && !registeredIdsRef.current.has(projectId)) return;
      void store.commitPatch(projectId, {
        source: "background-jev",
        apply: (cur) => {
          if (guard.mainPhotoUrl && cur.mainPhotoUrl !== guard.mainPhotoUrl) return null;
          if (guard.cutoutDataUrl) {
            const activeVer = cur.activeCutoutVersionId && cur.cutoutVersions?.length
              ? cur.cutoutVersions.find((v) => v.id === cur.activeCutoutVersionId)
              : undefined;
            const matches =
              cur.cutoutDataUrl === guard.cutoutDataUrl ||
              activeVer?.rawCutoutUrl === guard.cutoutDataUrl ||
              activeVer?.displayCutoutUrl === guard.cutoutDataUrl;
            if (!matches) return null;
          }
          let effectivePatch = patch;
          if (patch.figureSource !== undefined && !acceptsRecommendedFigureSource(cur.figureSource)) {
            const rest: { -readonly [K in keyof ShiguangOrderState]?: ShiguangOrderState[K] } = { ...patch };
            delete rest.figureSource;
            if (Object.keys(rest).length === 0) return null;
            effectivePatch = rest;
          }
          if ("eyesOut" in effectivePatch && cur.eyesOut) return null;
          return effectivePatch;
        },
      }).then((res) => {
        if (res.applied && res.order) {
          const saved = res.order;
          if (
            activeProjectIdRef.current === saved.projectId &&
            (lastSyncedOrderRevRef.current.projectId !== saved.projectId || (saved.orderRevision ?? 1) > lastSyncedOrderRevRef.current.rev)
          ) {
            lastSyncedOrderRevRef.current = { projectId: saved.projectId, rev: saved.orderRevision ?? 1 };
          }
          syncOrderRevisionsRef.current?.(saved.projectId, {
            orderRevision: saved.orderRevision,
            inputRevision: saved.inputRevision,
            lastExportedRevision: saved.lastExportedRevision,
            lastExportedVersionId: saved.lastExportedVersionId,
          });
        }
      }).catch(() => {});
    },
    [store],
  );
  const {
    order, setOrder, patchOrder: rawPatchOrder, resetOrderClean: rawResetOrderClean, syncFromExternalStore, syncOrderRevisions, setFreshCutout: rawSetFreshCutout,
    selectVersion, rawCutoutExists, handleChangeEdgeRefine: rawChangeEdgeRefine, canUndo, canRedo, handleUndo: rawUndo, handleRedo: rawRedo,
    protectedVersionIds, protectedBlobIds, jevState, recommendationReasons,
  } = useShiguangJevAndHistory({ isActiveWorkspace: isShiguangActive, navMode, stepId, assetsRef, crossCanvasRef, suppressAutoJev, onPersistJevPatch: handlePersistJevPatch });
  useEffect(() => { syncOrderRevisionsRef.current = syncOrderRevisions; }, [syncOrderRevisions]);
  useEffect(() => { store?.setProtectedVersionIds(protectedVersionIds); }, [protectedVersionIds, store]);
  useEffect(() => {
    store?.setProtectedBlobIds(protectedBlobIds, "history");
    return () => { store?.setProtectedBlobIds(new Set(), "history"); };
  }, [protectedBlobIds, store]);
  useEffect(() => {
    store?.setActiveOpenProject(navMode === "editor" ? order.projectId : null);
  }, [navMode, order.projectId, store]);
  useEffect(() => {
    void Promise.resolve().then(() => {
      try { const v = window.localStorage.getItem(NEXT_ORDER_MODE_KEY); if (isNextOrderMode(v)) setLastNextOrderMode(v); } catch { /* ignore */ }
    });
  }, []);
  const orderRef = useRef(order), navModeRef = useRef(navMode), panelRef = useRef(panel);
  const focusedSectionRef = useRef(focusedSection);
  useEffect(() => {
    orderRef.current = order; activeProjectIdRef.current = order.projectId;
    navModeRef.current = navMode; panelRef.current = panel; focusedSectionRef.current = focusedSection;
  }, [focusedSection, navMode, order, panel]);

  const notifyReadonlyEdit = useCallback(() => {
    const now = Date.now();
    if (now - lastReadonlyToastAtRef.current < 3000) return;
    lastReadonlyToastAtRef.current = now;
    toast.warning("当前标签页为只读查看，请先点击顶部「接管编辑权」再修改");
  }, []);
  const syncCommittedOrderRevisions = useCallback((saved: ShiguangOrderState | null) => {
    if (!saved) return;
    if (
      activeProjectIdRef.current === saved.projectId &&
      (lastSyncedOrderRevRef.current.projectId !== saved.projectId || (saved.orderRevision ?? 1) >= lastSyncedOrderRevRef.current.rev)
    ) {
      lastSyncedOrderRevRef.current = { projectId: saved.projectId, rev: saved.orderRevision ?? 1 };
    }
    syncOrderRevisions(saved.projectId, {
      orderRevision: saved.orderRevision,
      inputRevision: saved.inputRevision,
      lastExportedRevision: saved.lastExportedRevision,
      lastExportedVersionId: saved.lastExportedVersionId,
    });
  }, [syncOrderRevisions]);
  const cancelPendingThumbCapture = useCallback(() => {
    const pending = thumbRafRef.current;
    if (!pending || typeof window === "undefined") return;
    if (pending.timer !== null) window.clearTimeout(pending.timer);
    if (pending.outer !== null) window.cancelAnimationFrame(pending.outer);
    if (pending.inner !== null) window.cancelAnimationFrame(pending.inner);
    thumbRafRef.current = null;
  }, []);
  useEffect(() => cancelPendingThumbCapture, [cancelPendingThumbCapture]);
  const schedulePreviewThumbCapture = useCallback((pid: string) => {
    if (!store || typeof window === "undefined") return;
    cancelPendingThumbCapture();
    const state = { projectId: pid, timer: null as number | null, outer: null as number | null, inner: null as number | null };
    thumbRafRef.current = state;
    state.timer = window.setTimeout(() => {
      state.timer = null;
      state.outer = window.requestAnimationFrame(() => {
        state.outer = null;
        state.inner = window.requestAnimationFrame(() => {
          state.inner = null;
          if (thumbRafRef.current === state) thumbRafRef.current = null;
          if (activeProjectIdRef.current !== pid || navModeRef.current !== "editor") return;
          if (store.tabLock.getRole() === "readonly") return;
          if (!store.getCachedOrder(pid) && !registeredIdsRef.current.has(pid)) return;
          const thumbUrl = captureShiguangPreviewThumb(crossCanvasRef.current);
          if (!thumbUrl) return;
          void store.commitPatch(pid, {
            source: "system",
            apply: (cur) =>
              cur.lastExportedRevision !== undefined && cur.lastExportedRevision >= (cur.orderRevision ?? 1) ? null : {},
            previewThumbUrl: thumbUrl,
          }).then((res) => {
            if (res.applied && res.order) syncCommittedOrderRevisions(res.order);
          }).catch(() => {});
        });
      });
    }, 400);
  }, [cancelPendingThumbCapture, store, syncCommittedOrderRevisions]);
  const trackUserCommit = useCallback((pid: string, work: Promise<ShiguangOrderState | null>) => {
    pendingUserCommitsRef.current.set(pid, (pendingUserCommitsRef.current.get(pid) ?? 0) + 1);
    void work.then((saved) => { syncCommittedOrderRevisions(saved); })
      .catch(() => {})
      .finally(() => {
        const left = Math.max(0, (pendingUserCommitsRef.current.get(pid) ?? 1) - 1);
        if (left > 0) { pendingUserCommitsRef.current.set(pid, left); return; }
        pendingUserCommitsRef.current.delete(pid);
        const latest = store?.getCachedOrder(pid); const synced = lastSyncedOrderRevRef.current;
        if (latest && activeProjectIdRef.current === pid && navModeRef.current === "editor" && (synced.projectId !== pid || (latest.orderRevision ?? 1) > synced.rev)) {
          lastSyncedOrderRevRef.current = { projectId: latest.projectId, rev: latest.orderRevision ?? 1 };
          syncFromExternalStore(latest);
        }
      });
  }, [store, syncCommittedOrderRevisions, syncFromExternalStore]);

  const resetOrderClean = useCallback((nextOrder: ShiguangOrderState, nextRawCutout = "") => {
    setInitialOrderId(nextOrder.projectId);
    if (store?.getCachedOrder(nextOrder.projectId)) registeredIdsRef.current.add(nextOrder.projectId);
    lastSyncedOrderRevRef.current = { projectId: nextOrder.projectId, rev: nextOrder.orderRevision ?? 1 };
    rawResetOrderClean(nextOrder, nextRawCutout);
  }, [rawResetOrderClean, store]);

  const commitUserPatchToStore = useCallback((targetOrder: ShiguangOrderState, patch: Partial<ShiguangOrderState>, captureThumb = false) => {
    if (!store) return;
    if (store.tabLock.getRole() === "readonly") { notifyReadonlyEdit(); return; }
    const pid = targetOrder.projectId;
    const registered = Boolean(store.getCachedOrder(pid) || registeredIdsRef.current.has(pid));
    let work: Promise<ShiguangOrderState | null>;
    if (!registered) {
      const nextOrder = { ...targetOrder, ...patch, updatedAt: Date.now() };
      if (!hasOrderMeaningfulChanges(nextOrder)) return;
      registeredIdsRef.current.add(pid);
      work = store.registerNewOrder(nextOrder).catch((err) => { registeredIdsRef.current.delete(pid); throw err; });
    } else {
      work = store.commitPatch(pid, { source: "user", apply: () => patch }).then((r) => r.order);
    }
    trackUserCommit(pid, work);
    if (captureThumb) schedulePreviewThumbCapture(pid);
  }, [notifyReadonlyEdit, schedulePreviewThumbCapture, store, trackUserCommit]);

  const patchOrder = useCallback((patch: Partial<ShiguangOrderState>, gesture?: symbol) => {
    rawPatchOrder(patch, gesture);
    commitUserPatchToStore(orderRef.current, patch, true);
  }, [commitUserPatchToStore, rawPatchOrder]);
  const setFreshCutout = useCallback((cutoutUrl: string, label: string, extraPatch?: Partial<ShiguangOrderState>) => {
    const cur = orderRef.current;
    if (store && store.tabLock.getRole() === "readonly") { notifyReadonlyEdit(); return; }
    const compactUrl = promoteImageUrlToObjectUrl(cutoutUrl) || cutoutUrl;
    const source: ShiguangCutoutVersionSource = label === "手动取人" ? "manual-lasso" : label.includes("精修") ? "manual-mask" : "direct-upload";
    const now = Date.now();
    const expectedInputRevision = cur.inputRevision ?? 1;
    const version: ShiguangCutoutVersion = {
      id: `ver_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      rawCutoutUrl: compactUrl, displayCutoutUrl: compactUrl, source, label, createdAt: now,
      figureSource: extraPatch?.figureSource ?? cur.figureSource,
      mirror: Boolean(extraPatch?.placement?.mirror ?? cur.placement.mirror),
      defaultEyesOut: null,
    };
    rawSetFreshCutout(compactUrl, label, extraPatch, version);
    if (!store) return;
    const pid = cur.projectId;
    const registered = Boolean(store.getCachedOrder(pid) || registeredIdsRef.current.has(pid));
    const versionExtraPatch: Partial<ShiguangOrderState> = { ...extraPatch, cutoutDataUrl: compactUrl, cutoutSourceLabel: label, edgeRefine: { shrinkPx: 0, featherPx: 0 }, eyesOut: null };
    let work: Promise<ShiguangOrderState | null>;
    if (!registered) {
      const nextOrder: ShiguangOrderState = {
        ...cur, ...versionExtraPatch,
        cutoutVersions: [...(cur.cutoutVersions ?? []), version],
        activeCutoutVersionId: version.id,
        inputRevision: expectedInputRevision + 1,
        updatedAt: now,
      };
      registeredIdsRef.current.add(pid);
      work = store.registerNewOrder(nextOrder).catch((err) => { registeredIdsRef.current.delete(pid); throw err; });
    } else {
      work = store.commitCutoutVersion(pid, version, { expectedInputRevision, autoSelectIfMatching: true, forceSelect: true, bumpInputRevision: true, extraPatch }).then((r) => r.order);
    }
    trackUserCommit(pid, work);
    schedulePreviewThumbCapture(pid);
  }, [notifyReadonlyEdit, rawSetFreshCutout, schedulePreviewThumbCapture, store, trackUserCommit]);

  useEffect(() => {
    if (!store) return;
    return store.subscribe(() => {
      const pid = activeProjectIdRef.current;
      if (!pid || navModeRef.current !== "editor" || (pendingUserCommitsRef.current.get(pid) ?? 0) > 0) return;
      const latest = store.getCachedOrder(pid);
      if (!latest) return;
      const synced = lastSyncedOrderRevRef.current;
      const curOrder = orderRef.current;
      const revAdvanced = synced.projectId !== pid || (latest.orderRevision ?? 1) > synced.rev;
      const exportChanged = curOrder.projectId === pid && (
        latest.lastExportedRevision !== curOrder.lastExportedRevision ||
        latest.lastExportedVersionId !== curOrder.lastExportedVersionId
      );
      if (!revAdvanced && !exportChanged) return;
      if (revAdvanced) {
        lastSyncedOrderRevRef.current = { projectId: pid, rev: latest.orderRevision ?? 1 };
        syncFromExternalStore(latest);
      } else {
        syncOrderRevisions(pid, {
          lastExportedRevision: latest.lastExportedRevision,
          lastExportedVersionId: latest.lastExportedVersionId,
        });
      }
    });
  }, [store, syncFromExternalStore, syncOrderRevisions]);

  const handleUndo = useCallback(() => { needsUndoSyncRef.current = true; rawUndo(); }, [rawUndo]);
  const handleRedo = useCallback(() => { needsUndoSyncRef.current = true; rawRedo(); }, [rawRedo]);
  const handleChangeEdgeRefine = useCallback(async (next: ShiguangOrderState["edgeRefine"], gesture?: symbol) => {
    const reqPid = activeProjectIdRef.current;
    await rawChangeEdgeRefine(next, gesture);
    if (activeProjectIdRef.current === reqPid) needsUndoSyncRef.current = true;
  }, [rawChangeEdgeRefine]);
  useEffect(() => {
    if (!needsUndoSyncRef.current || navMode !== "editor") return;
    needsUndoSyncRef.current = false;
    commitUserPatchToStore(order, pickEditableFields(order), false);
  }, [commitUserPatchToStore, navMode, order]);
  const { assets, mainPhotoError, secondaryPhotoError } = useShiguangResolvedAssets(order);
  useEffect(() => { assetsRef.current = assets; }, [assets]);
  useEffect(() => { let off = false; listShiguangShopRecipes(accountId).then((l) => { if (!off) setSavedRecipes(l); }).catch(() => {}); return () => { off = true; }; }, [accountId]);

  const syncUrlToRoute = useCallback((nextRoute: ShiguangRouteState, modeOverride?: "push" | "replace") => {
    if (!isShiguangActive || typeof window === "undefined") return;
    const mode = modeOverride ?? getNavigationHistoryMode(currentRouteRef.current, nextRoute);
    currentRouteRef.current = nextRoute;
    commitBrowserUrl(buildShiguangUrl(nextRoute, { standalone: Boolean(standalone), currentSearch: window.location.search, currentPathname: window.location.pathname }), mode);
  }, [isShiguangActive, standalone]);
  const navigateToMode = useCallback((nextMode: ShiguangNavMode, opts?: { fromUrl?: boolean; historyMode?: "push" | "replace" }) => {
    navSeqGuardRef.current.next();
    cancelPendingThumbCapture();
    if (navModeRef.current === "editor" && nextMode !== "editor" && store) void store.flushProject(orderRef.current.projectId);
    setNavMode(nextMode);
    const nextRoute = routeFromNavMode(nextMode, orderRef.current, panelRef.current);
    if (!opts?.fromUrl) syncUrlToRoute(nextRoute, opts?.historyMode);
    else currentRouteRef.current = nextRoute;
  }, [cancelPendingThumbCapture, store, syncUrlToRoute]);
  const handleSelectPanel = useCallback((nextPanel: ShiguangWorkbenchPanel) => {
    panelRef.current = nextPanel; setPanel(nextPanel);
    setStepId(nextPanel === "result" ? "result" : focusedSectionRef.current);
    if (navModeRef.current === "editor") syncUrlToRoute(routeFromNavMode("editor", orderRef.current, nextPanel), "replace");
  }, [syncUrlToRoute]);
  const handleFocusSection = useCallback((section: ShiguangRefineSection) => {
    focusedSectionRef.current = section; panelRef.current = "refine";
    setFocusedSection(section); setPanel("refine"); setStepId(section);
    if (navModeRef.current === "editor") syncUrlToRoute(routeFromNavMode("editor", orderRef.current, "refine"), "replace");
  }, [syncUrlToRoute]);
  const handleSelectNextOrderMode = useCallback((mode: ShiguangNextOrderMode) => {
    setLastNextOrderMode(mode);
    try { window.localStorage.setItem(NEXT_ORDER_MODE_KEY, mode); } catch { /* ignore */ }
  }, []);

  const fallbackRecommendedIds = useRecommendedWallIds(navMode === "editor" ? "" : order.mainPhotoUrl || rawPool[0]?.dataUrl || "");
  const recommendedStyleIds = useMemo(() => {
    const jevIds = jevState.prefill?.wallRecommendations?.map((r) => r.styleId) ?? [];
    return jevIds.length > 0 ? jevIds : fallbackRecommendedIds;
  }, [fallbackRecommendedIds, jevState.prefill]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- geometry reads the shared wall catalog
  const gazeSummary = useMemo(() => computeGazeVectorSummary(order, assets), [order, assets, wallLibrary]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- geometry reads the shared wall catalog
  const mountedLayers = useMemo(() => computeCrossPageMountedBounds(3200, 1600, order, assets), [order, assets, wallLibrary]);
  const preflightItems = useMemo(() => runShiguangPreflight(order, assets, mountedLayers), [order, assets, mountedLayers]);

  const acts = useShiguangStudioActions({
    accountId, store, queue, order, setOrder, patchOrder, resetOrderClean, setFreshCutout, setStepId,
    syncOrderRevisions,
    assets, gazeSummary, settings, isOrderBound, boundOrderNo, outputDirHandle,
    resolveRawFullUrl, addDeliverablesBatch, saveDeliverableCardsToDirectory,
  });
  const { clearOrderSessionNotes: clearActionNotes } = acts;
  const clearOrderSessionNotes = useCallback(() => {
    const s = localAsyncSeqRef.current; s.second += 1; s.customWall += 1; s.lasso += 1; s.masked += 1; clearActionNotes();
  }, [clearActionNotes]);
  const isLocalStale = useCallback(
    (ch: keyof typeof localAsyncSeqRef.current, reqPid: string, seq: number) => activeProjectIdRef.current !== reqPid || localAsyncSeqRef.current[ch] !== seq,
    [],
  );

  const openEditorWithOrder = useCallback((fresh: ShiguangOrderState, opts: { readonly panel: ShiguangWorkbenchPanel; readonly section?: ShiguangRefineSection; readonly rawCutout?: string; readonly historyMode?: "push" | "replace" }) => {
    navSeqGuardRef.current.next();
    cancelPendingThumbCapture();
    const nextSec = opts.section ?? "photo";
    panelRef.current = opts.panel; focusedSectionRef.current = nextSec;
    resetOrderClean(fresh, opts.rawCutout ?? fresh.cutoutDataUrl); clearOrderSessionNotes();
    setPanel(opts.panel); setFocusedSection(nextSec); setStepId(opts.panel === "result" ? "result" : nextSec); setNavMode("editor");
    syncUrlToRoute(routeFromNavMode("editor", fresh, opts.panel), opts.historyMode ?? "push");
  }, [cancelPendingThumbCapture, clearOrderSessionNotes, resetOrderClean, syncUrlToRoute]);

  const openProject = useCallback(async (projectId: string, options?: { readonly panel?: ShiguangOrderPanel; readonly fromUrl?: boolean; readonly historyMode?: "push" | "replace" }) => {
    const seq = navSeqGuardRef.current.next();
    cancelPendingThumbCapture();
    if (navModeRef.current === "editor" && orderRef.current.projectId !== projectId && store) void store.flushProject(orderRef.current.projectId);
    const loaded = store ? await store.openProject(projectId) : await loadShiguangProject(accountId, projectId);
    if (!navSeqGuardRef.current.isLatest(seq)) return;
    if (!loaded) {
      toast.error("未找到该制作记录");
      if (options?.fromUrl) { setNavMode("start"); syncUrlToRoute({ view: "new" }, "replace"); }
      return;
    }
    const nextPanel: ShiguangWorkbenchPanel = options?.panel ?? (loaded.auto || loaded.mainPhotoUrl || loaded.cutoutDataUrl ? "result" : "refine");
    panelRef.current = nextPanel; resetOrderClean(loaded); clearOrderSessionNotes();
    setPanel(nextPanel); setStepId(nextPanel === "result" ? "result" : focusedSectionRef.current); setNavMode("editor");
    const nextRoute = routeFromNavMode("editor", loaded, nextPanel);
    if (!options?.fromUrl) syncUrlToRoute(nextRoute, options?.historyMode);
    else currentRouteRef.current = nextRoute;
  }, [accountId, cancelPendingThumbCapture, clearOrderSessionNotes, resetOrderClean, store, syncUrlToRoute]);

  useEffect(() => {
    if (takeoverEpoch === prevTakeoverEpochRef.current) return;
    prevTakeoverEpochRef.current = takeoverEpoch;
    void queue.hydrate();
    if (navModeRef.current === "editor" && orderRef.current.projectId) {
      void openProject(orderRef.current.projectId, { fromUrl: true });
    }
  }, [openProject, queue, takeoverEpoch]);

  useEffect(() => {
    if (!isShiguangActive || routeHydratedRef.current || !store) return;
    const route = parseShiguangRouteFromSearch(window.location.search);
    currentRouteRef.current = route; const seq = navSeqGuardRef.current.current(); let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled || navSeqGuardRef.current.current() !== seq) return;
      routeHydratedRef.current = true;
      if (route.view === "order" && route.projectId) void openProject(route.projectId, { panel: route.panel, fromUrl: true });
      else setNavMode(route.view === "orders" ? "projects" : route.view === "walls" ? "walls" : "start");
    });
    return () => { cancelled = true; };
  }, [isShiguangActive, openProject, store]);
  useEffect(() => {
    if (!isShiguangActive || typeof window === "undefined") return;
    const onPopState = () => {
      const route = parseShiguangRouteFromSearch(window.location.search);
      if (navModeRef.current === "editor" && store) void store.flushProject(orderRef.current.projectId);
      currentRouteRef.current = route;
      if (route.view === "orders") { navSeqGuardRef.current.next(); setNavMode("projects"); }
      else if (route.view === "walls") { navSeqGuardRef.current.next(); setNavMode("walls"); }
      else if (route.view === "order" && route.projectId) void openProject(route.projectId, { panel: route.panel, fromUrl: true });
      else { navSeqGuardRef.current.next(); setNavMode("start"); }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [isShiguangActive, openProject, store]);
  useEffect(() => {
    if (routeHydratedRef.current && isShiguangActive && navMode === "editor") syncUrlToRoute(routeFromNavMode("editor", order, panel));
  }, [isShiguangActive, navMode, order, panel, syncUrlToRoute]);
  useEffect(() => {
    if (!isShiguangActive || typeof window === "undefined") return;
    const onBeforeUnload = (ev: BeforeUnloadEvent) => { if (queue.hasInflightWork() || store?.hasPendingWrites()) { ev.preventDefault(); ev.returnValue = ""; } };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isShiguangActive, queue, store]);

  const handleAutoOrderCreated = useCallback((createdOrder: ShiguangOrderState) => {
    registeredIdsRef.current.add(createdOrder.projectId);
    openEditorWithOrder(createdOrder, { panel: "result", historyMode: "push" });
  }, [openEditorWithOrder]);
  const autoCompose = useShiguangAutoCompose({
    accountId, settings, library: wallLibrary, order, store, queue, navMode, gazeSummary,
    onOrderCreated: handleAutoOrderCreated, onJumpToOrder: (pid) => void openProject(pid), onProjectSaved: upsertProjectSummary,
  });
  const busyLabel = acts.aiBusyLabel ?? autoCompose.runLabel ?? null;

  const handleStartCustomMode = useCallback(async ({ mode, file, customerName, orderNo }: {
    readonly mode: "single-photo" | "framed-only" | "direct-cutout" | "dual-frame"; readonly file?: File; readonly customerName: string; readonly orderNo: string;
  }) => {
    const seq = navSeqGuardRef.current.next();
    let fresh: ShiguangOrderState = {
      ...createInitialShiguangOrder("01"), customerName: customerName.trim(), orderNo: orderNo.trim() || boundOrderNo,
      figureSource: mode === "framed-only" ? "none" : mode === "direct-cutout" ? "second" : "ai", frameLayout: mode === "dual-frame" ? "dual" : "single",
    };
    let nextRawCutout = "";
    try {
      if (file && mode === "direct-cutout") {
        const res = await normalizeOutsideCutout(registerManagedBlob(file) || (await fileToDataUrl(file)), { forceBackdropMatte: false });
        if (!navSeqGuardRef.current.isLatest(seq)) return;
        nextRawCutout = await ensureOwnedManagedBlob(promoteImageUrlToObjectUrl(res.dataUrl) || res.dataUrl);
        if (!navSeqGuardRef.current.isLatest(seq)) return;
        acts.setCutoutDiagnostic(res.reasonSummary);
        fresh = { ...fresh, cutoutDataUrl: nextRawCutout, cutoutSourceLabel: file.name, edgeRefine: { shrinkPx: 0, featherPx: 0 }, eyesOut: null };
      } else if (file) {
        const prepared = await prepareShiguangUploadedPhoto(file);
        if (!navSeqGuardRef.current.isLatest(seq)) return;
        primeThumbnailFromImage(prepared.url, prepared.img, 180);
        fresh = { ...fresh, mainPhotoUrl: prepared.url, mainPhotoName: file.name, mainPhotoRawId: undefined, frameCrop: { ...DEFAULT_SHIGUANG_FRAME_CROP }, eyesIn: null };
      }
    } catch (err) {
      if (navSeqGuardRef.current.isLatest(seq)) toast.error(err instanceof Error ? err.message : "照片读取失败，请更换标准 JPG / PNG / WebP");
      return;
    }
    openEditorWithOrder(fresh, { panel: "refine", section: mode === "direct-cutout" ? "figure" : "photo", rawCutout: nextRawCutout });
    if (file) commitUserPatchToStore(fresh, {}, false);
  }, [acts, boundOrderNo, commitUserPatchToStore, openEditorWithOrder]);

  const handleSameCustomerAnotherStyle = useCallback(async () => {
    if (store) await store.flushProject(orderRef.current.projectId);
    const fresh = buildSameCustomerOrder(orderRef.current);
    openEditorWithOrder(fresh, { panel: "result", rawCutout: "" });
    if (hasOrderMeaningfulChanges(fresh)) commitUserPatchToStore(fresh, {}, false);
    setModal({ kind: "walls" });
  }, [commitUserPatchToStore, openEditorWithOrder, store]);
  const handleNextCustomerWithRecipe = useCallback(() => {
    if (store) void store.flushProject(orderRef.current.projectId);
    panelRef.current = "refine"; focusedSectionRef.current = "photo"; acts.handleNextCustomerWithRecipe();
    setPanel("refine"); setFocusedSection("photo"); setStepId("photo");
  }, [acts, store]);
  const handleFreshNewOrder = useCallback(() => navigateToMode("start"), [navigateToMode]);
  const handleDuplicateProject = useCallback(async (projectId: string) => {
    if (!store) return;
    try { const s = await store.duplicateProject(projectId); toast[s ? "success" : "error"](s ? "已复制制作单副本" : "未找到该制作记录"); }
    catch (err) { toast.error(err instanceof Error ? err.message : "复制制作单失败"); }
  }, [store]);
  const handleDeleteProject = useCallback(async (projectId: string, silent = false): Promise<boolean> => {
    try {
      await queue.cancelProjectJobs(projectId); registeredIdsRef.current.delete(projectId);
      if (store) await store.deleteProject(projectId);
      if (activeProjectIdRef.current === projectId) {
        resetOrderClean({ ...createInitialShiguangOrder("01"), orderNo: boundOrderNo }); clearOrderSessionNotes();
        if (navModeRef.current === "editor") navigateToMode("projects", { historyMode: "replace" });
      }
      if (!silent) toast.success("已删除该制作记录");
      return true;
    } catch (err) { if (!silent) toast.error(err instanceof Error ? err.message : "删除制作记录失败"); return false; }
  }, [boundOrderNo, clearOrderSessionNotes, navigateToMode, queue, resetOrderClean, store]);
  const handleBatchDeleteExported = useCallback(async (ids: readonly string[]) => {
    let removed = 0; for (const pid of ids) if (await handleDeleteProject(pid, true)) removed += 1;
    if (removed > 0) toast.success(`已清理 ${removed} 条已导出记录`);
    else if (ids.length > 0) toast.error("清理已导出记录失败，请稍后重试");
  }, [handleDeleteProject]);
  const handleUpdateProjectOrderNo = useCallback(async (projectId: string, nextOrderNo: string) => {
    const trimmed = nextOrderNo.trim(); if (!store) return;
    try { await store.updateOrderNo(projectId, trimmed); setOrder((prev) => (prev.projectId === projectId ? { ...prev, orderNo: trimmed } : prev)); toast.success(trimmed ? `已标记顾客编号「${trimmed}」` : "已清除顾客编号"); }
    catch (err) { toast.error(err instanceof Error ? err.message : "更新顾客编号失败"); }
  }, [setOrder, store]);

  const handlePickRawFromModal = useCallback(async (target: "main" | "secondary" | "second", raw: RawPhotoItem) => {
    if (target === "main") { await acts.handlePickMainFromRaw(raw); return; }
    if (target === "secondary") { await acts.handlePickSecondaryFromRaw(raw); return; }
    const reqPid = activeProjectIdRef.current; const seq = (localAsyncSeqRef.current.second += 1);
    try {
      const ownedUrl = await ensureOwnedManagedBlob(await resolveRawFullUrl(raw.id, raw.dataUrl));
      if (!isLocalStale("second", reqPid, seq)) patchOrder({ secondRefUrl: ownedUrl, secondRefName: raw.name });
    } catch (err) { if (!isLocalStale("second", reqPid, seq)) toast.error(err instanceof Error ? err.message : "原片缓存已失效，请重新选择"); }
  }, [acts, isLocalStale, patchOrder, resolveRawFullUrl]);
  const handleUploadFromModal = useCallback(async (target: "main" | "secondary" | "second", file: File) => {
    if (target === "main") { await acts.handleUploadMainFile(file); return; }
    if (target === "secondary") { await acts.handleUploadSecondaryFile(file); return; }
    const reqPid = activeProjectIdRef.current; const seq = (localAsyncSeqRef.current.second += 1);
    const url = registerManagedBlob(file) || (await fileToDataUrl(file));
    if (!isLocalStale("second", reqPid, seq)) patchOrder({ secondRefUrl: url, secondRefName: file.name });
  }, [acts, isLocalStale, patchOrder]);
  const applyProcessedCutout = useCallback(async (ch: "lasso" | "masked", run: () => Promise<CutoutResult>, label: string, msg: string, failMsg: string) => {
    const reqPid = activeProjectIdRef.current; const seq = (localAsyncSeqRef.current[ch] += 1);
    try {
      const res = await run(); if (isLocalStale(ch, reqPid, seq)) return;
      const ownedUrl = await ensureOwnedManagedBlob(promoteImageUrlToObjectUrl(res.dataUrl) || res.dataUrl);
      if (isLocalStale(ch, reqPid, seq)) return;
      acts.setCutoutDiagnostic(res.reasonSummary); setFreshCutout(ownedUrl, label); toast.success(msg);
    } catch (err) { if (!isLocalStale(ch, reqPid, seq)) toast.error(err instanceof Error ? err.message : failMsg); }
  }, [acts, isLocalStale, setFreshCutout]);

  const liveStatuses = useMemo(() => deriveShiguangProjectLiveStatuses(queueSnapshot.jobs), [queueSnapshot.jobs]);
  const handleClickQueueSummary = useCallback(() => {
    const hit = pickShiguangQueueTargetJob(queueSnapshot.jobs);
    if (hit && hit.projectId === orderRef.current.projectId && navModeRef.current === "editor") handleSelectPanel("result");
    else if (hit && projects.some((p) => p.projectId === hit.projectId)) void openProject(hit.projectId);
    else navigateToMode("projects");
  }, [handleSelectPanel, navigateToMode, openProject, projects, queueSnapshot.jobs]);
  const queueSummary: ShiguangQueueSummary | undefined = queueSnapshot.activeCount > 0 || queueSnapshot.queuedCount > 0 || queueSnapshot.attentionCount > 0
    ? { activeCount: queueSnapshot.activeCount, queuedCount: queueSnapshot.queuedCount, attentionCount: queueSnapshot.attentionCount, onClick: handleClickQueueSummary } : undefined;
  const orderJobs = navMode === "editor" ? queueSnapshot.jobs.filter((j) => j.projectId === order.projectId) : [];
  const activeJob = orderJobs.find((j) => j.status === "inflight" || j.status === "queued") ?? null;
  const postProcessJob = orderJobs.find((j) => j.status === "postprocess_failed" && j.rawResultUrl) ?? null;
  const persistFailedJob = orderJobs.find((j) => j.status === "persist_failed") ?? null;
  const { uiTheme, setUiTheme, toggleUiTheme } = useShiguangUiTheme();
  const currentStepIdx = Math.max(0, SHIGUANG_WIZARD_STEPS.findIndex((s) => s.id === stepId));

  return (
    <div data-sg-theme={uiTheme} className="flex flex-1 flex-col md:flex-row min-h-0 min-w-0 overflow-hidden bg-[var(--sg-bg-page)] text-[var(--sg-text)] select-none">
      <input ref={hiddenMainInputRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void acts.handleUploadMainFile(f); e.target.value = ""; }} />
      <input ref={hiddenSecondaryInputRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void acts.handleUploadSecondaryFile(f); e.target.value = ""; }} />
      <ShiguangLeftNavRail navMode={navMode} projectsCount={projects.length} hasActiveOrderPhoto={Boolean(order.mainPhotoUrl)} onSelectNav={(m) => navigateToMode(m)} uiTheme={uiTheme} onSetUiTheme={setUiTheme} />
      <div className="flex flex-1 flex-col min-h-0 min-w-0 overflow-hidden">
        <ShiguangStatusBanners
          showReadonlyBanner={Boolean(store?.getSnapshot().hydrated && tabRole === "readonly")}
          onRequestTakeover={() => void requestTabTakeover()}
          retentionWarning={retentionWarning} onOpenProjects={navMode === "projects" ? undefined : () => navigateToMode("projects")}
          lastSaveError={lastSaveError} onRetrySave={() => {
            if (!store) return;
            const retry = store.getSnapshot().hydrated ? store.flushAll() : refreshProjects();
            void retry.catch((err) => toast.error(err instanceof Error ? err.message : "重试保存失败"));
          }}
          showMissingAssets={navMode === "editor" && Boolean(order.missingAssetFields?.length)} onRepairMissingAssets={() => handleFocusSection("photo")}
          queueSummary={navMode === "editor" ? null : queueSummary}
        />
        {wallLibrary && navMode === "walls" && <ShiguangWallManager library={wallLibrary} onLibraryChange={setWallLibrary} />}
        {wallLibrary && (navMode === "start" || navMode === "samples") && (
          <ShiguangNewOrderView
            reading={autoCompose.reading} rawPool={rawPool} defaultOrderNo={boundOrderNo} resolveRawFullUrl={resolveRawFullUrl}
            onStartAuto={(photos, assignRoles, name, nextOrderNo) => void autoCompose.start(photos, assignRoles, name, nextOrderNo)}
            onStartCustomMode={(opts) => void handleStartCustomMode(opts)} wallStyles={wallStyles} recommendedStyleIds={recommendedStyleIds}
            hasCustomerPhoto={Boolean(order.mainPhotoUrl || rawPool.length > 0)} recommendationReasons={recommendationReasons}
            savedRecipes={savedRecipes} hasPreviousLayout={Boolean(order.wall)}
            onSelectSample={(st: ShiguangWallStyle) => openEditorWithOrder({ ...createInitialShiguangOrder(st.id), orderNo: boundOrderNo }, { panel: "refine", section: "photo" })}
            onSelectEdition={(ed: Exclude<ShiguangEditionId, "standard">) => openEditorWithOrder({ ...createInitialShiguangOrderForEdition(ed), orderNo: boundOrderNo }, { panel: "refine", section: "photo" })}
            onStartCustomWall={() => openEditorWithOrder({ ...createInitialShiguangOrder("16"), orderNo: boundOrderNo, title: "自定义光影墙", wall: { kind: "custom", customWallUrl: "", customWallName: "待上传空墙", baseStyleId: "16", customMood: "" } }, { panel: "refine", section: "wall-copy" })}
            onApplyShopRecipeNewOrder={(recipe) => { openEditorWithOrder(applyShopRecipeToOrder(createInitialShiguangOrder(recipe.wallStyleId), recipe, true, boundOrderNo), { panel: "refine", section: "photo" }); toast.success(`已按配方「${recipe.name}」新建制作单`); }}
            onReusePreviousLayout={() => { openEditorWithOrder(applyShopRecipeToOrder(orderRef.current, buildShopRecipeFromOrder(orderRef.current, orderRef.current.title), true, boundOrderNo), { panel: "refine", section: "photo" }); toast.success("已沿用上一单版式，请放入新客片"); }}
          />
        )}
        {wallLibrary && navMode === "projects" && (
          <ShiguangProjectsView
            projects={projects} activeProjectId={order.projectId} boundOrderNo={boundOrderNo} liveStatuses={liveStatuses} retentionWarning={retentionWarning}
            onOpenProject={(pid) => void openProject(pid)} onDuplicateProject={(pid) => void handleDuplicateProject(pid)} onDeleteProject={(pid) => void handleDeleteProject(pid)}
            onBatchDeleteExported={handleBatchDeleteExported} onUpdateProjectOrderNo={handleUpdateProjectOrderNo} onSwitchToSamples={() => navigateToMode("start")}
          />
        )}
        {wallLibrary && navMode === "editor" && (
          <div className="flex flex-1 flex-col min-h-0 min-w-0">
            <ShiguangEditorTopChrome
              order={order} stepId={stepId} panel={panel} onSelectPanel={handleSelectPanel} uiTheme={uiTheme} onToggleUiTheme={toggleUiTheme}
              projectsCount={projects.length} onSelectStep={(next) => { setStepId(next); if (isRefineSection(next)) handleFocusSection(next); else if (next === "result") handleSelectPanel("result"); }}
              onBackToSamples={() => navigateToMode("start")} onOpenProjects={() => navigateToMode("projects")}
              onUpdateOrderNo={(nextOrderNo) => patchOrder({ orderNo: nextOrderNo })} savedRecipes={savedRecipes}
              onSaveCurrentRecipe={async () => { const recipe = buildShopRecipeFromOrder(order, ""); await saveShiguangShopRecipe(accountId, recipe); setSavedRecipes(await listShiguangShopRecipes(accountId)); toast.success(`已存为本店配方「${recipe.name}」`); }}
              onApplyRecipe={(recipe) => {
                patchOrder(applyShopRecipeToOrder(order, recipe));
                if (order.signature.kind === "font") void acts.handleUpdateFontSignature(order.signature.text, recipe.signatureFontId, recipe.signaturePresetId, order.signature.followCopyInk, order.signature.inkHex);
                toast.success(`已套用配方「${recipe.name}」`);
              }}
              canUndo={canUndo} canRedo={canRedo} onUndo={handleUndo} onRedo={handleRedo}
              onNewOrder={handleFreshNewOrder} onSameCustomerAnotherStyle={() => void handleSameCustomerAnotherStyle()}
              onNextCustomerKeepLayout={handleNextCustomerWithRecipe} onFreshNewOrder={handleFreshNewOrder}
              lastNextOrderMode={lastNextOrderMode} onSelectNextOrderMode={handleSelectNextOrderMode}
              queueSummary={queueSummary} onOpenPrompts={() => setModal({ kind: "prompts" })}
            />
            <div className="flex flex-1 min-h-0 min-w-0 overflow-hidden">
              <ShiguangStepControls
                standalone={standalone} panel={panel} onSelectPanel={handleSelectPanel} focusedSection={focusedSection} onFocusSection={handleFocusSection}
                onSelectCutoutVersion={(versionId) => {
                  if (store && store.tabLock.getRole() === "readonly") { notifyReadonlyEdit(); return; }
                  selectVersion(versionId);
                  if (store) trackUserCommit(order.projectId, store.selectCutoutVersion(order.projectId, versionId));
                }}
                activeJob={activeJob} postProcessJob={postProcessJob} persistFailedJob={persistFailedJob}
                canRetryPersist={persistFailedJob ? queue.canRetryPersist(persistFailedJob.jobId) : undefined}
                onDismissJob={(jobId) => void queue.dismissJob(jobId)}
                onRetryPostProcess={(jobId, mode) => void queue.retryPostProcess(jobId, mode).then((ok) => { if (!ok) toast.error(mode === "rematte" ? "免费重抠未能完成，可尝试直接使用原图" : "读取原图失败，请重新生成"); })}
                onRetryPersist={(jobId) => void queue.retryPersistJob(jobId).then((ok) => { if (!ok) toast.error("本机保存仍失败，请先清理历史记录释放空间"); })}
                onCancelJob={(jobId, stopRedoOnly) => void queue.cancelJob(jobId, { stopRedoOnly }).then((res) => toast.info(res.message))}
                isReadonlyTab={tabRole === "readonly"} onSameCustomerAnotherStyle={() => void handleSameCustomerAnotherStyle()}
                onFreshNewOrder={handleFreshNewOrder} lastNextOrderMode={lastNextOrderMode} onSelectNextOrderMode={handleSelectNextOrderMode}
                auto={order.auto && {
                  library: wallLibrary, runLabel: autoCompose.runLabel, activity: autoCompose.activity, onRunAgent: autoCompose.runAgent,
                  onRunFigure: () => void autoCompose.runFigure(order, false),
                  onSwapPhotos: () => void autoCompose.start([{ url: order.secondRefUrl, name: order.secondRefName }, { url: order.mainPhotoUrl, name: order.mainPhotoName, rawId: order.mainPhotoRawId }], false, order.customerName, order.orderNo, order.projectId),
                  onNextOrder: handleFreshNewOrder,
                }}
                onSelectStep={setStepId} stepId={stepId} currentStepIdx={currentStepIdx} totalSteps={SHIGUANG_WIZARD_STEPS.length}
                onPrevStep={() => { if (currentStepIdx > 0) handleFocusSection(SHIGUANG_WIZARD_STEPS[currentStepIdx - 1].id as ShiguangRefineSection); }}
                onNextStep={() => { if (currentStepIdx < SHIGUANG_WIZARD_STEPS.length - 1 && isRefineSection(SHIGUANG_WIZARD_STEPS[currentStepIdx + 1].id)) handleFocusSection(SHIGUANG_WIZARD_STEPS[currentStepIdx + 1].id as ShiguangRefineSection); }}
                order={order} mainPhotoImg={assets.mainPhotoImg} mainPhotoStatus={assets.mainPhotoStatus} mainPhotoError={mainPhotoError}
                secondaryPhotoImg={assets.secondaryPhotoImg} secondaryPhotoStatus={assets.secondaryPhotoStatus} secondaryPhotoError={secondaryPhotoError}
                photoUploadError={acts.photoUploadError} rawPool={rawPool} jevState={jevState} rawCutoutExists={rawCutoutExists}
                onChangeEdgeRefine={(next) => void handleChangeEdgeRefine(next)} showSeamGuide={showSeamGuide} onToggleSeamGuide={setShowSeamGuide}
                showGazeGuide={showGazeGuide} onToggleGazeGuide={setShowGazeGuide} lastExportReceipt={acts.lastExportReceipt}
                onNextCustomerWithRecipe={handleNextCustomerWithRecipe} cutoutDiagnostic={acts.cutoutDiagnostic} gazeSummary={gazeSummary}
                preflightItems={preflightItems} aiBusyLabel={busyLabel} unconfirmedFigure={acts.unconfirmedFigure} exportBusy={acts.exportBusy}
                isOrderBound={isOrderBound} onPatchOrder={patchOrder} onOpenRawPickerModal={(target) => setModal({ kind: "raw-picker", target })}
                onPickMainFromRaw={(r) => void acts.handlePickMainFromRaw(r)} onUploadMainFile={(f) => void acts.handleUploadMainFile(f)}
                onPickSecondaryFromRaw={(r) => void acts.handlePickSecondaryFromRaw(r)} onUploadSecondaryFile={(f) => void acts.handleUploadSecondaryFile(f)}
                onOpenWallModal={() => setModal({ kind: "walls" })}
                onUploadCustomWallFile={async (file) => {
                  const reqPid = activeProjectIdRef.current; const seq = (localAsyncSeqRef.current.customWall += 1);
                  const curBase = order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId; const curInk = order.mount.inkChoice;
                  const url = registerManagedBlob(file) || (await fileToDataUrl(file)); if (isLocalStale("customWall", reqPid, seq)) return;
                  const detectedMount = await loadHtmlImage(url).then((img) => estimateCustomWallMountPreset(img)).catch(() => ({ angleDeg: 0, curvePct: 0, perspectivePct: 0 }));
                  if (!isLocalStale("customWall", reqPid, seq)) patchOrder({ wall: { kind: "custom", customWallUrl: url, customWallName: file.name, baseStyleId: curBase, customMood: "", detectedMount }, wallTone: undefined, mount: { ...createDefaultLeftMount(0), ...detectedMount, inkChoice: curInk } });
                }}
                onRevertBuiltinWall={() => acts.handleSelectWallInsideEditor(order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId)}
                onOpenCopyModal={() => setModal({ kind: "copies" })} onUploadCustomCopyFile={(f) => void acts.handleUploadCustomCopyFile(f)}
                onPatchCopyText={(rows) => { if (order.copy.kind === "stock") patchOrder({ copy: { kind: "stock", copyNo: order.copy.copyNo, ...(rows ? { text: { copyNo: order.copy.copyNo, rows: [...rows] } } : {}) } }); }}
                onMatchOfficialCopy={() => { if (order.wall.kind === "builtin") patchOrder({ copy: { kind: "stock", copyNo: getShiguangStyleById(order.wall.styleId).recommendedCopyNo } }); }}
                onUploadSecondRefFile={async (f) => {
                  const reqPid = activeProjectIdRef.current; const seq = (localAsyncSeqRef.current.second += 1);
                  const url = registerManagedBlob(f) || (await fileToDataUrl(f));
                  if (!isLocalStale("second", reqPid, seq)) patchOrder({ secondRefUrl: url, secondRefName: f.name });
                }}
                onUploadDirectCutoutFile={(f, fm) => void acts.handleUploadDirectCutoutFile(f, fm)}
                onOpenLassoModal={(src) => { const sourceUrl = src === "second" && order.secondRefUrl ? order.secondRefUrl : order.mainPhotoUrl; if (sourceUrl) setModal({ kind: "lasso", sourceUrl, sourceTitle: src === "second" ? "从参考照片提取人物" : "从框内照片提取人物" }); }}
                onRunAiFigure={(kind, confirmed) => void acts.handleRunAiFigure(kind, confirmed)} onOpenEyeModal={() => setModal({ kind: "eye" })}
                onRunAiGazeFix={() => void acts.handleRunAiGazeFix()} onRunAiTextEdit={(instruction) => acts.handleRunAiTextEdit(instruction)}
                onUpdateFontSignature={(t, f, p, fc, hex) => void acts.handleUpdateFontSignature(t, f, p, fc, hex)}
                onOpenSigPresetsModal={() => setModal({ kind: "sig-presets" })} onUploadPaperOrPngSignature={(f) => void acts.handleUploadPaperOrPngSignature(f)}
                onResetMountToPreset={() => patchOrder({ mount: getDefaultLeftMountForOrder(order) })}
                onExportZip={() => void acts.handleExportZip()} onExportSingleJpg={(k) => void acts.handleExportSingle(k)} onSaveToKadaDeliverables={() => void acts.handleSaveToKadaDeliverables()}
              />
              <ShiguangDualStage
                stepId={stepId} showGazeGuide={showGazeGuide} showSeamGuide={showSeamGuide} onToggleSeamGuide={setShowSeamGuide}
                canUndo={canUndo} canRedo={canRedo} onUndo={handleUndo} onRedo={handleRedo} onChangeEdgeRefine={handleChangeEdgeRefine}
                crossCanvasRef={crossCanvasRef} onFocusObject={handleFocusSection} busyLabel={panel === "result" ? undefined : autoCompose.runLabel}
                order={order} assets={assets} onPatchOrder={patchOrder}
                onRequestMainPhoto={() => rawPool.length > 0 ? setModal({ kind: "raw-picker", target: "main" }) : hiddenMainInputRef.current?.click()}
                onRequestSecondaryPhoto={() => rawPool.length > 0 ? setModal({ kind: "raw-picker", target: "secondary" }) : hiddenSecondaryInputRef.current?.click()}
                onDropMainFile={(f) => void acts.handleUploadMainFile(f)}
              />
            </div>
          </div>
        )}
      </div>
      <ShiguangModals
        modal={modal} wallStyles={wallStyles} order={order} rawPool={rawPool} assets={assets} gazeSummary={gazeSummary}
        onClose={() => setModal({ kind: "none" })} onPickRawPhoto={(t, raw) => void handlePickRawFromModal(t, raw)}
        onUploadPhotoFile={(t, file) => void handleUploadFromModal(t, file)} onSelectWallStyle={acts.handleSelectWallInsideEditor}
        onSelectCopyNo={(copyNo) => patchOrder({ copy: { kind: "stock", copyNo } })}
        onSelectSignatureStyle={(fontId, presetId) => void acts.handleUpdateFontSignature(order.signature.kind === "font" && order.signature.text.trim() ? order.signature.text : "", fontId, presetId, order.signature.kind === "font" ? order.signature.followCopyInk : true, order.signature.kind === "font" ? order.signature.inkHex : undefined)}
        onUpdateEyes={(eyesIn, eyesOut) => patchOrder({ eyesIn, eyesOut })}
        onApplyLassoPoints={(sourceUrl, points) => applyProcessedCutout("lasso", () => cropPolygonLassoCutout(sourceUrl, points), "手动取人", "已提取选区内人物", "提取人物失败")}
        onApplyMaskedCutout={(cutoutUrl, label) => applyProcessedCutout("masked", () => normalizeOutsideCutout(cutoutUrl), label, "已应用精修抠图", "应用精修抠图失败")}
      />
    </div>
  );
}
