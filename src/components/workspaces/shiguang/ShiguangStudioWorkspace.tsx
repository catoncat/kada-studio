"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useKadaStore } from "@/store/kada-store";
import { fileToDataUrl } from "@/lib/idb";
import {
  createDefaultLeftMount,
  createInitialShiguangOrder,
  getShiguangStyleById,
  SHIGUANG_WIZARD_STEPS,
  type NormalizedPoint,
  type ShiguangShopRecipe,
  type ShiguangStageViewMode,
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
import { cropPolygonLassoCutout, normalizeOutsideCutout } from "@/lib/shiguang-matting";
import {
  applyShopRecipeToOrder,
  buildShopRecipeFromOrder,
  hasOrderMeaningfulChanges,
  renderHighResInspectionDataUrl,
} from "@/lib/shiguang-order-actions";
import {
  countCompletedSteps,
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
import {
  ShiguangEditorBottomFooter,
  ShiguangEditorTopChrome,
  ShiguangLeftNavRail,
} from "./ShiguangEditorShell";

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
  const [stageViewMode, setStageViewMode] = useState<ShiguangStageViewMode>("dual");
  const [showSeamGuide, setShowSeamGuide] = useState(false);
  const [showGazeGuide, setShowGazeGuide] = useState(true);
  const [manualChecks, setManualChecks] = useState<readonly [boolean, boolean, boolean, boolean]>([
    false,
    false,
    false,
    false,
  ]);
  const [modal, setModal] = useState<ActiveShiguangModal>({ kind: "none" });
  const [savedRecipes, setSavedRecipes] = useState<ShiguangShopRecipe[]>([]);

  const verticalCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const crossCanvasRef = useRef<HTMLCanvasElement | null>(null);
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
    riskAckChecked,
    setRiskAckChecked,
  } = useShiguangJevAndHistory({
    isActiveWorkspace: activeWorkspace === "shiguang",
    navMode,
    stepId,
    assetsRef,
    crossCanvasRef,
  });

  const { assets, copySrcUrl, sigSrcUrl } = useShiguangResolvedAssets(order);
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

  const mountedLayers = useMemo(
    () => computeCrossPageMountedBounds(7200, 3600, order, assets),
    [order, assets],
  );
  const gazeSummary = useMemo(() => computeGazeVectorSummary(order, assets), [order, assets]);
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

  const sampleTargetUrl = order.mainPhotoUrl || rawPool[0]?.dataUrl || "";
  const fallbackRecommendedIds = useRecommendedWallIds(sampleTargetUrl);
  const recommendedStyleIds = useMemo(() => {
    const jevIds = jevState.prefill?.wallRecommendations?.map((r) => r.styleId) ?? [];
    return jevIds.length > 0 ? jevIds : fallbackRecommendedIds;
  }, [fallbackRecommendedIds, jevState.prefill]);

  const activePreviewBg = stepId === "figure" ? order.cutoutPreviewBg : "wall";

  useEffect(() => {
    if (navMode !== "editor") return;
    if (verticalCanvasRef.current) {
      renderShiguangSceneToCanvas(verticalCanvasRef.current, "vertical", order, assets, {
        showGazeGuide,
        previewBg: activePreviewBg,
      });
    }
    if (crossCanvasRef.current) {
      renderShiguangSceneToCanvas(crossCanvasRef.current, "crosspage", order, assets, {
        showSeamGuide,
        showGazeGuide,
        previewBg: activePreviewBg,
      });
    }
  }, [activePreviewBg, assets, navMode, order, showGazeGuide, showSeamGuide]);

  useEffect(() => {
    if (navMode !== "editor" || !hasOrderMeaningfulChanges(order)) return;
    const timer = window.setTimeout(() => {
      const thumb = crossCanvasRef.current?.toDataURL("image/jpeg", 0.78) || "";
      void saveShiguangProject(accountId, order, thumb).then(() => refreshProjects());
    }, 650);
    return () => window.clearTimeout(timer);
  }, [accountId, navMode, order, refreshProjects]);

  const missingSummaryItems = useMemo(() => {
    const list: string[] = [];
    if (!order.mainPhotoUrl) list.push("请选择框内第一张原片");
    if (!order.faceDirection) list.push("请确认框内朝向");
    if (order.peopleKind === "group" && !order.groupProtagonistNote.trim()) {
      list.push("请注明合影中的主角");
    }
    if (order.figureSource !== "none" && !order.cutoutDataUrl) {
      list.push("请生成或导入框外人物");
    }
    return list;
  }, [order]);

  const currentStepIdx = SHIGUANG_WIZARD_STEPS.findIndex((s) => s.id === stepId);
  const completedCount = countCompletedSteps(order);
  const hasBlocks = preflightItems.some((i) => i.status === "block");
  const hasWarnings =
    preflightItems.some((i) => i.status === "warn") ||
    Boolean(jevState.cutoutQc?.available && jevState.cutoutQc.passed === false) ||
    Boolean(jevState.gazeQc?.available && jevState.gazeQc.passed === false);
  const canExportZip = !acts.exportBusy && !hasBlocks && (!hasWarnings || riskAckChecked);

  return (
    <div style={{ colorScheme: "light" }} className="flex flex-1 min-h-0 min-w-0 overflow-hidden bg-[#F6F3EE] select-none">
      <ShiguangLeftNavRail
        navMode={navMode}
        projectsCount={projects.length}
        hasActiveOrderPhoto={Boolean(order.mainPhotoUrl)}
        onSelectNav={setNavMode}
      />

      {navMode !== "editor" ? (
        <ShiguangSampleGalleryView
          mode={navMode}
          recommendedStyleIds={recommendedStyleIds}
          hasCustomerPhoto={Boolean(sampleTargetUrl)}
          recommendationReasons={recommendationReasons}
          projects={projects}
          activeProjectId={order.projectId}
          onSelectSample={(style: ShiguangWallStyle) => {
            resetOrderClean(createInitialShiguangOrder(style.id, `sg_${Date.now().toString(36)}`), "");
            acts.clearOrderSessionNotes();
            setStepId("photo");
            setNavMode("editor");
          }}
          onStartCustomWall={() => {
            const fresh = createInitialShiguangOrder("16", `sg_${Date.now().toString(36)}`);
            resetOrderClean(
              {
                ...fresh,
                title: "自定义光影墙",
                wall: { kind: "custom", baseStyleId: "16", customWallUrl: "", customWallName: "待导入空墙", customMood: "" },
              },
              "",
            );
            acts.clearOrderSessionNotes();
            setStepId("wall-copy");
            setNavMode("editor");
          }}
          onOpenProject={async (pid) => {
            const loaded = await loadShiguangProject(accountId, pid);
            if (loaded) {
              resetOrderClean(loaded, loaded.cutoutDataUrl);
              setNavMode("editor");
            }
          }}
          onDuplicateProject={async (pid) => {
            const loaded = await loadShiguangProject(accountId, pid);
            if (!loaded) return;
            await saveShiguangProject(
              accountId,
              {
                ...loaded,
                projectId: `sg_${Date.now().toString(36)}`,
                title: `${loaded.title} 副本`,
                createdAt: Date.now(),
                updatedAt: Date.now(),
              },
              "",
            );
            await refreshProjects();
            toast.success("已复制制作单副本");
          }}
          onDeleteProject={async (pid) => {
            await deleteShiguangProject(accountId, pid);
            await refreshProjects();
            toast.success("已删除制作单");
          }}
          onSwitchToSamples={() => setNavMode("samples")}
        />
      ) : (
        <div className="flex flex-1 min-w-0 flex-col overflow-hidden">
          <ShiguangEditorTopChrome
            order={order}
            stepId={stepId}
            completedCount={completedCount}
            missingSummaryItems={missingSummaryItems}
            onSelectStep={setStepId}
            onBackToSamples={() => setNavMode("samples")}
            onOpenProjects={() => setNavMode("projects")}
            onPatchOrder={patchOrder}
            savedRecipes={savedRecipes}
            onSaveCurrentRecipe={async () => {
              const rcp = buildShopRecipeFromOrder(order, `${order.title} 常用配方`);
              await saveShiguangShopRecipe(accountId, rcp);
              setSavedRecipes(await listShiguangShopRecipes(accountId));
              toast.success(`已保存门店配方「${rcp.name}」`);
            }}
            onApplyRecipe={(rcp) => {
              patchOrder(applyShopRecipeToOrder(order, rcp, false));
              toast.success(`已套用配方「${rcp.name}」`);
            }}
            canUndo={canUndo}
            canRedo={canRedo}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onOpenWalls={() => setModal({ kind: "walls" })}
            onOpenSigPresets={() => setModal({ kind: "sig-presets" })}
            onNewOrder={() => {
              const styleId = order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId;
              resetOrderClean(createInitialShiguangOrder(styleId, `sg_${Date.now().toString(36)}`), "");
              acts.clearOrderSessionNotes();
              setStepId("photo");
              toast.success("已新建空白订单");
            }}
            onSaveNow={async () => {
              const thumb = crossCanvasRef.current?.toDataURL("image/jpeg", 0.78) || "";
              await saveShiguangProject(accountId, order, thumb);
              await refreshProjects();
              toast.success("已保存至「我的制作」");
            }}
            onOpenPrompts={() => setModal({ kind: "prompts" })}
          />

          <div className="flex flex-1 min-h-0 min-w-0 flex-col md:flex-row overflow-hidden">
            <ShiguangStepControls
              stepId={stepId}
              order={order}
              rawPool={rawPool}
              cutoutDiagnostic={acts.cutoutDiagnostic}
              gazeSummary={gazeSummary}
              preflightItems={preflightItems}
              manualChecks={manualChecks}
              onToggleManualCheck={(idx, checked) => {
                setManualChecks((prev) => {
                  const next: [boolean, boolean, boolean, boolean] = [...prev];
                  next[idx] = checked;
                  return next;
                });
              }}
              onCheckAllManual={() => setManualChecks([true, true, true, true])}
              aiBusyLabel={acts.aiBusyLabel}
              exportBusy={acts.exportBusy}
              isOrderBound={isOrderBound}
              jevState={jevState}
              rawCutoutExists={rawCutoutExists}
              onChangeEdgeRefine={(next) => void handleChangeEdgeRefine(next)}
              showSeamGuide={showSeamGuide}
              onToggleSeamGuide={setShowSeamGuide}
              riskAckChecked={riskAckChecked}
              onToggleRiskAck={setRiskAckChecked}
              lastExportReceipt={acts.lastExportReceipt}
              onNextCustomerWithRecipe={acts.handleNextCustomerWithRecipe}
              onPatchOrder={patchOrder}
              onPickMainFromRaw={(raw) => void acts.handlePickMainFromRaw(raw)}
              onUploadMainFile={(f) => void acts.handleUploadMainFile(f)}
              onOpenWallModal={() => setModal({ kind: "walls" })}
              onUploadCustomWallFile={async (f) => {
                const url = await fileToDataUrl(f);
                const baseId = order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId;
                patchOrder({
                  wall: { kind: "custom", baseStyleId: baseId, customWallUrl: url, customWallName: f.name, customMood: "" },
                  mount: { ...order.mount, angleDeg: 0 },
                });
              }}
              onRevertBuiltinWall={() => {
                const baseId = order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId;
                acts.handleSelectWallInsideEditor(baseId);
              }}
              onOpenCopyModal={() => setModal({ kind: "copies" })}
              onUploadCustomCopyFile={(f) => void acts.handleUploadCustomCopyFile(f)}
              onMatchOfficialCopy={() => {
                const st = getShiguangStyleById(
                  order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId,
                );
                patchOrder({ copy: { kind: "stock", copyNo: st.recommendedCopyNo } });
                toast.success(`已切换至官配文案《${st.title}》`);
              }}
              onPickSecondFromRaw={(raw) => void acts.handlePickSecondFromRaw(raw)}
              onUploadSecondRefFile={async (f) => {
                const url = await fileToDataUrl(f);
                patchOrder({ secondRefUrl: url, secondRefName: f.name });
              }}
              onUploadDirectCutoutFile={(f, forceMatte) => void acts.handleUploadDirectCutoutFile(f, forceMatte)}
              onOpenLassoModal={(src) => {
                const url = src === "second" && order.secondRefUrl ? order.secondRefUrl : order.mainPhotoUrl;
                if (!url) {
                  toast.warning("请先上传对应照片");
                  return;
                }
                setModal({ kind: "lasso", sourceUrl: url, sourceTitle: src === "second" ? "第二张客片" : "框内主原片" });
              }}
              onRunAiOutsideFigure={() => void acts.handleRunAiOutsideFigure()}
              onRunAiStrictMatting={() => void acts.handleRunAiStrictMatting()}
              onOpenEyeModal={() => setModal({ kind: "eye" })}
              onRunAiGazeFix={() => void acts.handleRunAiGazeFix()}
              onUpdateFontSignature={(t, fid, pid, tint) => void acts.handleUpdateFontSignature(t, fid, pid, tint)}
              onOpenSigPresetsModal={() => setModal({ kind: "sig-presets" })}
              onUploadPaperOrPngSignature={(f) => void acts.handleUploadPaperOrPngSignature(f)}
              onResetMountToPreset={() => {
                const st = getShiguangStyleById(
                  order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId,
                );
                patchOrder({ mount: createDefaultLeftMount(order.wall.kind === "custom" ? 0 : st.angle) });
              }}
              onOpenProofZoom={(target) => {
                if (target === "main" && order.mainPhotoUrl) {
                  setModal({ kind: "zoom", title: "框内原始客片原寸核查", imageUrl: order.mainPhotoUrl });
                } else if (target === "copy" && copySrcUrl) {
                  setModal({ kind: "zoom", title: "左墙文案超清原稿核查", imageUrl: copySrcUrl, darkChecker: true });
                } else if (target === "sig" && sigSrcUrl) {
                  setModal({ kind: "zoom", title: "艺术签名透明笔迹核查", imageUrl: sigSrcUrl, darkChecker: true });
                } else if (target === "vertical" || target === "crosspage") {
                  setModal({
                    kind: "zoom",
                    title:
                      target === "vertical"
                        ? "竖版摆台超清核查（20×25cm · 2400×3000）"
                        : "相册跨页超清核查（60×30cm · 7200×3600 100%原寸）",
                    imageUrl: renderHighResInspectionDataUrl(target, order, assets),
                  });
                }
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
              gazeSummary={gazeSummary}
              viewMode={stageViewMode}
              onChangeViewMode={setStageViewMode}
              onPatchOrder={patchOrder}
              canUndo={canUndo}
              canRedo={canRedo}
              onUndo={handleUndo}
              onRedo={handleRedo}
              showSeamGuide={showSeamGuide}
              onToggleSeamGuide={setShowSeamGuide}
              showGazeGuide={showGazeGuide}
              onToggleGazeGuide={setShowGazeGuide}
              aiBusyLabel={acts.aiBusyLabel}
              onOpenEyeModal={() => setModal({ kind: "eye" })}
              onRunAiGazeFix={() => void acts.handleRunAiGazeFix()}
              onOpenZoom={(target) => {
                setModal({
                  kind: "zoom",
                  title:
                    target === "vertical"
                      ? "竖版 · 摆台 / 朋友圈超清核查（20×25cm · 2400×3000）"
                      : "横版 · 相册跨页超清核查（60×30cm · 7200×3600 100%原寸）",
                  imageUrl: renderHighResInspectionDataUrl(target, order, assets),
                });
              }}
              missingSummaryItems={missingSummaryItems}
            />
          </div>

          <ShiguangEditorBottomFooter
            currentStepIdx={currentStepIdx}
            exportBusy={acts.exportBusy}
            canExportZip={canExportZip}
            onNextCustomerWithRecipe={acts.handleNextCustomerWithRecipe}
            onPrevStep={() => {
              if (currentStepIdx > 0) setStepId(SHIGUANG_WIZARD_STEPS[currentStepIdx - 1].id);
            }}
            onNextStep={() => {
              if (currentStepIdx < SHIGUANG_WIZARD_STEPS.length - 1) {
                setStepId(SHIGUANG_WIZARD_STEPS[currentStepIdx + 1].id);
              }
            }}
            onExportZip={() => void acts.handleExportZip()}
          />
        </div>
      )}

      <ShiguangModals
        modal={modal}
        order={order}
        assets={assets}
        gazeSummary={gazeSummary}
        onClose={() => setModal({ kind: "none" })}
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
          setFreshCutout(res.dataUrl, "手动轮廓取人");
          toast.success("已提取选区内人物");
        }}
        onApplyMaskedCutout={async (cutoutUrl, label) => {
          const res = await normalizeOutsideCutout(cutoutUrl);
          acts.setCutoutDiagnostic(res.reasonSummary);
          setFreshCutout(res.dataUrl, label);
          toast.success("已应用画笔精修抠图");
        }}
      />
    </div>
  );
}
