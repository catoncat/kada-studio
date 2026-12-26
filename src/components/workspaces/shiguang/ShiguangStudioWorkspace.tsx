"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useKadaStore } from "@/store/kada-store";
import { fileToDataUrl } from "@/lib/idb";
import { ensureOwnedManagedBlob, promoteImageUrlToObjectUrl, registerManagedBlob } from "@/lib/image-memory";
import type { RawPhotoItem } from "@/types/kada";
import {
  createDefaultLeftMount,
  createInitialShiguangOrder,
  createInitialShiguangOrderForEdition,
  getShiguangStyleById,
  SHIGUANG_WIZARD_STEPS,
  type ShiguangEditionId,
  type ShiguangOrderState,
  type ShiguangShopRecipe,
  type ShiguangWallStyle,
  type ShiguangWizardStepId,
} from "@/data/shiguang-catalog";
import {
  computeCrossPageMountedBounds,
  computeGazeVectorSummary,
  runShiguangPreflight,
  type ResolvedShiguangAssets,
} from "@/lib/shiguang-compositor";
import { cropPolygonLassoCutout, loadHtmlImage, normalizeOutsideCutout } from "@/lib/shiguang-matting";
import { estimateCustomWallMountPreset, getDefaultLeftMountForOrder } from "@/lib/shiguang-wall-warp";
import {
  applyShopRecipeToOrder,
  buildShopRecipeFromOrder,
  hasOrderMeaningfulChanges,
} from "@/lib/shiguang-order-actions";
import {
  captureShiguangPreviewThumb,
  listShiguangShopRecipes,
  loadShiguangProject,
  saveShiguangShopRecipe,
} from "@/lib/shiguang-idb";
import { getShiguangTaskQueue, useShiguangTaskQueue } from "@/lib/shiguang-task-queue";
import {
  buildShiguangUrl,
  commitBrowserUrl,
  createNavSeqGuard,
  getNavigationHistoryMode,
  parseShiguangRouteFromSearch,
  type ShiguangOrderPanel,
  type ShiguangRouteState,
} from "@/lib/shiguang-route";
import { ShiguangSampleGalleryView } from "./ShiguangSampleGalleryView";
import { ShiguangDualStage } from "./ShiguangDualStage";
import { ShiguangStepControls } from "./ShiguangStepControls";
import { ShiguangModals, type ActiveShiguangModal } from "./ShiguangModals";
import {
  useRecommendedWallIds,
  useSavedShiguangProjects,
  useShiguangResolvedAssets,
  useShiguangWallLibrary,
} from "./useShiguangWorkspaceData";
import { useShiguangJevAndHistory } from "./useShiguangJevAndHistory";
import { useShiguangStudioActions } from "./useShiguangStudioActions";
import { useShiguangAutoCompose } from "./useShiguangAutoCompose";
import { ShiguangAutoStart } from "./ShiguangAutoStart";
import { ShiguangEditorTopChrome, ShiguangLeftNavRail, type ShiguangNavMode } from "./ShiguangEditorShell";
import { ShiguangWallManager } from "./ShiguangWallManager";
import { useShiguangUiTheme } from "./useShiguangTheme";

const IMMUTABLE_ORDER_KEYS: readonly (keyof ShiguangOrderState)[] = [
  "projectId", "schemaVersion", "orderRevision", "inputRevision", "cutoutVersions",
  "lastExportedRevision", "lastExportedVersionId", "missingAssetFields", "createdAt", "updatedAt",
];

function pickEditableOrderFields(ord: ShiguangOrderState): Partial<ShiguangOrderState> {
  const copy = { ...ord } as Partial<Record<keyof ShiguangOrderState, unknown>>;
  for (const key of IMMUTABLE_ORDER_KEYS) delete copy[key];
  return copy as Partial<ShiguangOrderState>;
}

const routeFromNavMode = (mode: ShiguangNavMode, ord: ShiguangOrderState, step: ShiguangWizardStepId): ShiguangRouteState =>
  mode === "projects" ? { view: "orders" }
    : mode === "walls" ? { view: "walls" }
      : mode === "editor"
        ? { view: "order", projectId: ord.projectId, ...(ord.auto && step !== "result" ? { panel: "refine" as const } : {}) }
        : { view: "new" };

