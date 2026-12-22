"use client";

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, Palette, Pipette, Type, X } from "lucide-react";
import { toast } from "sonner";
import {
  normalizeHexColor,
  pickColorWithEyeDropper,
  useEyeDropperSupported,
} from "@/lib/color-picker";
import { useKadaStore } from "@/store/kada-store";
import { getActiveRevision, type DeliverableCard } from "@/types/kada";
import { executeKadaGenerate } from "@/lib/ai-client";
import { readImageDimensions } from "@/lib/idb";
import { resolveImageModelForSpec } from "@/lib/model-routing";
import { loadDeliverableIdentityRefs } from "@/lib/layout-studio-idb";
import {
  LAYOUT_PALETTE_MOODS,
  LAYOUT_PALETTE_SWATCHES,
  buildLayoutCopyEditPrompt,
  buildLayoutPaletteEditPrompt,
} from "@/lib/layout-studio-prompts";
import {
  notifyGenerationComplete,
  unlockNotifyAudio,
} from "@/lib/workbench-notify";
import { DccButton, DccCheckbox, DccSelect } from "@/components/ui/dcc-primitives";

export type LayoutDesignEditMode = "copy" | "palette";

export interface LayoutDesignEditModalProps {
  open: boolean;
  mode: LayoutDesignEditMode;
  card: DeliverableCard | null;
  onClose: () => void;
}

export function LayoutDesignEditModal({
  open,
  mode,
  card,
  onClose,
}: LayoutDesignEditModalProps) {
  if (!open || !card) return null;
  return <LayoutDesignEditModalContent mode={mode} card={card} onClose={onClose} />;
}

