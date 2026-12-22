"use client";

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ShiguangCopyTextLayout, ShiguangCopyTextOverride } from "@/data/shiguang-copy-text";
import { getShiguangCopyTextLayout } from "@/data/shiguang-copy-text";
import { computeCrossPageMountedBounds, type ResolvedShiguangAssets } from "@/lib/shiguang-compositor";
import {
  buildShiguangCopyTextOverride,
  findShiguangCopyTextRowAt,
  resolveShiguangCopyTextRows,
  SHIGUANG_COPY_TEXT_FONT,
} from "@/lib/shiguang-copy-text";
import type { ShiguangOrderState } from "@/data/shiguang-catalog";
import { STAGES } from "./ShiguangStageCanvas";
import type { PatchOrder } from "./useShiguangStageInteractions";

export interface ShiguangCopyTextEditorProps {
  readonly order: ShiguangOrderState;
  readonly assets: ResolvedShiguangAssets;
  /** 点中画布的位置（画布归一化坐标），用来决定先聚焦哪一行。 */
  readonly initialPoint: { readonly xNorm: number; readonly yNorm: number };
  readonly onPatchOrder: PatchOrder;
  readonly onClose: () => void;
}

const INK_HEIGHT_RATIO = 0.88;

/**
 * 画布上的就地改字：把文案行按墨稿版式铺在文案块上，直接改个别字。
 * 每次输入都写回 order（同一次编辑合并成一步撤销），回车或点空白处保存，Esc 还原。
 */
export function ShiguangCopyTextEditor({
  order,
  assets,
  initialPoint,
  onPatchOrder,
  onClose,
}: ShiguangCopyTextEditorProps) {
  const copy = order.copy;
  const layout: ShiguangCopyTextLayout | null =
    copy.kind === "stock" ? getShiguangCopyTextLayout(copy.copyNo) : null;
  const rows = layout ? resolveShiguangCopyTextRows(layout, copy.kind === "stock" ? copy.text : undefined) : [];

  const [hostSize, setHostSize] = useState({ width: 0, height: 0 });
  const hostRef = useRef<HTMLDivElement | null>(null);
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const gesture = useRef(Symbol("copy-text"));
  const openedText = useRef<ShiguangCopyTextOverride | undefined>(
    copy.kind === "stock" ? copy.text : undefined,
  );

  // 卡片尺寸按画布容器算，所以量的是它的父元素（卡片本身尺寸反过来取决于这个测量）。
  useLayoutEffect(() => {
    const el = hostRef.current?.parentElement;
    if (!el) return;
    const measure = () => setHostSize({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!hostRef.current?.contains(event.target as Node)) onClose();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [onClose]);

  const bounds = computeCrossPageMountedBounds(
    STAGES.crosspage.width,
    STAGES.crosspage.height,
    order,
    assets,
  ).find((b) => b.kind === "copy");

  const focusRow = layout && bounds
    ? findShiguangCopyTextRowAt(
        layout,
        (initialPoint.xNorm - bounds.leftNorm) / Math.max(0.001, bounds.rightNorm - bounds.leftNorm),
        (initialPoint.yNorm - bounds.topNorm) / Math.max(0.001, bounds.bottomNorm - bounds.topNorm),
      )
    : 0;

  useEffect(() => {
    const el = inputRefs.current[focusRow];
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [focusRow]);

  if (!layout || !bounds) return null;

  const patchRows = (next: readonly string[]) => {
    if (copy.kind !== "stock") return;
    const text = buildShiguangCopyTextOverride(layout, next);
    onPatchOrder(
      { copy: { kind: "stock", copyNo: copy.copyNo, ...(text ? { text } : {}) } },
      gesture.current,
    );
  };

  const restoreOpenedText = () => {
    if (copy.kind !== "stock") return;
    const text = openedText.current;
    onPatchOrder(
      { copy: { kind: "stock", copyNo: copy.copyNo, ...(text ? { text } : {}) } },
      Symbol("copy-text-revert"),
    );
  };

  // 卡片按墨稿比例放大到看得清字的最小高度，盖住原文案块，仍贴在块的原位。
  const blockLeftPx = bounds.leftNorm * hostSize.width;
  const blockTopPx = bounds.topNorm * hostSize.height;
  const blockHeightPx = (bounds.bottomNorm - bounds.topNorm) * hostSize.height;
  const cardHeight = Math.max(340, blockHeightPx);
  const cardWidth = Math.min(cardHeight * (layout.width / layout.height), hostSize.width - 16);
  const cardLeft = Math.min(Math.max(8, blockLeftPx), Math.max(8, hostSize.width - cardWidth - 8));
  const cardTop = Math.min(Math.max(8, blockTopPx), Math.max(8, hostSize.height - cardHeight - 8));
  const scale = cardHeight > 0 ? cardHeight / layout.height : 0;

  return (
    <div
      ref={hostRef}
      data-copy-text-editor="true"
      style={{ left: cardLeft, top: cardTop, width: cardWidth, height: cardHeight }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          onClose();
        } else if (event.key === "Escape") {
          event.preventDefault();
          restoreOpenedText();
          onClose();
        }
      }}
      className="absolute z-20 rounded-[2px] border border-[var(--sg-accent)] bg-[rgba(24,18,14,0.93)] shadow-[0_0_0_9999px_rgba(16,12,9,0.28)] backdrop-blur-[2px]"
    >
      {layout.rows.map(([text, box], index) => {
        const glyphPx = (box[3] - box[1]) * scale;
        return (
          <input
            key={index}
            ref={(el) => {
              inputRefs.current[index] = el;
            }}
            value={rows[index] ?? text}
            onChange={(event) =>
              patchRows(rows.map((value, i) => (i === index ? event.target.value : value)))
            }
            spellCheck={false}
            aria-label={`文案第${index + 1}行`}
            style={{
              left: `${(box[0] / layout.width) * 100}%`,
              top: `${(box[1] / layout.height) * 100}%`,
              width: `${((box[2] - box[0]) / layout.width) * 100}%`,
              height: `${((box[3] - box[1]) / layout.height) * 100}%`,
              fontSize: `${Math.max(12, glyphPx / INK_HEIGHT_RATIO)}px`,
              fontFamily: SHIGUANG_COPY_TEXT_FONT,
              lineHeight: 1,
            }}
            className="absolute rounded-[2px] border-0 bg-transparent p-0 text-center text-[#FFF6E8] caret-[var(--sg-accent)] outline-none hover:bg-white/10 focus:bg-white/15 focus:ring-1 focus:ring-[var(--sg-accent)]"
          />
        );
      })}
      <span className="pointer-events-none absolute left-1/2 top-full mt-1 -translate-x-1/2 whitespace-nowrap rounded-full bg-[rgba(24,18,14,0.86)] px-2 py-0.5 text-[10.5px] text-[#F3E3CB]">
        回车保存 · Esc 还原
      </span>
    </div>
  );
}
