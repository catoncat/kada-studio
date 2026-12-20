"use client";
/* eslint-disable @next/next/no-img-element */

import React, { useState } from "react";
import { AlertTriangle, CheckCircle2, ImagePlus, RotateCcw, Scissors, Sparkles, Upload } from "lucide-react";
import {
  getShiguangCopyByNo,
  getShiguangStyleById,
  SHIGUANG_COPY_TEMPLATES,
  SHIGUANG_FRAME_PRESETS,
  SHIGUANG_POSE_OPTIONS,
  type ShiguangCutoutPreviewBg,
  type ShiguangFrameFitMode,
  type ShiguangOutsideFigureSource,
  type ShiguangPeopleKind,
} from "@/data/shiguang-catalog";
import { INPUT_FIELD, SECTION_LABEL, type ShiguangStepControlsProps } from "./ShiguangStepControlsTypes";
import { CompactSlider, SegmentedPills, WarmCheckToggle } from "./ShiguangWarmPrimitives";

const FIGURE_MODES: readonly {
  readonly value: ShiguangOutsideFigureSource;
  readonly label: string;
  readonly helper: string;
}[] = [
  { value: "ai-matting", label: "AI 锁姿精抠（白纱/全身推荐）", helper: "锁定原片姿态与白纱细节做高保真去背，不改动人物脸型与动作。" },
  { value: "ai", label: "AI 补全身对望（半身照推荐）", helper: "适合半身或非对望角度客片，自动补齐下半身鞋裙并调整眼神望向画框。" },
  { value: "second", label: "直接抠第二张", helper: "从上传的第二张全身参考照直接离线去背取人，适合背景干净的棚拍图。" },
  { value: "first", label: "从主原片取人", helper: "用手动轮廓套索直接从第一张框内原片抠出人物置于框外。" },
  { value: "none", label: "不放人物", helper: "仅保留光影墙、画框与左墙文案，输出极简艺术挂画风格。" },
];

const SERIF = { fontFamily: '"Songti SC", "STSong", "Noto Serif CJK SC", serif' };

