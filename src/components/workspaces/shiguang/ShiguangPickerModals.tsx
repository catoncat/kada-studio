"use client";
/* eslint-disable @next/next/no-img-element */

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy, X } from "lucide-react";
import { toast } from "sonner";
import {
  formatSignatureCardCode,
  getShiguangStyleById,
  SHIGUANG_COPY_TEMPLATES,
  SHIGUANG_SIGNATURE_FONTS,
  SHIGUANG_SIGNATURE_PRESETS,
  SHIGUANG_WALL_GROUPS,
  type ShiguangOrderState,
  type ShiguangSignatureFontId,
  type ShiguangSignaturePresetId,
  type ShiguangWallGroup,
  type ShiguangWallStyle,
} from "@/data/shiguang-catalog";
import { ThumbnailImg } from "@/components/ui/ThumbnailImg";
import { hexToRgbTuple, rgbLuma } from "@/lib/shiguang-geometry";
import { ensureSignatureFontLoaded, isSignatureFontLoaded } from "@/lib/shiguang-typography";
import {
  buildOrderPromptDocument,
  SHIGUANG_PROMPT_KIND_OPTIONS,
  type GazeVectorSummary,
  type ShiguangPromptKind,
} from "@/lib/shiguang-prompts";

function PromptsModalBody({
  initialKind,
  order,
  gazeSummary,
  onClose,
}: {
  readonly initialKind?: ShiguangPromptKind;
  readonly order: ShiguangOrderState;
  readonly gazeSummary: GazeVectorSummary | null;
  readonly onClose: () => void;
}) {
  const [promptKind, setPromptKind] = useState<ShiguangPromptKind>(
    initialKind ?? "outside-fullbody",
  );
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  return (
    <div className="flex max-h-[88vh] w-full max-w-[860px] flex-col overflow-hidden rounded-[12px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-panel)] text-[var(--sg-text)] shadow-2xl">
      <div className="flex items-center justify-between border-b border-[var(--sg-border)] px-6 py-4">
        <h3 className="text-[18px] font-semibold text-[var(--sg-text)]">本单标准提示词与质检规范</h3>
        <button type="button" onClick={onClose} className="rounded-[6px] p-1.5 text-[var(--sg-text-muted)] hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)]" aria-label="关闭">
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="p-6 space-y-4 overflow-y-auto">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="提示词类别"
            className="inline-flex flex-wrap items-center gap-1 rounded-[8px] border border-[var(--sg-border)] bg-[var(--sg-bg-muted)] p-1"
          >
            {SHIGUANG_PROMPT_KIND_OPTIONS.map((opt) => {
              const active = promptKind === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setPromptKind(opt.value)}
                  className={`rounded-[6px] px-3 py-1.5 text-[13px] font-medium transition-colors whitespace-nowrap ${active ? "bg-[var(--sg-bg-seg-active)] text-[var(--sg-text)] shadow-[var(--sg-shadow-seg)]" : "text-[var(--sg-text-muted)] hover:text-[var(--sg-text)]"}`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={async () => {
              const text = buildOrderPromptDocument(promptKind, order, gazeSummary);
              await navigator.clipboard.writeText(text);
              setCopiedPrompt(true);
              toast.success("已复制本单提示词");
              setTimeout(() => setCopiedPrompt(false), 1800);
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-[6px] bg-[var(--sg-primary-bg)] px-4 text-[13px] font-medium text-[var(--sg-primary-fg)] hover:bg-[var(--sg-primary-hover)] shrink-0"
          >
            {copiedPrompt ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            <span>{copiedPrompt ? "已复制" : "复制全文"}</span>
          </button>
        </div>
        <pre className="whitespace-pre-wrap rounded-[8px] border border-[var(--sg-border)] bg-[var(--sg-bg-subtle)] p-4 text-[13.5px] leading-[1.68] text-[var(--sg-text)] font-sans">
          {buildOrderPromptDocument(promptKind, order, gazeSummary)}
        </pre>
      </div>
    </div>
  );
}

export function ShiguangPickerModals({
  kind,
  initialPromptKind,
  wallStyles,
  order,
  gazeSummary,
  onClose,
  onSelectWallStyle,
  onSelectCopyNo,
  onSelectSignatureStyle,
}: {
  readonly kind: "walls" | "copies" | "sig-presets" | "prompts";
  readonly initialPromptKind?: ShiguangPromptKind;
  readonly wallStyles: readonly ShiguangWallStyle[];
  readonly order: ShiguangOrderState;
  readonly gazeSummary: GazeVectorSummary | null;
  readonly onClose: () => void;
  readonly onSelectWallStyle: (styleId: string) => void;
  readonly onSelectCopyNo: (copyNo: string) => void;
  readonly onSelectSignatureStyle: (
    fontId: ShiguangSignatureFontId,
    presetId: ShiguangSignaturePresetId,
  ) => void;
}) {
  const [wallGroup, setWallGroup] = useState<ShiguangWallGroup | "all">(() =>
    order.edition && order.edition !== "standard" ? "上门新生儿" : "all",
  );
  const [copyFilter, setCopyFilter] = useState<"all" | "maternity" | "wedding" | "classic">(() =>
    order.edition === "newborn-maternity"
      ? "maternity"
      : order.edition === "newborn-wedding"
        ? "wedding"
        : "all",
  );
  const [loadedFonts, setLoadedFonts] = useState<Partial<Record<ShiguangSignatureFontId, boolean>>>(() => {
    const init: Partial<Record<ShiguangSignatureFontId, boolean>> = {};
    for (const f of SHIGUANG_SIGNATURE_FONTS) {
      if (isSignatureFontLoaded(f.id)) init[f.id] = true;
    }
    return init;
  });
  const sigScrollRef = useRef<HTMLDivElement | null>(null);
  const sigSectionRefs = useRef<Partial<Record<ShiguangSignatureFontId, HTMLDivElement | null>>>({});
  const activeSigFontId: ShiguangSignatureFontId =
    order.signature.kind === "font" ? order.signature.fontId : SHIGUANG_SIGNATURE_FONTS[0].id;

  const markFontLoaded = useCallback((fontId: ShiguangSignatureFontId) => {
    setLoadedFonts((prev) => (prev[fontId] ? prev : { ...prev, [fontId]: true }));
  }, []);

  const loadSingleFont = useCallback(
    (fontId: ShiguangSignatureFontId) => {
      if (isSignatureFontLoaded(fontId)) {
        markFontLoaded(fontId);
        return Promise.resolve();
      }
      return ensureSignatureFontLoaded(fontId)
        .then(() => markFontLoaded(fontId))
        .catch(() => {});
    },
    [markFontLoaded],
  );

  useEffect(() => {
    if (kind !== "sig-presets") return;
    let cancelled = false;
    const queued = new Set<ShiguangSignatureFontId>();
    let chain = Promise.resolve();

    const enqueue = (fontId: ShiguangSignatureFontId) => {
      if (queued.has(fontId) || isSignatureFontLoaded(fontId)) {
        if (isSignatureFontLoaded(fontId) && !cancelled) markFontLoaded(fontId);
        return;
      }
      queued.add(fontId);
      chain = chain.then(() => {
        if (cancelled) return;
        return ensureSignatureFontLoaded(fontId)
          .then(() => {
            if (!cancelled) markFontLoaded(fontId);
          })
          .catch(() => {
            queued.delete(fontId);
          });
      });
    };

    // Prioritize the currently selected font first so it gets full bandwidth before other fonts stream in.
    enqueue(activeSigFontId);

    const root = sigScrollRef.current;
    if (typeof IntersectionObserver !== "undefined" && root) {
      const observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const fid = entry.target.getAttribute("data-font-id") as ShiguangSignatureFontId | null;
            if (fid) {
              enqueue(fid);
              observer.unobserve(entry.target);
            }
          }
        },
        { root, rootMargin: "120px 0px" },
      );
      for (const f of SHIGUANG_SIGNATURE_FONTS) {
        const el = sigSectionRefs.current[f.id];
        if (el) observer.observe(el);
      }
      return () => {
        cancelled = true;
        observer.disconnect();
      };
    }

    for (const f of SHIGUANG_SIGNATURE_FONTS) {
      enqueue(f.id);
    }
    return () => {
      cancelled = true;
    };
  }, [activeSigFontId, kind, markFontLoaded]);

  if (kind === "prompts") {
    return (
      <PromptsModalBody
        key={initialPromptKind ?? "default"}
        initialKind={initialPromptKind}
        order={order}
        gazeSummary={gazeSummary}
        onClose={onClose}
      />
    );
  }

  if (kind === "walls") {
    return (
      <div className="flex max-h-[88vh] w-full max-w-[1140px] flex-col overflow-hidden rounded-[12px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-panel)] text-[var(--sg-text)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--sg-border)] px-6 py-4">
          <div>
            <h3 className="text-[18px] font-semibold text-[var(--sg-text)]">选择原色光影墙（{wallStyles.length} 款）</h3>
            <p className="text-[13px] text-[var(--sg-text-muted)]">
              {order.mainPhotoUrl
                ? "已将本单客片缩略入框，方便一屏比对哪款墙色最契合。"
                : "切换墙体保持样片原色与光效，可按需同步官配文案。"}
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-[6px] p-1.5 text-[var(--sg-text-muted)] hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)]" aria-label="关闭">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5 border-b border-[var(--sg-border)] bg-[var(--sg-bg-subtle)] px-6 py-3">
          <button
            type="button"
            onClick={() => setWallGroup("all")}
            className={`rounded-[5px] px-3 py-1 text-[13px] font-medium transition-colors ${wallGroup === "all" ? "bg-[var(--sg-primary-bg)] text-[var(--sg-primary-fg)]" : "text-[var(--sg-text-secondary)] hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)]"}`}
          >
            全部
          </button>
          {SHIGUANG_WALL_GROUPS.filter((g) => wallStyles.some((s) => s.group === g)).map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => setWallGroup(g)}
              className={`rounded-[5px] px-3 py-1 text-[13px] font-medium transition-colors ${wallGroup === g ? "bg-[var(--sg-primary-bg)] text-[var(--sg-primary-fg)]" : "text-[var(--sg-text-secondary)] hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)]"}`}
            >
              {g}
            </button>
          ))}
        </div>
        <div className="grid flex-1 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 overflow-y-auto p-6 bg-[var(--sg-bg-page)]">
          {wallStyles.filter((s) => wallGroup === "all" || s.group === wallGroup).map((st, idx) => {
            const active = order.wall.kind === "builtin" && order.wall.styleId === st.id;
            return (
              <button
                key={st.id}
                type="button"
                onClick={() => {
                  onSelectWallStyle(st.id);
                  onClose();
                }}
                className={`group flex flex-col overflow-hidden rounded-[9px] border text-left transition-all ${active ? "border-[var(--sg-accent)] bg-[var(--sg-accent-soft)] ring-2 ring-[var(--sg-accent)]" : "border-[var(--sg-border)] bg-[var(--sg-bg-card)] hover:border-[var(--sg-border-strong)]"}`}
              >
                <div className="relative aspect-[2/1] w-full shrink-0 overflow-hidden bg-[var(--sg-bg-canvas-well)]">
                  <img
                    src={st.thumbUrl}
                    alt={`${st.id} ${st.label}`}
                    loading={idx < 6 ? "eager" : "lazy"}
                    decoding="async"
                    className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                  />
                  {order.mainPhotoUrl && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute top-[14%] left-[56.5%] w-[21%] aspect-[2/3] overflow-hidden rounded-[1px] border-[2px] border-[#1E1A18] bg-[#EAE2D6] shadow-[-3px_4px_10px_rgba(0,0,0,0.42)]"
                    >
                      <ThumbnailImg
                        src={order.mainPhotoUrl}
                        maxSide={360}
                        alt=""
                        className="h-full w-full object-cover object-top"
                        style={order.faceDirection === "left" ? { transform: "scaleX(-1)" } : undefined}
                      />
                    </div>
                  )}
                  <span className="absolute left-2 top-2 rounded-[4px] bg-black/72 px-2 py-0.5 text-[13px] font-semibold tabular-nums text-[#FDFBF8]">
                    {st.id} {st.label}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                  <span className="truncate text-[13px] text-[var(--sg-text-secondary)]">{st.hint}</span>
                  <span className="shrink-0 rounded-[4px] border border-[var(--sg-border)] bg-[var(--sg-bg-subtle)] px-1.5 py-0.5 text-[13px] text-[var(--sg-text-muted)]">
                    {st.group}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  if (kind === "copies") {
    const filteredCopies = SHIGUANG_COPY_TEMPLATES.filter((cp) => {
      if (copyFilter === "all") return true;
      if (copyFilter === "maternity") return cp.audienceKind === "maternity";
      if (copyFilter === "wedding") return cp.audienceKind === "wedding";
      return cp.audienceKind !== "maternity" && cp.audienceKind !== "wedding";
    });
    const copyTabs: readonly { readonly id: "all" | "maternity" | "wedding" | "classic"; readonly label: string }[] = [
      { id: "all", label: `全部 (${SHIGUANG_COPY_TEMPLATES.length})` },
      { id: "maternity", label: "孕妈版 (5)" },
      { id: "wedding", label: "婚纱版 (5)" },
      { id: "classic", label: "通用与成长 (15)" },
    ];
    return (
      <div className="flex max-h-[88vh] w-full max-w-[1100px] flex-col overflow-hidden rounded-[12px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-panel)] text-[var(--sg-text)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--sg-border)] px-6 py-4">
          <div>
            <h3 className="text-[18px] font-semibold text-[var(--sg-text)]">看图选相册文案（整版原稿）</h3>
            <p className="text-[13px] text-[var(--sg-text-muted)]">内置孕妈版 5 首、婚纱版 5 首与经典 15 首；整版等比置入，不拆字重排。</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-[6px] p-1.5 text-[var(--sg-text-muted)] hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)]" aria-label="关闭">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5 border-b border-[var(--sg-border)] bg-[var(--sg-bg-subtle)] px-6 py-3">
          {copyTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCopyFilter(tab.id)}
              className={`rounded-[5px] px-3 py-1 text-[13px] font-medium transition-colors ${copyFilter === tab.id ? "bg-[var(--sg-primary-bg)] text-[var(--sg-primary-fg)]" : "text-[var(--sg-text-secondary)] hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)]"}`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div className="grid flex-1 grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3.5 overflow-y-auto p-6 bg-[var(--sg-bg-page)]">
          {filteredCopies.map((cp, idx) => {
            const active = order.copy.kind === "stock" && order.copy.copyNo === cp.no;
            return (
              <button
                key={cp.no}
                type="button"
                onClick={() => {
                  onSelectCopyNo(cp.no);
                  onClose();
                }}
                className={`flex flex-col items-center rounded-[8px] border p-3 text-center transition-colors ${active ? "border-[var(--sg-accent)] bg-[var(--sg-accent-soft)] ring-1 ring-[var(--sg-accent)]" : "border-[var(--sg-border)] bg-[var(--sg-bg-card)] hover:border-[var(--sg-border-strong)]"}`}
              >
                <div className="flex h-44 w-full items-center justify-center rounded-[5px] bg-[var(--sg-paper-plate)] p-3 border border-[var(--sg-paper-plate-border)]">
                  <img
                    src={cp.maskUrl}
                    alt={cp.label}
                    loading={idx < 10 ? "eager" : "lazy"}
                    decoding="async"
                    className="max-h-full max-w-full object-contain"
                  />
                </div>
                <span className="mt-2.5 text-[13.5px] font-semibold text-[var(--sg-text)]">{cp.no} · {cp.label}</span>
                <span className="text-[13px] text-[var(--sg-text-muted)]">{cp.audienceNote}</span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  const activeStyle = getShiguangStyleById(
    order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId,
  );
  const copyInkHex =
    order.mount.inkChoice === "preset" || order.mount.inkChoice === "auto"
      ? activeStyle.ink
      : order.mount.inkChoice;
  const activeInkHex =
    order.signature.kind !== "none" && !order.signature.followCopyInk && order.signature.inkHex
      ? order.signature.inkHex
      : copyInkHex;
  const isLightInk = rgbLuma(hexToRgbTuple(activeInkHex)) > 155;
  const sampleBgHex = isLightInk ? "#322923" : "#F1ECE4";

  const loadedCount = SHIGUANG_SIGNATURE_FONTS.filter((f) => loadedFonts[f.id]).length;
  const allFontsReady = loadedCount === SHIGUANG_SIGNATURE_FONTS.length;

  return (
    <div className="flex max-h-[86vh] w-full max-w-[960px] flex-col overflow-hidden rounded-[12px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-panel)] text-[var(--sg-text)] shadow-2xl">
      <div className="flex items-center justify-between border-b border-[var(--sg-border)] px-6 py-4">
        <div>
          <h3 className="text-[18px] font-semibold text-[var(--sg-text)]">签名选款（4 款手写字体 × 4 种章法）</h3>
          <p className="text-[13px] text-[var(--sg-text-muted)]">
            按当前墙面墨色预览，{allFontsReady ? "手写字库已就绪" : `正在按需加载手写字库（${loadedCount}/${SHIGUANG_SIGNATURE_FONTS.length}）…`}
          </p>
        </div>
        <button type="button" onClick={onClose} className="rounded-[6px] p-1.5 text-[var(--sg-text-muted)] hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)]" aria-label="关闭">
          <X className="h-5 w-5" />
        </button>
      </div>
      <div ref={sigScrollRef} className="flex-1 space-y-5 overflow-y-auto bg-[var(--sg-bg-page)] p-6">
        {SHIGUANG_SIGNATURE_FONTS.map((font, fontIdx) => {
          const isReady = Boolean(loadedFonts[font.id]);
          const sampleName =
            order.signature.kind === "font" && order.signature.text.trim()
              ? order.signature.text.trim()
              : "林安然";
          return (
            <div
              key={font.id}
              data-font-id={font.id}
              ref={(el) => {
                sigSectionRefs.current[font.id] = el;
              }}
              onMouseEnter={() => {
                if (!isReady) void loadSingleFont(font.id);
              }}
              className="space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-baseline gap-2">
                  <span className="text-[14px] font-semibold text-[var(--sg-text)]">{font.name}</span>
                  <span className="text-[12.5px] text-[var(--sg-text-muted)]">{font.desc}</span>
                </div>
                {!isReady && (
                  <span className="text-[12px] text-[var(--sg-text-muted)]">加载字库中…</span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-4">
                {SHIGUANG_SIGNATURE_PRESETS.map((preset, presetIdx) => {
                  const cardCode = formatSignatureCardCode(fontIdx, presetIdx);
                  const isSelected =
                    order.signature.kind === "font" &&
                    order.signature.fontId === font.id &&
                    order.signature.presetId === preset.id;
                  return (
                    <button
                      key={`${font.id}_${preset.id}`}
                      type="button"
                      onClick={() => {
                        onSelectSignatureStyle(font.id, preset.id);
                        onClose();
                      }}
                      className={`flex flex-col justify-between rounded-[8px] border p-3 text-left transition-colors ${isSelected ? "border-[var(--sg-accent)] bg-[var(--sg-accent-soft)] ring-2 ring-[var(--sg-accent)]" : "border-[var(--sg-border)] bg-[var(--sg-bg-card)] hover:border-[var(--sg-border-strong)]"}`}
                    >
                      <div
                        className="relative flex h-20 w-full items-center justify-center rounded-[5px] px-2 overflow-hidden"
                        style={{ backgroundColor: sampleBgHex }}
                      >
                        <span
                          className={`absolute left-1.5 top-1 text-[13px] font-semibold tabular-nums ${isLightInk ? "text-[#F3E6D3]/75" : "text-[#6E5E53]"}`}
                        >
                          {cardCode}
                        </span>
                        <span
                          style={{
                            color: activeInkHex,
                            fontFamily: `"${font.family}", cursive`,
                            transform: `rotate(${preset.slantDeg}deg) scale(${preset.scaleBoost})`,
                            letterSpacing: `${preset.letterSpacingEm}em`,
                            opacity: isReady ? 1 : 0.45,
                          }}
                          className="text-[28px] whitespace-nowrap transition-opacity duration-200"
                        >
                          {sampleName}
                        </span>
                      </div>
                      <div className="mt-2 truncate text-[13px] font-medium text-[var(--sg-text)]">
                        {preset.label}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
