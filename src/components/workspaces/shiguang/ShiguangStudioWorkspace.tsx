"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useKadaStore } from "@/store/kada-store";
import { fileToDataUrl } from "@/lib/idb";
import { registerManagedBlob } from "@/lib/image-memory";
import type { RawPhotoItem } from "@/types/kada";
import {
  createDefaultLeftMount,
  createInitialShiguangOrder,
  createInitialShiguangOrderForEdition,
  getShiguangStyleById,
  SHIGUANG_WIZARD_STEPS,
  type ShiguangEditionId,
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
import {
  estimateCustomWallMountPreset,
  getDefaultLeftMountForOrder,
} from "@/lib/shiguang-wall-warp";
import {
  applyShopRecipeToOrder,
  buildShopRecipeFromOrder,
  hasOrderMeaningfulChanges,
} from "@/lib/shiguang-order-actions";
import {
  captureShiguangPreviewThumb,
  deleteShiguangProject,
  listShiguangShopRecipes,
  loadShiguangProject,
  saveShiguangProject,
  saveShiguangShopRecipe,
  updateShiguangProjectOrderNo,
} from "@/lib/shiguang-idb";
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

export function ShiguangStudioWorkspace({ standalone }: { readonly standalone?: boolean } = {}) {
  const {
    accountId,
    activeWorkspace,
    rawPool,
    settings,
    orderName,
    isOrderBound,
    outputDirHandle,
    resolveRawFullUrl,
    addDeliverablesBatch,
    saveDeliverableCardsToDirectory,
  } = useKadaStore();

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
  const [wallLibrary, setWallLibrary] = useShiguangWallLibrary(activeWorkspace === "shiguang");
  const wallStyles = useMemo(
    () => (wallLibrary?.cards ?? []).filter((card) => card.enabled).map((card) => card.style),
    [wallLibrary],
  );
  const assetsRef = useRef<ResolvedShiguangAssets>({
    wallImg: null,
    mainPhotoImg: null,
    secondaryPhotoImg: null,
    cutoutImg: null,
    copyMaskImg: null,
    signatureImg: null,
  });

  const { projects, refreshProjects, upsertProjectSummary } = useSavedShiguangProjects(accountId);

  const {
    order,
    setOrder,
    patchOrder,
    resetOrderClean,
    setFreshCutout,
    rawCutoutExists,
    handleChangeEdgeRefine,
    canUndo,
    canRedo,
    handleUndo,
    handleRedo,
    jevState,
    recommendationReasons,
  } = useShiguangJevAndHistory({
    isActiveWorkspace: activeWorkspace === "shiguang",
    navMode,
    stepId,
    assetsRef,
    crossCanvasRef,
  });

  const { assets, mainPhotoError, secondaryPhotoError } = useShiguangResolvedAssets(order);
  useEffect(() => {
    assetsRef.current = assets;
  }, [assets]);

  useEffect(() => {
    let cancelled = false;
    listShiguangShopRecipes(accountId)
      .then((list) => {
        if (!cancelled) setSavedRecipes(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  const fallbackRecommendedIds = useRecommendedWallIds(
    navMode === "editor" ? "" : order.mainPhotoUrl || rawPool[0]?.dataUrl || "",
  );
  const recommendedStyleIds = useMemo(() => {
    const jevIds = jevState.prefill?.wallRecommendations?.map((r) => r.styleId) ?? [];
    return jevIds.length > 0 ? jevIds : fallbackRecommendedIds;
  }, [fallbackRecommendedIds, jevState.prefill]);

  const gazeSummary = useMemo(
    () => computeGazeVectorSummary(order, assets),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- geometry reads the shared wall catalog
    [order, assets, wallLibrary],
  );
  const mountedLayers = useMemo(
    () => computeCrossPageMountedBounds(3200, 1600, order, assets),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- geometry reads the shared wall catalog
    [order, assets, wallLibrary],
  );
  const preflightItems = useMemo(
    () => runShiguangPreflight(order, assets, mountedLayers),
    [order, assets, mountedLayers],
  );

  const acts = useShiguangStudioActions({
    order,
    setOrder,
    patchOrder,
    resetOrderClean,
    setFreshCutout,
    setStepId,
    assets,
    gazeSummary,
    settings,
    isOrderBound,
    boundOrderNo,
    outputDirHandle,
    resolveRawFullUrl,
    addDeliverablesBatch,
    saveDeliverableCardsToDirectory,
  });

  const { clearOrderSessionNotes } = acts;
  const showResult = useCallback(() => {
    clearOrderSessionNotes();
    setStepId("result");
    setNavMode("editor");
  }, [clearOrderSessionNotes]);
  const autoCompose = useShiguangAutoCompose({
    accountId,
    settings,
    library: wallLibrary,
    order,
    resetOrderClean,
    setFreshCutout,
    setOrder,
    onFigureUnknown: acts.markFigureUnconfirmed,
    onProjectSaved: upsertProjectSummary,
    projects,
    onReady: showResult,
  });
  const busyLabel = acts.aiBusyLabel ?? autoCompose.runLabel ?? null;
  const openProject = async (projectId: string) => {
    const loaded = await loadShiguangProject(accountId, projectId);
    if (!loaded) {
      toast.error("未找到该制作记录");
      return;
    }
    resetOrderClean(loaded, loaded.cutoutDataUrl);
    clearOrderSessionNotes();
    setStepId((prev) => (loaded.auto ? "result" : prev === "result" ? "photo" : prev));
    setNavMode("editor");
  };

  useEffect(() => {
    if (navMode !== "editor") return;
    if (!hasOrderMeaningfulChanges(order)) return;
    const timer = window.setTimeout(() => {
      const thumb = captureShiguangPreviewThumb(crossCanvasRef.current);
      saveShiguangProject(accountId, order, thumb)
        .then((summary) => upsertProjectSummary(summary))
        .catch(() => {});
    }, 650);
    return () => window.clearTimeout(timer);
  }, [accountId, navMode, order, upsertProjectSummary]);

  const goAutoStart = () => {
    // 离开成片页会取消还没执行的自动保存，所以先存一次。
    if (order.auto) {
      saveShiguangProject(accountId, order, captureShiguangPreviewThumb(crossCanvasRef.current))
        .then(upsertProjectSummary)
        .catch(() => toast.error("这一单没有保存成功，请先别关闭页面"));
    }
    setNavMode("start");
  };

  const handleRequestMainPhoto = useCallback(() => {
    if (rawPool.length > 0) {
      setModal({ kind: "raw-picker", target: "main" });
    } else {
      hiddenMainInputRef.current?.click();
    }
  }, [rawPool.length]);

  const handleRequestSecondaryPhoto = useCallback(() => {
    if (rawPool.length > 0) {
      setModal({ kind: "raw-picker", target: "secondary" });
    } else {
      hiddenSecondaryInputRef.current?.click();
    }
  }, [rawPool.length]);

  const handlePickRawFromModal = useCallback(
    async (target: "main" | "secondary" | "second", raw: RawPhotoItem) => {
      if (target === "main") {
        await acts.handlePickMainFromRaw(raw);
      } else if (target === "secondary") {
        await acts.handlePickSecondaryFromRaw(raw);
      } else {
        const fullUrl = await resolveRawFullUrl(raw.id, raw.dataUrl);
        patchOrder({ secondRefUrl: fullUrl, secondRefName: raw.name });
      }
    },
    [acts, patchOrder, resolveRawFullUrl],
  );

  const handleUploadFromModal = useCallback(
    async (target: "main" | "secondary" | "second", file: File) => {
      if (target === "main") {
        await acts.handleUploadMainFile(file);
      } else if (target === "secondary") {
        await acts.handleUploadSecondaryFile(file);
      } else {
        const url = registerManagedBlob(file) || (await fileToDataUrl(file));
        patchOrder({ secondRefUrl: url, secondRefName: file.name });
      }
    },
    [acts, patchOrder],
  );

  const handleSelectSample = (style: ShiguangWallStyle) => {
    const fresh = { ...createInitialShiguangOrder(style.id), orderNo: boundOrderNo };
    resetOrderClean(fresh);
    acts.clearOrderSessionNotes();
    setStepId("photo");
    setNavMode("editor");
  };

  const handleSelectEdition = (edition: Exclude<ShiguangEditionId, "standard">) => {
    const fresh = { ...createInitialShiguangOrderForEdition(edition), orderNo: boundOrderNo };
    resetOrderClean(fresh);
    acts.clearOrderSessionNotes();
    setStepId("photo");
    setNavMode("editor");
  };

  const handleUpdateProjectOrderNo = useCallback(
    async (projectId: string, nextOrderNo: string) => {
      const trimmed = nextOrderNo.trim();
      const updated = await updateShiguangProjectOrderNo(accountId, projectId, trimmed);
      if (updated) {
        upsertProjectSummary(updated);
      } else {
        await refreshProjects();
      }
      setOrder((prev) =>
        prev.projectId === projectId ? { ...prev, orderNo: trimmed } : prev,
      );
      toast.success(trimmed ? `已标记顾客编号「${trimmed}」` : "已清除顾客编号");
    },
    [accountId, refreshProjects, setOrder, upsertProjectSummary],
  );

  const { uiTheme, setUiTheme, toggleUiTheme } = useShiguangUiTheme();

  const currentStepIdx = Math.max(
    0,
    SHIGUANG_WIZARD_STEPS.findIndex((s) => s.id === stepId),
  );

  return (
    <div
      data-sg-theme={uiTheme}
      className="flex flex-1 min-h-0 min-w-0 overflow-hidden bg-[var(--sg-bg-page)] text-[var(--sg-text)] select-none"
    >
      <input
        ref={hiddenMainInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void acts.handleUploadMainFile(f);
          e.target.value = "";
        }}
      />
      <input
        ref={hiddenSecondaryInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void acts.handleUploadSecondaryFile(f);
          e.target.value = "";
        }}
      />

      <ShiguangLeftNavRail
        navMode={navMode}
        projectsCount={projects.length}
        hasActiveOrderPhoto={Boolean(order.mainPhotoUrl)}
        onSelectNav={setNavMode}
        uiTheme={uiTheme}
        onSetUiTheme={setUiTheme}
      />

      {wallLibrary && navMode === "walls" && (
        <ShiguangWallManager library={wallLibrary} onLibraryChange={setWallLibrary} />
      )}

      {wallLibrary && navMode === "start" && (
        <ShiguangAutoStart
          reading={autoCompose.reading}
          rawPool={rawPool}
          defaultOrderNo={boundOrderNo}
          resolveRawFullUrl={resolveRawFullUrl}
          onStart={(photos, assignRoles, name, nextOrderNo) =>
            void autoCompose.start(photos, assignRoles, name, nextOrderNo)
          }
        />
      )}

      {wallLibrary && navMode === "samples" && (
        <ShiguangSampleGalleryView
          mode="samples"
          wallStyles={wallStyles}
          recommendedStyleIds={recommendedStyleIds}
          hasCustomerPhoto={Boolean(order.mainPhotoUrl || rawPool.length > 0)}
          recommendationReasons={recommendationReasons}
          projects={projects}
          activeProjectId={order.projectId}
          onSelectSample={handleSelectSample}
          onSelectEdition={handleSelectEdition}
          onStartCustomWall={() => {
            const fresh = createInitialShiguangOrder("16");
            resetOrderClean({
              ...fresh,
              orderNo: boundOrderNo,
              title: "自定义光影墙",
              wall: { kind: "custom", customWallUrl: "", customWallName: "待上传空墙", baseStyleId: "16", customMood: "" },
            });
            acts.clearOrderSessionNotes();
            setStepId("wall-copy");
            setNavMode("editor");
          }}
          onOpenProject={(projectId) => void openProject(projectId)}
          onDuplicateProject={async (projectId) => {
            const loaded = await loadShiguangProject(accountId, projectId);
            if (!loaded) return;
            const copyOrder = {
              ...loaded,
              projectId: `sg_${Date.now().toString(36)}`,
              title: `${loaded.title} 副本`,
              createdAt: Date.now(),
              updatedAt: Date.now(),
            };
            await saveShiguangProject(accountId, copyOrder, "");
            await refreshProjects();
            toast.success("已复制制作单副本");
          }}
          onDeleteProject={async (projectId) => {
            await deleteShiguangProject(accountId, projectId);
            await refreshProjects();
            toast.success("已删除该制作记录");
          }}
          onSwitchToSamples={() => setNavMode("samples")}
        />
      )}

      {wallLibrary && navMode === "projects" && (
        <ShiguangSampleGalleryView
          mode="projects"
          wallStyles={wallStyles}
          recommendedStyleIds={recommendedStyleIds}
          projects={projects}
          activeProjectId={order.projectId}
          boundOrderNo={boundOrderNo}
          onSelectSample={handleSelectSample}
          onStartCustomWall={() => setNavMode("samples")}
          onOpenProject={(projectId) => void openProject(projectId)}
          onDuplicateProject={async (projectId) => {
            const loaded = await loadShiguangProject(accountId, projectId);
            if (!loaded) return;
            const copyOrder = {
              ...loaded,
              projectId: `sg_${Date.now().toString(36)}`,
              title: `${loaded.title} 副本`,
              createdAt: Date.now(),
              updatedAt: Date.now(),
            };
            await saveShiguangProject(accountId, copyOrder, "");
            await refreshProjects();
            toast.success("已复制副本");
          }}
          onDeleteProject={async (projectId) => {
            await deleteShiguangProject(accountId, projectId);
            await refreshProjects();
            toast.success("已删除记录");
          }}
          onUpdateProjectOrderNo={handleUpdateProjectOrderNo}
          onSwitchToSamples={() => setNavMode("samples")}
        />
      )}

      {wallLibrary && navMode === "editor" && (
        <div className="flex flex-1 flex-col min-h-0 min-w-0">
          <ShiguangEditorTopChrome
            order={order}
            stepId={stepId}
            uiTheme={uiTheme}
            onToggleUiTheme={toggleUiTheme}
            projectsCount={projects.length}
            onSelectStep={setStepId}
            onBackToSamples={order.auto ? goAutoStart : () => setNavMode("samples")}
            onOpenProjects={() => setNavMode("projects")}
            onUpdateOrderNo={(nextOrderNo) => patchOrder({ orderNo: nextOrderNo })}
            savedRecipes={savedRecipes}
            onSaveCurrentRecipe={async () => {
              const recipe = buildShopRecipeFromOrder(order, "");
              await saveShiguangShopRecipe(accountId, recipe);
              const list = await listShiguangShopRecipes(accountId);
              setSavedRecipes(list);
              toast.success(`已存为本店配方「${recipe.name}」`);
            }}
            onApplyRecipe={(recipe) => {
              patchOrder(applyShopRecipeToOrder(order, recipe));
              if (order.signature.kind === "font") {
                void acts.handleUpdateFontSignature(
                  order.signature.text,
                  recipe.signatureFontId,
                  recipe.signaturePresetId,
                  order.signature.followCopyInk,
                  order.signature.inkHex,
                );
              }
              toast.success(`已套用配方「${recipe.name}」`);
            }}
            canUndo={canUndo}
            canRedo={canRedo}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onNewOrder={() => {
              if (order.auto) {
                goAutoStart();
                return;
              }
              const styleId = order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId;
              const fresh =
                order.edition && order.edition !== "standard"
                  ? createInitialShiguangOrderForEdition(order.edition, styleId)
                  : createInitialShiguangOrder(styleId);
              resetOrderClean({ ...fresh, orderNo: boundOrderNo });
              acts.clearOrderSessionNotes();
              setStepId("photo");
              toast.success("已开启新制作单");
            }}
            onOpenPrompts={() => setModal({ kind: "prompts" })}
          />

          <div className="flex flex-1 min-h-0 min-w-0 overflow-hidden">
            <ShiguangStepControls
              standalone={standalone}
              auto={order.auto && {
                library: wallLibrary,
                runLabel: autoCompose.runLabel,
                activity: autoCompose.activity,
                onRunAgent: autoCompose.runAgent,
                onRunFigure: () => void autoCompose.runFigure(order, false),
                onSwapPhotos: () => void autoCompose.start(
                  [
                    { url: order.secondRefUrl, name: order.secondRefName },
                    { url: order.mainPhotoUrl, name: order.mainPhotoName, rawId: order.mainPhotoRawId },
                  ],
                  false,
                  order.customerName,
                  order.orderNo,
                  order.projectId,
                ),
                onNextOrder: goAutoStart,
              }}
              onSelectStep={setStepId}
              stepId={stepId}
              currentStepIdx={currentStepIdx}
              totalSteps={SHIGUANG_WIZARD_STEPS.length}
              onPrevStep={() => {
                if (currentStepIdx > 0) {
                  setStepId(SHIGUANG_WIZARD_STEPS[currentStepIdx - 1].id);
                }
              }}
              onNextStep={() => {
                if (currentStepIdx < SHIGUANG_WIZARD_STEPS.length - 1) {
                  setStepId(SHIGUANG_WIZARD_STEPS[currentStepIdx + 1].id);
                }
              }}
              order={order}
              mainPhotoImg={assets.mainPhotoImg}
              mainPhotoStatus={assets.mainPhotoStatus}
              mainPhotoError={mainPhotoError}
              secondaryPhotoImg={assets.secondaryPhotoImg}
              secondaryPhotoStatus={assets.secondaryPhotoStatus}
              secondaryPhotoError={secondaryPhotoError}
              photoUploadError={acts.photoUploadError}
              rawPool={rawPool}
              jevState={jevState}
              rawCutoutExists={rawCutoutExists}
              onChangeEdgeRefine={(next) => void handleChangeEdgeRefine(next)}
              showSeamGuide={showSeamGuide}
              onToggleSeamGuide={setShowSeamGuide}
              showGazeGuide={showGazeGuide}
              onToggleGazeGuide={setShowGazeGuide}
              lastExportReceipt={acts.lastExportReceipt}
              onNextCustomerWithRecipe={acts.handleNextCustomerWithRecipe}
              cutoutDiagnostic={acts.cutoutDiagnostic}
              gazeSummary={gazeSummary}
              preflightItems={preflightItems}
              aiBusyLabel={busyLabel}
              unconfirmedFigure={acts.unconfirmedFigure}
              exportBusy={acts.exportBusy}
              isOrderBound={isOrderBound}
              onPatchOrder={patchOrder}
              onOpenRawPickerModal={(target) => setModal({ kind: "raw-picker", target })}
              onPickMainFromRaw={(r) => void acts.handlePickMainFromRaw(r)}
              onUploadMainFile={(f) => void acts.handleUploadMainFile(f)}
              onPickSecondaryFromRaw={(r) => void acts.handlePickSecondaryFromRaw(r)}
              onUploadSecondaryFile={(f) => void acts.handleUploadSecondaryFile(f)}
              onOpenWallModal={() => setModal({ kind: "walls" })}
              onUploadCustomWallFile={async (file) => {
                const url = registerManagedBlob(file) || (await fileToDataUrl(file));
                const curBase = order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId;
                const detectedMount = await loadHtmlImage(url)
                  .then((img) => estimateCustomWallMountPreset(img))
                  .catch(() => ({ angleDeg: 0, curvePct: 0, perspectivePct: 0 }));
                patchOrder({
                  wall: {
                    kind: "custom",
                    customWallUrl: url,
                    customWallName: file.name,
                    baseStyleId: curBase,
                    customMood: "",
                    detectedMount,
                  },
                  wallTone: undefined,
                  mount: {
                    ...createDefaultLeftMount(0),
                    ...detectedMount,
                    inkChoice: order.mount.inkChoice,
                  },
                });
              }}
              onRevertBuiltinWall={() => {
                const baseId = order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId;
                acts.handleSelectWallInsideEditor(baseId);
              }}
              onOpenCopyModal={() => setModal({ kind: "copies" })}
              onUploadCustomCopyFile={(f) => void acts.handleUploadCustomCopyFile(f)}
              onPatchCopyText={(rows) => {
                if (order.copy.kind !== "stock") return;
                patchOrder({
                  copy: {
                    kind: "stock",
                    copyNo: order.copy.copyNo,
                    ...(rows ? { text: { copyNo: order.copy.copyNo, rows: [...rows] } } : {}),
                  },
                });
              }}
              onMatchOfficialCopy={() => {
                if (order.wall.kind !== "builtin") return;
                const st = getShiguangStyleById(order.wall.styleId);
                patchOrder({ copy: { kind: "stock", copyNo: st.recommendedCopyNo } });
              }}
              onUploadSecondRefFile={async (f) => {
                const url = registerManagedBlob(f) || (await fileToDataUrl(f));
                patchOrder({ secondRefUrl: url, secondRefName: f.name });
              }}
              onUploadDirectCutoutFile={(f, fm) => void acts.handleUploadDirectCutoutFile(f, fm)}
              onOpenLassoModal={(src) => {
                const sourceUrl = src === "second" && order.secondRefUrl ? order.secondRefUrl : order.mainPhotoUrl;
                if (!sourceUrl) return;
                setModal({
                  kind: "lasso",
                  sourceUrl,
                  sourceTitle: src === "second" ? "从参考照片提取人物" : "从框内照片提取人物",
                });
              }}
              onRunAiFigure={(kind, confirmed) => void acts.handleRunAiFigure(kind, confirmed)}
              onOpenEyeModal={() => setModal({ kind: "eye" })}
              onRunAiGazeFix={() => void acts.handleRunAiGazeFix()}
              onRunAiTextEdit={(instruction) => void acts.handleRunAiTextEdit(instruction)}
              onUpdateFontSignature={(t, f, p, fc, hex) =>
                void acts.handleUpdateFontSignature(t, f, p, fc, hex)
              }
              onOpenSigPresetsModal={() => setModal({ kind: "sig-presets" })}
              onUploadPaperOrPngSignature={(f) => void acts.handleUploadPaperOrPngSignature(f)}
              onResetMountToPreset={() => {
                patchOrder({ mount: getDefaultLeftMountForOrder(order) });
              }}
              onExportZip={() => void acts.handleExportZip()}
              onExportSingleJpg={(k) => void acts.handleExportSingle(k)}
              onSaveToKadaDeliverables={() => void acts.handleSaveToKadaDeliverables()}
            />

            <ShiguangDualStage
              stepId={stepId}
              showGazeGuide={showGazeGuide}
              showSeamGuide={showSeamGuide}
              onToggleSeamGuide={setShowSeamGuide}
              canUndo={canUndo}
              canRedo={canRedo}
              onUndo={handleUndo}
              onRedo={handleRedo}
              onChangeEdgeRefine={handleChangeEdgeRefine}
              crossCanvasRef={crossCanvasRef}
              onSelectStep={order.auto && setStepId}
              busyLabel={stepId === "result" ? undefined : autoCompose.runLabel}
              order={order}
              assets={assets}
              onPatchOrder={patchOrder}
              onRequestMainPhoto={handleRequestMainPhoto}
              onRequestSecondaryPhoto={handleRequestSecondaryPhoto}
              onDropMainFile={(f) => void acts.handleUploadMainFile(f)}
            />
          </div>
        </div>
      )}

      <ShiguangModals
        modal={modal}
        wallStyles={wallStyles}
        order={order}
        rawPool={rawPool}
        assets={assets}
        gazeSummary={gazeSummary}
        onClose={() => setModal({ kind: "none" })}
        onPickRawPhoto={(target, raw) => void handlePickRawFromModal(target, raw)}
        onUploadPhotoFile={(target, file) => void handleUploadFromModal(target, file)}
        onSelectWallStyle={acts.handleSelectWallInsideEditor}
        onSelectCopyNo={(copyNo) => patchOrder({ copy: { kind: "stock", copyNo } })}
        onSelectSignatureStyle={(fontId, presetId) => {
          const curText =
            order.signature.kind === "font" && order.signature.text.trim() ? order.signature.text : "";
          const curFollow = order.signature.kind === "font" ? order.signature.followCopyInk : true;
          const curInkHex = order.signature.kind === "font" ? order.signature.inkHex : undefined;
          void acts.handleUpdateFontSignature(curText, fontId, presetId, curFollow, curInkHex);
        }}
        onUpdateEyes={(eyesIn, eyesOut) => patchOrder({ eyesIn, eyesOut })}
        onApplyLassoPoints={async (sourceUrl, points) => {
          const res = await cropPolygonLassoCutout(sourceUrl, points);
          acts.setCutoutDiagnostic(res.reasonSummary);
          setFreshCutout(res.dataUrl, "手动取人");
          toast.success("已提取选区内人物");
        }}
        onApplyMaskedCutout={async (cutoutUrl, label) => {
          const res = await normalizeOutsideCutout(cutoutUrl);
          acts.setCutoutDiagnostic(res.reasonSummary);
          setFreshCutout(res.dataUrl, label);
          toast.success("已应用精修抠图");
        }}
      />
    </div>
  );
}