export function ShiguangStepEarlyControls(props: ShiguangStepControlsProps) {
  const { stepId, order, jevState } = props;
  const [probedDims, setProbedDims] = useState<{ readonly url: string; readonly w: number; readonly h: number } | null>(null);

  const style = getShiguangStyleById(order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId);
  const rawMatch = order.mainPhotoRawId ? props.rawPool.find((r) => r.id === order.mainPhotoRawId) : undefined;
  const mainDims = rawMatch && rawMatch.width > 0 && rawMatch.height > 0
    ? { w: rawMatch.width, h: rawMatch.height }
    : probedDims && probedDims.url === order.mainPhotoUrl
      ? { w: probedDims.w, h: probedDims.h }
      : null;
  const isLowRes = Boolean(mainDims && (Math.min(mainDims.w, mainDims.h) < 1200 || Math.max(mainDims.w, mainDims.h) < 1600));

  const activeFigureMode = FIGURE_MODES.find((m) => m.value === order.figureSource) ?? FIGURE_MODES[0];
  const copyTemplate = order.copy.kind === "stock" ? getShiguangCopyByNo(order.copy.copyNo) : null;
  const subjectProfile = jevState?.prefill?.subjectProfile;
  const copyMismatchNote = copyTemplate && subjectProfile
    ? copyTemplate.audienceKind === "child" && (subjectProfile === "adult_woman" || subjectProfile === "boy_or_man")
      ? "当前文案偏向儿童成长，若本单为成人写真建议换用「阅己 / 镜遇（女性版）」。"
      : copyTemplate.audienceKind === "adult_woman" && subjectProfile === "young_child"
        ? "当前文案偏向成人女性，若本单为儿童写真建议换用「仰望我的光（孩子版） / 镜遇（孩子版）」。"
        : copyTemplate.audienceKind === "family" && subjectProfile !== "family_group"
          ? "当前文案偏向全家福/亲子，单人写真可改用通用文案。"
          : null
    : null;

  const cutoutQc = jevState?.cutoutQc;
  const showCutoutWarn = Boolean(cutoutQc?.available && (cutoutQc.passed === false || cutoutQc.suggestHighFidelityMatting));

  const handleEdgeRefine = (patch: { shrinkPx?: number; featherPx?: number }) => {
    const next = { shrinkPx: patch.shrinkPx ?? order.edgeRefine.shrinkPx, featherPx: patch.featherPx ?? order.edgeRefine.featherPx };
    if (props.onChangeEdgeRefine) props.onChangeEdgeRefine(next);
    else props.onPatchOrder({ edgeRefine: next });
  };

  return (
    <>
      {stepId === "photo" && (
        <div className="space-y-3.5">
          <div className="flex items-baseline justify-between">
            <h3 className="text-[17px] font-semibold text-[#241A14]" style={SERIF}>01 框内原片</h3>
            {order.mainPhotoUrl && (
              <button type="button" onClick={() => props.onOpenProofZoom("main")} className="text-[13px] text-[#895533] hover:underline">
                查看原片
              </button>
            )}
          </div>

          {order.mainPhotoUrl && !rawMatch && (
            <img
              src={order.mainPhotoUrl}
              alt=""
              className="hidden"
              onLoad={(e) => {
                const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
                if (w > 0 && h > 0) setProbedDims({ url: order.mainPhotoUrl, w, h });
              }}
            />
          )}

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className={SECTION_LABEL} htmlFor="sg-cust-name">客户姓名</label>
              <input id="sg-cust-name" type="text" maxLength={24} value={order.customerName} onChange={(e) => props.onPatchOrder({ customerName: e.target.value })} placeholder="如：林知夏" className={INPUT_FIELD} />
            </div>
            <div>
              <label className={SECTION_LABEL} htmlFor="sg-order-no">订单编号</label>
              <input id="sg-order-no" type="text" maxLength={24} value={order.orderNo} onChange={(e) => props.onPatchOrder({ orderNo: e.target.value })} placeholder="如：SG-2026" className={`${INPUT_FIELD} tabular-nums`} />
            </div>
          </div>

          <label className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-[8px] border border-dashed border-[#C7B8A6] bg-[#FAF6F0] px-3 py-3.5 text-center transition-colors hover:border-[#895533] hover:bg-[#F5EFE6]">
            <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) props.onUploadMainFile(f); e.target.value = ""; }} />
            <Upload className="h-4 w-4 text-[#895533]" />
            <span className="text-[13.5px] font-semibold text-[#2E221B]">{order.mainPhotoName ? `更换原片（${order.mainPhotoName}）` : "＋ 导入第一张高清原片"}</span>
            <span className="text-[13px] text-[#78675B]">墙色保持样片原样 · 2∶3 等比入框</span>
          </label>

          {isLowRes && mainDims && (
            <div className="flex items-start gap-2 rounded-[7px] border border-[#E2C89E] bg-[#FCF7ED] px-3 py-2 text-[13px] text-[#7D4F18]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>当前原片像素偏低（{mainDims.w}×{mainDims.h}），印刷 20×25cm 摆台可能发虚，建议换用高清原图。</span>
            </div>
          )}

          {jevState?.prefill?.available && (
            <div className="rounded-[7px] border border-[#DFD2C0] bg-[#F7F1E8] px-3 py-2 text-[13px] text-[#5B4533]">
              <span className="font-semibold text-[#3C2819]">AI 识图预判：</span>
              <span>{jevState.prefill.summaryNote || "已根据画面自动预填人数与对望朝向建议。"}</span>
            </div>
          )}

          {props.rawPool.length > 0 && (
            <div className="space-y-1">
              <span className={SECTION_LABEL}>客单原片池快捷切换（{props.rawPool.length} 张）</span>
              <div className="grid grid-cols-5 gap-1.5 max-h-28 overflow-y-auto rounded-[6px] border border-[#E6DDD2] bg-[#FAF7F2] p-1.5">
                {props.rawPool.slice(0, 25).map((raw) => (
                  <button
                    key={raw.id}
                    type="button"
                    onClick={() => props.onPickMainFromRaw(raw)}
                    title={raw.name}
                    className={`aspect-square overflow-hidden rounded-[4px] border ${order.mainPhotoRawId === raw.id ? "border-[#895533] ring-2 ring-[#895533]/35" : "border-[#DED4C8]"}`}
                  >
                    <img src={raw.dataUrl} alt={raw.name} className="h-full w-full object-cover" />
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <span className={SECTION_LABEL}>原片人数</span>
            <SegmentedPills<ShiguangPeopleKind>
              ariaLabel="原片人数"
              value={order.peopleKind}
              onChange={(val) => props.onPatchOrder({ peopleKind: val })}
              options={[{ value: "single", label: "单人写真" }, { value: "group", label: "合影 / 全家福" }]}
            />
          </div>

          {order.peopleKind === "group" && (
            <div>
              <label className={SECTION_LABEL} htmlFor="sg-who">合影指定对望主角</label>
              <input id="sg-who" type="text" maxLength={80} value={order.groupProtagonistNote} onChange={(e) => props.onPatchOrder({ groupProtagonistNote: e.target.value })} placeholder="如：左侧穿红色丝绒裙的女孩" className={INPUT_FIELD} />
            </div>
          )}

          <div className="space-y-1.5">
            <span className={SECTION_LABEL}>画内人物朝向与镜像</span>
            <SegmentedPills<"right" | "left">
              ariaLabel="画内人物朝向"
              columns={1}
              value={order.faceDirection === "left" ? "left" : "right"}
              onChange={(val) => props.onPatchOrder({ faceDirection: val })}
              options={[{ value: "right", label: "保持原向（朝右或正面）" }, { value: "left", label: "水平镜像对望（原片朝左）" }]}
            />
            {order.faceDirection === "left" && jevState?.prefill?.hasReadableTextRisk && (
              <div className="flex items-start gap-2 rounded-[7px] border border-[#E2C89E] bg-[#FCF7ED] px-3 py-2 text-[13px] text-[#7D4F18]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>检测到衣服/背景含可读文字，镜像可能导致文字反写，请重点核对。</span>
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className={SECTION_LABEL}>入框构图方式</span>
              <button type="button" onClick={() => props.onPatchOrder({ frameCrop: { panX: 0, panY: -0.15, zoom: 1 } })} className="inline-flex items-center gap-1 text-[13px] text-[#895533] hover:underline">
                <RotateCcw className="h-3.5 w-3.5" />
                <span>重置构图</span>
              </button>
            </div>
            <SegmentedPills<ShiguangFrameFitMode>
              ariaLabel="入框构图方式"
              columns={1}
              value={order.frameFit}
              onChange={(val) => props.onPatchOrder({ frameFit: val })}
              options={[{ value: "cover", label: "等比铺满画框（无留边）" }, { value: "contain", label: "完整不裁切（留内衬）" }]}
            />
          </div>
        </div>
      )}

      {stepId === "wall-copy" && (
        <div className="space-y-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-[17px] font-semibold text-[#241A14]" style={SERIF}>02 光影墙与画框</h3>
              {order.wall.kind === "custom" ? (
                <button type="button" onClick={props.onRevertBuiltinWall} className="text-[13px] text-[#895533] hover:underline">还原预设墙</button>
              ) : (
                <label className="cursor-pointer text-[13px] text-[#895533] hover:underline">
                  <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) props.onUploadCustomWallFile(f); e.target.value = ""; }} />
                  ＋ 上传 2:1 空墙
                </label>
              )}
            </div>

            <div className="rounded-[8px] border border-[#D8CEC1] bg-[#FFFFFF] p-2.5 space-y-2">
              <div className="flex items-center gap-2.5">
                <img
                  src={order.wall.kind === "custom" && order.wall.customWallUrl ? order.wall.customWallUrl : style.thumbUrl}
                  alt={style.label}
                  className="h-12 w-24 shrink-0 rounded-[4px] object-cover border border-[#E5DDD2]"
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14px] font-semibold text-[#261B14]">
                    {order.wall.kind === "custom" ? `自定义 · ${order.wall.customWallName}` : `${style.id} ${style.label}`}
                  </div>
                  <div className="truncate text-[13px] text-[#75655A]">{style.hint}</div>
                </div>
              </div>
              <button type="button" onClick={props.onOpenWallModal} className="w-full rounded-[6px] border border-[#D8C5B0] bg-[#F7EFE5] py-1.5 text-[13px] font-medium text-[#6B4226] hover:bg-[#EFE2D2]">
                更换光影墙（21款）
              </button>
            </div>

            <div className="space-y-1.5">
              <span className={SECTION_LABEL}>画框材质色卡（6款实样）</span>
              <div className="grid grid-cols-2 gap-1.5">
                {SHIGUANG_FRAME_PRESETS.map((fp) => (
                  <button
                    key={fp.id}
                    type="button"
                    onClick={() => props.onPatchOrder({ framePresetId: fp.id })}
                    className={`flex items-center gap-2 rounded-[7px] border p-2 text-left transition-colors ${order.framePresetId === fp.id ? "border-[#895533] bg-[#FBF4EC]" : "border-[#E1D8CC] bg-[#FFFFFF] hover:border-[#BFA892]"}`}
                  >
                    <span aria-hidden="true" className="flex h-7 w-7 shrink-0 rounded-[4px] border-2" style={{ backgroundColor: fp.matHex, borderColor: fp.frontHex, boxShadow: `inset 0 0 0 1px ${fp.sideHex}` }} />
                    <span className="truncate text-[13px] font-medium text-[#2E221B]">{fp.shortName}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="border-t border-[#E6DDD2] pt-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[15px] font-semibold text-[#241A14]">左页相册文案</span>
              <button type="button" onClick={props.onMatchOfficialCopy} className="text-[13px] text-[#895533] hover:underline">恢复官配文案</button>
            </div>

            <button type="button" onClick={props.onOpenCopyModal} className="w-full rounded-[6px] border border-[#D8C5B0] bg-[#F7EFE5] py-2 text-[13px] font-medium text-[#6B4226] hover:bg-[#EFE2D2]">
              看图选文案（15款无错字原稿）
            </button>

            <SegmentedPills<"stock" | "custom" | "none">
              ariaLabel="文案来源"
              columns={3}
              value={order.copy.kind}
              onChange={(mode) => {
                if (mode === "stock") props.onPatchOrder({ copy: { kind: "stock", copyNo: style.recommendedCopyNo } });
                else if (mode === "none") props.onPatchOrder({ copy: { kind: "none" } });
                else props.onPatchOrder({ copy: { kind: "custom", maskDataUrl: "", sourceName: "待导入定稿", width: 1, height: 1 } });
              }}
              options={[{ value: "stock", label: "原稿文案" }, { value: "custom", label: "导入自备稿" }, { value: "none", label: "不排文案" }]}
            />

            {order.copy.kind === "stock" && (
              <div className="space-y-2">
                <div className="grid grid-cols-3 gap-1 max-h-32 overflow-y-auto rounded-[6px] border border-[#E6DDD2] bg-[#FAF7F2] p-1.5">
                  {SHIGUANG_COPY_TEMPLATES.map((cp) => {
                    const active = order.copy.kind === "stock" && order.copy.copyNo === cp.no;
                    return (
                      <button
                        key={cp.no}
                        type="button"
                        onClick={() => props.onPatchOrder({ copy: { kind: "stock", copyNo: cp.no } })}
                        title={`${cp.no} · ${cp.label}`}
                        className={`truncate rounded-[5px] border px-1.5 py-1 text-[13px] ${active ? "border-[#895533] bg-[#FFFFFF] font-semibold text-[#241A14]" : "border-transparent text-[#6A5A4E] hover:bg-[#F1EAE0]"}`}
                      >
                        {cp.no} {cp.label.replace(/（.*?）/g, "")}
                      </button>
                    );
                  })}
                </div>
                {copyTemplate && <p className="text-[13px] text-[#6E5E53]">当前：{copyTemplate.no} · {copyTemplate.label}（{copyTemplate.audienceNote}）</p>}
                {copyMismatchNote && (
                  <div className="flex items-start gap-2 rounded-[7px] border border-[#E2C89E] bg-[#FCF7ED] px-3 py-2 text-[13px] text-[#7D4F18]">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{copyMismatchNote}</span>
                  </div>
                )}
              </div>
            )}

            {order.copy.kind === "custom" && (
              <label className="flex cursor-pointer items-center justify-center gap-2 rounded-[6px] border border-dashed border-[#C7B8A6] bg-[#FAF6F0] py-3 text-[13px] font-medium text-[#3A2A1F] hover:border-[#895533]">
                <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) props.onUploadCustomCopyFile(f); e.target.value = ""; }} />
                <ImagePlus className="h-4 w-4 text-[#895533]" />
                <span>导入白底深字或透明底文案图</span>
              </label>
            )}
          </div>
        </div>
      )}

      {stepId === "figure" && (
        <div className="space-y-3">
          <h3 className="text-[17px] font-semibold text-[#241A14]" style={SERIF}>03 框外对望人物</h3>

          <div className="space-y-1.5">
            {FIGURE_MODES.map((m) => (
              <button
                key={m.value}
                type="button"
                onClick={() => props.onPatchOrder({ figureSource: m.value })}
                className={`w-full rounded-[7px] border px-3 py-2 text-left text-[13px] transition-colors ${order.figureSource === m.value ? "border-[#895533] bg-[#FBF4EC] font-semibold text-[#241A14]" : "border-[#E3DBD0] bg-[#FFFFFF] text-[#5B4C41] hover:border-[#BFA892]"}`}
              >
                {m.label}
              </button>
            ))}
            <p className="rounded-[6px] bg-[#F5EFE6] px-2.5 py-2 text-[13px] leading-[1.45] text-[#5C4B3F]">{activeFigureMode.helper}</p>
          </div>

          {order.figureSource !== "none" && (
            <>
              {(order.figureSource === "ai" || order.figureSource === "ai-matting" || order.figureSource === "second") && (
                <div className="space-y-2 rounded-[8px] border border-[#E5DDD2] bg-[#FAF7F2] p-2.5">
                  <label className="flex cursor-pointer items-center justify-center gap-1.5 rounded-[6px] border border-dashed border-[#C7B8A6] bg-[#FFFFFF] py-2 text-[13px] font-medium text-[#3A2A1F] hover:border-[#895533]">
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        if (order.figureSource === "second") props.onUploadDirectCutoutFile(f, true);
                        else props.onUploadSecondRefFile(f);
                        e.target.value = "";
                      }}
                    />
                    <Upload className="h-3.5 w-3.5 text-[#895533]" />
                    <span className="truncate">{order.secondRefName ? `已选：${order.secondRefName}` : "上传第二张客片（可选）"}</span>
                  </label>
                  {props.rawPool.length > 1 && (
                    <div className="flex items-center gap-1.5 overflow-x-auto">
                      {props.rawPool.slice(0, 12).map((raw) => (
                        <button key={raw.id} type="button" onClick={() => props.onPickSecondFromRaw(raw)} title={`设为框外参考：${raw.name}`} className="h-10 w-10 shrink-0 overflow-hidden rounded-[4px] border border-[#D8CEC1] hover:border-[#895533]">
                          <img src={raw.dataUrl} alt={raw.name} className="h-full w-full object-cover" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {order.figureSource === "ai" && (
                <div className="space-y-1.5">
                  <span className={SECTION_LABEL}>对望姿态</span>
                  <div className="flex flex-wrap gap-1.5">
                    {SHIGUANG_POSE_OPTIONS.map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => props.onPatchOrder({ poseInstruction: p })}
                        className={`rounded-[6px] border px-2 py-1 text-[13px] ${order.poseInstruction === p ? "border-[#895533] bg-[#FBF4EC] font-medium text-[#241A14]" : "border-[#DFD5C8] bg-[#FFFFFF] text-[#66564A]"}`}
                      >
                        {p.split("，")[0]}
                      </button>
                    ))}
                  </div>
                  <input type="text" value={order.extraFigureNotes} onChange={(e) => props.onPatchOrder({ extraFigureNotes: e.target.value })} placeholder="补充要求（如：配白色玛丽珍皮鞋）" className={INPUT_FIELD} />
                </div>
              )}

              {(order.figureSource === "ai" || order.figureSource === "ai-matting") && (
                <button
                  type="button"
                  disabled={Boolean(props.aiBusyLabel) || (!order.mainPhotoUrl && !order.secondRefUrl)}
                  onClick={() => { if (order.figureSource === "ai-matting" && props.onRunAiStrictMatting) props.onRunAiStrictMatting(); else props.onRunAiOutsideFigure(); }}
                  className="flex h-10 w-full items-center justify-center gap-2 rounded-[6px] bg-[#38261B] px-4 text-[13.5px] font-medium text-[#FDFBF8] hover:bg-[#4B3426] disabled:opacity-45"
                >
                  <Sparkles className="h-4 w-4 text-[#F3D2A2]" />
                  <span>{props.aiBusyLabel || (order.figureSource === "ai-matting" ? "AI 锁姿精抠透明人物" : "AI 生成全身对望人物")}</span>
                </button>
              )}

              <div className="flex flex-wrap gap-2">
                <label className="flex flex-1 cursor-pointer items-center justify-center rounded-[6px] border border-[#D8CEC1] bg-[#FFFFFF] py-1.5 px-2 text-[13px] font-medium text-[#3A2A1F] hover:border-[#895533]">
                  <input type="file" accept="image/png,image/webp,image/jpeg" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) props.onUploadDirectCutoutFile(f, false); e.target.value = ""; }} />
                  <span>导入透明人物</span>
                </label>
                {(order.mainPhotoUrl || order.secondRefUrl) && (
                  <button type="button" onClick={() => props.onOpenLassoModal(order.secondRefUrl ? "second" : "main")} className="inline-flex items-center gap-1 rounded-[6px] border border-[#D8CEC1] bg-[#FFFFFF] px-3 py-1.5 text-[13px] text-[#3A2A1F] hover:border-[#895533]">
                    <Scissors className="h-3.5 w-3.5 text-[#895533]" />
                    <span>手动套索取人</span>
                  </button>
                )}
              </div>

              {order.cutoutDataUrl && (
                <div className="space-y-2.5 rounded-[8px] border border-[#E5DDD2] bg-[#FAF7F2] p-2.5">
                  {cutoutQc?.available && (
                    <div className={`rounded-[6px] border px-2.5 py-2 text-[13px] ${showCutoutWarn ? "border-[#E2C89E] bg-[#FCF7ED] text-[#7D4F18]" : "border-[#CCE0CF] bg-[#F3FAF4] text-[#265930]"}`}>
                      <div className="flex items-center gap-1.5 font-semibold">
                        {showCutoutWarn ? <AlertTriangle className="h-4 w-4 shrink-0" /> : <CheckCircle2 className="h-4 w-4 shrink-0" />}
                        <span>{showCutoutWarn ? "抠图质检提醒" : "抠图质检通过"}</span>
                      </div>
                      {showCutoutWarn && cutoutQc.issues && cutoutQc.issues.length > 0 && <p className="mt-0.5 text-[13px]">{cutoutQc.issues[0]}</p>}
                      {showCutoutWarn && order.figureSource !== "ai-matting" && (
                        <button type="button" onClick={() => props.onPatchOrder({ figureSource: "ai-matting" })} className="mt-1.5 rounded-[5px] border border-[#C89B63] bg-[#FFFFFF] px-2.5 py-1 text-[13px] font-medium text-[#7A4B18] hover:bg-[#FFF8EE]">
                          一键切至「AI 锁姿精抠」
                        </button>
                      )}
                    </div>
                  )}

                  <SegmentedPills<ShiguangCutoutPreviewBg>
                    ariaLabel="抠图查边底色"
                    columns={3}
                    value={order.cutoutPreviewBg}
                    onChange={(bg) => props.onPatchOrder({ cutoutPreviewBg: bg })}
                    options={[{ value: "wall", label: "实墙融合" }, { value: "black", label: "纯黑底查白边" }, { value: "white", label: "纯白底查漏纱" }]}
                  />

                  <CompactSlider label="去白边收缩" value={order.edgeRefine.shrinkPx} min={0} max={6} unit="px" onChange={(v) => handleEdgeRefine({ shrinkPx: v })} />
                  <CompactSlider label="边缘羽化" value={order.edgeRefine.featherPx} min={0} max={6} unit="px" onChange={(v) => handleEdgeRefine({ featherPx: v })} />
                </div>
              )}

              {props.cutoutDiagnostic && <p className="rounded-[6px] bg-[#F5EFE6] px-2.5 py-1.5 text-[13px] text-[#5C4B3F]">{props.cutoutDiagnostic}</p>}

              <div className="space-y-2 border-t border-[#E6DDD2] pt-2.5">
                <CompactSlider label="人物身高占比（标准 50%–54%）" value={order.placement.heightPct} min={32} max={76} unit="%" onChange={(v) => props.onPatchOrder({ placement: { ...order.placement, heightPct: v } })} />
                <CompactSlider label="离画框水平距离" value={order.placement.gapPct} min={0} max={11} step={0.5} formatValue={(v) => `${v.toFixed(1)}%`} onChange={(v) => props.onPatchOrder({ placement: { ...order.placement, gapPct: v } })} />
                <CompactSlider label="落脚高低微调" value={order.placement.footOffsetPct} min={-5} max={5} step={0.5} formatValue={(v) => `${v > 0 ? `+${v}` : v}%`} onChange={(v) => props.onPatchOrder({ placement: { ...order.placement, footOffsetPct: v } })} />
                <WarmCheckToggle checked={order.placement.mirror} onChange={(checked) => props.onPatchOrder({ placement: { ...order.placement, mirror: checked } })} label="水平翻转框外人物" />
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}
