"use client";
/* eslint-disable @next/next/no-img-element */

import React, { useEffect, useRef, useState } from "react";
import { RotateCcw, Undo2, X } from "lucide-react";
import { toast } from "sonner";
import type { NormalizedPoint, ShiguangOrderState } from "@/data/shiguang-catalog";
import {
  computeSceneGeometry,
  renderShiguangSceneToCanvas,
  type ResolvedShiguangAssets,
} from "@/lib/shiguang-compositor";
import { loadHtmlImage } from "@/lib/shiguang-matting";
import type { GazeVectorSummary } from "@/lib/shiguang-prompts";

function LassoModalBody({
  sourceUrl,
  sourceTitle,
  onClose,
  onApplyLassoPoints,
}: {
  readonly sourceUrl: string;
  readonly sourceTitle: string;
  readonly onClose: () => void;
  readonly onApplyLassoPoints: (sourceUrl: string, points: readonly NormalizedPoint[]) => Promise<void>;
}) {
  const lassoCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [lassoPoints, setLassoPoints] = useState<NormalizedPoint[]>([]);
  const [lassoSubmitting, setLassoSubmitting] = useState(false);

  useEffect(() => {
    const c = lassoCanvasRef.current;
    if (!c) return;
    let cancelled = false;
    loadHtmlImage(sourceUrl)
      .then((img) => {
        if (cancelled) return;
        const maxSide = 880;
        const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
        c.width = Math.max(1, Math.round(img.naturalWidth * scale));
        c.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const ctx = c.getContext("2d");
        if (!ctx) return;
        ctx.clearRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);

        if (lassoPoints.length > 0) {
          ctx.save();
          ctx.strokeStyle = "#FFE19C";
          ctx.lineWidth = 2.2;
          ctx.fillStyle = "rgba(255, 225, 156, 0.18)";
          ctx.beginPath();
          lassoPoints.forEach((pt, idx) => {
            const x = pt.u * c.width;
            const y = pt.v * c.height;
            if (idx === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          if (lassoPoints.length >= 3) {
            ctx.closePath();
            ctx.fill();
          }
          ctx.stroke();
          lassoPoints.forEach((pt, idx) => {
            ctx.fillStyle = idx === 0 ? "#4E8B57" : "#FDFBF8";
            ctx.strokeStyle = "#261B14";
            ctx.beginPath();
            ctx.arc(pt.u * c.width, pt.v * c.height, 4.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          });
          ctx.restore();
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [sourceUrl, lassoPoints]);

  return (
    <div className="flex max-h-[90vh] w-full max-w-[820px] flex-col overflow-hidden rounded-[12px] border border-[#DDD3C6] bg-[#FDFBF8] text-[#2E221B] shadow-2xl">
      <div className="flex items-center justify-between border-b border-[#E5DDD2] px-6 py-4">
        <div>
          <h3 className="text-[18px] font-semibold text-[#241A14]">手动圈选轮廓取人 · {sourceTitle}</h3>
          <p className="text-[13px] text-[#6E5E53]">沿目标人物外缘依次点击（至少 3 个点），系统将自动抠除背景边缘。</p>
        </div>
        <button type="button" onClick={onClose} className="rounded-[6px] p-1.5 text-[#6E5E53] hover:bg-[#EFE9E0]">
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="flex-1 overflow-auto bg-[#221C18] p-5 flex items-center justify-center">
        <canvas
          ref={lassoCanvasRef}
          onClick={(e) => {
            const c = lassoCanvasRef.current;
            if (!c) return;
            const rect = c.getBoundingClientRect();
            const u = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
            const v = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
            setLassoPoints((prev) => [...prev, { u, v }]);
          }}
          className="max-h-[62vh] w-auto max-w-full cursor-crosshair rounded-[4px]"
        />
      </div>
      <div className="flex items-center justify-between border-t border-[#E5DDD2] px-6 py-3.5 bg-[#FDFBF8]">
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={lassoPoints.length === 0}
            onClick={() => setLassoPoints((p) => p.slice(0, -1))}
            className="inline-flex h-9 items-center gap-1 rounded-[6px] border border-[#D4C8BA] px-3 text-[13px] text-[#4E3E34] disabled:opacity-40"
          >
            <Undo2 className="h-3.5 w-3.5" />
            <span>撤销上一点（已点 {lassoPoints.length} 点）</span>
          </button>
          <button
            type="button"
            disabled={lassoPoints.length === 0}
            onClick={() => setLassoPoints([])}
            className="inline-flex h-9 items-center rounded-[6px] border border-[#D4C8BA] px-3 text-[13px] text-[#4E3E34] disabled:opacity-40"
          >
            清空重画
          </button>
        </div>
        <button
          type="button"
          disabled={lassoPoints.length < 3 || lassoSubmitting}
          onClick={async () => {
            setLassoSubmitting(true);
            try {
              await onApplyLassoPoints(sourceUrl, lassoPoints);
              onClose();
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "手动取人失败");
            } finally {
              setLassoSubmitting(false);
            }
          }}
          className="inline-flex h-9 items-center rounded-[6px] bg-[#38261B] px-5 text-[13.5px] font-medium text-[#FDFBF8] hover:bg-[#4B3426] disabled:opacity-45"
        >
          {lassoSubmitting ? "正在提取..." : "提取选区内人物"}
        </button>
      </div>
    </div>
  );
}

export function ShiguangCanvasModals({
  modal,
  order,
  assets,
  gazeSummary,
  onClose,
  onUpdateEyes,
  onApplyLassoPoints,
}: {
  readonly modal:
    | { readonly kind: "eye" }
    | { readonly kind: "lasso"; readonly sourceUrl: string; readonly sourceTitle: string }
    | { readonly kind: "zoom"; readonly title: string; readonly imageUrl: string; readonly darkChecker?: boolean };
  readonly order: ShiguangOrderState;
  readonly assets: ResolvedShiguangAssets;
  readonly gazeSummary: GazeVectorSummary | null;
  readonly onClose: () => void;
  readonly onUpdateEyes: (eyesIn: NormalizedPoint | null, eyesOut: NormalizedPoint | null) => void;
  readonly onApplyLassoPoints: (sourceUrl: string, points: readonly NormalizedPoint[]) => Promise<void>;
}) {
  const eyeCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (modal.kind !== "eye" || !eyeCanvasRef.current) return;
    renderShiguangSceneToCanvas(eyeCanvasRef.current, "vertical", order, assets, {
      showGazeGuide: true,
    });
  }, [modal.kind, order, assets]);

  if (modal.kind === "lasso") {
    return (
      <LassoModalBody
        key={modal.sourceUrl}
        sourceUrl={modal.sourceUrl}
        sourceTitle={modal.sourceTitle}
        onClose={onClose}
        onApplyLassoPoints={onApplyLassoPoints}
      />
    );
  }

  if (modal.kind === "zoom") {
    return (
      <div className="flex max-h-[92vh] w-full max-w-[1360px] flex-col overflow-hidden rounded-[12px] border border-[#DDD3C6] bg-[#FDFBF8] text-[#2E221B] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#E5DDD2] px-6 py-3.5">
          <h3 className="text-[16px] font-semibold text-[#241A14]">{modal.title}</h3>
          <button type="button" onClick={onClose} className="rounded-[6px] p-1.5 text-[#6E5E53] hover:bg-[#EFE9E0]">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div
          className={`flex-1 overflow-auto p-6 flex items-center justify-center ${modal.darkChecker ? "bg-[#B9AFA5]" : "bg-[#221C18]"}`}
        >
          <img
            src={modal.imageUrl}
            alt={modal.title}
            className="max-h-[78vh] w-auto max-w-full rounded-[4px] shadow-lg object-contain"
          />
        </div>
      </div>
    );
  }

  const handleEyeCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const c = eyeCanvasRef.current;
    if (!c) return;
    const rect = c.getBoundingClientRect();
    const px = ((e.clientX - rect.left) * c.width) / rect.width;
    const py = ((e.clientY - rect.top) * c.height) / rect.height;
    const g = computeSceneGeometry(c.width, c.height, order, assets);

    if (px >= g.photoX && px <= g.photoX + g.photoW && py >= g.photoY && py <= g.photoY + g.photoH) {
      const rawU = (px - g.photoX) / Math.max(1, g.photoW);
      const u = order.faceDirection === "left" ? 1 - rawU : rawU;
      const v = (py - g.photoY) / Math.max(1, g.photoH);
      onUpdateEyes({ u: Math.min(1, Math.max(0, u)), v: Math.min(1, Math.max(0, v)) }, order.eyesOut);
      return;
    }

    if (
      g.figW > 0 &&
      g.figH > 0 &&
      px >= g.figX &&
      px <= g.figX + g.figW &&
      py >= g.figY &&
      py <= g.figY + g.figH
    ) {
      if (!order.eyesIn) {
        toast.warning("请先点击左侧画框内指定主角的双眼中点，再点框外人物眼睛");
        return;
      }
      const rawU = (px - g.figX) / Math.max(1, g.figW);
      const u = order.placement.mirror ? 1 - rawU : rawU;
      const v = (py - g.figY) / Math.max(1, g.figH);
      onUpdateEyes(order.eyesIn, { u: Math.min(1, Math.max(0, u)), v: Math.min(1, Math.max(0, v)) });
      return;
    }

    toast.info("请点击画框内主角的眼睛，或右侧框外人物的眼睛");
  };

  return (
    <div className="flex max-h-[90vh] w-full max-w-[780px] flex-col overflow-hidden rounded-[12px] border border-[#DDD3C6] bg-[#FDFBF8] text-[#2E221B] shadow-2xl">
      <div className="flex items-center justify-between border-b border-[#E5DDD2] px-6 py-4">
        <div>
          <h3 className="text-[18px] font-semibold text-[#241A14]">视线对望定位</h3>
          <p className="text-[13px] text-[#6E5E53]">
            先点左侧画框内主角的双眼中点（暖金点），再点右侧框外真人的眼睛（青蓝点）。导出成片绝不含标线。
          </p>
        </div>
        <button type="button" onClick={onClose} className="rounded-[6px] p-1.5 text-[#6E5E53] hover:bg-[#EFE9E0]">
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="flex flex-1 flex-col items-center justify-center overflow-auto bg-[#EFEAE2] p-5">
        <canvas
          ref={eyeCanvasRef}
          width={960}
          height={1200}
          onClick={handleEyeCanvasClick}
          className="max-h-[60vh] w-auto cursor-crosshair rounded-[6px] border border-[#D4C8BA] shadow-md"
        />
        {gazeSummary && (
          <p className="mt-3 text-[13px] text-[#5C4B3F]">{gazeSummary.summaryLine}</p>
        )}
      </div>
      <div className="flex items-center justify-between border-t border-[#E5DDD2] px-6 py-3.5 bg-[#FDFBF8]">
        <button
          type="button"
          onClick={() => onUpdateEyes(null, null)}
          className="inline-flex h-9 items-center gap-1.5 rounded-[6px] border border-[#D4C8BA] px-3.5 text-[13px] text-[#5C4B3F] hover:bg-[#F3EDE4]"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>清除重标</span>
        </button>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-9 items-center rounded-[6px] bg-[#38261B] px-5 text-[13.5px] font-medium text-[#FDFBF8] hover:bg-[#4B3426]"
        >
          完成定位
        </button>
      </div>
    </div>
  );
}
