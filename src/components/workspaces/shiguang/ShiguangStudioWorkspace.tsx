"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useKadaStore } from "@/store/kada-store";
import { fileToDataUrl } from "@/lib/idb";
import type { RawPhotoItem } from "@/types/kada";
import {
  createDefaultLeftMount,
  createInitialShiguangOrder,
  getShiguangStyleById,
  SHIGUANG_WIZARD_STEPS,
  type NormalizedPoint,
  type ShiguangShopRecipe,
  type ShiguangWallStyle,
  type ShiguangWizardStepId,
} from "@/data/shiguang-catalog";
import {
  computeCrossPageMountedBounds,
  computeGazeVectorSummary,
  renderShiguangSceneToCanvas,
  runShiguangPreflight,
  type ResolvedShiguangAssets,
} from "@/lib/shiguang-compositor";
import type { CopyGizmoHandleKind } from "@/lib/shiguang-copy-gizmo";
import { cropPolygonLassoCutout, loadHtmlImage, normalizeOutsideCutout } from "@/lib/shiguang-matting";
import {
  estimateCustomWallMountPreset,
  getDefaultLeftMountForOrder,
} from "@/lib/shiguang-wall-warp";
import {
  applyShopRecipeToOrder,
  buildShopRecipeFromOrder,
  hasOrderMeaningfulChanges,
  renderHighResInspectionDataUrl,
} from "@/lib/shiguang-order-actions";
import {
  deleteShiguangProject,
  listShiguangShopRecipes,
  loadShiguangProject,
  saveShiguangProject,
  saveShiguangShopRecipe,
} from "@/lib/shiguang-idb";
import { ShiguangSampleGalleryView } from "./ShiguangSampleGalleryView";
import { ShiguangDualStage } from "./ShiguangDualStage";
import { ShiguangStepControls } from "./ShiguangStepControls";
import { ShiguangModals, type ActiveShiguangModal } from "./ShiguangModals";
import {
  useRecommendedWallIds,
  useSavedShiguangProjects,
  useShiguangResolvedAssets,
} from "./useShiguangWorkspaceData";
import { useShiguangJevAndHistory } from "./useShiguangJevAndHistory";
import { useShiguangStudioActions } from "./useShiguangStudioActions";
import { ShiguangEditorTopChrome, ShiguangLeftNavRail } from "./ShiguangEditorShell";
import { useShiguangUiTheme } from "./useShiguangTheme";

