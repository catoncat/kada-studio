"use client";

import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import type { CreateDeliverableInput } from "@/store/kada-store";
import type { DeliverableCard, KadaSettings, RawPhotoItem, TaskScope } from "@/types/kada";
import { fileToDataUrl } from "@/lib/idb";
import { primeThumbnailFromImage, registerManagedBlob } from "@/lib/image-memory";
import { prepareShiguangUploadedPhoto } from "@/lib/shiguang-photo-file";

const PHOTO_UPLOAD_ERROR_TOAST_ID = "sg-photo-upload-error";

function fileToShiguangUrl(file: File): Promise<string> {
  const objectUrl = registerManagedBlob(file);
  if (objectUrl) return Promise.resolve(objectUrl);
  return fileToDataUrl(file);
}
import {
  createDefaultLeftMount,
  DEFAULT_SHIGUANG_FRAME_CROP,
  getShiguangNewbornEdition,
  getShiguangStyleById,
  isShiguangFrameTouchPose,
  SHIGUANG_DEFAULT_GAP_PCT,
  SHIGUANG_FRAME_TOUCH_GAP_PCT,
  type ShiguangOrderState,
  type ShiguangSignatureFontId,
  type ShiguangSignaturePresetId,
  type ShiguangWizardStepId,
} from "@/data/shiguang-catalog";
import type { ResolvedShiguangAssets } from "@/lib/shiguang-compositor";
import { normalizeOutsideCutout } from "@/lib/shiguang-matting";
import type { GazeVectorSummary } from "@/lib/shiguang-prompts";
import {
  extractCustomCopyMask,
  extractPaperSignatureToPng,
  renderFontSignatureToPng,
} from "@/lib/shiguang-typography";
import {
  applyShopRecipeToOrder,
  buildShiguangDeliverableInputs,
  buildShopRecipeFromOrder,
  downloadPrintDualZip,
  downloadPrintSingleJpeg,
  generateAiGazeFixedCutout,
  generateAiOutsideFigureCutout,
  generateAiStrictMattingCutout,
  generateAiTextEditCutout,
  renderShiguangCompositeReference,
  ShiguangFigureResultUnknown,
  textEditNeedsSceneReference,
} from "@/lib/shiguang-order-actions";

