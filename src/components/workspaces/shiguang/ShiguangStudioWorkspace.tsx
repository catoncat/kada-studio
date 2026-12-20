"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useKadaStore } from "@/store/kada-store";
import type { RawPhotoItem } from "@/types/kada";
import { fileToDataUrl } from "@/lib/idb";
import {
  createInitialShiguangOrder,
  getShiguangStyleById,
  SHIGUANG_WIZARD_STEPS,
  type NormalizedPoint,
  type ShiguangOrderState,
  type ShiguangSignatureFontId,
  type ShiguangSignaturePresetId,
  type ShiguangWallStyle,
  type ShiguangWizardStepId,
} from "@/data/shiguang-catalog";
import {
  computeCrossPageMountedBounds,
  computeGazeVectorSummary,
  renderShiguangSceneToCanvas,
  runShiguangPreflight,
} from "@/lib/shiguang-compositor";
import {
  cropPolygonLassoCutout,
  normalizeOutsideCutout,
} from "@/lib/shiguang-matting";
import {
  extractCustomCopyMask,
  extractPaperSignatureToPng,
  renderFontSignatureToPng,
} from "@/lib/shiguang-typography";
import {
  buildShiguangDeliverableInputs,
  downloadPrintDualZip,
  downloadPrintSingleJpeg,
  generateAiGazeFixedCutout,
  generateAiOutsideFigureCutout,
} from "@/lib/shiguang-order-actions";
import {
  countCompletedSteps,
  deleteShiguangProject,
  loadShiguangProject,
  saveShiguangProject,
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
import {
  ShiguangEditorBottomFooter,
  ShiguangEditorTopChrome,
  ShiguangLeftNavRail,
} from "./ShiguangEditorShell";

export function ShiguangStudioWorkspace() {
  const {
    accountId,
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
  const [order, setOrder] = useState<ShiguangOrderState>(() => createInitialShiguangOrder("01"));
  const [cutoutDiagnostic, setCutoutDiagnostic] = useState("");
  const [showSeamGuide, setShowSeamGuide] = useState(false);
  const [showGazeGuide, setShowGazeGuide] = useState(true);
  const [manualChecks, setManualChecks] = useState<readonly [boolean, boolean, boolean, boolean]>([
    false,
    false,
    false,
    false,
  ]);
  const [modal, setModal] = useState<ActiveShiguangModal>({ kind: "none" });
  const [aiBusyLabel, setAiBusyLabel] = useState<string | null>(null);
  const [exportBusy, setExportBusy] = useState(false);

  const verticalCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const crossCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const { projects, refreshProjects } = useSavedShiguangProjects(accountId);
  const sampleTargetUrl = order.mainPhotoUrl || rawPool[0]?.dataUrl || "";
  const recommendedStyleIds = useRecommendedWallIds(sampleTargetUrl);
  const { assets, copySrcUrl, sigSrcUrl } = useShiguangResolvedAssets(order);

  // Pure Canvas paint synchronization (no React state mutations inside effect)
  useEffect(() => {
    if (navMode !== "editor") return;
    if (verticalCanvasRef.current) {
      renderShiguangSceneToCanvas(verticalCanvasRef.current, "vertical", order, assets, {
        showGazeGuide,
      });
    }
    if (crossCanvasRef.current) {
      renderShiguangSceneToCanvas(crossCanvasRef.current, "crosspage", order, assets, {
        showSeamGuide,
        showGazeGuide,
      });
    }
  }, [navMode, order, assets, showSeamGuide, showGazeGuide]);

  // Debounced IndexedDB persistence
  useEffect(() => {
    if (navMode !== "editor") return;
    const timer = window.setTimeout(() => {
      const thumb = crossCanvasRef.current?.toDataURL("image/jpeg", 0.72) || "";
      void saveShiguangProject(accountId, order, thumb).then(() => refreshProjects());
    }, 650);
    return () => window.clearTimeout(timer);
  }, [accountId, navMode, order, refreshProjects]);

  const patchOrder = useCallback((patch: Partial<ShiguangOrderState>) => {
    setManualChecks([false, false, false, false]);
    setOrder((prev) => ({ ...prev, ...patch, updatedAt: Date.now() }));
  }, []);

  const mountedLayers = useMemo(
    () => computeCrossPageMountedBounds(7200, 3600, order, assets),
    [order, assets],
  );
  const gazeSummary = useMemo(() => computeGazeVectorSummary(order, assets), [order, assets]);
  const preflightItems = useMemo(
    () => runShiguangPreflight(order, assets, mountedLayers),
    [order, assets, mountedLayers],
  );

  const missingSummaryItems = useMemo(() => {
    const list: string[] = [];
    if (!order.mainPhotoUrl) list.push("请选择框内第一张原片");
    if (!order.faceDirection) list.push("请选择主角在原片中的脸朝向");
    if (order.peopleKind === "group" && !order.groupProtagonistNote.trim()) {
      list.push("请注明合影中的主角");
    }
    if (order.figureSource !== "none" && !order.cutoutDataUrl) {
      list.push("请生成或导入框外人物");
    }
    return list;
  }, [order]);

  const handleSelectSample = useCallback((style: ShiguangWallStyle) => {
    setOrder(createInitialShiguangOrder(style.id, `sg_${Date.now().toString(36)}`));
    setCutoutDiagnostic("");
    setStepId("photo");
    setNavMode("editor");
  }, []);

  const handleSelectWallInsideEditor = useCallback(
    (styleId: string) => {
      const st = getShiguangStyleById(styleId);
      patchOrder({
        title: `${st.id} ${st.label}`,
        wall: { kind: "builtin", styleId: st.id },
        mount: { inkChoice: "preset", angleDeg: st.angle, shiftPct: 0, scalePct: 100 },
      });
    },
    [patchOrder],
  );

  const handlePickMainFromRaw = useCallback(
    async (raw: RawPhotoItem) => {
      const fullUrl = await resolveRawFullUrl(raw.id, raw.dataUrl);
      patchOrder({ mainPhotoUrl: fullUrl, mainPhotoName: raw.name, mainPhotoRawId: raw.id, eyesIn: null });
    },
    [patchOrder, resolveRawFullUrl],
  );

  const handleRunAiOutsideFigure = useCallback(async () => {
    setAiBusyLabel("正在生成全身对望人物...");
    try {
      const normalized = await generateAiOutsideFigureCutout(order, gazeSummary, settings);
      setCutoutDiagnostic(normalized.reasonSummary);
      patchOrder({ cutoutDataUrl: normalized.dataUrl, cutoutSourceLabel: "AI 全身对望", eyesOut: null });
      toast.success("框外全身透明人物已生成并融入光影墙");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "AI 生成框外人物失败");
    } finally {
      setAiBusyLabel(null);
    }
  }, [gazeSummary, order, patchOrder, settings]);

  const handleRunAiGazeFix = useCallback(async () => {
    setAiBusyLabel("正在纠偏对望视线...");
    try {
      const normalized = await generateAiGazeFixedCutout(order, gazeSummary, settings);
      setCutoutDiagnostic("已完成对望视线纠偏");
      patchOrder({ cutoutDataUrl: normalized.dataUrl, cutoutSourceLabel: "AI 视线已纠偏" });
      toast.success("框外人物对望视线已更新");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "AI 视线纠偏失败");
    } finally {
      setAiBusyLabel(null);
    }
  }, [gazeSummary, order, patchOrder, settings]);

  const handleUpdateFontSignature = useCallback(
    async (
      text: string,
      fontId: ShiguangSignatureFontId,
      presetId: ShiguangSignaturePresetId,
      followCopyInk: boolean,
    ) => {
      patchOrder({ signature: { kind: "font", text, fontId, presetId, renderedDataUrl: "", followCopyInk } });
      if (!text.trim()) return;
      const png = await renderFontSignatureToPng(text, fontId, presetId);
      setOrder((prev) => {
        if (prev.signature.kind !== "font" || prev.signature.text !== text) return prev;
        return {
          ...prev,
          signature: { ...prev.signature, fontId, presetId, renderedDataUrl: png, followCopyInk },
        };
      });
    },
    [patchOrder],
  );

  const handleExportZip = useCallback(async () => {
    setExportBusy(true);
    try {
      await downloadPrintDualZip(order, assets);
      toast.success("已通过 120px/cm sRGB 印刷质检，打包导出两张高清 JPG");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "导出印刷双图失败");
    } finally {
      setExportBusy(false);
    }
  }, [assets, order]);

  const handleExportSingle = useCallback(
    async (kind: "vertical" | "crosspage") => {
      setExportBusy(true);
      try {
        const name = await downloadPrintSingleJpeg(kind, order, assets);
        toast.success(`已导出 ${name}`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "单图导出失败");
      } finally {
        setExportBusy(false);
      }
    },
    [assets, order],
  );

  const handleSaveToKadaDeliverables = useCallback(async () => {
    setExportBusy(true);
    try {
      const inputs = await buildShiguangDeliverableInputs(
        order,
        assets,
        isOrderBound ? "order" : "scratch",
      );
      const cards = addDeliverablesBatch(inputs, { focusStage: false });

      if (outputDirHandle && isOrderBound) {
        const saved = await saveDeliverableCardsToDirectory(cards);
        toast.success(`已存入成片墙并写入客单目录「${saved.folderLabel}」（${saved.saved} 张）`);
      } else {
        toast.success("已同步推入 KADA 成片墙（竖版摆台 + 横版跨页共 2 张）");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "同步成片墙失败");
    } finally {
      setExportBusy(false);
    }
  }, [addDeliverablesBatch, assets, isOrderBound, order, outputDirHandle, saveDeliverableCardsToDirectory]);

  const currentStepIdx = SHIGUANG_WIZARD_STEPS.findIndex((s) => s.id === stepId);
  const completedCount = countCompletedSteps(order);
  const canExportZip =
    !preflightItems.some((i) => i.status === "block") && manualChecks.every(Boolean);

  return (
    <div className="flex flex-1 min-h-0 min-w-0 overflow-hidden bg-[#F6F3EE] select-none">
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
          projects={projects}
          activeProjectId={order.projectId}
          onSelectSample={handleSelectSample}
          onStartCustomWall={() => {
            const fresh = createInitialShiguangOrder("16", `sg_${Date.now().toString(36)}`);
            setOrder({
              ...fresh,
              title: "自定义光影墙",
              wall: { kind: "custom", baseStyleId: "16", customWallUrl: "", customWallName: "待导入空墙", customMood: "" },
            });
            setStepId("wall-copy");
            setNavMode("editor");
          }}
          onOpenProject={async (pid) => {
            const loaded = await loadShiguangProject(accountId, pid);
            if (loaded) {
              setOrder(loaded);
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
            onOpenWalls={() => setModal({ kind: "walls" })}
            onOpenSigPresets={() => setModal({ kind: "sig-presets" })}
            onNewOrder={() => {
              const styleId = order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId;
              setOrder(createInitialShiguangOrder(styleId, `sg_${Date.now().toString(36)}`));
              setStepId("photo");
              toast.success("已新建空白订单");
            }}
            onSaveNow={async () => {
              const thumb = crossCanvasRef.current?.toDataURL("image/jpeg", 0.75) || "";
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
              cutoutDiagnostic={cutoutDiagnostic}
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
              aiBusyLabel={aiBusyLabel}
              exportBusy={exportBusy}
              isOrderBound={isOrderBound}
              onPatchOrder={patchOrder}
              onPickMainFromRaw={(raw) => void handlePickMainFromRaw(raw)}
              onUploadMainFile={async (f) => {
                const url = await fileToDataUrl(f);
                patchOrder({ mainPhotoUrl: url, mainPhotoName: f.name, mainPhotoRawId: undefined, eyesIn: null });
              }}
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
                handleSelectWallInsideEditor(baseId);
              }}
              onOpenCopyModal={() => setModal({ kind: "copies" })}
              onUploadCustomCopyFile={async (f) => {
                try {
                  const rawUrl = await fileToDataUrl(f);
                  const extracted = await extractCustomCopyMask(rawUrl);
                  patchOrder({
                    copy: {
                      kind: "custom",
                      maskDataUrl: extracted.maskDataUrl,
                      sourceName: f.name,
                      width: extracted.width,
                      height: extracted.height,
                    },
                  });
                  toast.success("已提取自备文案透明字迹");
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "文案提取失败");
                }
              }}
              onMatchOfficialCopy={() => {
                const st = getShiguangStyleById(
                  order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId,
                );
                patchOrder({ copy: { kind: "stock", copyNo: st.recommendedCopyNo } });
                toast.success(`已切换至官配文案《${st.title}》`);
              }}
              onPickSecondFromRaw={async (raw) => {
                const fullUrl = await resolveRawFullUrl(raw.id, raw.dataUrl);
                if (order.figureSource === "second") {
                  try {
                    const res = await normalizeOutsideCutout(fullUrl, { forceBackdropMatte: true });
                    setCutoutDiagnostic(res.reasonSummary);
                    patchOrder({
                      secondRefUrl: fullUrl,
                      secondRefName: raw.name,
                      cutoutDataUrl: res.dataUrl,
                      cutoutSourceLabel: raw.name,
                    });
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : "抠图失败，可改用 AI 生成");
                  }
                } else {
                  patchOrder({ secondRefUrl: fullUrl, secondRefName: raw.name });
                }
              }}
              onUploadSecondRefFile={async (f) => {
                const url = await fileToDataUrl(f);
                patchOrder({ secondRefUrl: url, secondRefName: f.name });
              }}
              onUploadDirectCutoutFile={async (f, forceMatte) => {
                try {
                  const url = await fileToDataUrl(f);
                  const res = await normalizeOutsideCutout(url, { forceBackdropMatte: forceMatte });
                  setCutoutDiagnostic(res.reasonSummary);
                  patchOrder({
                    secondRefUrl: forceMatte ? url : order.secondRefUrl,
                    secondRefName: forceMatte ? f.name : order.secondRefName,
                    cutoutDataUrl: res.dataUrl,
                    cutoutSourceLabel: f.name,
                    eyesOut: null,
                  });
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "人物处理失败");
                }
              }}
              onOpenLassoModal={(src) => {
                const url = src === "second" && order.secondRefUrl ? order.secondRefUrl : order.mainPhotoUrl;
                if (!url) {
                  toast.warning("请先上传对应照片");
                  return;
                }
                setModal({ kind: "lasso", sourceUrl: url, sourceTitle: src === "second" ? "第二张客片" : "框内主原片" });
              }}
              onRunAiOutsideFigure={() => void handleRunAiOutsideFigure()}
              onOpenEyeModal={() => setModal({ kind: "eye" })}
              onRunAiGazeFix={() => void handleRunAiGazeFix()}
              onUpdateFontSignature={(t, fid, pid, tint) => void handleUpdateFontSignature(t, fid, pid, tint)}
              onOpenSigPresetsModal={() => setModal({ kind: "sig-presets" })}
              onUploadPaperOrPngSignature={async (f) => {
                try {
                  const rawUrl = await fileToDataUrl(f);
                  const cleanPng = await extractPaperSignatureToPng(rawUrl);
                  patchOrder({
                    signature: { kind: "uploaded", imageDataUrl: cleanPng, sourceName: f.name, followCopyInk: true },
                  });
                  toast.success("已提取干净透明手写签名笔迹");
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "签名提取失败");
                }
              }}
              onResetMountToPreset={() => {
                const st = getShiguangStyleById(
                  order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId,
                );
                patchOrder({
                  mount: {
                    inkChoice: "preset",
                    angleDeg: order.wall.kind === "custom" ? 0 : st.angle,
                    shiftPct: 0,
                    scalePct: 100,
                  },
                });
              }}
              onOpenProofZoom={(target) => {
                if (target === "main" && order.mainPhotoUrl) {
                  setModal({ kind: "zoom", title: "框内原始客片核查", imageUrl: order.mainPhotoUrl });
                } else if (target === "copy" && copySrcUrl) {
                  setModal({ kind: "zoom", title: "左墙文案整版原稿核查", imageUrl: copySrcUrl, darkChecker: true });
                } else if (target === "sig" && sigSrcUrl) {
                  setModal({ kind: "zoom", title: "艺术签名透明笔迹核查", imageUrl: sigSrcUrl, darkChecker: true });
                } else if (target === "vertical" && verticalCanvasRef.current) {
                  setModal({
                    kind: "zoom",
                    title: "竖版摆台成片预览（20×25cm · 2400×3000）",
                    imageUrl: verticalCanvasRef.current.toDataURL("image/jpeg", 0.94),
                  });
                } else if (target === "crosspage" && crossCanvasRef.current) {
                  setModal({
                    kind: "zoom",
                    title: "相册跨页成片预览（60×30cm · 7200×3600）",
                    imageUrl: crossCanvasRef.current.toDataURL("image/jpeg", 0.94),
                  });
                }
              }}
              onExportZip={() => void handleExportZip()}
              onExportSingleJpg={(k) => void handleExportSingle(k)}
              onSaveToKadaDeliverables={() => void handleSaveToKadaDeliverables()}
            />

            <ShiguangDualStage
              verticalCanvasRef={verticalCanvasRef}
              crossCanvasRef={crossCanvasRef}
              order={order}
              gazeSummary={gazeSummary}
              showSeamGuide={showSeamGuide}
              onToggleSeamGuide={setShowSeamGuide}
              showGazeGuide={showGazeGuide}
              onToggleGazeGuide={setShowGazeGuide}
              aiBusyLabel={aiBusyLabel}
              onOpenEyeModal={() => setModal({ kind: "eye" })}
              onRunAiGazeFix={() => void handleRunAiGazeFix()}
              onOpenZoom={(target) => {
                const c = target === "vertical" ? verticalCanvasRef.current : crossCanvasRef.current;
                if (!c) return;
                setModal({
                  kind: "zoom",
                  title:
                    target === "vertical"
                      ? "竖版 · 摆台 / 朋友圈（20×25cm · 2400×3000）"
                      : "横版 · 相册跨页（60×30cm · 7200×3600）",
                  imageUrl: c.toDataURL("image/jpeg", 0.95),
                });
              }}
              missingSummaryItems={missingSummaryItems}
            />
          </div>

          <ShiguangEditorBottomFooter
            currentStepIdx={currentStepIdx}
            exportBusy={exportBusy}
            canExportZip={canExportZip}
            onPrevStep={() => {
              if (currentStepIdx > 0) setStepId(SHIGUANG_WIZARD_STEPS[currentStepIdx - 1].id);
            }}
            onNextStep={() => {
              if (currentStepIdx < SHIGUANG_WIZARD_STEPS.length - 1) {
                setStepId(SHIGUANG_WIZARD_STEPS[currentStepIdx + 1].id);
              }
            }}
            onExportZip={() => void handleExportZip()}
          />
        </div>
      )}

      <ShiguangModals
        modal={modal}
        order={order}
        assets={assets}
        gazeSummary={gazeSummary}
        onClose={() => setModal({ kind: "none" })}
        onSelectWallStyle={handleSelectWallInsideEditor}
        onSelectCopyNo={(copyNo) => patchOrder({ copy: { kind: "stock", copyNo } })}
        onSelectSignatureStyle={(fontId, presetId) => {
          const curText =
            order.signature.kind === "font" && order.signature.text.trim() ? order.signature.text : "";
          void handleUpdateFontSignature(curText, fontId, presetId, true);
        }}
        onUpdateEyes={(eyesIn: NormalizedPoint | null, eyesOut: NormalizedPoint | null) =>
          patchOrder({ eyesIn, eyesOut })
        }
        onApplyLassoPoints={async (sourceUrl, points) => {
          const res = await cropPolygonLassoCutout(sourceUrl, points);
          setCutoutDiagnostic(res.reasonSummary);
          patchOrder({ cutoutDataUrl: res.dataUrl, cutoutSourceLabel: "手动轮廓取人", eyesOut: null });
          toast.success("已提取选区内人物");
        }}
      />
    </div>
  );
}
