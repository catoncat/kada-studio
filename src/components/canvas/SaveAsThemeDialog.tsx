"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FolderUp, Layers, Plus, Upload, X } from "lucide-react";
import { toast } from "sonner";
import {
  ASPECT_RATIO_OPTIONS,
  THEME_INTENT_ITEMS,
  getActiveRevIndex,
  getActiveRevision,
  type AspectRatioOption,
  type DeliverableCard,
  type PoseTag,
  type ThemeIntentMode,
} from "@/types/kada";
import { useKadaStore } from "@/store/kada-store";
import {
  DccButton,
  DccSelect,
  SegmentedControl,
} from "@/components/ui/dcc-primitives";
import { ensurePortableImageDataUrl } from "@/lib/ai-client";
import { createKadaId, fileToDataUrl } from "@/lib/idb";

export interface SaveAsThemeDialogProps {
  open: boolean;
  onClose: () => void;
  defaultCoverUrl?: string;
  defaultReferenceUrl?: string;
  defaultPrompt?: string;
  defaultIntentMode?: ThemeIntentMode;
  sourceCard?: DeliverableCard | null;
  sourceRevIndex?: number;
}

const VALID_THEME_INTENTS = new Set<ThemeIntentMode>([
  "smart-blend",
  "one-click",
  "light-color-match",
  "color-match",
]);

const POSE_OPTIONS: { value: PoseTag; label: string }[] = [
  { value: "any", label: "不限姿态" },
  { value: "standing", label: "站姿" },
  { value: "sitting", label: "坐姿" },
  { value: "closeup", label: "近景特写" },
];

const QUICK_CATEGORIES = ["门店自建", "商业婚纱", "儿童写实", "外景旅拍", "肖像光影"];

function buildCleanDefaultThemeName(
  title?: string,
  sourceName?: string
): string {
  let raw = (title || "").trim();
  if (!raw) return "门店自建主题";

  raw = raw
    .replace(/\.[a-zA-Z0-9]{2,5}$/, "")
    .replace(/_?(AI初片|成片).*$/, "");

  const sourceBase = (sourceName || "")
    .trim()
    .replace(/\.[a-zA-Z0-9]{2,5}$/, "");
  if (sourceBase && raw.startsWith(sourceBase) && raw.length > sourceBase.length) {
    raw = raw.slice(sourceBase.length).replace(/^[\s_·-]+/, "");
  }

  raw = raw
    .replace(
      /^\d{1,3}[_-][^_]+[_-](?:棚拍原图|平光原图|人物正面近景|人物正面全身|人物侧面半身)[_-]?/,
      ""
    )
    .replace(/^\d{1,3}[_-]+/, "")
    .replace(/^[_·\-\s]+|[_·\-\s]+$/g, "");

  if (!raw) return "门店自建主题";
  return raw.includes("门店自建") ? raw : `${raw} · 门店自建`;
}

export function SaveAsThemeDialog(
  props: SaveAsThemeDialogProps
): React.JSX.Element | null {
  if (!props.open) return null;
  return <SaveAsThemeDialogInner {...props} />;
}