export function useShiguangStudioActions({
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
  boundOrderNo = "",
  outputDirHandle,
  resolveRawFullUrl,
  addDeliverablesBatch,
  saveDeliverableCardsToDirectory,
}: {
  readonly order: ShiguangOrderState;
  readonly setOrder: React.Dispatch<React.SetStateAction<ShiguangOrderState>>;
  readonly patchOrder: (patch: Partial<ShiguangOrderState>) => void;
  readonly resetOrderClean: (nextOrder: ShiguangOrderState, nextRawCutout?: string) => void;
  readonly setFreshCutout: (
    cutoutUrl: string,
    label: string,
    extraPatch?: Partial<ShiguangOrderState>,
  ) => void;
  readonly setStepId: (step: ShiguangWizardStepId) => void;
  readonly assets: ResolvedShiguangAssets;
  readonly gazeSummary: GazeVectorSummary | null;
  readonly settings: KadaSettings;
  readonly isOrderBound: boolean;
  readonly boundOrderNo?: string;
  readonly outputDirHandle: FileSystemDirectoryHandle | null;
  readonly resolveRawFullUrl: (rawId: string, fallbackUrl: string) => Promise<string>;
  readonly addDeliverablesBatch: (
    inputs: (CreateDeliverableInput | DeliverableCard)[],
    options?: { focusStage?: boolean },
  ) => DeliverableCard[];
  readonly saveDeliverableCardsToDirectory: (
    cards: DeliverableCard[],
  ) => Promise<{ saved: number; total: number; folderLabel: string }>;
}) {
  const [cutoutDiagnostic, setCutoutDiagnostic] = useState("");
  const [aiBusyLabel, setAiBusyLabel] = useState<string | null>(null);
  const figureRunning = useRef(false);
  const [unconfirmedFigures, setUnconfirmedFigures] = useState<Record<string, string | undefined>>({});
  const unconfirmedFigure = unconfirmedFigures[order.projectId];
  const [exportBusy, setExportBusy] = useState(false);
  const [lastExportReceipt, setLastExportReceipt] = useState<string | null>(null);
  const [photoUploadError, setPhotoUploadError] = useState<{
    readonly primary?: string;
    readonly secondary?: string;
  }>({});
  const uploadSeqRef = useRef({ primary: 0, secondary: 0 });

  const clearOrderSessionNotes = useCallback(() => {
    setCutoutDiagnostic("");
    setLastExportReceipt(null);
    setPhotoUploadError({});
    toast.dismiss(PHOTO_UPLOAD_ERROR_TOAST_ID);
  }, []);

  const handleSelectWallInsideEditor = useCallback(
    (styleId: string) => {
      const st = getShiguangStyleById(styleId);
      const editionPreset = getShiguangNewbornEdition(order.edition);
      patchOrder({
        title: editionPreset ? `${editionPreset.badge} · ${st.id} ${st.label}` : `${st.id} ${st.label}`,
        wall: { kind: "builtin", styleId: st.id },
        wallTone: undefined,
        mount: {
          ...createDefaultLeftMount(st),
          inkChoice: order.mount.inkChoice,
          copyPlacement: order.mount.copyPlacement ?? "left-wall",
        },
      });
    },
    [order.edition, order.mount.copyPlacement, order.mount.inkChoice, patchOrder],
  );

  const handlePickMainFromRaw = useCallback(
    async (raw: RawPhotoItem) => {
      uploadSeqRef.current.primary += 1;
      const fullUrl = await resolveRawFullUrl(raw.id, raw.dataUrl);
      setPhotoUploadError((prev) => (prev.primary ? { ...prev, primary: undefined } : prev));
      toast.dismiss(PHOTO_UPLOAD_ERROR_TOAST_ID);
      patchOrder({
        mainPhotoUrl: fullUrl,
        mainPhotoName: raw.name,
        mainPhotoRawId: raw.id,
        frameCrop: { ...DEFAULT_SHIGUANG_FRAME_CROP },
        eyesIn: null,
      });
    },
    [patchOrder, resolveRawFullUrl],
  );

  const handleUploadMainFile = useCallback(
    async (file: File) => {
      const seq = (uploadSeqRef.current.primary += 1);
      try {
        const prepared = await prepareShiguangUploadedPhoto(file);
        if (uploadSeqRef.current.primary !== seq) return;
        primeThumbnailFromImage(prepared.url, prepared.img, 180);
        setPhotoUploadError((prev) => (prev.primary ? { ...prev, primary: undefined } : prev));
        toast.dismiss(PHOTO_UPLOAD_ERROR_TOAST_ID);
        patchOrder({
          mainPhotoUrl: prepared.url,
          mainPhotoName: file.name,
          mainPhotoRawId: undefined,
          frameCrop: { ...DEFAULT_SHIGUANG_FRAME_CROP },
          eyesIn: null,
        });
      } catch (err) {
        if (uploadSeqRef.current.primary !== seq) return;
        const message =
          err instanceof Error
            ? err.message
            : `无法解码「${file.name}」，请更换标准 JPG / PNG / WebP 照片。`;
        setPhotoUploadError((prev) => ({ ...prev, primary: message }));
        toast.error(message, { id: PHOTO_UPLOAD_ERROR_TOAST_ID, duration: 4000 });
      }
    },
    [patchOrder],
  );

  const handlePickSecondaryFromRaw = useCallback(
    async (raw: RawPhotoItem) => {
      uploadSeqRef.current.secondary += 1;
      const fullUrl = await resolveRawFullUrl(raw.id, raw.dataUrl);
      setPhotoUploadError((prev) => (prev.secondary ? { ...prev, secondary: undefined } : prev));
      toast.dismiss(PHOTO_UPLOAD_ERROR_TOAST_ID);
      patchOrder({
        secondaryPhotoUrl: fullUrl,
        secondaryPhotoName: raw.name,
        secondaryPhotoRawId: raw.id,
        secondaryFrameCrop: { ...DEFAULT_SHIGUANG_FRAME_CROP },
      });
    },
    [patchOrder, resolveRawFullUrl],
  );

  const handleUploadSecondaryFile = useCallback(
    async (file: File) => {
      const seq = (uploadSeqRef.current.secondary += 1);
      try {
        const prepared = await prepareShiguangUploadedPhoto(file);
        if (uploadSeqRef.current.secondary !== seq) return;
        primeThumbnailFromImage(prepared.url, prepared.img, 180);
        setPhotoUploadError((prev) => (prev.secondary ? { ...prev, secondary: undefined } : prev));
        toast.dismiss(PHOTO_UPLOAD_ERROR_TOAST_ID);
        patchOrder({
          secondaryPhotoUrl: prepared.url,
          secondaryPhotoName: file.name,
          secondaryPhotoRawId: undefined,
          secondaryFrameCrop: { ...DEFAULT_SHIGUANG_FRAME_CROP },
        });
      } catch (err) {
        if (uploadSeqRef.current.secondary !== seq) return;
        const message =
          err instanceof Error
            ? err.message
            : `无法解码「${file.name}」，请更换标准 JPG / PNG / WebP 照片。`;
        setPhotoUploadError((prev) => ({ ...prev, secondary: message }));
        toast.error(message, { id: PHOTO_UPLOAD_ERROR_TOAST_ID, duration: 4000 });
      }
    },
    [patchOrder],
  );

  const handleUploadCustomCopyFile = useCallback(
    async (file: File) => {
      try {
        const rawUrl = await fileToShiguangUrl(file);
        const extracted = await extractCustomCopyMask(rawUrl);
        patchOrder({
          copy: {
            kind: "custom",
            maskDataUrl: extracted.maskDataUrl,
            sourceName: file.name,
            width: extracted.width,
            height: extracted.height,
          },
        });
        toast.success("已提取自备文案高清透明字迹");
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "文案提取失败");
      }
    },
    [patchOrder],
  );

  const handlePickSecondFromRaw = useCallback(
    async (raw: RawPhotoItem) => {
      const fullUrl = await resolveRawFullUrl(raw.id, raw.dataUrl);
      if (order.figureSource === "second") {
        try {
          const res = await normalizeOutsideCutout(fullUrl, { forceBackdropMatte: true });
          setCutoutDiagnostic(res.reasonSummary);
          setFreshCutout(res.dataUrl, raw.name, { secondRefUrl: fullUrl, secondRefName: raw.name });
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "抠图失败，可改用 AI 锁姿精抠");
        }
      } else {
        patchOrder({ secondRefUrl: fullUrl, secondRefName: raw.name });
      }
    },
    [order.figureSource, patchOrder, resolveRawFullUrl, setFreshCutout],
  );

  const handleUploadDirectCutoutFile = useCallback(
    async (file: File, forceMatte: boolean) => {
      try {
        const url = await fileToShiguangUrl(file);
        const res = await normalizeOutsideCutout(url, { forceBackdropMatte: forceMatte });
        setCutoutDiagnostic(res.reasonSummary);
        setFreshCutout(
          res.dataUrl,
          file.name,
          forceMatte ? { secondRefUrl: url, secondRefName: file.name } : undefined,
        );
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "人物处理失败");
      }
    },
    [setFreshCutout],
  );

  const markFigureUnconfirmed = useCallback((projectId: string, requestId: string | undefined) => {
    setUnconfirmedFigures((prev) => ({ ...prev, [projectId]: requestId ?? "" }));
  }, []);

  const handleRunAiFigure = useCallback(async (kind: "outside" | "matting", confirmed = false) => {
    if (figureRunning.current || aiBusyLabel || (unconfirmedFigure !== undefined && !confirmed)) return;
    figureRunning.current = true;
    setAiBusyLabel(kind === "matting" ? "正在 AI 锁姿高保真精抠..." : "正在生成全身对望人物...");
    if (confirmed) setUnconfirmedFigures((prev) => ({ ...prev, [order.projectId]: undefined }));
    const showStatus = (status: string | undefined) => {
      if (status) setAiBusyLabel(status);
    };
    try {
      if (kind === "matting") {
        const normalized = await generateAiStrictMattingCutout(order, settings, showStatus);
        setCutoutDiagnostic(normalized.reasonSummary);
        setFreshCutout(normalized.dataUrl, "AI 锁姿精抠");
        toast.success("已完成高保真去背精抠（保留原片站姿与纱裙细节）");
        return;
      }
      const normalized = await generateAiOutsideFigureCutout(order, gazeSummary, settings, showStatus);
      setCutoutDiagnostic(normalized.reasonSummary);
      const frameTouch = isShiguangFrameTouchPose(order.poseInstruction);
      const editionDefaultGap =
        getShiguangNewbornEdition(order.edition)?.defaultGapPct ?? SHIGUANG_DEFAULT_GAP_PCT;
      const nextPlacement =
        frameTouch && order.placement.gapPct > 0
          ? { ...order.placement, gapPct: SHIGUANG_FRAME_TOUCH_GAP_PCT }
          : !frameTouch && order.placement.gapPct === SHIGUANG_FRAME_TOUCH_GAP_PCT
            ? { ...order.placement, gapPct: editionDefaultGap }
            : undefined;
      setFreshCutout(
        normalized.dataUrl,
        "AI 全身对望",
        nextPlacement ? { placement: nextPlacement } : undefined,
      );
      toast.success("框外全身透明人物已生成并融入光影墙");
    } catch (err) {
      if (err instanceof ShiguangFigureResultUnknown) {
        markFigureUnconfirmed(order.projectId, err.requestId);
        toast.error("这次等待时间过长，暂未收到全身照结果。稍等片刻没有结果再重新生成");
      } else {
        toast.error(err instanceof Error ? err.message : "AI 全身照生成失败，请稍后再试");
      }
    } finally {
      figureRunning.current = false;
      setAiBusyLabel(null);
    }
  }, [aiBusyLabel, gazeSummary, markFigureUnconfirmed, order, setFreshCutout, settings, unconfirmedFigure]);

  const handleRunAiGazeFix = useCallback(async () => {
    setAiBusyLabel("正在纠偏对望视线...");
    try {
      const normalized = await generateAiGazeFixedCutout(order, gazeSummary, settings);
      setCutoutDiagnostic("已完成对望视线纠偏");
      setFreshCutout(normalized.dataUrl, "AI 视线已纠偏");
      toast.success("框外人物对望视线已更新");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "AI 视线纠偏失败");
    } finally {
      setAiBusyLabel(null);
    }
  }, [gazeSummary, order, setFreshCutout, settings]);

  const handleRunAiTextEdit = useCallback(async (instruction: string): Promise<boolean> => {
    const text = instruction.trim();
    if (!text) {
      toast.error("请先填写要修改的内容");
      return false;
    }
    if (!order.cutoutDataUrl) {
      toast.error("请先生成或导入框外人物");
      return false;
    }
    if (figureRunning.current || aiBusyLabel || unconfirmedFigure !== undefined) return false;
    figureRunning.current = true;
    setAiBusyLabel("正在按文字微调框外人物...");
    const showStatus = (status: string | undefined) => {
      if (status) setAiBusyLabel(status);
    };
    try {
      const sceneDataUrl = textEditNeedsSceneReference(text)
        ? await renderShiguangCompositeReference(order, assets)
        : "";
      const normalized = await generateAiTextEditCutout(order, text, sceneDataUrl, settings, showStatus);
      setCutoutDiagnostic("已按文字微调框外人物");
      setFreshCutout(
        normalized.dataUrl,
        "AI 文字微调",
        order.placement.mirror ? { placement: { ...order.placement, mirror: false } } : undefined,
      );
      toast.success("框外人物已按文字微调");
      return true;
    } catch (err) {
      if (err instanceof ShiguangFigureResultUnknown) {
        markFigureUnconfirmed(order.projectId, err.requestId);
        toast.error("这次等待时间过长，暂未收到微调结果。稍等片刻没有结果再重试");
      } else {
        toast.error(err instanceof Error ? err.message : "AI 文字微调失败");
      }
      return false;
    } finally {
      figureRunning.current = false;
      setAiBusyLabel(null);
    }
  }, [aiBusyLabel, assets, markFigureUnconfirmed, order, setFreshCutout, settings, unconfirmedFigure]);

  const handleUpdateFontSignature = useCallback(
    async (
      text: string,
      fontId: ShiguangSignatureFontId,
      presetId: ShiguangSignaturePresetId,
      followCopyInk: boolean,
      inkHex?: string,
    ) => {
      patchOrder({
        signature: {
          kind: "font",
          text,
          fontId,
          presetId,
          renderedDataUrl: "",
          followCopyInk,
          ...(inkHex ? { inkHex } : {}),
        },
      });
      if (!text.trim()) return;
      const png = await renderFontSignatureToPng(text, fontId, presetId);
      setOrder((prev) => {
        if (prev.signature.kind !== "font" || prev.signature.text !== text) return prev;
        return {
          ...prev,
          signature: {
            ...prev.signature,
            fontId,
            presetId,
            renderedDataUrl: png,
            followCopyInk,
            ...(inkHex ? { inkHex } : {}),
          },
        };
      });
    },
    [patchOrder, setOrder],
  );

  const handleUploadPaperOrPngSignature = useCallback(
    async (file: File) => {
      try {
        const rawUrl = await fileToShiguangUrl(file);
        const cleanPng = await extractPaperSignatureToPng(rawUrl);
        patchOrder({
          signature: { kind: "uploaded", imageDataUrl: cleanPng, sourceName: file.name, followCopyInk: true },
        });
        toast.success("已提取高清透明手写签名笔迹");
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "签名提取失败");
      }
    },
    [patchOrder],
  );

  const handleExportZip = useCallback(async () => {
    setExportBusy(true);
    try {
      const receipt = await downloadPrintDualZip(order, assets, {
        askLocation: settings.askExportLocation,
      });
      if (!receipt) return;
      setLastExportReceipt(receipt);
      toast.success("已通过 120px/cm sRGB 印刷质检，打包导出双图 ZIP");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "导出印刷双图失败");
    } finally {
      setExportBusy(false);
    }
  }, [assets, order, settings.askExportLocation]);

  const handleExportSingle = useCallback(
    async (kind: "vertical" | "crosspage") => {
      setExportBusy(true);
      try {
        const name = await downloadPrintSingleJpeg(kind, order, assets, {
          askLocation: settings.askExportLocation,
        });
        if (!name) return;
        toast.success(`已导出 ${name}`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "单图导出失败");
      } finally {
        setExportBusy(false);
      }
    },
    [assets, order, settings.askExportLocation],
  );

  const handleSaveToKadaDeliverables = useCallback(async () => {
    setExportBusy(true);
    try {
      const scope: TaskScope = isOrderBound ? "order" : "scratch";
      const inputs = await buildShiguangDeliverableInputs(order, assets, scope);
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

  const handleNextCustomerWithRecipe = useCallback(() => {
    const currentRecipe = buildShopRecipeFromOrder(order, order.title);
    const nextOrder = applyShopRecipeToOrder(order, currentRecipe, true, boundOrderNo);
    resetOrderClean(nextOrder, "");
    clearOrderSessionNotes();
    setStepId("photo");
    toast.success("已保留当前光影墙、画框、文案与投影配方，请导入下一位客片");
  }, [boundOrderNo, clearOrderSessionNotes, order, resetOrderClean, setStepId]);

  return {
    cutoutDiagnostic,
    setCutoutDiagnostic,
    aiBusyLabel,
    exportBusy,
    lastExportReceipt,
    photoUploadError,
    clearOrderSessionNotes,
    handleSelectWallInsideEditor,
    handlePickMainFromRaw,
    handleUploadMainFile,
    handlePickSecondaryFromRaw,
    handleUploadSecondaryFile,
    handleUploadCustomCopyFile,
    handlePickSecondFromRaw,
    handleUploadDirectCutoutFile,
    unconfirmedFigure,
    markFigureUnconfirmed,
    handleRunAiFigure,
    handleRunAiGazeFix,
    handleRunAiTextEdit,
    handleUpdateFontSignature,
    handleUploadPaperOrPngSignature,
    handleExportZip,
    handleExportSingle,
    handleSaveToKadaDeliverables,
    handleNextCustomerWithRecipe,
  };
}