function LayoutDesignEditModalContent({
  mode,
  card,
  onClose,
}: {
  mode: LayoutDesignEditMode;
  card: DeliverableCard;
  onClose: () => void;
}) {
  const {
    accountId,
    identityCard,
    managedModels,
    settings,
    appendDeliverableRevision,
  } = useKadaStore();
  const activeModel = resolveImageModelForSpec({
    requestedModelId: settings.imageModelId,
    resolution: settings.resolution,
    ratio: "auto",
    models: managedModels,
  });
  const activeRev = getActiveRevision(card);

  // Copy fields
  const [headline, setHeadline] = useState("");
  const [subline, setSubline] = useState("");
  const [copyNotes, setCopyNotes] = useState("");

  // Palette fields
  const [bgColor, setBgColor] = useState(LAYOUT_PALETTE_SWATCHES[0].color);
  const [bgColorName, setBgColorName] = useState(LAYOUT_PALETTE_SWATCHES[0].name);
  const [hexDraft, setHexDraft] = useState<string | null>(null);
  const eyeDropperReady = useEyeDropperSupported();
  const [mood, setMood] = useState(LAYOUT_PALETTE_MOODS[0]);
  const [paletteNotes, setPaletteNotes] = useState("");

  // Identity lock refs
  const [identityRefs, setIdentityRefs] = useState<string[]>([]);
  const [attachIdentities, setAttachIdentities] = useState(true);

  const [running, setRunning] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [errorMsg, setErrorMsg] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let cancelled = false;
    void loadDeliverableIdentityRefs(accountId, card.id).then((saved) => {
      if (cancelled) return;
      if (saved.length > 0) {
        setIdentityRefs(saved);
        return;
      }
      const fallback = Array.from(
        new Set(
          [
            card.originFaceUrl,
            identityCard.face?.dataUrl,
            identityCard.full?.dataUrl,
            identityCard.side?.dataUrl,
          ].filter((u): u is string => Boolean(u))
        )
      ).slice(0, 5);
      setIdentityRefs(fallback);
    });
    return () => {
      cancelled = true;
    };
  }, [
    accountId,
    card.id,
    card.originFaceUrl,
    identityCard.face?.dataUrl,
    identityCard.full?.dataUrl,
    identityCard.side?.dataUrl,
  ]);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !running) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, running]);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  const handleSubmit = async () => {
    if (!activeRev?.dataUrl || running) return;
    setErrorMsg("");

    if (mode === "copy") {
      if (!headline.trim() && !subline.trim() && !copyNotes.trim()) {
        setErrorMsg("请至少填写要替换的主标题、副标题或其他文案要求。");
        return;
      }
    }

    if (!activeModel) {
      setErrorMsg("暂无可用生图模型，请先在偏好设置选择或联系管理员配置。");
      return;
    }

    unlockNotifyAudio();
    const controller = new AbortController();
    abortRef.current = controller;
    setElapsedSec(0);
    setRunning(true);

    try {
      const refsToSend = attachIdentities ? identityRefs.slice(0, 5) : [];
      const prompt =
        mode === "copy"
          ? buildLayoutCopyEditPrompt({
              headline,
              subline,
              notes: copyNotes,
              identityCount: refsToSend.length,
            })
          : buildLayoutPaletteEditPrompt({
              color: bgColor,
              colorName: bgColorName,
              mood,
              notes: paletteNotes,
              identityCount: refsToSend.length,
            });

      const genMode =
        mode === "copy" ? "layout-copy-edit" : "layout-palette-edit";

      const res = await executeKadaGenerate(
        {
          mode: genMode,
          sourceDataUrl: activeRev.dataUrl,
          referenceDataUrls: refsToSend,
          prompt,
          ratio: "auto",
          resolution: settings.resolution,
          modelId: settings.imageModelId,
          signal: controller.signal,
        },
        settings
      );

      if (controller.signal.aborted) return;
      if (!res.success || !res.resultUrl) {
        throw new Error(res.error || "修改失败，模型未返回图像。");
      }

      const dims = await readImageDimensions(res.resultUrl);
      if (controller.signal.aborted) return;

      const revLabel =
        mode === "copy" ? "改文案" : `调配色·${bgColorName}`;
      appendDeliverableRevision(card.id, {
        stage: "e1-layout-edit",
        label: revLabel,
        dataUrl: res.resultUrl,
        width: dims.width || activeRev.width,
        height: dims.height || activeRev.height,
        inputDataUrl: activeRev.dataUrl,
        parentRevId: activeRev.revId,
        recipe: {
          workspace: card.sourceWorkspace,
          mode: genMode,
          modelId: res.model,
          prompt: res.finalPrompt,
          ratio: "auto",
          resolution: settings.resolution,
        },
      });
      notifyGenerationComplete(accountId, `${revLabel}已完成`);
      toast.success(`已生成「${revLabel}」新版本（上一版已保留在版本栈）`);
      onClose();
    } catch (err) {
      if (!controller.signal.aborted) {
        setErrorMsg(err instanceof Error ? err.message : "提交修改失败");
      }
    } finally {
      abortRef.current = null;
      setRunning(false);
    }
  };

  if (typeof document === "undefined") return null;

  const isCopy = mode === "copy";

  return createPortal(
    <div
      data-kada-overlay="true"
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/70 p-3"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !running) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isCopy ? "修改设计文案" : "调整背景配色"}
        className="flex w-[480px] max-w-[calc(100vw-24px)] max-h-[calc(100vh-32px)] flex-col overflow-hidden rounded-[3px] border border-[#2C2C32] bg-[#1B1B1D] text-[#E4E4E8] shadow-[0_20px_50px_rgba(0,0,0,0.8)]"
      >
        <div className="flex h-[36px] shrink-0 items-center justify-between border-b border-[#0B0B0C] bg-[#18181A] px-3">
          <div className="flex items-center gap-1.5">
            {isCopy ? (
              <Type className="h-3.5 w-3.5 text-[#C89352]" />
            ) : (
              <Palette className="h-3.5 w-3.5 text-[#C89352]" />
            )}
            <span className="text-[12px] font-medium text-[#F0F0F4]">
              {isCopy ? "修改设计文案" : "调整背景配色"}
            </span>
            <span className="text-[10px] text-[#7E7E86]">
              {isCopy ? "仅替换填写的文字" : "只调背景与装饰配色"}
            </span>
          </div>
          <button
            type="button"
            disabled={running}
            onClick={onClose}
            aria-label="关闭弹窗"
            className="inline-flex h-[22px] w-[22px] items-center justify-center rounded-[2px] text-[#8E8E96] hover:bg-[#26262A] hover:text-[#F0F0F4] disabled:opacity-40"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3.5">
          {isCopy ? (
            <>
              <div className="space-y-1">
                <label htmlFor="kada-edit-headline" className="block text-[11px] text-[#C8C8D0]">
                  主标题
                </label>
                <input
                  id="kada-edit-headline"
                  type="text"
                  maxLength={50}
                  disabled={running}
                  value={headline}
                  onChange={(e) => setHeadline(e.target.value)}
                  placeholder="例如：小小的你，温柔了时光"
                  className="h-[30px] w-full rounded-[2px] border border-[#2C2C32] bg-[#111113] px-2.5 text-[11px] text-[#E4E4E8] placeholder:text-[#5E5E66] focus:border-[#C89352] focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="kada-edit-subline" className="block text-[11px] text-[#C8C8D0]">
                  副标题 / 落款
                </label>
                <input
                  id="kada-edit-subline"
                  type="text"
                  maxLength={70}
                  disabled={running}
                  value={subline}
                  onChange={(e) => setSubline(e.target.value)}
                  placeholder="例如：满月纪念 · 2026"
                  className="h-[30px] w-full rounded-[2px] border border-[#2C2C32] bg-[#111113] px-2.5 text-[11px] text-[#E4E4E8] placeholder:text-[#5E5E66] focus:border-[#C89352] focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="kada-edit-copynotes" className="block text-[11px] text-[#C8C8D0]">
                  其他文案要求
                </label>
                <textarea
                  id="kada-edit-copynotes"
                  rows={3}
                  disabled={running}
                  value={copyNotes}
                  onChange={(e) => setCopyNotes(e.target.value)}
                  placeholder="例如：删除右下角日期，保留原有字体风格和排版位置。"
                  className="w-full resize-y rounded-[2px] border border-[#2C2C32] bg-[#111113] px-2.5 py-2 text-[11px] leading-relaxed text-[#E4E4E8] placeholder:text-[#5E5E66] focus:border-[#C89352] focus:outline-none"
                />
              </div>

              <p className="text-[10px] leading-relaxed text-[#8E8E96]">
                留空的文字会尽量保持原样；如需去掉某段文字请在上方说明。AI 生成中文后请仔细核对笔画与错字。
              </p>
            </>
          ) : (
            <>
              <div className="space-y-1.5">
                <span className="block text-[11px] text-[#C8C8D0]">背景底色预设</span>
                <div className="grid grid-cols-3 gap-1.5">
                  {LAYOUT_PALETTE_SWATCHES.map((swatch) => {
                    const active =
                      bgColor.toUpperCase() === swatch.color.toUpperCase() &&
                      bgColorName === swatch.name;
                    return (
                      <button
                        key={swatch.name}
                        type="button"
                        disabled={running}
                        aria-pressed={active}
                        onClick={() => {
                          setHexDraft(null);
                          setBgColor(swatch.color);
                          setBgColorName(swatch.name);
                        }}
                        className={`flex items-center gap-2 rounded-[2px] border px-2 py-1.5 text-[11px] transition-colors ${
                          active
                            ? "border-[#C89352] bg-[#C89352]/12 text-[#F4CE98]"
                            : "border-[#2A2A2E] bg-[#131315] text-[#C8C8D0] hover:border-[#42424A]"
                        }`}
                      >
                        <span
                          className="h-3.5 w-3.5 shrink-0 rounded-full border border-white/25"
                          style={{ backgroundColor: swatch.color }}
                        />
                        <span className="truncate">{swatch.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <label htmlFor="kada-edit-bgcolor" className="shrink-0 text-[11px] text-[#C8C8D0]">
                  自定义底色
                </label>
                <input
                  id="kada-edit-bgcolor"
                  type="color"
                  disabled={running}
                  value={bgColor}
                  onChange={(e) => {
                    const next = normalizeHexColor(e.target.value);
                    if (next) {
                      setHexDraft(null);
                      setBgColor(next);
                      setBgColorName("自定义底色");
                    }
                  }}
                  className="h-[28px] w-[40px] shrink-0 cursor-pointer rounded-[2px] border border-[#2C2C32] bg-[#111113] p-0.5"
                />
                <input
                  type="text"
                  aria-label="自定义底色色值"
                  disabled={running}
                  maxLength={7}
                  spellCheck={false}
                  value={hexDraft !== null ? hexDraft : bgColor.toUpperCase()}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setHexDraft(raw);
                    if (/^#?[0-9a-fA-F]{6}$/.test(raw.trim())) {
                      const parsed = normalizeHexColor(raw);
                      if (parsed) {
                        setBgColor(parsed);
                        setBgColorName("自定义底色");
                      }
                    }
                  }}
                  onBlur={() => {
                    if (hexDraft !== null) {
                      const parsed = normalizeHexColor(hexDraft);
                      if (parsed) {
                        setBgColor(parsed);
                        setBgColorName("自定义底色");
                      }
                      setHexDraft(null);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && hexDraft !== null) {
                      const parsed = normalizeHexColor(hexDraft);
                      if (parsed) {
                        setBgColor(parsed);
                        setBgColorName("自定义底色");
                      }
                      setHexDraft(null);
                      e.currentTarget.blur();
                    } else if (e.key === "Escape") {
                      setHexDraft(null);
                      e.currentTarget.blur();
                    }
                  }}
                  placeholder="#F2E9D9"
                  className="dcc-mono h-[28px] w-[86px] rounded-[2px] border border-[#2C2C32] bg-[#111113] px-2 text-[11px] uppercase text-[#E4E4E8] focus:border-[#C89352] focus:outline-none"
                />
                {eyeDropperReady && (
                  <button
                    type="button"
                    disabled={running}
                    title="吸管取色"
                    aria-label="吸管取色"
                    onClick={() => {
                      void pickColorWithEyeDropper().then((picked) => {
                        if (picked) {
                          setHexDraft(null);
                          setBgColor(picked);
                          setBgColorName("自定义底色");
                        }
                      });
                    }}
                    className="inline-flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-[2px] border border-[#2C2C32] bg-[#131315] text-[#B4B4BC] hover:border-[#C89352] hover:text-[#F4CE98] disabled:opacity-45"
                  >
                    <Pipette className="h-3.5 w-3.5" />
                  </button>
                )}
                <span className="truncate text-[10px] text-[#9E9EA6]">
                  {bgColorName}
                </span>
              </div>

              <div className="space-y-1">
                <span className="block text-[11px] text-[#C8C8D0]">整体配色氛围</span>
                <DccSelect
                  ariaLabel="整体配色氛围"
                  value={mood}
                  disabled={running}
                  onChange={setMood}
                  className="w-full"
                  options={LAYOUT_PALETTE_MOODS.map((m) => ({ value: m, label: m }))}
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="kada-edit-palnotes" className="block text-[11px] text-[#C8C8D0]">
                  补充要求
                </label>
                <textarea
                  id="kada-edit-palnotes"
                  rows={2}
                  disabled={running}
                  value={paletteNotes}
                  onChange={(e) => setPaletteNotes(e.target.value)}
                  placeholder="例如：装饰元素用浅金色，背景保持干净柔和有层次。"
                  className="w-full resize-y rounded-[2px] border border-[#2C2C32] bg-[#111113] px-2.5 py-2 text-[11px] leading-relaxed text-[#E4E4E8] placeholder:text-[#5E5E66] focus:border-[#C89352] focus:outline-none"
                />
              </div>

              <p className="text-[10px] leading-relaxed text-[#8E8E96]">
                只要求 AI 调整背景与装饰配色，保留人物五官、肤色、服装、动作与文字不变。
              </p>
            </>
          )}

          {identityRefs.length > 0 && (
            <div className="rounded-[2px] border border-[#262629] bg-[#141416] px-2.5 py-2">
              <DccCheckbox
                checked={attachIdentities}
                disabled={running}
                onChange={setAttachIdentities}
                label={`自动附带 ${identityRefs.length} 张孩子身份照防五官漂移`}
              />
            </div>
          )}

          {errorMsg && (
            <p
              role="status"
              className="rounded-[2px] border border-[#E06C75]/40 bg-[#E06C75]/10 px-2.5 py-1.5 text-[11px] text-[#F0A0A4]"
            >
              {errorMsg}
            </p>
          )}
        </div>

        <div className="flex h-[40px] shrink-0 items-center justify-between border-t border-[#0B0B0C] bg-[#18181A] px-3">
          <span className="dcc-mono text-[10px] text-[#8E8E96]">
            {running
              ? `正在生成新版本 · ${String(Math.floor(elapsedSec / 60)).padStart(2, "0")}:${String(elapsedSec % 60).padStart(2, "0")}`
              : "非破坏性修改 · 保留原版本与 ★ 交付版"}
          </span>
          <div className="flex items-center gap-1.5">
            {running ? (
              <DccButton
                variant="danger"
                size="xs"
                onClick={() => abortRef.current?.abort()}
              >
                停止等待
              </DccButton>
            ) : (
              <DccButton variant="ghost" size="xs" onClick={onClose}>
                取消
              </DccButton>
            )}
            <DccButton
              variant="primary"
              size="xs"
              disabled={running}
              icon={
                running ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : undefined
              }
              onClick={() => void handleSubmit()}
            >
              {isCopy ? "生成文案版" : "生成配色版"}
            </DccButton>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