function SaveAsThemeDialogInner(
  props: SaveAsThemeDialogProps
): React.JSX.Element | null {
  const {
    onClose,
    defaultCoverUrl,
    defaultReferenceUrl,
    defaultPrompt,
    defaultIntentMode,
    sourceCard,
    sourceRevIndex,
  } = props;

  const {
    activeDeliverable,
    customThemes,
    saveAsCustomTheme,
    settings,
  } = useKadaStore();

  const targetCard = useMemo(() => {
    if (sourceCard !== undefined) return sourceCard;
    if (!activeDeliverable) return null;
    if (
      defaultCoverUrl &&
      !activeDeliverable.revisions.some((r) => r.dataUrl === defaultCoverUrl)
    ) {
      return null;
    }
    return activeDeliverable;
  }, [sourceCard, activeDeliverable, defaultCoverUrl]);

  const targetRevIdx = useMemo(() => {
    if (!targetCard || targetCard.revisions.length === 0) return 0;
    const raw = sourceRevIndex ?? getActiveRevIndex(targetCard);
    return Math.max(0, Math.min(targetCard.revisions.length - 1, raw));
  }, [targetCard, sourceRevIndex]);

  const activeRev = useMemo(() => {
    if (!targetCard) return null;
    return targetCard.revisions[targetRevIdx] ?? getActiveRevision(targetCard);
  }, [targetCard, targetRevIdx]);

  // Walk backward from targetRevIdx to find the nearest theme-intent revision
  const defaultSingleStepIdx = useMemo(() => {
    if (!targetCard || targetCard.revisions.length === 0) return 0;
    for (let i = targetRevIdx; i >= 0; i--) {
      const rev = targetCard.revisions[i];
      if (rev && VALID_THEME_INTENTS.has(rev.recipe.mode as ThemeIntentMode)) {
        return i;
      }
    }
    return targetRevIdx;
  }, [targetCard, targetRevIdx]);

  const generationRev = useMemo(() => {
    if (!targetCard || targetCard.revisions.length === 0) {
      return null;
    }
    return (
      targetCard.revisions[defaultSingleStepIdx] ??
      targetCard.revisions[0] ??
      null
    );
  }, [targetCard, defaultSingleStepIdx]);

  const isMultiStepOrNonTheme = Boolean(
    targetCard &&
      activeRev &&
      (targetCard.revisions.length > 1 ||
        !VALID_THEME_INTENTS.has(activeRev.recipe.mode as ThemeIntentMode))
  );

  const initialDefaults = useMemo(() => {
    const recipeMode = generationRev?.recipe.mode as ThemeIntentMode | undefined;
    const resolvedIntent: ThemeIntentMode = isMultiStepOrNonTheme
      ? "one-click"
      : defaultIntentMode && VALID_THEME_INTENTS.has(defaultIntentMode)
        ? defaultIntentMode
        : recipeMode && VALID_THEME_INTENTS.has(recipeMode)
          ? recipeMode
          : "one-click";

    const resolvedCover = isMultiStepOrNonTheme
      ? activeRev?.dataUrl || defaultCoverUrl || ""
      : defaultCoverUrl ||
        activeRev?.dataUrl ||
        defaultReferenceUrl ||
        generationRev?.recipe.referenceUrl ||
        activeRev?.recipe.referenceUrl ||
        "";

    const resolvedRef = isMultiStepOrNonTheme
      ? activeRev?.dataUrl || defaultCoverUrl || defaultReferenceUrl || ""
      : defaultReferenceUrl ||
        generationRev?.recipe.referenceUrl ||
        activeRev?.recipe.referenceUrl ||
        defaultCoverUrl ||
        activeRev?.dataUrl ||
        "";

    const resolvedPrompt = isMultiStepOrNonTheme
      ? ""
      : (defaultPrompt ??
        generationRev?.recipe.prompt ??
        activeRev?.recipe.prompt ??
        "");
    const baseTitle = targetCard?.title
      ? buildCleanDefaultThemeName(targetCard.title, targetCard.sourceName)
      : "门店研发样片 · 门店自建";

    const recipeRatio = (generationRev?.recipe.ratio ||
      activeRev?.recipe.ratio) as AspectRatioOption | undefined;
    const validRatio = ASPECT_RATIO_OPTIONS.some((r) => r.value === recipeRatio)
      ? (recipeRatio as AspectRatioOption)
      : settings.ratio;

    return {
      targetThemeId: customThemes[0]?.id ?? "",
      themeName: baseTitle,
      intentMode: resolvedIntent,
      preferredRatio: validRatio,
      coverUrl: resolvedCover,
      referenceUrl: resolvedRef,
      prompt: resolvedPrompt,
    };
  }, [
    targetCard,
    activeRev,
    generationRev,
    isMultiStepOrNonTheme,
    customThemes,
    defaultCoverUrl,
    defaultIntentMode,
    defaultPrompt,
    defaultReferenceUrl,
    settings.ratio,
  ]);

  const [multiStepSaveMode, setMultiStepSaveMode] = useState<
    "sample-replicate" | "single-step"
  >("sample-replicate");
  const [selectedStepIdx, setSelectedStepIdx] = useState<number>(
    defaultSingleStepIdx
  );
  const [saveTargetMode, setSaveTargetMode] = useState<"new" | "append">("new");
  const [targetThemeId, setTargetThemeId] = useState<string>(
    initialDefaults.targetThemeId
  );
  const [themeName, setThemeName] = useState<string>(initialDefaults.themeName);
  const [variantName, setVariantName] = useState<string>("方案 #1");
  const [category, setCategory] = useState<string>("门店自建");
  const [intentMode, setIntentMode] = useState<ThemeIntentMode>(
    initialDefaults.intentMode
  );
  const [poseTag, setPoseTag] = useState<PoseTag>("any");
  const [preferredRatio, setPreferredRatio] = useState<AspectRatioOption>(
    initialDefaults.preferredRatio
  );
  const [coverUrl, setCoverUrl] = useState<string>(initialDefaults.coverUrl);
  const [referenceUrl, setReferenceUrl] = useState<string>(
    initialDefaults.referenceUrl
  );
  const [prompt, setPrompt] = useState<string>(initialDefaults.prompt);
  const [saving, setSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>("");

  const coverInputRef = useRef<HTMLInputElement>(null);
  const refInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [onClose]);

  const activeIntentMeta = THEME_INTENT_ITEMS.find((i) => i.id === intentMode);

  const applySingleStepExtraction = (stepIdx: number) => {
    if (!targetCard) return;
    const stepRev = targetCard.revisions[stepIdx];
    if (!stepRev) return;
    setSelectedStepIdx(stepIdx);
    const stepMode = stepRev.recipe.mode as ThemeIntentMode;
    setIntentMode(
      VALID_THEME_INTENTS.has(stepMode) ? stepMode : "one-click"
    );
    setCoverUrl(stepRev.dataUrl || activeRev?.dataUrl || "");
    setReferenceUrl(stepRev.recipe.referenceUrl || stepRev.dataUrl || "");
    setPrompt(stepRev.recipe.prompt || "");
    const stepRatio = stepRev.recipe.ratio as AspectRatioOption | undefined;
    if (stepRatio && ASPECT_RATIO_OPTIONS.some((r) => r.value === stepRatio)) {
      setPreferredRatio(stepRatio);
    }
  };

  const handleChangeMultiStepMode = (
    nextMode: "sample-replicate" | "single-step"
  ) => {
    setMultiStepSaveMode(nextMode);
    if (nextMode === "sample-replicate") {
      setIntentMode("one-click");
      const finalUrl = activeRev?.dataUrl || defaultCoverUrl || "";
      setCoverUrl(finalUrl);
      setReferenceUrl(finalUrl);
      setPrompt("");
    } else {
      applySingleStepExtraction(selectedStepIdx);
    }
  };

  const selectedStepRev =
    targetCard?.revisions[selectedStepIdx] ?? activeRev ?? null;

  const handleUploadImage = async (
    e: React.ChangeEvent<HTMLInputElement>,
    slot: "cover" | "reference"
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const dataUrl = await fileToDataUrl(file);
      if (slot === "cover") {
        setCoverUrl(dataUrl);
        if (!referenceUrl) setReferenceUrl(dataUrl);
      } else {
        setReferenceUrl(dataUrl);
        if (!coverUrl) setCoverUrl(dataUrl);
      }
      setErrorMsg("");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "读取图片失败");
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");

    const effectiveCover = coverUrl.trim() || referenceUrl.trim();
    const effectiveRef = referenceUrl.trim() || coverUrl.trim();

    if (!effectiveCover && !effectiveRef) {
      setErrorMsg("请至少提供一张样片封面图或风格参考图");
      return;
    }

    if (saveTargetMode === "new" && !themeName.trim()) {
      setErrorMsg("请输入门店主题名称");
      return;
    }

    const existingTheme =
      saveTargetMode === "append"
        ? customThemes.find((t) => t.id === targetThemeId)
        : undefined;

    if (saveTargetMode === "append" && !existingTheme) {
      setErrorMsg("请选择要追加子方案的目标门店主题");
      return;
    }

    setSaving(true);
    try {
      const [portableCover, portableRef] = await Promise.all([
        ensurePortableImageDataUrl(effectiveCover),
        ensurePortableImageDataUrl(effectiveRef),
      ]);

      const finalCover = portableCover || effectiveCover;
      const finalRef = portableRef || effectiveRef;

      const newVariant = {
        id: createKadaId("var"),
        name:
          variantName.trim() ||
          `方案 #${existingTheme ? existingTheme.variants.length + 1 : 1}`,
        imageUrl: finalCover,
        referenceDataUrl: finalRef,
        prompt: prompt.trim(),
        poseTag,
      };

      if (existingTheme) {
        saveAsCustomTheme({
          ...existingTheme,
          variants: [...existingTheme.variants, newVariant],
        });
        toast.success(`已追加至门店主题「${existingTheme.name}」`);
      } else {
        const created = saveAsCustomTheme({
          name: themeName.trim(),
          category: category.trim() || "门店自建",
          intentMode,
          poseTag,
          preferredRatio,
          variants: [newVariant],
        });
        toast.success(`已存入门店主题库「${created.name}」`);
      }
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "保存门店主题失败");
    } finally {
      setSaving(false);
    }
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      data-kada-overlay="true"
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="存为门店主题"
        data-kada-overlay="true"
        className="w-full max-w-[520px] rounded-[3px] border border-[#2A2A2E] bg-[#1B1B1D] text-[#E4E4E8] shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="flex h-[32px] items-center justify-between border-b border-[#0B0B0C] bg-[#18181A] px-3">
          <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#E4E4E8]">
            <Layers className="h-3.5 w-3.5 text-[#C89352]" />
            <span>沉淀至门店主题库</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="关闭弹窗"
            className="flex h-[22px] w-[22px] items-center justify-center rounded-[2px] text-[#8E8E96] hover:bg-[#26262A] hover:text-[#E4E4E8] transition-colors"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSave} className="max-h-[82vh] overflow-y-auto">
          <div className="space-y-3 p-3">
            {isMultiStepOrNonTheme && targetCard && activeRev && (
              <div className="space-y-2 rounded-[2px] border border-[#2E2E34] bg-[#141416] p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-[#DCDCE0]">
                    多步成片保存方式
                  </span>
                  <SegmentedControl<"sample-replicate" | "single-step">
                    size="xs"
                    value={multiStepSaveMode}
                    onChange={handleChangeMultiStepMode}
                    options={[
                      {
                        value: "sample-replicate",
                        label: "存为同款参考样片",
                      },
                      {
                        value: "single-step",
                        label: "仅存当前步骤方案",
                      },
                    ]}
                  />
                </div>

                {multiStepSaveMode === "single-step" &&
                  targetCard.revisions.length > 1 && (
                    <div className="flex flex-wrap items-center gap-1 pt-0.5">
                      <span className="text-[10px] text-[#8E8E96]">
                        提取步骤：
                      </span>
                      {targetCard.revisions.map((rev, idx) => (
                        <button
                          key={rev.revId}
                          type="button"
                          onClick={() => applySingleStepExtraction(idx)}
                          className={`dcc-mono h-[20px] rounded-[2px] border px-1.5 text-[10px] transition-colors ${
                            selectedStepIdx === idx
                              ? "border-[#C89352] bg-[#26211B] text-[#F0D0A8]"
                              : "border-[#262629] bg-[#111113] text-[#8E8E96] hover:text-[#E4E4E8]"
                          }`}
                        >
                          v{idx + 1} · {rev.label}
                        </button>
                      ))}
                    </div>
                  )}

                <div className="rounded-[2px] border border-[#262629] bg-[#111113] px-2 py-1.5 text-[10.5px] leading-[1.45] text-[#9E9EA6]">
                  {multiStepSaveMode === "sample-replicate" ? (
                    <span>
                      将当前最终成片整体作为「一键同款」参考样片保存，后续客片直接参照整张成片的场景、光影与色调（多步手工精修不逐层重放）。
                    </span>
                  ) : (
                    <span>
                      仅提取所选单步（v{selectedStepIdx + 1} ·{" "}
                      {selectedStepRev?.label || "当前步"}
                      ）的原始参考图与提示词保存，不含前后其他步骤叠加效果。
                    </span>
                  )}
                </div>
              </div>
            )}

            {customThemes.length > 0 && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-[#9E9EA6]">归档方式</span>
                <SegmentedControl
                  size="xs"
                  value={saveTargetMode}
                  onChange={setSaveTargetMode}
                  options={[
                    { value: "new", label: "新建独立主题" },
                    {
                      value: "append",
                      label: "追加至已有主题",
                      count: customThemes.length,
                    },
                  ]}
                />
              </div>
            )}

            {saveTargetMode === "append" && customThemes.length > 0 ? (
              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="block text-[11px] text-[#9E9EA6]">
                    目标门店主题
                  </label>
                  <DccSelect
                    value={targetThemeId}
                    onChange={setTargetThemeId}
                    options={customThemes.map((t) => ({
                      value: t.id,
                      label: `${t.name} (${t.variants.length}套)`,
                    }))}
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] text-[#9E9EA6]">
                    新增子方案名称
                  </label>
                  <input
                    type="text"
                    value={variantName}
                    onChange={(e) => setVariantName(e.target.value)}
                    placeholder="例如：逆光半身 #2"
                    className="h-[24px] w-full rounded-[2px] border border-[#262629] bg-[#111113] px-2 text-[11px] text-[#E4E4E8] focus:border-[#C89352] focus:outline-none"
                  />
                </div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-2.5">
                  <div className="col-span-2 space-y-1">
                    <label className="block text-[11px] text-[#9E9EA6]">
                      主题名称
                    </label>
                    <input
                      type="text"
                      value={themeName}
                      onChange={(e) => setThemeName(e.target.value)}
                      placeholder="例如：法式暖阳草坪森系"
                      className="h-[24px] w-full rounded-[2px] border border-[#262629] bg-[#111113] px-2 text-[11px] text-[#E4E4E8] focus:border-[#C89352] focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] text-[#9E9EA6]">
                      首套子方案名
                    </label>
                    <input
                      type="text"
                      value={variantName}
                      onChange={(e) => setVariantName(e.target.value)}
                      placeholder="方案 #1"
                      className="h-[24px] w-full rounded-[2px] border border-[#262629] bg-[#111113] px-2 text-[11px] text-[#E4E4E8] focus:border-[#C89352] focus:outline-none"
                    />
                  </div>
                </div>

                {/* Category & Ratio */}
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="block text-[11px] text-[#9E9EA6]">
                      所属分类标签
                    </label>
                    <input
                      type="text"
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                      placeholder="门店自建"
                      className="h-[24px] w-full rounded-[2px] border border-[#262629] bg-[#111113] px-2 text-[11px] text-[#E4E4E8] focus:border-[#C89352] focus:outline-none"
                    />
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {QUICK_CATEGORIES.map((cat) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setCategory(cat)}
                          className={`h-[18px] px-1.5 rounded-[2px] border text-[10px] transition-colors ${
                            category === cat
                              ? "border-[#C89352] bg-[#26211B] text-[#E4E4E8]"
                              : "border-[#262629] bg-[#141416] text-[#8E8E96] hover:text-[#DCDCE0]"
                          }`}
                        >
                          {cat}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] text-[#9E9EA6]">
                      推荐输出画幅
                    </label>
                    <DccSelect
                      value={preferredRatio}
                      onChange={setPreferredRatio}
                      options={ASPECT_RATIO_OPTIONS}
                    />
                  </div>
                </div>

                {/* Theme Intent Contract */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] text-[#9E9EA6]">
                      绑定「主题成片」生成意图契约
                    </label>
                    {activeIntentMeta && (
                      <span className="text-[10px] text-[#C89352]">
                        {activeIntentMeta.lockBoundary}
                      </span>
                    )}
                  </div>
                  <SegmentedControl
                    fullWidth
                    size="sm"
                    value={intentMode}
                    onChange={setIntentMode}
                    options={THEME_INTENT_ITEMS.map((item) => ({
                      value: item.id,
                      label: item.label,
                      title: item.description,
                    }))}
                  />
                </div>
              </>
            )}

            {/* Pose Tag */}
            <div className="space-y-1">
              <label className="block text-[11px] text-[#9E9EA6]">
                适用人物姿态标记（用于主题成片防悬空筛选）
              </label>
              <SegmentedControl
                fullWidth
                size="xs"
                value={poseTag}
                onChange={setPoseTag}
                options={POSE_OPTIONS}
              />
            </div>

            {/* Dual Image Slots: Cover & Reference */}
            <div className="grid grid-cols-2 gap-2.5 pt-0.5">
              {/* Cover Slot */}
              <div className="rounded-[2px] border border-[#262629] bg-[#141416] p-2 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[#B4B4BC]">样片展示封面</span>
                  <button
                    type="button"
                    onClick={() => coverInputRef.current?.click()}
                    className="inline-flex items-center gap-1 text-[10px] text-[#9E9EA6] hover:text-[#E4E4E8]"
                  >
                    <Upload className="h-3 w-3" />
                    <span>更换</span>
                  </button>
                </div>
                <input
                  ref={coverInputRef}
                  type="file"
                  accept="image/*"
                  onChange={(e) => handleUploadImage(e, "cover")}
                  className="sr-only"
                />
                <div
                  onClick={() => coverInputRef.current?.click()}
                  className="relative flex h-[112px] w-full cursor-pointer items-center justify-center overflow-hidden rounded-[2px] border border-[#222226] bg-[#111113]"
                >
                  {coverUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={coverUrl}
                      alt="主题封面"
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <div className="flex flex-col items-center gap-1 text-[#686870]">
                      <FolderUp className="h-4 w-4" />
                      <span className="text-[10px]">点击上传封面图</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Reference Image Slot */}
              <div className="rounded-[2px] border border-[#262629] bg-[#141416] p-2 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[#B4B4BC]">底层生图参考图</span>
                  <div className="flex items-center gap-1.5">
                    {coverUrl && referenceUrl !== coverUrl && (
                      <button
                        type="button"
                        onClick={() => setReferenceUrl(coverUrl)}
                        className="text-[10px] text-[#C89352] hover:underline"
                      >
                        同封面
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => refInputRef.current?.click()}
                      className="inline-flex items-center gap-1 text-[10px] text-[#9E9EA6] hover:text-[#E4E4E8]"
                    >
                      <Upload className="h-3 w-3" />
                      <span>更换</span>
                    </button>
                  </div>
                </div>
                <input
                  ref={refInputRef}
                  type="file"
                  accept="image/*"
                  onChange={(e) => handleUploadImage(e, "reference")}
                  className="sr-only"
                />
                <div
                  onClick={() => refInputRef.current?.click()}
                  className="relative flex h-[112px] w-full cursor-pointer items-center justify-center overflow-hidden rounded-[2px] border border-[#222226] bg-[#111113]"
                >
                  {referenceUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={referenceUrl}
                      alt="风格参考图"
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <div className="flex flex-col items-center gap-1 text-[#686870]">
                      <Plus className="h-4 w-4" />
                      <span className="text-[10px]">上传生图参考样片</span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Prompt */}
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-[11px] text-[#9E9EA6]">
                  固化配方提示词（在「主题成片」套版时自动加载）
                </label>
                <span className="dcc-mono text-[10px] text-[#686870]">
                  {prompt.length} 字
                </span>
              </div>
              <textarea
                rows={4}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="输入该主题的场景光影、色调与构图配方提示词（留空则仅使用意图系统指令 + 参考图）"
                className="w-full resize-none rounded-[2px] border border-[#262629] bg-[#111113] p-2 text-[11px] leading-[1.45] text-[#E4E4E8] placeholder:text-[#585860] focus:border-[#C89352] focus:outline-none"
              />
            </div>

            {errorMsg && (
              <div className="rounded-[2px] border border-[#613034] bg-[#2A1618] px-2.5 py-1.5 text-[11px] text-[#F0A0A4]">
                {errorMsg}
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="flex items-center justify-between border-t border-[#0B0B0C] bg-[#18181A] px-3 py-2">
            <span className="text-[10px] text-[#7E7E86]">
              保存后可在「1. 主题成片」置顶选用或导出 .kada 主题包
            </span>
            <div className="flex items-center gap-2">
              <DccButton
                variant="secondary"
                size="sm"
                onClick={onClose}
                disabled={saving}
              >
                取消
              </DccButton>
              <DccButton
                type="submit"
                variant="accent"
                size="sm"
                loading={saving}
              >
                保存至门店库
              </DccButton>
            </div>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
