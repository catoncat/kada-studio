"use client";

import React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Crosshair,
  Download,
  FolderOutput,
  RotateCcw,
  Sparkles,
  Upload,
} from "lucide-react";
import {
  isShiguangSignatureFontId,
  isShiguangSignaturePresetId,
  SHIGUANG_INK_OPTIONS,
  SHIGUANG_SIGNATURE_FONTS,
  SHIGUANG_SIGNATURE_PRESETS,
} from "@/data/shiguang-catalog";
import { INPUT_FIELD, SECTION_LABEL, type ShiguangStepControlsProps } from "./ShiguangStepControlsTypes";

export function ShiguangStepFinishControls(props: ShiguangStepControlsProps) {
  const { stepId, order } = props;

  return (
    <>
      {/* STEP 4: GAZE & 3-LAYER SHADOWS */}
      {stepId === "gaze-shadow" && (
        <div className="space-y-4">
          <h3
            className="text-[18px] font-semibold text-[#241A14]"
            style={{ fontFamily: '"Songti SC", "STSong", "Noto Serif CJK SC", serif' }}
          >
            04 视线与空间光影
          </h3>

          <div className="rounded-[8px] border border-[#E5DDD2] bg-[#FAF7F2] p-3.5 space-y-2.5">
            <div className="text-[14px] font-semibold text-[#261B14]">跨时空对望视线</div>
            <p className="text-[13px] text-[#6E5E53]">
              {props.gazeSummary
                ? props.gazeSummary.summaryLine
                : "标出画框内主角双眼中点与框外人物眼位，若框外人仍看镜头可一键 AI 定向纠偏。"}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={!order.mainPhotoUrl || !order.faceDirection}
                onClick={props.onOpenEyeModal}
                className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-[6px] border border-[#D4C8BA] bg-[#FFFFFF] px-3 text-[13px] font-medium text-[#2E221B] hover:border-[#895533] disabled:opacity-45"
              >
                <Crosshair className="h-3.5 w-3.5 text-[#895533]" />
                <span>标定眼睛位置</span>
              </button>
              <button
                type="button"
                disabled={order.figureSource === "none" || !order.cutoutDataUrl || Boolean(props.aiBusyLabel)}
                onClick={props.onRunAiGazeFix}
                className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-[6px] bg-[#38261B] px-3 text-[13px] font-medium text-[#FDFBF8] hover:bg-[#4B3426] disabled:opacity-45"
              >
                <Sparkles className="h-3.5 w-3.5 text-[#F3D2A2]" />
                <span>{props.aiBusyLabel || "AI 修框外视线"}</span>
              </button>
            </div>
          </div>

          <div className="space-y-3 border-t border-[#E6DDD2] pt-3">
            <div className="flex items-center justify-between">
              <span className="text-[14px] font-semibold text-[#261B14]">三层落地投影与环境融光</span>
              <button
                type="button"
                onClick={() =>
                  props.onPatchOrder({
                    shadows: { contactStrength: 82, castStrength: 68, wallStrength: 55, ambientTintStrength: 7 },
                  })
                }
                className="text-[12.5px] text-[#895533] hover:underline"
              >
                恢复默认
              </button>
            </div>

            {([
              { key: "contactStrength", label: "鞋底接触实影（防漂浮）", max: 100 },
              { key: "castStrength", label: "顺光地面柔和斜影", max: 100 },
              { key: "wallStrength", label: "靠墙漫反射侧影", max: 100 },
              { key: "ambientTintStrength", label: "人物环境色温微融", max: 25 },
            ] as const).map((item) => {
              const k = item.key;
              return (
                <div key={item.key}>
                  <div className="flex justify-between text-[13px] text-[#4A3A30]">
                    <span>{item.label}</span>
                    <span className="tabular-nums">{order.shadows[k]}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={item.max}
                    value={order.shadows[k]}
                    onChange={(e) =>
                      props.onPatchOrder({
                        shadows: { ...order.shadows, [k]: Number(e.target.value) },
                      })
                    }
                    className="w-full accent-[#724628]"
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* STEP 5: SIGNATURE & LEFT WALL MOUNT */}
      {stepId === "signature-mount" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3
              className="text-[18px] font-semibold text-[#241A14]"
              style={{ fontFamily: '"Songti SC", "STSong", "Noto Serif CJK SC", serif' }}
            >
              05 艺术签名与贴合
            </h3>
            <button type="button" onClick={props.onOpenSigPresetsModal} className="text-[13px] text-[#895533] hover:underline">
              签名选款
            </button>
          </div>

          <select
            value={order.signature.kind}
            onChange={(e) => {
              const k = e.target.value;
              if (k === "none") props.onPatchOrder({ signature: { kind: "none" } });
              else if (k === "font") {
                props.onUpdateFontSignature("", "zhimangxing", "A03", true);
              } else {
                props.onPatchOrder({
                  signature: { kind: "uploaded", imageDataUrl: "", sourceName: "", followCopyInk: true },
                });
              }
            }}
            className={INPUT_FIELD}
          >
            <option value="font">书法手写字库生成签名（推荐）</option>
            <option value="uploaded">白纸手写拍照提墨 / 导入透明原签</option>
            <option value="none">不署名</option>
          </select>

          {order.signature.kind === "font" && (
            <div className="space-y-2.5 rounded-[8px] border border-[#E5DDD2] bg-[#FAF7F2] p-3">
              <input
                type="text"
                maxLength={12}
                value={order.signature.text}
                onChange={(e) =>
                  props.onUpdateFontSignature(
                    e.target.value,
                    order.signature.kind === "font" ? order.signature.fontId : "zhimangxing",
                    order.signature.kind === "font" ? order.signature.presetId : "A03",
                    order.signature.kind === "font" ? order.signature.followCopyInk : true,
                  )
                }
                placeholder="输入客户姓名（留空则画面不落款）"
                className={INPUT_FIELD}
              />
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={order.signature.fontId}
                  onChange={(e) => {
                    if (order.signature.kind === "font" && isShiguangSignatureFontId(e.target.value)) {
                      props.onUpdateFontSignature(
                        order.signature.text,
                        e.target.value,
                        order.signature.presetId,
                        order.signature.followCopyInk,
                      );
                    }
                  }}
                  className={INPUT_FIELD}
                >
                  {SHIGUANG_SIGNATURE_FONTS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
                <select
                  value={order.signature.presetId}
                  onChange={(e) => {
                    if (order.signature.kind === "font" && isShiguangSignaturePresetId(e.target.value)) {
                      props.onUpdateFontSignature(
                        order.signature.text,
                        order.signature.fontId,
                        e.target.value,
                        order.signature.followCopyInk,
                      );
                    }
                  }}
                  className={INPUT_FIELD}
                >
                  {SHIGUANG_SIGNATURE_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {order.signature.kind === "uploaded" && (
            <div className="space-y-2">
              <label className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-[8px] border border-dashed border-[#C7B8A6] bg-[#FAF6F0] p-4 text-center hover:border-[#895533]">
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) props.onUploadPaperOrPngSignature(f);
                    e.target.value = "";
                  }}
                />
                <Upload className="h-4 w-4 text-[#895533]" />
                <span className="text-[13.5px] font-medium text-[#2E221B]">
                  {order.signature.sourceName ? `已提取：${order.signature.sourceName}` : "上传白纸手写照片或透明 PNG 原签"}
                </span>
                <span className="text-[12px] text-[#78675B]">自动去除纸张底色与手机拍照阴影</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[#3A2A1F]">
                <input
                  type="checkbox"
                  checked={order.signature.followCopyInk}
                  onChange={(e) =>
                    order.signature.kind === "uploaded" &&
                    props.onPatchOrder({
                      signature: { ...order.signature, followCopyInk: e.target.checked },
                    })
                  }
                  className="h-3.5 w-3.5 accent-[#724628]"
                />
                <span>让签名墨色自动跟随左墙文案</span>
              </label>
            </div>
          )}

          <div className="space-y-2.5 border-t border-[#E6DDD2] pt-3.5">
            <div className="flex items-center justify-between">
              <span className="text-[14px] font-semibold text-[#261B14]">左墙透视贴合</span>
              <button
                type="button"
                onClick={props.onResetMountToPreset}
                className="inline-flex items-center gap-1 text-[12.5px] text-[#895533] hover:underline"
              >
                <RotateCcw className="h-3 w-3" />
                <span>还原官配</span>
              </button>
            </div>

            <div>
              <label className={SECTION_LABEL}>文案与落款墨色</label>
              <select
                value={order.mount.inkChoice}
                onChange={(e) => props.onPatchOrder({ mount: { ...order.mount, inkChoice: e.target.value } })}
                className={INPUT_FIELD}
              >
                {SHIGUANG_INK_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="flex justify-between text-[13px] text-[#4A3A30]">
                <span>随墙面倾角</span>
                <span className="tabular-nums">{order.mount.angleDeg.toFixed(1)}°</span>
              </div>
              <input
                type="range"
                min={-3}
                max={3}
                step={0.1}
                value={order.mount.angleDeg}
                onChange={(e) => props.onPatchOrder({ mount: { ...order.mount, angleDeg: Number(e.target.value) } })}
                className="w-full accent-[#724628]"
              />
            </div>

            <div>
              <div className="flex justify-between text-[13px] text-[#4A3A30]">
                <span>整组水平偏移</span>
                <span className="tabular-nums">{order.mount.shiftPct.toFixed(1)}%</span>
              </div>
              <input
                type="range"
                min={-6}
                max={6}
                step={0.5}
                value={order.mount.shiftPct}
                onChange={(e) => props.onPatchOrder({ mount: { ...order.mount, shiftPct: Number(e.target.value) } })}
                className="w-full accent-[#724628]"
              />
            </div>

            <div>
              <div className="flex justify-between text-[13px] text-[#4A3A30]">
                <span>文案等比缩放</span>
                <span className="tabular-nums">{order.mount.scalePct}%</span>
              </div>
              <input
                type="range"
                min={85}
                max={115}
                value={order.mount.scalePct}
                onChange={(e) => props.onPatchOrder({ mount: { ...order.mount, scalePct: Number(e.target.value) } })}
                className="w-full accent-[#724628]"
              />
            </div>
          </div>
        </div>
      )}

      {/* STEP 6: PREFLIGHT & EXPORT */}
      {stepId === "export" && (
        <div className="space-y-4">
          <h3
            className="text-[18px] font-semibold text-[#241A14]"
            style={{ fontFamily: '"Songti SC", "STSong", "Noto Serif CJK SC", serif' }}
          >
            06 交付质检与导出
          </h3>

          <div className="space-y-2">
            {props.preflightItems.map((item) => (
              <div
                key={item.id}
                className={`rounded-[7px] border px-3 py-2 text-[13px] ${
                  item.status === "block"
                    ? "border-[#E0A99F] bg-[#FDF1EF] text-[#8B2E22]"
                    : item.status === "warn"
                      ? "border-[#E2C89E] bg-[#FCF7ED] text-[#7D4F18]"
                      : "border-[#CCE0CF] bg-[#F3FAF4] text-[#265930]"
                }`}
              >
                <div className="flex items-center gap-1.5 font-semibold">
                  {item.status === "pass" ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>{item.label}</span>
                </div>
                <p className="mt-0.5 text-[12.5px] opacity-90">{item.detail}</p>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {order.mainPhotoUrl && (
              <button
                type="button"
                onClick={() => props.onOpenProofZoom("main")}
                className="rounded-[5px] border border-[#D8CEC1] bg-[#FFFFFF] px-2.5 py-1 text-[12.5px] text-[#3A2A1F] hover:border-[#895533]"
              >
                对照原片
              </button>
            )}
            {order.copy.kind !== "none" && (
              <button
                type="button"
                onClick={() => props.onOpenProofZoom("copy")}
                className="rounded-[5px] border border-[#D8CEC1] bg-[#FFFFFF] px-2.5 py-1 text-[12.5px] text-[#3A2A1F] hover:border-[#895533]"
              >
                对照文案原稿
              </button>
            )}
            {order.signature.kind !== "none" && (
              <button
                type="button"
                onClick={() => props.onOpenProofZoom("sig")}
                className="rounded-[5px] border border-[#D8CEC1] bg-[#FFFFFF] px-2.5 py-1 text-[12.5px] text-[#3A2A1F] hover:border-[#895533]"
              >
                对照签名笔迹
              </button>
            )}
          </div>

          <div className="rounded-[8px] border border-[#E5DDD2] bg-[#FAF7F2] p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-semibold text-[#261B14]">出厂前人工终检确认</span>
              <button
                type="button"
                onClick={props.onCheckAllManual}
                className="text-[12.5px] text-[#895533] hover:underline"
              >
                一键全选确认
              </button>
            </div>
            {[
              "框内原片全员无裁切、朝向正确",
              "框外人物眼神自然看向画中本人",
              "竖版无字无签，横版左墙字迹清晰",
              "双图无辅助线残留，可交付送印",
            ].map((label, idx) => (
              <label key={label} className="flex cursor-pointer items-center gap-2 text-[13px] text-[#3E2F25]">
                <input
                  type="checkbox"
                  checked={props.manualChecks[idx]}
                  onChange={(e) => props.onToggleManualCheck(idx, e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#4E8B57]"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>

          <div className="space-y-2 pt-1">
            <button
              type="button"
              disabled={
                props.exportBusy ||
                props.preflightItems.some((i) => i.status === "block") ||
                !props.manualChecks.every(Boolean)
              }
              onClick={props.onExportZip}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-[7px] bg-[#38261B] px-4 text-[14px] font-semibold text-[#FDFBF8] hover:bg-[#4B3426] disabled:opacity-45"
            >
              <Download className="h-4 w-4" />
              <span>{props.exportBusy ? "正在合成校验 sRGB 120px/cm..." : "导出印刷双图 ZIP"}</span>
            </button>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={props.exportBusy || props.preflightItems.some((i) => i.status === "block")}
                onClick={() => props.onExportSingleJpg("vertical")}
                className="h-9 rounded-[6px] border border-[#D4C8BA] bg-[#FFFFFF] text-[12.5px] font-medium text-[#3A2A1F] hover:border-[#895533] disabled:opacity-45"
              >
                单下竖版 JPG
              </button>
              <button
                type="button"
                disabled={props.exportBusy || props.preflightItems.some((i) => i.status === "block")}
                onClick={() => props.onExportSingleJpg("crosspage")}
                className="h-9 rounded-[6px] border border-[#D4C8BA] bg-[#FFFFFF] text-[12.5px] font-medium text-[#3A2A1F] hover:border-[#895533] disabled:opacity-45"
              >
                单下跨页 JPG
              </button>
            </div>

            <button
              type="button"
              disabled={props.exportBusy || props.preflightItems.some((i) => i.status === "block")}
              onClick={props.onSaveToKadaDeliverables}
              className="flex h-9 w-full items-center justify-center gap-1.5 rounded-[6px] border border-[#B89B7E] bg-[#F7EFE5] text-[13px] font-medium text-[#6B4226] hover:bg-[#EFE2D2] disabled:opacity-45"
            >
              <FolderOutput className="h-3.5 w-3.5" />
              <span>
                {props.isOrderBound ? "同步存入 KADA 成片墙与客单目录" : "同步推入 KADA 成片墙"}
              </span>
            </button>
          </div>
        </div>
      )}
    </>
  );
}