export function ShiguangStudioWorkspace({ standalone }: { readonly standalone?: boolean } = {}) {
  const {
    accountId, activeWorkspace, rawPool, settings, orderName, isOrderBound, outputDirHandle,
    resolveRawFullUrl, addDeliverablesBatch, saveDeliverableCardsToDirectory,
  } = useKadaStore();

  const isShiguangActive = Boolean(standalone || activeWorkspace === "shiguang");
  const boundOrderNo = isOrderBound ? (orderName || outputDirHandle?.name || "").trim() : "";

  const [navMode, setNavMode] = useState<ShiguangNavMode>("start");
  const [stepId, setStepId] = useState<ShiguangWizardStepId>("photo");
  const [showSeamGuide, setShowSeamGuide] = useState(false);
  const [showGazeGuide, setShowGazeGuide] = useState(true);
  const [modal, setModal] = useState<ActiveShiguangModal>({ kind: "none" });
  const [savedRecipes, setSavedRecipes] = useState<ShiguangShopRecipe[]>([]);

  const crossCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const hiddenMainInputRef = useRef<HTMLInputElement | null>(null);
  const hiddenSecondaryInputRef = useRef<HTMLInputElement | null>(null);
  const navSeqGuardRef = useRef(createNavSeqGuard());
  const routeHydratedRef = useRef(false);
  const currentRouteRef = useRef<ShiguangRouteState>({ view: "new" });
  const lastSyncedOrderRevRef = useRef<{ projectId: string; rev: number }>({ projectId: "", rev: 0 });
  const pendingUserCommitsRef = useRef<Map<string, number>>(new Map());
  const registeredIdsRef = useRef<Set<string>>(new Set());
  const needsUndoSyncRef = useRef(false);
  const localAsyncSeqRef = useRef({ second: 0, customWall: 0, lasso: 0, masked: 0 });

  const [wallLibrary, setWallLibrary] = useShiguangWallLibrary(isShiguangActive);
  const wallStyles = useMemo(
    () => (wallLibrary?.cards ?? []).filter((card) => card.enabled).map((card) => card.style),
    [wallLibrary],
  );
  const assetsRef = useRef<ResolvedShiguangAssets>({
    wallImg: null, mainPhotoImg: null, secondaryPhotoImg: null,
    cutoutImg: null, copyMaskImg: null, signatureImg: null,
  });

  const {
    projects, upsertProjectSummary, store, tabRole, retentionWarning, requestTabTakeover,
  } = useSavedShiguangProjects(accountId);
  const queue = useMemo(() => getShiguangTaskQueue(accountId), [accountId]);
  const queueSnapshot = useShiguangTaskQueue(accountId);

  const [initialOrderId, setInitialOrderId] = useState("");
  const activeProjTask = queueSnapshot.projectStates[initialOrderId];
  const suppressAutoJev = Boolean(
    activeProjTask && activeProjTask.activeKind === "auto-compose" &&
    (activeProjTask.status === "queued" || activeProjTask.status === "inflight"),
  );

  const {
    order, setOrder, patchOrder: rawPatchOrder, resetOrderClean: rawResetOrderClean,
    syncFromExternalStore, setFreshCutout: rawSetFreshCutout, rawCutoutExists,
    handleChangeEdgeRefine: rawChangeEdgeRefine, canUndo, canRedo,
    handleUndo: rawUndo, handleRedo: rawRedo, protectedVersionIds, jevState, recommendationReasons,
  } = useShiguangJevAndHistory({ isActiveWorkspace: isShiguangActive, navMode, stepId, assetsRef, crossCanvasRef, suppressAutoJev });

  useEffect(() => { store?.setProtectedVersionIds(protectedVersionIds); }, [protectedVersionIds, store]);

  const orderRef = useRef(order);
  const navModeRef = useRef(navMode);
  const stepIdRef = useRef(stepId);
  const activeProjectIdRef = useRef(order.projectId);
  useEffect(() => {
    orderRef.current = order;
    activeProjectIdRef.current = order.projectId;
    navModeRef.current = navMode;
    stepIdRef.current = stepId;
  }, [navMode, order, stepId]);

  const resetOrderClean = useCallback((nextOrder: ShiguangOrderState, nextRawCutout = "") => {
    setInitialOrderId(nextOrder.projectId);
    if (store?.getCachedOrder(nextOrder.projectId)) {
      registeredIdsRef.current.add(nextOrder.projectId);
    }
    lastSyncedOrderRevRef.current = { projectId: nextOrder.projectId, rev: nextOrder.orderRevision ?? 1 };
    rawResetOrderClean(nextOrder, nextRawCutout);
  }, [rawResetOrderClean, store]);

  const commitUserPatchToStore = useCallback(
    (targetOrder: ShiguangOrderState, patch: Partial<ShiguangOrderState>, captureThumb = false) => {
      if (!store || store.tabLock.getRole() === "readonly") return;
      const pid = targetOrder.projectId;
      const thumbUrl = captureThumb ? captureShiguangPreviewThumb(crossCanvasRef.current) || undefined : undefined;
      const alreadyRegistered = Boolean(store.getCachedOrder(pid) || registeredIdsRef.current.has(pid));
      let work: Promise<ShiguangOrderState | null>;
      if (!alreadyRegistered) {
        const nextOrder = { ...targetOrder, ...patch, updatedAt: Date.now() };
        if (!hasOrderMeaningfulChanges(nextOrder)) return;
        registeredIdsRef.current.add(pid);
        work = store.registerNewOrder(nextOrder, { previewThumbUrl: thumbUrl }).catch((err) => {
          registeredIdsRef.current.delete(pid);
          throw err;
        });
      } else {
        work = store
          .commitPatch(pid, { source: "user", apply: () => patch, previewThumbUrl: thumbUrl })
          .then((res) => res.order);
      }
      pendingUserCommitsRef.current.set(pid, (pendingUserCommitsRef.current.get(pid) ?? 0) + 1);
      void work
        .then((saved) => {
          if (saved) lastSyncedOrderRevRef.current = { projectId: saved.projectId, rev: saved.orderRevision ?? 1 };
        })
        .catch(() => {})
        .finally(() => {
          const left = Math.max(0, (pendingUserCommitsRef.current.get(pid) ?? 1) - 1);
          if (left === 0) {
            pendingUserCommitsRef.current.delete(pid);
            const latest = store.getCachedOrder(pid);
            const synced = lastSyncedOrderRevRef.current;
            if (latest && activeProjectIdRef.current === pid && navModeRef.current === "editor" &&
              (synced.projectId !== pid || (latest.orderRevision ?? 1) > synced.rev)) {
              lastSyncedOrderRevRef.current = { projectId: pid, rev: latest.orderRevision ?? 1 };
              syncFromExternalStore(latest);
            }
          } else {
            pendingUserCommitsRef.current.set(pid, left);
          }
        });
    },
    [store, syncFromExternalStore],
  );

  const patchOrder = useCallback((patch: Partial<ShiguangOrderState>, gesture?: symbol) => {
    rawPatchOrder(patch, gesture);
    commitUserPatchToStore(orderRef.current, patch, gesture === undefined);
  }, [commitUserPatchToStore, rawPatchOrder]);

  const setFreshCutout = useCallback((cutoutUrl: string, label: string, extraPatch?: Partial<ShiguangOrderState>) => {
    const compactUrl = promoteImageUrlToObjectUrl(cutoutUrl) || cutoutUrl;
    rawSetFreshCutout(compactUrl, label, extraPatch);
    commitUserPatchToStore(orderRef.current, {
      ...extraPatch, cutoutDataUrl: compactUrl, cutoutSourceLabel: label,
      edgeRefine: { shrinkPx: 0, featherPx: 0 }, eyesOut: null,
    }, true);
  }, [commitUserPatchToStore, rawSetFreshCutout]);

  useEffect(() => {
    if (!store) return;
    return store.subscribe(() => {
      const pid = activeProjectIdRef.current;
      if (!pid || navModeRef.current !== "editor" || (pendingUserCommitsRef.current.get(pid) ?? 0) > 0) return;
      const latest = store.getCachedOrder(pid);
      if (!latest) return;
      const synced = lastSyncedOrderRevRef.current;
      if (synced.projectId === pid && (latest.orderRevision ?? 1) <= synced.rev) return;
      lastSyncedOrderRevRef.current = { projectId: pid, rev: latest.orderRevision ?? 1 };
      syncFromExternalStore(latest);
    });
  }, [store, syncFromExternalStore]);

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
    commitUserPatchToStore(order, pickEditableOrderFields(order), false);
  }, [commitUserPatchToStore, navMode, order]);

  const { assets, mainPhotoError, secondaryPhotoError } = useShiguangResolvedAssets(order);
  useEffect(() => { assetsRef.current = assets; }, [assets]);

  useEffect(() => {
    let cancelled = false;
    listShiguangShopRecipes(accountId).then((list) => { if (!cancelled) setSavedRecipes(list); }).catch(() => {});
    return () => { cancelled = true; };
  }, [accountId]);

  const syncUrlToRoute = useCallback((nextRoute: ShiguangRouteState, modeOverride?: "push" | "replace") => {
    if (!isShiguangActive || typeof window === "undefined") return;
    const mode = modeOverride ?? getNavigationHistoryMode(currentRouteRef.current, nextRoute);
    currentRouteRef.current = nextRoute;
    commitBrowserUrl(buildShiguangUrl(nextRoute, {
      standalone: Boolean(standalone),
      currentSearch: window.location.search,
      currentPathname: window.location.pathname,
    }), mode);
  }, [isShiguangActive, standalone]);

  const navigateToMode = useCallback((nextMode: ShiguangNavMode, opts?: { fromUrl?: boolean; historyMode?: "push" | "replace" }) => {
    navSeqGuardRef.current.next();
    if (navModeRef.current === "editor" && nextMode !== "editor" && store) {
      void store.flushProject(orderRef.current.projectId);
    }
    setNavMode(nextMode);
    const nextRoute = routeFromNavMode(nextMode, orderRef.current, stepIdRef.current);
    if (!opts?.fromUrl) syncUrlToRoute(nextRoute, opts?.historyMode);
    else currentRouteRef.current = nextRoute;
  }, [store, syncUrlToRoute]);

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
    accountId, store, queue, order, setOrder, patchOrder, resetOrderClean, setFreshCutout,
    setStepId, assets, gazeSummary, settings, isOrderBound, boundOrderNo, outputDirHandle,
    resolveRawFullUrl, addDeliverablesBatch, saveDeliverableCardsToDirectory,
  });

  const { clearOrderSessionNotes: clearActionNotes } = acts;
  const clearOrderSessionNotes = useCallback(() => {
    const s = localAsyncSeqRef.current;
    s.second += 1; s.customWall += 1; s.lasso += 1; s.masked += 1;
    clearActionNotes();
  }, [clearActionNotes]);

  const isLocalStale = useCallback(
    (ch: keyof typeof localAsyncSeqRef.current, reqPid: string, seq: number) =>
      activeProjectIdRef.current !== reqPid || localAsyncSeqRef.current[ch] !== seq,
    [],
  );

  const openProject = useCallback(async (
    projectId: string,
    options?: { readonly panel?: ShiguangOrderPanel; readonly fromUrl?: boolean; readonly historyMode?: "push" | "replace" },
  ) => {
    const seq = navSeqGuardRef.current.next();
    if (navModeRef.current === "editor" && orderRef.current.projectId !== projectId && store) {
      void store.flushProject(orderRef.current.projectId);
    }
    const loaded = store ? await store.openProject(projectId) : await loadShiguangProject(accountId, projectId);
    if (!navSeqGuardRef.current.isLatest(seq)) return;
    if (!loaded) {
      toast.error("未找到该制作记录");
      if (options?.fromUrl) {
        setNavMode("start");
        syncUrlToRoute({ view: "new" }, "replace");
      }
      return;
    }
    resetOrderClean(loaded, loaded.cutoutDataUrl);
    clearOrderSessionNotes();
    if (options?.panel === "refine") setStepId("photo");
    else if (options?.panel === "result") setStepId(loaded.auto ? "result" : "photo");
    else setStepId((prev) => (loaded.auto ? "result" : prev === "result" ? "photo" : prev));
    setNavMode("editor");
    const nextRoute: ShiguangRouteState = options?.panel === "refine"
      ? { view: "order", projectId: loaded.projectId, panel: "refine" }
      : { view: "order", projectId: loaded.projectId };
    if (!options?.fromUrl) syncUrlToRoute(nextRoute, options?.historyMode);
    else currentRouteRef.current = nextRoute;
  }, [accountId, clearOrderSessionNotes, resetOrderClean, store, syncUrlToRoute]);

  useEffect(() => {
    if (!isShiguangActive || routeHydratedRef.current || !store) return;
    const route = parseShiguangRouteFromSearch(window.location.search);
    currentRouteRef.current = route;
    if (route.view === "order" && route.projectId) {
      routeHydratedRef.current = true;
      void openProject(route.projectId, { panel: route.panel, fromUrl: true });
      return;
    }
    const seq = navSeqGuardRef.current.current();
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled || navSeqGuardRef.current.current() !== seq) return;
      routeHydratedRef.current = true;
      setNavMode(route.view === "orders" ? "projects" : route.view === "walls" ? "walls" : "start");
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
    if (!routeHydratedRef.current || !isShiguangActive || navMode !== "editor") return;
    syncUrlToRoute(routeFromNavMode("editor", order, stepId), "replace");
  }, [isShiguangActive, navMode, order, stepId, syncUrlToRoute]);

  useEffect(() => {
    if (!isShiguangActive || typeof window === "undefined") return;
    const onBeforeUnload = (ev: BeforeUnloadEvent) => {
      if (queue.hasInflightWork() || store?.hasPendingWrites()) {
        ev.preventDefault();
        ev.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isShiguangActive, queue, store]);

  const handleAutoOrderCreated = useCallback((createdOrder: ShiguangOrderState) => {
    registeredIdsRef.current.add(createdOrder.projectId);
    resetOrderClean(createdOrder, createdOrder.cutoutDataUrl);
    clearOrderSessionNotes();
    setStepId("result");
    setNavMode("editor");
    syncUrlToRoute({ view: "order", projectId: createdOrder.projectId });
  }, [clearOrderSessionNotes, resetOrderClean, syncUrlToRoute]);

  const autoCompose = useShiguangAutoCompose({
    accountId, settings, library: wallLibrary, order, store, queue, navMode,
    onOrderCreated: handleAutoOrderCreated,
    onJumpToOrder: (pid) => void openProject(pid),
    onProjectSaved: upsertProjectSummary,
  });
  const busyLabel = acts.aiBusyLabel ?? autoCompose.runLabel ?? null;

  const goAutoStart = () => navigateToMode("start");

  const handleDuplicateProject = useCallback(async (projectId: string) => {
    if (!store) return;
    try {
      const summary = await store.duplicateProject(projectId);
      if (!summary) { toast.error("未找到该制作记录"); return; }
      toast.success("已复制制作单副本");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "复制制作单失败");
    }
  }, [store]);

  const handleDeleteProject = useCallback(async (projectId: string) => {
    try {
      await queue.cancelProjectJobs(projectId);
      registeredIdsRef.current.delete(projectId);
      if (store) await store.deleteProject(projectId);
      if (activeProjectIdRef.current === projectId) {
        resetOrderClean({ ...createInitialShiguangOrder("01"), orderNo: boundOrderNo });
        clearOrderSessionNotes();
        if (navModeRef.current === "editor") navigateToMode("projects", { historyMode: "replace" });
      }
      toast.success("已删除该制作记录");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "删除制作记录失败");
    }
  }, [boundOrderNo, clearOrderSessionNotes, navigateToMode, queue, resetOrderClean, store]);

  const handleUpdateProjectOrderNo = useCallback(async (projectId: string, nextOrderNo: string) => {
    const trimmed = nextOrderNo.trim();
    if (!store) return;
    try {
      await store.updateOrderNo(projectId, trimmed);
      setOrder((prev) => (prev.projectId === projectId ? { ...prev, orderNo: trimmed } : prev));
      toast.success(trimmed ? `已标记顾客编号「${trimmed}」` : "已清除顾客编号");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "更新顾客编号失败");
    }
  }, [setOrder, store]);

  const handleRequestMainPhoto = useCallback(() => {
    if (rawPool.length > 0) setModal({ kind: "raw-picker", target: "main" });
    else hiddenMainInputRef.current?.click();
  }, [rawPool.length]);

  const handleRequestSecondaryPhoto = useCallback(() => {
    if (rawPool.length > 0) setModal({ kind: "raw-picker", target: "secondary" });
    else hiddenSecondaryInputRef.current?.click();
  }, [rawPool.length]);

  const handlePickRawFromModal = useCallback(async (target: "main" | "secondary" | "second", raw: RawPhotoItem) => {
    if (target === "main") { await acts.handlePickMainFromRaw(raw); return; }
    if (target === "secondary") { await acts.handlePickSecondaryFromRaw(raw); return; }
    const reqPid = activeProjectIdRef.current;
    const seq = (localAsyncSeqRef.current.second += 1);
    try {
      const ownedUrl = await ensureOwnedManagedBlob(await resolveRawFullUrl(raw.id, raw.dataUrl));
      if (isLocalStale("second", reqPid, seq)) return;
      patchOrder({ secondRefUrl: ownedUrl, secondRefName: raw.name });
    } catch (err) {
      if (!isLocalStale("second", reqPid, seq)) toast.error(err instanceof Error ? err.message : "原片缓存已失效，请重新选择");
    }
  }, [acts, isLocalStale, patchOrder, resolveRawFullUrl]);

  const handleUploadFromModal = useCallback(async (target: "main" | "secondary" | "second", file: File) => {
    if (target === "main") { await acts.handleUploadMainFile(file); return; }
    if (target === "secondary") { await acts.handleUploadSecondaryFile(file); return; }
    const reqPid = activeProjectIdRef.current;
    const seq = (localAsyncSeqRef.current.second += 1);
    const url = registerManagedBlob(file) || (await fileToDataUrl(file));
    if (isLocalStale("second", reqPid, seq)) return;
    patchOrder({ secondRefUrl: url, secondRefName: file.name });
  }, [acts, isLocalStale, patchOrder]);

  const handleSelectSample = (style: ShiguangWallStyle) => {
    const fresh = { ...createInitialShiguangOrder(style.id), orderNo: boundOrderNo };
    resetOrderClean(fresh);
    clearOrderSessionNotes();
    setStepId("photo");
    setNavMode("editor");
    syncUrlToRoute({ view: "order", projectId: fresh.projectId }, "push");
  };

  const handleSelectEdition = (edition: Exclude<ShiguangEditionId, "standard">) => {
    const fresh = { ...createInitialShiguangOrderForEdition(edition), orderNo: boundOrderNo };
    resetOrderClean(fresh);
    clearOrderSessionNotes();
    setStepId("photo");
    setNavMode("editor");
    syncUrlToRoute({ view: "order", projectId: fresh.projectId }, "push");
  };

  const { uiTheme, setUiTheme, toggleUiTheme } = useShiguangUiTheme();
  const currentStepIdx = Math.max(0, SHIGUANG_WIZARD_STEPS.findIndex((s) => s.id === stepId));

  const postProcessFailedJob = navMode === "editor"
    ? queueSnapshot.jobs.find((j) => j.projectId === order.projectId && j.status === "postprocess_failed" && j.rawResultUrl)
    : undefined;
  const persistFailedJob = navMode === "editor"
    ? queueSnapshot.jobs.find((j) => j.projectId === order.projectId && j.status === "persist_failed")
    : undefined;
  const showReadonlyBanner = Boolean(store?.getSnapshot().hydrated && tabRole === "readonly");
  const showQueuePill = queueSnapshot.activeCount > 0 || queueSnapshot.queuedCount > 0 || queueSnapshot.attentionCount > 0;
  const queuePillText = [
    queueSnapshot.activeCount > 0 && `${queueSnapshot.activeCount} 进行中`,
    queueSnapshot.queuedCount > 0 && `${queueSnapshot.queuedCount} 排队`,
    queueSnapshot.attentionCount > 0 && `${queueSnapshot.attentionCount} 项待核对`,
  ].filter(Boolean).join(" · ");
  const hasMissingAssets = navMode === "editor" && Boolean(order.missingAssetFields && order.missingAssetFields.length > 0);
  const showNotices = showReadonlyBanner || retentionWarning || hasMissingAssets || showQueuePill || Boolean(postProcessFailedJob) || Boolean(persistFailedJob);

  const handleClickQueuePill = () => {
    const hit = queueSnapshot.jobs.find((j) =>
      j.status === "interrupted_unconfirmed" || j.status === "postprocess_failed" || j.status === "persist_failed" ||
      j.status === "inflight" || j.status === "queued",
    );
    if (hit && hit.projectId !== order.projectId && projects.some((p) => p.projectId === hit.projectId)) {
      void openProject(hit.projectId);
    } else {
      navigateToMode("projects");
    }
  };

  return (
    <div data-sg-theme={uiTheme} className="flex flex-1 min-h-0 min-w-0 overflow-hidden bg-[var(--sg-bg-page)] text-[var(--sg-text)] select-none">
      <input ref={hiddenMainInputRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void acts.handleUploadMainFile(f); e.target.value = ""; }} />
      <input ref={hiddenSecondaryInputRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void acts.handleUploadSecondaryFile(f); e.target.value = ""; }} />

      <ShiguangLeftNavRail
        navMode={navMode}
        projectsCount={projects.length}
        hasActiveOrderPhoto={Boolean(order.mainPhotoUrl)}
        onSelectNav={(m) => navigateToMode(m)}
        uiTheme={uiTheme}
        onSetUiTheme={setUiTheme}
      />

      <div className="flex flex-1 flex-col min-h-0 min-w-0 overflow-hidden">
        {showNotices && (
          <div className="shrink-0 flex flex-wrap items-center gap-2 border-b border-[var(--sg-border)] bg-[var(--sg-bg-subtle)] px-3 py-1.5 text-[12px] text-[var(--sg-text-secondary)]">
            {showReadonlyBanner && (
              <span className="inline-flex items-center gap-2 rounded-[5px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-2.5 py-0.5 text-[var(--sg-warn-text)]">
                另一标签页正在编辑时光对望，当前为只读查看
                <button type="button" onClick={() => void requestTabTakeover().then((ok) => { if (!ok) toast.error("暂时无法接管编辑权，请稍后重试"); })} className="font-medium text-[var(--sg-accent-text)] hover:underline">
                  接管编辑权
                </button>
              </span>
            )}
            {retentionWarning && (
              <span className="rounded-[5px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-2.5 py-0.5 text-[var(--sg-warn-text)]">
                本机制作记录已超过 40 单，未导出的制作单已自动保护，建议清理历史已导出记录
              </span>
            )}
            {hasMissingAssets && (
              <span className="rounded-[5px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-2.5 py-0.5 text-[var(--sg-warn-text)]">
                部分历史原片链接已失效，请重新选择原片恢复
              </span>
            )}
            {postProcessFailedJob && (
              <span className="inline-flex items-center gap-2 rounded-[5px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-2.5 py-0.5 text-[var(--sg-warn-text)]">
                成片已生成但透明处理失败
                <button type="button" onClick={() => void queue.retryPostProcess(postProcessFailedJob.jobId, "rematte").then((ok) => { if (!ok) toast.error("免费重抠未能完成，可尝试直接使用原图"); })} className="font-medium text-[var(--sg-accent-text)] hover:underline">
                  重新抠图（免费）
                </button>
                <button type="button" onClick={() => void queue.retryPostProcess(postProcessFailedJob.jobId, "use-raw").then((ok) => { if (!ok) toast.error("读取原图失败，请重新生成"); })} className="font-medium text-[var(--sg-text)] hover:underline">
                  直接使用原图
                </button>
              </span>
            )}
            {persistFailedJob && (
              <span className="inline-flex items-center gap-2 rounded-[5px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-2.5 py-0.5 text-[var(--sg-warn-text)]">
                当前画面暂未保存到本机
                <button type="button" onClick={() => void queue.retryPersistJob(persistFailedJob.jobId).then((ok) => { if (!ok) toast.error("本机保存仍失败，请先清理历史记录释放空间"); })} className="font-medium text-[var(--sg-accent-text)] hover:underline">
                  重试保存
                </button>
              </span>
            )}
            {showQueuePill && (
              <button type="button" onClick={handleClickQueuePill}
                className="ml-auto inline-flex items-center rounded-full border border-[var(--sg-accent-border)] bg-[var(--sg-accent-soft)] px-2.5 py-0.5 font-medium text-[var(--sg-accent-text)] hover:bg-[var(--sg-accent-soft-hover)]">
                队列：{queuePillText}
              </button>
            )}
          </div>
        )}

        {wallLibrary && navMode === "walls" && (
          <ShiguangWallManager library={wallLibrary} onLibraryChange={setWallLibrary} />
        )}

        {wallLibrary && navMode === "start" && (
          <ShiguangAutoStart
            reading={autoCompose.reading}
            rawPool={rawPool}
            defaultOrderNo={boundOrderNo}
            resolveRawFullUrl={resolveRawFullUrl}
            onStart={(photos, assignRoles, name, nextOrderNo) => void autoCompose.start(photos, assignRoles, name, nextOrderNo)}
          />
        )}

        {wallLibrary && navMode === "samples" && (
          <ShiguangSampleGalleryView
            mode="samples" wallStyles={wallStyles} recommendedStyleIds={recommendedStyleIds}
            hasCustomerPhoto={Boolean(order.mainPhotoUrl || rawPool.length > 0)}
            recommendationReasons={recommendationReasons} projects={projects} activeProjectId={order.projectId}
            onSelectSample={handleSelectSample} onSelectEdition={handleSelectEdition}
            onStartCustomWall={() => {
              const fresh = createInitialShiguangOrder("16");
              resetOrderClean({
                ...fresh, orderNo: boundOrderNo, title: "自定义光影墙",
                wall: { kind: "custom", customWallUrl: "", customWallName: "待上传空墙", baseStyleId: "16", customMood: "" },
              });
              clearOrderSessionNotes();
              setStepId("wall-copy");
              setNavMode("editor");
              syncUrlToRoute({ view: "order", projectId: fresh.projectId }, "push");
            }}
            onOpenProject={(pid) => void openProject(pid)}
            onDuplicateProject={(pid) => void handleDuplicateProject(pid)}
            onDeleteProject={(pid) => void handleDeleteProject(pid)}
            onSwitchToSamples={() => navigateToMode("samples")}
          />
        )}

        {wallLibrary && navMode === "projects" && (
          <ShiguangSampleGalleryView
            mode="projects" wallStyles={wallStyles} recommendedStyleIds={recommendedStyleIds}
            projects={projects} activeProjectId={order.projectId} boundOrderNo={boundOrderNo}
            onSelectSample={handleSelectSample} onStartCustomWall={() => navigateToMode("samples")}
            onOpenProject={(pid) => void openProject(pid)}
            onDuplicateProject={(pid) => void handleDuplicateProject(pid)}
            onDeleteProject={(pid) => void handleDeleteProject(pid)}
            onUpdateProjectOrderNo={handleUpdateProjectOrderNo}
            onSwitchToSamples={() => navigateToMode("samples")}
          />
        )}

        {wallLibrary && navMode === "editor" && (
          <div className="flex flex-1 flex-col min-h-0 min-w-0">
            <ShiguangEditorTopChrome
              order={order} stepId={stepId} uiTheme={uiTheme} onToggleUiTheme={toggleUiTheme}
              projectsCount={projects.length} onSelectStep={setStepId}
              onBackToSamples={order.auto ? goAutoStart : () => navigateToMode("samples")}
              onOpenProjects={() => navigateToMode("projects")}
              onUpdateOrderNo={(nextOrderNo) => patchOrder({ orderNo: nextOrderNo })}
              savedRecipes={savedRecipes}
              onSaveCurrentRecipe={async () => {
                const recipe = buildShopRecipeFromOrder(order, "");
                await saveShiguangShopRecipe(accountId, recipe);
                setSavedRecipes(await listShiguangShopRecipes(accountId));
                toast.success(`已存为本店配方「${recipe.name}」`);
              }}
              onApplyRecipe={(recipe) => {
                patchOrder(applyShopRecipeToOrder(order, recipe));
                if (order.signature.kind === "font") {
                  void acts.handleUpdateFontSignature(order.signature.text, recipe.signatureFontId, recipe.signaturePresetId, order.signature.followCopyInk, order.signature.inkHex);
                }
                toast.success(`已套用配方「${recipe.name}」`);
              }}
              canUndo={canUndo} canRedo={canRedo} onUndo={handleUndo} onRedo={handleRedo}
              onNewOrder={() => {
                if (order.auto) { goAutoStart(); return; }
                const styleId = order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId;
                const fresh = order.edition && order.edition !== "standard" ? createInitialShiguangOrderForEdition(order.edition, styleId) : createInitialShiguangOrder(styleId);
                resetOrderClean({ ...fresh, orderNo: boundOrderNo });
                clearOrderSessionNotes();
                setStepId("photo");
                syncUrlToRoute({ view: "order", projectId: fresh.projectId }, "push");
                toast.success("已开启新制作单");
              }}
              onOpenPrompts={() => setModal({ kind: "prompts" })}
            />

            <div className="flex flex-1 min-h-0 min-w-0 overflow-hidden">
              <ShiguangStepControls
                standalone={standalone}
                auto={order.auto && {
                  library: wallLibrary, runLabel: autoCompose.runLabel, activity: autoCompose.activity,
                  onRunAgent: autoCompose.runAgent,
                  onRunFigure: () => void autoCompose.runFigure(order, false),
                  onSwapPhotos: () => void autoCompose.start(
                    [{ url: order.secondRefUrl, name: order.secondRefName }, { url: order.mainPhotoUrl, name: order.mainPhotoName, rawId: order.mainPhotoRawId }],
                    false, order.customerName, order.orderNo, order.projectId,
                  ),
                  onNextOrder: goAutoStart,
                }}
                onSelectStep={setStepId} stepId={stepId} currentStepIdx={currentStepIdx}
                totalSteps={SHIGUANG_WIZARD_STEPS.length}
                onPrevStep={() => { if (currentStepIdx > 0) setStepId(SHIGUANG_WIZARD_STEPS[currentStepIdx - 1].id); }}
                onNextStep={() => { if (currentStepIdx < SHIGUANG_WIZARD_STEPS.length - 1) setStepId(SHIGUANG_WIZARD_STEPS[currentStepIdx + 1].id); }}
                order={order} mainPhotoImg={assets.mainPhotoImg} mainPhotoStatus={assets.mainPhotoStatus} mainPhotoError={mainPhotoError}
                secondaryPhotoImg={assets.secondaryPhotoImg} secondaryPhotoStatus={assets.secondaryPhotoStatus} secondaryPhotoError={secondaryPhotoError}
                photoUploadError={acts.photoUploadError} rawPool={rawPool} jevState={jevState} rawCutoutExists={rawCutoutExists}
                onChangeEdgeRefine={(next) => void handleChangeEdgeRefine(next)}
                showSeamGuide={showSeamGuide} onToggleSeamGuide={setShowSeamGuide}
                showGazeGuide={showGazeGuide} onToggleGazeGuide={setShowGazeGuide}
                lastExportReceipt={acts.lastExportReceipt} onNextCustomerWithRecipe={acts.handleNextCustomerWithRecipe}
                cutoutDiagnostic={acts.cutoutDiagnostic} gazeSummary={gazeSummary} preflightItems={preflightItems}
                aiBusyLabel={busyLabel} unconfirmedFigure={acts.unconfirmedFigure} exportBusy={acts.exportBusy}
                isOrderBound={isOrderBound} onPatchOrder={patchOrder}
                onOpenRawPickerModal={(target) => setModal({ kind: "raw-picker", target })}
                onPickMainFromRaw={(r) => void acts.handlePickMainFromRaw(r)}
                onUploadMainFile={(f) => void acts.handleUploadMainFile(f)}
                onPickSecondaryFromRaw={(r) => void acts.handlePickSecondaryFromRaw(r)}
                onUploadSecondaryFile={(f) => void acts.handleUploadSecondaryFile(f)}
                onOpenWallModal={() => setModal({ kind: "walls" })}
                onUploadCustomWallFile={async (file) => {
                  const reqPid = activeProjectIdRef.current;
                  const seq = (localAsyncSeqRef.current.customWall += 1);
                  const curBase = order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId;
                  const curInk = order.mount.inkChoice;
                  const url = registerManagedBlob(file) || (await fileToDataUrl(file));
                  if (isLocalStale("customWall", reqPid, seq)) return;
                  const detectedMount = await loadHtmlImage(url).then((img) => estimateCustomWallMountPreset(img)).catch(() => ({ angleDeg: 0, curvePct: 0, perspectivePct: 0 }));
                  if (isLocalStale("customWall", reqPid, seq)) return;
                  patchOrder({
                    wall: { kind: "custom", customWallUrl: url, customWallName: file.name, baseStyleId: curBase, customMood: "", detectedMount },
                    wallTone: undefined, mount: { ...createDefaultLeftMount(0), ...detectedMount, inkChoice: curInk },
                  });
                }}
                onRevertBuiltinWall={() => acts.handleSelectWallInsideEditor(order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId)}
                onOpenCopyModal={() => setModal({ kind: "copies" })}
                onUploadCustomCopyFile={(f) => void acts.handleUploadCustomCopyFile(f)}
                onPatchCopyText={(rows) => {
                  if (order.copy.kind !== "stock") return;
                  patchOrder({ copy: { kind: "stock", copyNo: order.copy.copyNo, ...(rows ? { text: { copyNo: order.copy.copyNo, rows: [...rows] } } : {}) } });
                }}
                onMatchOfficialCopy={() => {
                  if (order.wall.kind !== "builtin") return;
                  patchOrder({ copy: { kind: "stock", copyNo: getShiguangStyleById(order.wall.styleId).recommendedCopyNo } });
                }}
                onUploadSecondRefFile={async (f) => {
                  const reqPid = activeProjectIdRef.current;
                  const seq = (localAsyncSeqRef.current.second += 1);
                  const url = registerManagedBlob(f) || (await fileToDataUrl(f));
                  if (isLocalStale("second", reqPid, seq)) return;
                  patchOrder({ secondRefUrl: url, secondRefName: f.name });
                }}
                onUploadDirectCutoutFile={(f, fm) => void acts.handleUploadDirectCutoutFile(f, fm)}
                onOpenLassoModal={(src) => {
                  const sourceUrl = src === "second" && order.secondRefUrl ? order.secondRefUrl : order.mainPhotoUrl;
                  if (!sourceUrl) return;
                  setModal({ kind: "lasso", sourceUrl, sourceTitle: src === "second" ? "从参考照片提取人物" : "从框内照片提取人物" });
                }}
                onRunAiFigure={(kind, confirmed) => void acts.handleRunAiFigure(kind, confirmed)}
                onOpenEyeModal={() => setModal({ kind: "eye" })}
                onRunAiGazeFix={() => void acts.handleRunAiGazeFix()}
                onRunAiTextEdit={(instruction) => acts.handleRunAiTextEdit(instruction)}
                onUpdateFontSignature={(t, f, p, fc, hex) => void acts.handleUpdateFontSignature(t, f, p, fc, hex)}
                onOpenSigPresetsModal={() => setModal({ kind: "sig-presets" })}
                onUploadPaperOrPngSignature={(f) => void acts.handleUploadPaperOrPngSignature(f)}
                onResetMountToPreset={() => patchOrder({ mount: getDefaultLeftMountForOrder(order) })}
                onExportZip={() => void acts.handleExportZip()}
                onExportSingleJpg={(k) => void acts.handleExportSingle(k)}
                onSaveToKadaDeliverables={() => void acts.handleSaveToKadaDeliverables()}
              />

              <ShiguangDualStage
                stepId={stepId} showGazeGuide={showGazeGuide} showSeamGuide={showSeamGuide}
                onToggleSeamGuide={setShowSeamGuide} canUndo={canUndo} canRedo={canRedo}
                onUndo={handleUndo} onRedo={handleRedo} onChangeEdgeRefine={handleChangeEdgeRefine}
                crossCanvasRef={crossCanvasRef} onSelectStep={order.auto && setStepId}
                busyLabel={stepId === "result" ? undefined : autoCompose.runLabel}
                order={order} assets={assets} onPatchOrder={patchOrder}
                onRequestMainPhoto={handleRequestMainPhoto} onRequestSecondaryPhoto={handleRequestSecondaryPhoto}
                onDropMainFile={(f) => void acts.handleUploadMainFile(f)}
              />
            </div>
          </div>
        )}
      </div>

      <ShiguangModals
        modal={modal} wallStyles={wallStyles} order={order} rawPool={rawPool} assets={assets} gazeSummary={gazeSummary}
        onClose={() => setModal({ kind: "none" })}
        onPickRawPhoto={(target, raw) => void handlePickRawFromModal(target, raw)}
        onUploadPhotoFile={(target, file) => void handleUploadFromModal(target, file)}
        onSelectWallStyle={acts.handleSelectWallInsideEditor}
        onSelectCopyNo={(copyNo) => patchOrder({ copy: { kind: "stock", copyNo } })}
        onSelectSignatureStyle={(fontId, presetId) => {
          const curText = order.signature.kind === "font" && order.signature.text.trim() ? order.signature.text : "";
          const curFollow = order.signature.kind === "font" ? order.signature.followCopyInk : true;
          const curInkHex = order.signature.kind === "font" ? order.signature.inkHex : undefined;
          void acts.handleUpdateFontSignature(curText, fontId, presetId, curFollow, curInkHex);
        }}
        onUpdateEyes={(eyesIn, eyesOut) => patchOrder({ eyesIn, eyesOut })}
        onApplyLassoPoints={async (sourceUrl, points) => {
          const reqPid = activeProjectIdRef.current;
          const seq = (localAsyncSeqRef.current.lasso += 1);
          try {
            const res = await cropPolygonLassoCutout(sourceUrl, points);
            if (isLocalStale("lasso", reqPid, seq)) return;
            const ownedUrl = await ensureOwnedManagedBlob(promoteImageUrlToObjectUrl(res.dataUrl) || res.dataUrl);
            if (isLocalStale("lasso", reqPid, seq)) return;
            acts.setCutoutDiagnostic(res.reasonSummary);
            setFreshCutout(ownedUrl, "手动取人");
            toast.success("已提取选区内人物");
          } catch (err) {
            if (!isLocalStale("lasso", reqPid, seq)) toast.error(err instanceof Error ? err.message : "提取人物失败");
          }
        }}
        onApplyMaskedCutout={async (cutoutUrl, label) => {
          const reqPid = activeProjectIdRef.current;
          const seq = (localAsyncSeqRef.current.masked += 1);
          try {
            const res = await normalizeOutsideCutout(cutoutUrl);
            if (isLocalStale("masked", reqPid, seq)) return;
            const ownedUrl = await ensureOwnedManagedBlob(promoteImageUrlToObjectUrl(res.dataUrl) || res.dataUrl);
            if (isLocalStale("masked", reqPid, seq)) return;
            acts.setCutoutDiagnostic(res.reasonSummary);
            setFreshCutout(ownedUrl, label);
            toast.success("已应用精修抠图");
          } catch (err) {
            if (!isLocalStale("masked", reqPid, seq)) toast.error(err instanceof Error ? err.message : "应用精修抠图失败");
          }
        }}
      />
    </div>
  );
}