export function ShiguangStudioWorkspace() {
  const {
    accountId,
    activeWorkspace,
    rawPool,
    settings,
    isOrderBound,
    outputDirHandle,
    resolveRawFullUrl,
    addDeliverablesBatch,
    saveDeliverableCardsToDirectory,
  } = useKadaStore();

  const [navMode, setNavMode] = useState<"samples" | "projects" | "editor">("samples");
  const [stepId, setStepId] = useState<ShiguangWizardStepId>("photo");
  const [showSeamGuide, setShowSeamGuide] = useState(false);
  const [dragSeamActive, setDragSeamActive] = useState(false);
  const [showGazeGuide, setShowGazeGuide] = useState(true);
  const [gizmoState, setGizmoState] = useState<{
    readonly hoveredHandle: CopyGizmoHandleKind | null;
    readonly activeHandle: CopyGizmoHandleKind | null;
  }>({ hoveredHandle: null, activeHandle: null });
  const [modal, setModal] = useState<ActiveShiguangModal>({ kind: "none" });
  const [savedRecipes, setSavedRecipes] = useState<ShiguangShopRecipe[]>([]);

  const verticalCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const crossCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const hiddenMainInputRef = useRef<HTMLInputElement | null>(null);
  const assetsRef = useRef<ResolvedShiguangAssets>({
    wallImg: null,
    mainPhotoImg: null,
    cutoutImg: null,
    copyMaskImg: null,
    signatureImg: null,
  });

  const { projects, refreshProjects } = useSavedShiguangProjects(accountId);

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

  const { assets } = useShiguangResolvedAssets(order);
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
    order.mainPhotoUrl || rawPool[0]?.dataUrl || "",
  );
  const recommendedStyleIds = useMemo(() => {
    const jevIds = jevState.prefill?.wallRecommendations?.map((r) => r.styleId) ?? [];
    return jevIds.length > 0 ? jevIds : fallbackRecommendedIds;
  }, [fallbackRecommendedIds, jevState.prefill]);

  const gazeSummary = useMemo(
    () => computeGazeVectorSummary(order, assets),
    [order, assets],
  );
  const mountedLayers = useMemo(
    () => computeCrossPageMountedBounds(3200, 1600, order, assets),
    [order, assets],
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
    outputDirHandle,
    resolveRawFullUrl,
    addDeliverablesBatch,
    saveDeliverableCardsToDirectory,
  });

  const effectiveShowSeamGuide =
    (stepId === "signature-mount" && showSeamGuide) || dragSeamActive;
  const effectiveShowGazeGuide = stepId === "gaze-shadow" && showGazeGuide;
  const showCopyGizmo =
    order.copy.kind !== "none" &&
    stepId !== "figure" &&
    (stepId === "wall-copy" ||
      stepId === "signature-mount" ||
      Boolean(gizmoState.hoveredHandle || gizmoState.activeHandle));

  useEffect(() => {
    if (navMode !== "editor") return;
    const previewBg = stepId === "figure" ? order.cutoutPreviewBg : "wall";
    if (verticalCanvasRef.current) {
      renderShiguangSceneToCanvas(verticalCanvasRef.current, "vertical", order, assets, {
        showGazeGuide: effectiveShowGazeGuide,
        previewBg,
      });
    }
    if (crossCanvasRef.current) {
      renderShiguangSceneToCanvas(crossCanvasRef.current, "crosspage", order, assets, {
        showSeamGuide: effectiveShowSeamGuide,
        showGazeGuide: effectiveShowGazeGuide,
        previewBg,
        copyGizmo: {
          visible: showCopyGizmo,
          hoveredHandle: gizmoState.hoveredHandle,
          activeHandle: gizmoState.activeHandle,
        },
      });
    }
  }, [
    assets,
    effectiveShowGazeGuide,
    effectiveShowSeamGuide,
    gizmoState,
    navMode,
    order,
    showCopyGizmo,
    stepId,
  ]);

  useEffect(() => {
    if (navMode !== "editor") return;
    if (!hasOrderMeaningfulChanges(order)) return;
    const timer = window.setTimeout(() => {
      const thumb = crossCanvasRef.current ? crossCanvasRef.current.toDataURL("image/jpeg", 0.72) : "";
      saveShiguangProject(accountId, order, thumb)
        .then(() => refreshProjects())
        .catch(() => {});
    }, 650);
    return () => window.clearTimeout(timer);
  }, [accountId, navMode, order, refreshProjects]);

  const handleRequestMainPhoto = useCallback(() => {
    if (rawPool.length > 0) {
      setModal({ kind: "raw-picker", target: "main" });
    } else {
      hiddenMainInputRef.current?.click();
    }
  }, [rawPool.length]);

  const handlePickRawFromModal = useCallback(
    async (target: "main" | "second", raw: RawPhotoItem) => {
      if (target === "main") {
        await acts.handlePickMainFromRaw(raw);
      } else {
        const fullUrl = await resolveRawFullUrl(raw.id, raw.dataUrl);
        patchOrder({ secondRefUrl: fullUrl, secondRefName: raw.name });
      }
    },
    [acts, patchOrder, resolveRawFullUrl],
  );

  const handleUploadFromModal = useCallback(
    async (target: "main" | "second", file: File) => {
      if (target === "main") {
        await acts.handleUploadMainFile(file);
      } else {
        const url = await fileToDataUrl(file);
        patchOrder({ secondRefUrl: url, secondRefName: file.name });
      }
    },
    [acts, patchOrder],
  );

  const handleSelectSample = (style: ShiguangWallStyle) => {
    const fresh = createInitialShiguangOrder(style.id);
    resetOrderClean(fresh);
    acts.clearOrderSessionNotes();
    setStepId("photo");
    setNavMode("editor");
  };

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

      <ShiguangLeftNavRail
        navMode={navMode}
        projectsCount={projects.length}
        hasActiveOrderPhoto={Boolean(order.mainPhotoUrl)}
        onSelectNav={setNavMode}
        uiTheme={uiTheme}
        onSetUiTheme={setUiTheme}
      />

      {navMode === "samples" && (
        <ShiguangSampleGalleryView
          mode="samples"
          recommendedStyleIds={recommendedStyleIds}
          hasCustomerPhoto={Boolean(order.mainPhotoUrl || rawPool.length > 0)}
          recommendationReasons={recommendationReasons}
          projects={projects}
          activeProjectId={order.projectId}
          onSelectSample={handleSelectSample}
          onStartCustomWall={() => {
            const fresh = createInitialShiguangOrder("16");
            resetOrderClean({
              ...fresh,
              title: "自定义光影墙",
              wall: { kind: "custom", customWallUrl: "", customWallName: "待上传空墙", baseStyleId: "16", customMood: "" },
            });
            acts.clearOrderSessionNotes();
            setStepId("wall-copy");
            setNavMode("editor");
          }}
          onOpenProject={async (projectId) => {
            const loaded = await loadShiguangProject(accountId, projectId);
            if (!loaded) {
              toast.error("未找到该制作记录");
              return;
            }
            resetOrderClean(loaded, loaded.cutoutDataUrl);
            acts.clearOrderSessionNotes();
            setNavMode("editor");
          }}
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

      {navMode === "projects" && (
        <ShiguangSampleGalleryView
          mode="projects"
          recommendedStyleIds={recommendedStyleIds}
          projects={projects}
          activeProjectId={order.projectId}
          onSelectSample={handleSelectSample}
          onStartCustomWall={() => setNavMode("samples")}
          onOpenProject={async (projectId) => {
            const loaded = await loadShiguangProject(accountId, projectId);
            if (!loaded) return;
            resetOrderClean(loaded, loaded.cutoutDataUrl);
            acts.clearOrderSessionNotes();
            setNavMode("editor");
          }}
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
          onSwitchToSamples={() => setNavMode("samples")}
        />
      )}

      {navMode === "editor" && (
        <div className="flex flex-1 flex-col min-h-0 min-w-0">
          <ShiguangEditorTopChrome
            order={order}
            stepId={stepId}
            uiTheme={uiTheme}
            onToggleUiTheme={toggleUiTheme}
            projectsCount={projects.length}
            onSelectStep={setStepId}
            onBackToSamples={() => setNavMode("samples")}
            onOpenProjects={() => setNavMode("projects")}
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
                );
              }
              toast.success(`已套用配方「${recipe.name}」`);
            }}
            canUndo={canUndo}
            canRedo={canRedo}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onNewOrder={() => {
              const styleId = order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId;
              resetOrderClean(createInitialShiguangOrder(styleId));
              acts.clearOrderSessionNotes();
              setStepId("photo");
              toast.success("已开启新制作单");
            }}
            onOpenPrompts={() => setModal({ kind: "prompts" })}
          />

          <div className="flex flex-1 min-h-0 min-w-0 overflow-hidden">
            <ShiguangStepControls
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
              aiBusyLabel={acts.aiBusyLabel}
              exportBusy={acts.exportBusy}
              isOrderBound={isOrderBound}
              onPatchOrder={patchOrder}
              onOpenRawPickerModal={(target) => setModal({ kind: "raw-picker", target })}
              onPickMainFromRaw={(r) => void acts.handlePickMainFromRaw(r)}
              onUploadMainFile={(f) => void acts.handleUploadMainFile(f)}
              onOpenWallModal={() => setModal({ kind: "walls" })}
              onUploadCustomWallFile={async (file) => {
                const url = await fileToDataUrl(file);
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
              onMatchOfficialCopy={() => {
                if (order.wall.kind !== "builtin") return;
                const st = getShiguangStyleById(order.wall.styleId);
                patchOrder({ copy: { kind: "stock", copyNo: st.recommendedCopyNo } });
              }}
              onUploadSecondRefFile={async (f) => {
                const url = await fileToDataUrl(f);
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
              onRunAiOutsideFigure={() => void acts.handleRunAiOutsideFigure()}
              onRunAiStrictMatting={() => void acts.handleRunAiStrictMatting()}
              onOpenEyeModal={() => setModal({ kind: "eye" })}
              onRunAiGazeFix={() => void acts.handleRunAiGazeFix()}
              onUpdateFontSignature={(t, f, p, fc) => void acts.handleUpdateFontSignature(t, f, p, fc)}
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
              verticalCanvasRef={verticalCanvasRef}
              crossCanvasRef={crossCanvasRef}
              order={order}
              assets={assets}
              onPatchOrder={patchOrder}
              onRequestMainPhoto={handleRequestMainPhoto}
              onDropMainFile={(f) => void acts.handleUploadMainFile(f)}
              onDragSeamActive={setDragSeamActive}
              onCopyGizmoStateChange={setGizmoState}
              onOpenZoom={(target) => {
                setModal({
                  kind: "zoom",
                  title:
                    target === "vertical"
                      ? "竖版摆台（20 × 25 cm）"
                      : "相册跨页（60 × 30 cm）",
                  imageUrl: renderHighResInspectionDataUrl(target, order, assets),
                });
              }}
            />
          </div>
        </div>
      )}

      <ShiguangModals
        modal={modal}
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
          void acts.handleUpdateFontSignature(curText, fontId, presetId, true);
        }}
        onUpdateEyes={(eyesIn: NormalizedPoint | null, eyesOut: NormalizedPoint | null) =>
          patchOrder({ eyesIn, eyesOut })
        }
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
