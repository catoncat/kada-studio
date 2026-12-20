"use client";
/* eslint-disable @next/next/no-img-element */

import React, { useEffect, useState } from "react";
import { Check, Copy, X } from "lucide-react";
import { toast } from "sonner";
import {
  SHIGUANG_COPY_TEMPLATES,
  SHIGUANG_SIGNATURE_FONTS,
  SHIGUANG_SIGNATURE_PRESETS,
  SHIGUANG_WALL_GROUPS,
  SHIGUANG_WALL_STYLES,
  type ShiguangOrderState,
  type ShiguangSignatureFontId,
  type ShiguangSignaturePresetId,
  type ShiguangWallGroup,
} from "@/data/shiguang-catalog";
import { ensureSignatureFontLoaded } from "@/lib/shiguang-typography";
import {
  buildOrderPromptDocument,
  isShiguangPromptKind,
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
    <div className="flex max-h-[88vh] w-full max-w-[820px] flex-col overflow-hidden rounded-[12px] border border-[#DDD3C6] bg-[#FDFBF8] text-[#2E221B] shadow-2xl">
      <div className="flex items-center justify-between border-b border-[#E5DDD2] px-6 py-4">
        <h3 className="text-[18px] font-semibold text-[#241A14]">本单标准提示词与质检规范</h3>
        <button type="button" onClick={onClose} className="rounded-[6px] p-1.5 text-[#6E5E53] hover:bg-[#EFE9E0]">
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="p-6 space-y-4 overflow-y-auto">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <select
            value={promptKind}
            onChange={(e) => {
              if (isShiguangPromptKind(e.target.value)) {
                setPromptKind(e.target.value);
              }
            }}
            className="h-9 rounded-[6px] border border-[#D4C8BA] bg-[#FFFFFF] px-3 text-[13.5px] font-medium text-[#2E221B]"
          >
            {SHIGUANG_PROMPT_KIND_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={async () => {
              const text = buildOrderPromptDocument(promptKind, order, gazeSummary);
              await navigator.clipboard.writeText(text);
              setCopiedPrompt(true);
              toast.success("已复制本单提示词");
              setTimeout(() => setCopiedPrompt(false), 1800);
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-[6px] bg-[#38261B] px-4 text-[13px] font-medium text-[#FDFBF8] hover:bg-[#4B3426]"
          >
            {copiedPrompt ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            <span>{copiedPrompt ? "已复制" : "复制全文"}</span>
          </button>
        </div>
        <pre className="whitespace-pre-wrap rounded-[8px] border border-[#E5DDD2] bg-[#FAF7F2] p-4 text-[13.5px] leading-[1.68] text-[#32241C] font-sans">
          {buildOrderPromptDocument(promptKind, order, gazeSummary)}
        </pre>
      </div>
    </div>
  );
}

export function ShiguangPickerModals({
  kind,
  initialPromptKind,
  order,
  gazeSummary,
  onClose,
  onSelectWallStyle,
  onSelectCopyNo,
  onSelectSignatureStyle,
}: {
  readonly kind: "walls" | "copies" | "sig-presets" | "prompts";
  readonly initialPromptKind?: ShiguangPromptKind;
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
  const [wallGroup, setWallGroup] = useState<ShiguangWallGroup | "all">("all");
  const [fontsReady, setFontsReady] = useState(false);

  useEffect(() => {
    if (kind !== "sig-presets") return;
    let cancelled = false;
    Promise.all(SHIGUANG_SIGNATURE_FONTS.map((f) => ensureSignatureFontLoaded(f.id)))
      .then(() => {
        if (!cancelled) setFontsReady(true);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [kind]);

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
      <div className="flex max-h-[88vh] w-full max-w-[1120px] flex-col overflow-hidden rounded-[12px] border border-[#DDD3C6] bg-[#FDFBF8] text-[#2E221B] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#E5DDD2] px-6 py-4">
          <div>
            <h3 className="text-[18px] font-semibold text-[#241A14]">选择原色光影墙（21 款）</h3>
            <p className="text-[13px] text-[#6E5E53]">切换墙体保持样片原色与光效，可按需点击「用同款官配文案」同步文案。</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-[6px] p-1.5 text-[#6E5E53] hover:bg-[#EFE9E0]">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5 border-b border-[#ECE5DC] bg-[#F7F3EC] px-6 py-3">
          <button
            type="button"
            onClick={() => setWallGroup("all")}
            className={`rounded-[5px] px-3 py-1 text-[13px] font-medium ${wallGroup === "all" ? "bg-[#38261B] text-[#FDFBF8]" : "text-[#6B5B50] hover:bg-[#EAE2D6]"}`}
          >
            全部
          </button>
          {SHIGUANG_WALL_GROUPS.map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => setWallGroup(g)}
              className={`rounded-[5px] px-3 py-1 text-[13px] font-medium ${wallGroup === g ? "bg-[#38261B] text-[#FDFBF8]" : "text-[#6B5B50] hover:bg-[#EAE2D6]"}`}
            >
              {g}
            </button>
          ))}
        </div>
        <div className="grid flex-1 grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 overflow-y-auto p-6 bg-[#F6F3EE]">
          {SHIGUANG_WALL_STYLES.filter((s) => wallGroup === "all" || s.group === wallGroup).map((st) => {
            const active = order.wall.kind === "builtin" && order.wall.styleId === st.id;
            return (
              <button
                key={st.id}
                type="button"
                onClick={() => {
                  onSelectWallStyle(st.id);
                  onClose();
                }}
                className={`overflow-hidden rounded-[8px] border text-left transition-colors ${active ? "border-[#895533] bg-[#F9F2E9] ring-1 ring-[#895533]" : "border-[#E3DBD0] bg-[#FDFBF8] hover:border-[#B89F88]"}`}
              >
                <img src={st.thumbUrl} alt={st.label} className="aspect-[2/1] w-full object-cover" />
                <div className="p-3 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[14px] font-semibold text-[#261B14]">{st.id}　{st.label}</span>
                    <span className="text-[13px] text-[#847264]">{st.group}</span>
                  </div>
                  <p className="text-[13px] text-[#66564A] line-clamp-1">{st.hint}</p>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  if (kind === "copies") {
    return (
      <div className="flex max-h-[88vh] w-full max-w-[1100px] flex-col overflow-hidden rounded-[12px] border border-[#DDD3C6] bg-[#FDFBF8] text-[#2E221B] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#E5DDD2] px-6 py-4">
          <div>
            <h3 className="text-[18px] font-semibold text-[#241A14]">看图选相册文案（整版原稿）</h3>
            <p className="text-[13px] text-[#6E5E53]">《镜遇》与《仰望我的光》请留意区分孩子版与女性版；整版等比置入，不拆字重排。</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-[6px] p-1.5 text-[#6E5E53] hover:bg-[#EFE9E0]">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="grid flex-1 grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3.5 overflow-y-auto p-6 bg-[#F6F3EE]">
          {SHIGUANG_COPY_TEMPLATES.map((cp) => {
            const active = order.copy.kind === "stock" && order.copy.copyNo === cp.no;
            return (
              <button
                key={cp.no}
                type="button"
                onClick={() => {
                  onSelectCopyNo(cp.no);
                  onClose();
                }}
                className={`flex flex-col items-center rounded-[8px] border p-3 text-center transition-colors ${active ? "border-[#895533] bg-[#F6EEE4] ring-1 ring-[#895533]" : "border-[#E3DBD0] bg-[#FDFBF8] hover:border-[#B89F88]"}`}
              >
                <div className="flex h-44 w-full items-center justify-center rounded-[5px] bg-[#FFFFFF] p-3 border border-[#EFE9E0]">
                  <img src={cp.maskUrl} alt={cp.label} className="max-h-full max-w-full object-contain" />
                </div>
                <span className="mt-2.5 text-[13.5px] font-semibold text-[#261B14]">{cp.no} · {cp.label}</span>
                <span className="text-[13px] text-[#7A685B]">{cp.audienceNote}</span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="flex max-h-[86vh] w-full max-w-[920px] flex-col overflow-hidden rounded-[12px] border border-[#DDD3C6] bg-[#FDFBF8] text-[#2E221B] shadow-2xl">
      <div className="flex items-center justify-between border-b border-[#E5DDD2] px-6 py-4">
        <div>
          <h3 className="text-[18px] font-semibold text-[#241A14]">签名选款（4 款手写字体 × 4 种章法）</h3>
          <p className="text-[13px] text-[#6E5E53]">
            点击任意实样卡片即可套用到本单签名，{fontsReady ? "手写字库已就绪" : "正在加载手写字库..."}
          </p>
        </div>
        <button type="button" onClick={onClose} className="rounded-[6px] p-1.5 text-[#6E5E53] hover:bg-[#EFE9E0]">
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="grid flex-1 grid-cols-2 sm:grid-cols-4 gap-3.5 overflow-y-auto p-6 bg-[#F6F3EE]">
        {SHIGUANG_SIGNATURE_FONTS.flatMap((font) =>
          SHIGUANG_SIGNATURE_PRESETS.map((preset) => {
            const sampleName =
              order.signature.kind === "font" && order.signature.text.trim()
                ? order.signature.text.trim()
                : "林安然";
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
                className={`flex flex-col justify-between rounded-[8px] border p-3.5 text-left transition-colors ${isSelected ? "border-[#895533] bg-[#F7EFE5] ring-1 ring-[#895533]" : "border-[#E3DBD0] bg-[#FDFBF8] hover:border-[#B89F88]"}`}
              >
                <div className="flex h-20 w-full items-center justify-center rounded-[5px] bg-[#F1ECE4] px-2 overflow-hidden">
                  <span
                    style={{
                      fontFamily: `"${font.family}", cursive`,
                      transform: `rotate(${preset.slantDeg}deg) scale(${preset.scaleBoost})`,
                      letterSpacing: `${preset.letterSpacingEm}em`,
                    }}
                    className="text-[28px] text-[#281C15] whitespace-nowrap"
                  >
                    {sampleName}
                  </span>
                </div>
                <div className="mt-2.5">
                  <div className="text-[13.5px] font-semibold text-[#261B14]">{preset.label}</div>
                  <div className="text-[13px] text-[#7A685B]">{font.name}</div>
                </div>
              </button>
            );
          }),
        )}
      </div>
    </div>
  );
}
