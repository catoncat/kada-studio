"use client";

import React, { useState } from "react";
import { AlertTriangle, CheckCircle2, Crosshair, Download, FolderOutput, RotateCcw, Sparkles, Upload } from "lucide-react";
import { SHIGUANG_INK_OPTIONS, SHIGUANG_SIGNATURE_FONTS, SHIGUANG_SIGNATURE_PRESETS } from "@/data/shiguang-catalog";
import { INPUT_FIELD, SECTION_LABEL, type ShiguangStepControlsProps } from "./ShiguangStepControlsTypes";
import { CompactSlider, SegmentedPills, WarmCheckToggle } from "./ShiguangWarmPrimitives";

const SERIF = { fontFamily: '"Songti SC", "STSong", "Noto Serif CJK SC", serif' };

export function ShiguangStepFinishControls(props: ShiguangStepControlsProps) {
  const { stepId, order, jevState } = props;
  const [localRiskAck, setLocalRiskAck] = useState(false);

  const riskAck = props.riskAckChecked !== undefined ? props.riskAckChecked : localRiskAck;
  const setRiskAck = (checked: boolean) => {
    if (props.onToggleRiskAck) props.onToggleRiskAck(checked);
    else setLocalRiskAck(checked);
  };

  const blockingItems = props.preflightItems.filter((i) => i.status === "block");
  const warningMessages: { readonly id: string; readonly title: string; readonly detail: string }[] = props.preflightItems
    .filter((i) => i.status === "warn")
    .map((i) => ({ id: i.id, title: i.label, detail: i.detail }));

  if (jevState?.cutoutQc?.available && jevState.cutoutQc.passed === false) {
    warningMessages.push({
      id: "jev-cutout",
      title: "抠图边缘质检提醒",
      detail: jevState.cutoutQc.issues?.[0] || "建议切至纯黑/纯白底查边，或改用「AI 锁姿精抠」。",
    });
  }
  if (jevState?.gazeQc?.available && jevState.gazeQc.passed === false) {
    warningMessages.push({
      id: "jev-gaze",
      title: "视线方向质检提醒",
      detail: jevState.gazeQc.issues?.[0] || "框外人物视线可能未朝向画框内主角，请核对眼神。",
    });
  }

  const hasBlocks = blockingItems.length > 0;
  const hasWarnings = warningMessages.length > 0;
  const canExportZip = !props.exportBusy && !hasBlocks && (!hasWarnings || riskAck);
  const sigFollowCopyInk = order.signature.kind === "none" ? true : order.signature.followCopyInk;

  return (
    <>
      {stepId === "gaze-shadow" && (
        <div className="space-y-4">
          <h3 className="text-[17px] font-semibold text-[#241A14]" style={SERIF}>04 视线与空间光影</h3>

          <div className="rounded-[8px] border border-[#E5DDD2] bg-[#FAF7F2] p-3.5 space-y-2.5">
            <div className="text-[14px] font-semibold text-[#261B14]">跨时空对望视线</div>
            <p className="text-[13px] leading-[1.45] text-[#6E5E53]">
              请在画布确认画内主角眼位与框外人物眼位；若框外人仍直视镜头，可使用 AI 只修框外视线。
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={!order.mainPhotoUrl || !order.faceDirection}
                onClick={props.onOpenEyeModal}
                className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-[6px] border border-[#D4C8BA] bg-[#FFFFFF] px-2.5 text-[13px] font-medium text-[#2E221B] hover:border-[#895533] disabled:opacity-45"
              >
                <Crosshair className="h-3.5 w-3.5 text-[#895533]" />
                <span>在画布微调眼位</span>
              </button>
              <button
                type="button"
                disabled={order.figureSource === "none" || !order.cutoutDataUrl || Boolean(props.aiBusyLabel)}
                onClick={props.onRunAiGazeFix}
                className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-[6px] bg-[#38261B] px-2.5 text-[13px] font-medium text-[#FDFBF8] hover:bg-[#4B3426] disabled:opacity-45"
              >
                <Sparkles className="h-3.5 w-3.5 text-[#F3D2A2]" />
                <span>{props.aiBusyLabel || "AI 只修框外视线"}</span>
              </button>
            </div>
          </div>

          <div className="space-y-3 border-t border-[#E6DDD2] pt-3">
            <div className="flex items-center justify-between">
              <span className="text-[14px] font-semibold text-[#261B14]">三层落地投影与环境融光</span>
              <button
                type="button"
                onClick={() => props.onPatchOrder({ shadows: { contactStrength: 82, castStrength: 68, wallStrength: 55, ambientTintStrength: 7 } })}
                className="text-[13px] text-[#895533] hover:underline"
              >
                恢复默认
              </button>
            </div>

            <CompactSlider label="鞋底接触实影（防漂浮）" value={order.shadows.contactStrength} min={0} max={100} unit="%" onChange={(v) => props.onPatchOrder({ shadows: { ...order.shadows, contactStrength: v } })} />
            <CompactSlider label="顺光地面柔和斜影" value={order.shadows.castStrength} min={0} max={100} unit="%" onChange={(v) => props.onPatchOrder({ shadows: { ...order.shadows, castStrength: v } })} />
            <CompactSlider label="靠墙漫反射侧影" value={order.shadows.wallStrength} min={0} max={100} unit="%" onChange={(v) => props.onPatchOrder({ shadows: { ...order.shadows, wallStrength: v } })} />
            <CompactSlider label="人物环境色温微融" value={order.shadows.ambientTintStrength} min={0} max={25} unit="%" onChange={(v) => props.onPatchOrder({ shadows: { ...order.shadows, ambientTintStrength: v } })} />
          </div>
        </div>
      )}

      {stepId === "signature-mount" && (
        <div className="space-y-3.5">
          <div className="flex items-center justify-between">
            <h3 className="text-[17px] font-semibold text-[#241A14]" style={SERIF}>05 艺术签名与贴合</h3>
            <button type="button" onClick={props.onOpenSigPresetsModal} className="text-[13px] font-medium text-[#895533] hover:underline">
              16款实样选款
            </button>
          </div>

          <SegmentedPills<"font" | "uploaded" | "none">
            ariaLabel="签名来源"
            columns={3}
            value={order.signature.kind}
            onChange={(k) => {
              if (k === "none") props.onPatchOrder({ signature: { kind: "none" } });
              else if (k === "font") props.onUpdateFontSignature(order.customerName.trim(), "zhimangxing", "A03", true);
              else props.onPatchOrder({ signature: { kind: "uploaded", imageDataUrl: "", sourceName: "", followCopyInk: true } });
            }}
            options={[{ value: "font", label: "手写字库直出" }, { value: "uploaded", label: "白纸签名拍照提墨" }, { value: "none", label: "不署名" }]}
          />

          {order.signature.kind === "font" && (
            <div className="space-y-2.5 rounded-[8px] border border-[#E5DDD2] bg-[#FAF7F2] p-3">
              <div>
                <label className={SECTION_LABEL} htmlFor="sg-sig-text">落款文字</label>
                <input
                  id="sg-sig-text"
                  type="text"
                  maxLength={12}
                  value={order.signature.text}
                  onChange={(e) => {
                    if (order.signature.kind === "font") {
                      props.onUpdateFontSignature(e.target.value, order.signature.fontId, order.signature.presetId, order.signature.followCopyInk);
                    }
                  }}
                  placeholder="输入客户姓名（留空则画面不落款）"
                  className={INPUT_FIELD}
                />
                {order.signature.text.trim().length > 5 && (
                  <p className="mt-1 text-[13px] text-[#8B5A2B]">签名超过 5 字，建议适当缩小「签名缩放」以避开中缝安全区。</p>
                )}
              </div>

              <div className="space-y-1">
                <span className={SECTION_LABEL}>字体风格</span>
                <div className="grid grid-cols-2 gap-1.5">
                  {SHIGUANG_SIGNATURE_FONTS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        if (order.signature.kind === "font") {
                          props.onUpdateFontSignature(order.signature.text, f.id, order.signature.presetId, order.signature.followCopyInk);
                        }
                      }}
                      className={`rounded-[6px] border px-2 py-1.5 text-[13px] font-medium ${order.signature.kind === "font" && order.signature.fontId === f.id ? "border-[#895533] bg-[#FFFFFF] text-[#241A14]" : "border-[#E1D8CC] bg-[#FAF6F0] text-[#6A5A4E] hover:border-[#BFA892]"}`}
                    >
                      {f.name}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <span className={SECTION_LABEL}>签名气质</span>
                <div className="grid grid-cols-2 gap-1.5">
                  {SHIGUANG_SIGNATURE_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        if (order.signature.kind === "font") {
                          props.onUpdateFontSignature(order.signature.text, order.signature.fontId, p.id, order.signature.followCopyInk);
                        }
                      }}
                      className={`rounded-[6px] border px-2 py-1.5 text-[13px] ${order.signature.kind === "font" && order.signature.presetId === p.id ? "border-[#895533] bg-[#FFFFFF] font-medium text-[#241A14]" : "border-[#E1D8CC] bg-[#FAF6F0] text-[#6A5A4E] hover:border-[#BFA892]"}`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {order.signature.kind === "uploaded" && (
            <label className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-[8px] border border-dashed border-[#C7B8A6] bg-[#FAF6F0] p-3.5 text-center hover:border-[#895533]">
              <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) props.onUploadPaperOrPngSignature(f); e.target.value = ""; }} />
              <Upload className="h-4 w-4 text-[#895533]" />
              <span className="text-[13px] font-medium text-[#2E221B]">{order.signature.sourceName || "上传白纸黑字拍照或透明底原签"}</span>
            </label>
          )}

          {order.signature.kind !== "none" && (
            <WarmCheckToggle
              checked={sigFollowCopyInk}
              onChange={(checked) => {
                if (order.signature.kind === "font") props.onUpdateFontSignature(order.signature.text, order.signature.fontId, order.signature.presetId, checked);
                else if (order.signature.kind === "uploaded") props.onPatchOrder({ signature: { ...order.signature, followCopyInk: checked } });
              }}
              label="签名墨色随墙面冷暖融合"
            />
          )}

          <div className="space-y-1.5 border-t border-[#E6DDD2] pt-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-semibold text-[#2E221B]">文案墨色</span>
              <button type="button" onClick={props.onResetMountToPreset} className="inline-flex items-center gap-1 text-[13px] text-[#895533] hover:underline">
                <RotateCcw className="h-3.5 w-3.5" />
                <span>还原透视默认</span>
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {SHIGUANG_INK_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => props.onPatchOrder({ mount: { ...order.mount, inkChoice: opt.value } })}
                  className={`flex items-center gap-1.5 rounded-[6px] border px-2 py-1.5 text-left text-[13px] ${order.mount.inkChoice === opt.value ? "border-[#895533] bg-[#FBF4EC] font-medium text-[#241A14]" : "border-[#E1D8CC] bg-[#FFFFFF] text-[#5B4C41] hover:border-[#BFA892]"}`}
                >
                  <span
                    aria-hidden="true"
                    className="h-3.5 w-3.5 shrink-0 rounded-full border border-[#CFC3B5]"
                    style={{ background: opt.value.startsWith("#") ? opt.value : opt.value === "auto" ? "linear-gradient(135deg, #3A2A1F 50%, #E7D2B5 50%)" : "#895533" }}
                  />
                  <span className="truncate">{opt.label.replace("（推荐）", "")}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2 border-t border-[#E6DDD2] pt-2.5">
            <CompactSlider label="左墙透视倾角" value={order.mount.angleDeg} min={-3} max={3} step={0.1} formatValue={(v) => `${v.toFixed(1)}°`} onChange={(v) => props.onPatchOrder({ mount: { ...order.mount, angleDeg: v } })} />
            <CompactSlider label="文案水平偏移" value={order.mount.shiftPct} min={-6} max={6} step={0.5} formatValue={(v) => `${v.toFixed(1)}%`} onChange={(v) => props.onPatchOrder({ mount: { ...order.mount, shiftPct: v } })} />
            <CompactSlider label="文案垂直偏移" value={order.mount.verticalShiftPct ?? 0} min={-8} max={8} step={0.5} formatValue={(v) => `${v.toFixed(1)}%`} onChange={(v) => props.onPatchOrder({ mount: { ...order.mount, verticalShiftPct: v } })} />
            <CompactSlider label="文案等比缩放" value={order.mount.scalePct} min={85} max={115} unit="%" onChange={(v) => props.onPatchOrder({ mount: { ...order.mount, scalePct: v } })} />
            {order.signature.kind !== "none" && (
              <>
                <CompactSlider label="签名水平微调" value={order.mount.sigOffsetXPct ?? 0} min={-12} max={12} step={0.5} formatValue={(v) => `${v.toFixed(1)}%`} onChange={(v) => props.onPatchOrder({ mount: { ...order.mount, sigOffsetXPct: v } })} />
                <CompactSlider label="签名垂直微调" value={order.mount.sigOffsetYPct ?? 0} min={-10} max={10} step={0.5} formatValue={(v) => `${v.toFixed(1)}%`} onChange={(v) => props.onPatchOrder({ mount: { ...order.mount, sigOffsetYPct: v } })} />
                <CompactSlider label="签名缩放" value={order.mount.sigScalePct ?? 100} min={60} max={140} unit="%" onChange={(v) => props.onPatchOrder({ mount: { ...order.mount, sigScalePct: v } })} />
              </>
            )}
            <div className="pt-1">
              <WarmCheckToggle checked={Boolean(props.showSeamGuide)} onChange={(checked) => props.onToggleSeamGuide?.(checked)} label="显示相册中缝 ±108px 安全禁区" />
            </div>
          </div>
        </div>
      )}

      {stepId === "export" && (
        <div className="space-y-3.5">
          <h3 className="text-[17px] font-semibold text-[#241A14]" style={SERIF}>06 交付质检与导出</h3>

          {!hasBlocks && !hasWarnings && (
            <div className="flex items-center gap-2.5 rounded-[8px] border border-[#BFD9C3] bg-[#F1F9F2] px-3.5 py-3 text-[13.5px] font-semibold text-[#245A2E]">
              <CheckCircle2 className="h-5 w-5 shrink-0 text-[#3F7A49]" />
              <span>全部质检通过，可直接一键导出</span>
            </div>
          )}

          {hasBlocks && (
            <div className="space-y-1.5">
              {blockingItems.map((item) => (
                <div key={item.id} className="rounded-[7px] border border-[#E0A99F] bg-[#FDF1EF] px-3 py-2 text-[13px] text-[#8B2E22]">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </div>
                  <p className="mt-0.5 text-[13px]">{item.detail}</p>
                </div>
              ))}
            </div>
          )}

          {hasWarnings && (
            <div className="space-y-2 rounded-[8px] border border-[#E2C89E] bg-[#FCF7ED] p-3 text-[#7D4F18]">
              <div className="space-y-1.5">
                {warningMessages.map((w) => (
                  <div key={w.id} className="text-[13px]">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span>{w.title}</span>
                    </div>
                    <p className="mt-0.5 text-[13px] opacity-90">{w.detail}</p>
                  </div>
                ))}
              </div>
              {!hasBlocks && (
                <div className="border-t border-[#E8D5B3] pt-2">
                  <WarmCheckToggle tone="green" checked={riskAck} onChange={setRiskAck} label="已核实上述风险提示，确认按当前画面导出" />
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap gap-1.5">
            {order.mainPhotoUrl && (
              <button type="button" onClick={() => props.onOpenProofZoom("main")} className="rounded-[5px] border border-[#D8CEC1] bg-[#FFFFFF] px-2.5 py-1 text-[13px] text-[#3A2A1F] hover:border-[#895533]">对照原片</button>
            )}
            {order.copy.kind !== "none" && (
              <button type="button" onClick={() => props.onOpenProofZoom("copy")} className="rounded-[5px] border border-[#D8CEC1] bg-[#FFFFFF] px-2.5 py-1 text-[13px] text-[#3A2A1F] hover:border-[#895533]">对照文案原稿</button>
            )}
            {order.signature.kind !== "none" && (
              <button type="button" onClick={() => props.onOpenProofZoom("sig")} className="rounded-[5px] border border-[#D8CEC1] bg-[#FFFFFF] px-2.5 py-1 text-[13px] text-[#3A2A1F] hover:border-[#895533]">对照签名笔迹</button>
            )}
          </div>

          <div className="rounded-[8px] border border-[#E5DDD2] bg-[#FAF7F2] px-3 py-2.5 space-y-1 text-[13px] text-[#4A3A30] tabular-nums">
            <div className="font-semibold text-[#261B14]">印刷交付文件清单</div>
            <div>01-无字摆台-20x25cm.jpg · 2400×3000</div>
            <div>02-相册跨页-60x30cm.jpg · 7200×3600 · sRGB 120px/cm</div>
          </div>

          {props.lastExportReceipt && (
            <div className="rounded-[7px] border border-[#BFD9C3] bg-[#F3FAF4] px-3 py-2 text-[13px] text-[#265930]">{props.lastExportReceipt}</div>
          )}

          <div className="space-y-2 pt-0.5">
            <button
              type="button"
              disabled={!canExportZip}
              onClick={props.onExportZip}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-[7px] bg-[#38261B] px-4 text-[14px] font-semibold text-[#FDFBF8] hover:bg-[#4B3426] disabled:opacity-45"
            >
              <Download className="h-4 w-4" />
              <span>{props.exportBusy ? "正在合成校验 sRGB 120px/cm..." : "一键导出双图印刷包 ZIP"}</span>
            </button>

            <div className="grid grid-cols-3 gap-1.5">
              <button type="button" disabled={props.exportBusy || hasBlocks} onClick={() => props.onExportSingleJpg("vertical")} className="h-9 rounded-[6px] border border-[#D4C8BA] bg-[#FFFFFF] px-1 text-[13px] font-medium text-[#3A2A1F] hover:border-[#895533] disabled:opacity-45">单下竖版</button>
              <button type="button" disabled={props.exportBusy || hasBlocks} onClick={() => props.onExportSingleJpg("crosspage")} className="h-9 rounded-[6px] border border-[#D4C8BA] bg-[#FFFFFF] px-1 text-[13px] font-medium text-[#3A2A1F] hover:border-[#895533] disabled:opacity-45">单下跨页</button>
              <button type="button" disabled={props.exportBusy || hasBlocks} onClick={props.onSaveToKadaDeliverables} className="inline-flex h-9 items-center justify-center gap-1 rounded-[6px] border border-[#B89B7E] bg-[#F7EFE5] px-1 text-[13px] font-medium text-[#6B4226] hover:bg-[#EFE2D2] disabled:opacity-45">
                <FolderOutput className="h-3.5 w-3.5 shrink-0" />
                <span>推入成片墙</span>
              </button>
            </div>

            {props.onNextCustomerWithRecipe && (
              <button type="button" onClick={props.onNextCustomerWithRecipe} className="h-9 w-full rounded-[6px] border border-[#D4C8BA] bg-[#FAF6F0] text-[13px] font-medium text-[#3A2A1F] hover:border-[#895533]">
                保留当前配方 · 换下一单客片
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
