"use client";
/* eslint-disable @next/next/no-img-element */

import React from "react";
import { ImagePlus, Scissors, Sparkles, Upload } from "lucide-react";
import {
  getShiguangCopyByNo,
  getShiguangStyleById,
  isShiguangFaceDirection,
  isShiguangOutsideSource,
  isShiguangPeopleKind,
  SHIGUANG_COPY_TEMPLATES,
  SHIGUANG_FRAME_PRESETS,
  SHIGUANG_POSE_OPTIONS,
} from "@/data/shiguang-catalog";
import { INPUT_FIELD, SECTION_LABEL, type ShiguangStepControlsProps } from "./ShiguangStepControlsTypes";

export function ShiguangStepEarlyControls(props: ShiguangStepControlsProps) {
  const { stepId, order } = props;
  const style = getShiguangStyleById(
    order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId,
  );

  return (
    <>
      {/* STEP 1: PHOTO */}
      {stepId === "photo" && (
        <div className="space-y-4">
          <div className="flex items-baseline justify-between">
            <h3
              className="text-[18px] font-semibold text-[#241A14]"
              style={{ fontFamily: '"Songti SC", "STSong", "Noto Serif CJK SC", serif' }}
            >
              01 框内原片
            </h3>
            {order.mainPhotoUrl && (
              <button
                type="button"
                onClick={() => props.onOpenProofZoom("main")}
                className="text-[13px] text-[#895533] hover:underline"
              >
                查看原片
              </button>
            )}
          </div>

          <label className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[8px] border border-dashed border-[#C7B8A6] bg-[#FAF6F0] px-4 py-5 text-center transition-colors hover:border-[#895533] hover:bg-[#F5EFE6]">
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) props.onUploadMainFile(f);
                e.target.value = "";
              }}
            />
            <Upload className="h-5 w-5 text-[#895533]" />
            <span className="text-[14px] font-semibold text-[#2E221B]">
              {order.mainPhotoName ? `更换原片（${order.mainPhotoName}）` : "＋ 选择第一张高清原片"}
            </span>
            <span className="text-[12.5px] text-[#78675B]">
              外框固定 2∶3，完整等比入框不裁人；墙色保持样片原样
            </span>
          </label>

          {props.rawPool.length > 0 && (
            <div className="space-y-1.5">
              <span className={SECTION_LABEL}>从当前客单原片池直接点选（{props.rawPool.length} 张）</span>
              <div className="grid grid-cols-4 gap-1.5 max-h-36 overflow-y-auto rounded-[6px] border border-[#E6DDD2] bg-[#FAF7F2] p-1.5">
                {props.rawPool.slice(0, 24).map((raw) => {
                  const selected = order.mainPhotoRawId === raw.id;
                  return (
                    <button
                      key={raw.id}
                      type="button"
                      onClick={() => props.onPickMainFromRaw(raw)}
                      title={raw.name}
                      className={`aspect-square overflow-hidden rounded-[4px] border ${selected ? "border-[#895533] ring-2 ring-[#895533]/40" : "border-[#DED4C8]"}`}
                    >
                      <img src={raw.dataUrl} alt={raw.name} className="h-full w-full object-cover" />
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className={SECTION_LABEL} htmlFor="sg-people">原片人数</label>
              <select
                id="sg-people"
                value={order.peopleKind}
                onChange={(e) => { if (isShiguangPeopleKind(e.target.value)) props.onPatchOrder({ peopleKind: e.target.value }); }}
                className={INPUT_FIELD}
              >
                <option value="single">单人写真</option>
                <option value="group">合影 / 全家福</option>
              </select>
            </div>
            <div>
              <label className={SECTION_LABEL} htmlFor="sg-dir">主角脸朝向</label>
              <select
                id="sg-dir"
                value={order.faceDirection}
                onChange={(e) => { if (isShiguangFaceDirection(e.target.value)) props.onPatchOrder({ faceDirection: e.target.value }); }}
                className={INPUT_FIELD}
              >
                <option value="">请选择朝向</option>
                <option value="left">朝画面左（入框镜像）</option>
                <option value="right">朝画面右（原向）</option>
                <option value="front">正面（原向）</option>
              </select>
            </div>
          </div>

          {order.peopleKind === "group" && (
            <div>
              <label className={SECTION_LABEL} htmlFor="sg-who">合影指定对望主角</label>
              <input
                id="sg-who"
                type="text"
                maxLength={80}
                value={order.groupProtagonistNote}
                onChange={(e) => props.onPatchOrder({ groupProtagonistNote: e.target.value })}
                placeholder="如：左侧穿红色丝绒裙的女孩"
                className={INPUT_FIELD}
              />
            </div>
          )}

          <p className="rounded-[6px] bg-[#F5EFE6] px-3 py-2.5 text-[13px] leading-[1.55] text-[#5C4B3F]">
            按未翻转原片中主角的实际脸朝向选择（低头或回眸看鼻尖指向）。选「朝画面左」时仅画框内原片水平镜像一次，使画中人与右侧框外人形成面对面对望。
          </p>
        </div>
      )}

      {/* STEP 2: WALL & COPY */}
      {stepId === "wall-copy" && (
        <div className="space-y-5">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3
                className="text-[18px] font-semibold text-[#241A14]"
                style={{ fontFamily: '"Songti SC", "STSong", "Noto Serif CJK SC", serif' }}
              >
                02 光影墙与画框
              </h3>
              {order.wall.kind === "custom" ? (
                <button type="button" onClick={props.onRevertBuiltinWall} className="text-[13px] text-[#895533] hover:underline">
                  还原预设墙
                </button>
              ) : (
                <label className="cursor-pointer text-[13px] text-[#895533] hover:underline">
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) props.onUploadCustomWallFile(f);
                      e.target.value = "";
                    }}
                  />
                  ＋ 导入自定义空墙
                </label>
              )}
            </div>

            <button
              type="button"
              onClick={props.onOpenWallModal}
              className="flex w-full items-center gap-3 rounded-[8px] border border-[#D8CEC1] bg-[#FFFFFF] p-2.5 text-left hover:border-[#895533]"
            >
              <img
                src={order.wall.kind === "custom" && order.wall.customWallUrl ? order.wall.customWallUrl : style.thumbUrl}
                alt={style.label}
                className="h-12 w-24 shrink-0 rounded-[4px] object-cover"
              />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] font-semibold text-[#261B14]">
                  {order.wall.kind === "custom" ? `自定义 · ${order.wall.customWallName}` : `${style.id} ${style.label}`}
                </div>
                <div className="truncate text-[12.5px] text-[#75655A]">{style.hint}</div>
              </div>
              <span className="text-[13px] text-[#895533]">换款</span>
            </button>

            <div>
              <label className={SECTION_LABEL} htmlFor="sg-frame">画框材质款式</label>
              <select
                id="sg-frame"
                value={order.framePresetId}
                onChange={(e) => props.onPatchOrder({ framePresetId: e.target.value })}
                className={INPUT_FIELD}
              >
                {SHIGUANG_FRAME_PRESETS.map((fp) => (
                  <option key={fp.id} value={fp.id}>
                    {fp.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="border-t border-[#E6DDD2] pt-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[15px] font-semibold text-[#241A14]">左页相册文案</span>
              <button type="button" onClick={props.onMatchOfficialCopy} className="text-[13px] text-[#895533] hover:underline">
                用同款官配文案
              </button>
            </div>

            <select
              value={order.copy.kind}
              onChange={(e) => {
                const mode = e.target.value;
                if (mode === "stock") {
                  props.onPatchOrder({ copy: { kind: "stock", copyNo: style.recommendedCopyNo } });
                } else if (mode === "none") {
                  props.onPatchOrder({ copy: { kind: "none" } });
                } else {
                  props.onPatchOrder({
                    copy: { kind: "custom", maskDataUrl: "", sourceName: "待导入定稿", width: 1, height: 1 },
                  });
                }
              }}
              className={INPUT_FIELD}
            >
              <option value="stock">套用原版整版文案（15 款）</option>
              <option value="custom">导入门店自备排版定稿</option>
              <option value="none">不排文案（左墙留白）</option>
            </select>

            {order.copy.kind === "stock" && (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={props.onOpenCopyModal}
                  className="w-full rounded-[6px] border border-[#D8C5B0] bg-[#F7EFE5] py-2 text-[13.5px] font-medium text-[#764D30] hover:bg-[#F1E5D6]"
                >
                  看图选文案 · 15 款整版原稿
                </button>
                <select
                  value={order.copy.copyNo}
                  onChange={(e) => props.onPatchOrder({ copy: { kind: "stock", copyNo: e.target.value } })}
                  className={INPUT_FIELD}
                >
                  {SHIGUANG_COPY_TEMPLATES.map((cp) => (
                    <option key={cp.no} value={cp.no}>
                      {cp.no} · {cp.label}
                    </option>
                  ))}
                </select>
                <p className="text-[12.5px] text-[#75655A]">
                  当前：{getShiguangCopyByNo(order.copy.copyNo).audienceNote}。文案整版等比置入，仅出现在 60×30 相册跨页左墙。
                </p>
              </div>
            )}

            {order.copy.kind === "custom" && (
              <label className="flex cursor-pointer items-center justify-center gap-2 rounded-[6px] border border-dashed border-[#C7B8A6] bg-[#FAF6F0] py-3.5 text-[13.5px] font-medium text-[#3A2A1F] hover:border-[#895533]">
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) props.onUploadCustomCopyFile(f);
                    e.target.value = "";
                  }}
                />
                <ImagePlus className="h-4 w-4 text-[#895533]" />
                <span>导入白底深字或透明底文案图</span>
              </label>
            )}
          </div>
        </div>
      )}

      {/* STEP 3: OUTSIDE FIGURE */}
      {stepId === "figure" && (
        <div className="space-y-4">
          <h3
            className="text-[18px] font-semibold text-[#241A14]"
            style={{ fontFamily: '"Songti SC", "STSong", "Noto Serif CJK SC", serif' }}
          >
            03 框外对望人物
          </h3>

          <div>
            <label className={SECTION_LABEL} htmlFor="sg-fig-src">框外人物方式</label>
            <select
              id="sg-fig-src"
              value={order.figureSource}
              onChange={(e) => { if (isShiguangOutsideSource(e.target.value)) props.onPatchOrder({ figureSource: e.target.value }); }}
              className={INPUT_FIELD}
            >
              <option value="ai">AI 生成 / 半身补齐全身对望人物（推荐）</option>
              <option value="second">从第二张照片直接抠出</option>
              <option value="first">从第一张框内原片手动取人</option>
              <option value="none">不放框外人物（纯艺术挂画）</option>
            </select>
          </div>

          {order.figureSource !== "none" && (
            <>
              {(order.figureSource === "ai" || order.figureSource === "second") && (
                <div className="space-y-2 rounded-[8px] border border-[#E5DDD2] bg-[#FAF7F2] p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-medium text-[#3C2D24]">
                      第二张本人参考照（可选，半身照也可自动补腿配鞋）
                    </span>
                  </div>
                  <label className="flex cursor-pointer items-center justify-center gap-1.5 rounded-[6px] border border-dashed border-[#C7B8A6] bg-[#FFFFFF] py-2.5 text-[13px] font-medium text-[#3A2A1F] hover:border-[#895533]">
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        if (order.figureSource === "second") {
                          props.onUploadDirectCutoutFile(f, true);
                        } else {
                          props.onUploadSecondRefFile(f);
                        }
                        e.target.value = "";
                      }}
                    />
                    <Upload className="h-3.5 w-3.5 text-[#895533]" />
                    <span>
                      {order.secondRefName ? `已选：${order.secondRefName}` : "上传第二张客片（不传则复用框内原片）"}
                    </span>
                  </label>

                  {props.rawPool.length > 1 && (
                    <div className="flex items-center gap-1.5 overflow-x-auto pt-1">
                      {props.rawPool.slice(0, 12).map((raw) => (
                        <button
                          key={raw.id}
                          type="button"
                          onClick={() => props.onPickSecondFromRaw(raw)}
                          title={`设为框外参考：${raw.name}`}
                          className="h-11 w-11 shrink-0 overflow-hidden rounded-[4px] border border-[#D8CEC1] hover:border-[#895533]"
                        >
                          <img src={raw.dataUrl} alt={raw.name} className="h-full w-full object-cover" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {order.figureSource === "ai" && (
                <div className="space-y-2.5">
                  <div>
                    <label className={SECTION_LABEL}>对望姿态</label>
                    <select
                      value={order.poseInstruction}
                      onChange={(e) => props.onPatchOrder({ poseInstruction: e.target.value })}
                      className={INPUT_FIELD}
                    >
                      {SHIGUANG_POSE_OPTIONS.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>
                  <input
                    type="text"
                    value={order.extraFigureNotes}
                    onChange={(e) => props.onPatchOrder({ extraFigureNotes: e.target.value })}
                    placeholder="补充要求（选填，如：配白色玛丽珍皮鞋）"
                    className={INPUT_FIELD}
                  />
                  <button
                    type="button"
                    disabled={Boolean(props.aiBusyLabel) || (!order.mainPhotoUrl && !order.secondRefUrl)}
                    onClick={props.onRunAiOutsideFigure}
                    className="flex h-10 w-full items-center justify-center gap-2 rounded-[6px] bg-[#38261B] px-4 text-[13.5px] font-medium text-[#FDFBF8] hover:bg-[#4B3426] disabled:opacity-45"
                  >
                    <Sparkles className="h-4 w-4 text-[#F3D2A2]" />
                    <span>{props.aiBusyLabel || "AI 一键生成全身透明人物"}</span>
                  </button>
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <label className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-[6px] border border-[#D8CEC1] bg-[#FFFFFF] py-2 px-2.5 text-[13px] font-medium text-[#3A2A1F] hover:border-[#895533]">
                  <input
                    type="file"
                    accept="image/png,image/webp,image/jpeg"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) props.onUploadDirectCutoutFile(f, false);
                      e.target.value = "";
                    }}
                  />
                  <span>导入已抠透明人物</span>
                </label>
                {(order.mainPhotoUrl || order.secondRefUrl) && (
                  <button
                    type="button"
                    onClick={() => props.onOpenLassoModal(order.secondRefUrl ? "second" : "main")}
                    className="inline-flex items-center gap-1 rounded-[6px] border border-[#D8CEC1] bg-[#FFFFFF] px-3 py-2 text-[13px] text-[#3A2A1F] hover:border-[#895533]"
                  >
                    <Scissors className="h-3.5 w-3.5 text-[#895533]" />
                    <span>手动轮廓取人</span>
                  </button>
                )}
              </div>

              {props.cutoutDiagnostic && (
                <p className="rounded-[6px] bg-[#F5EFE6] px-3 py-2 text-[12.5px] text-[#5C4B3F]">
                  {props.cutoutDiagnostic}
                </p>
              )}

              {/* Placement Sliders */}
              <div className="space-y-2.5 border-t border-[#E6DDD2] pt-3">
                <div>
                  <div className="flex justify-between text-[13px] text-[#4A3A30]">
                    <span>人物身高占比（标准 50%–54%）</span>
                    <span className="tabular-nums">{order.placement.heightPct}%</span>
                  </div>
                  <input
                    type="range"
                    min={32}
                    max={76}
                    value={order.placement.heightPct}
                    onChange={(e) =>
                      props.onPatchOrder({
                        placement: { ...order.placement, heightPct: Number(e.target.value) },
                      })
                    }
                    className="w-full accent-[#724628]"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-[13px] text-[#4A3A30]">
                    <span>离画框水平距离</span>
                    <span className="tabular-nums">{order.placement.gapPct.toFixed(1)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={11}
                    step={0.5}
                    value={order.placement.gapPct}
                    onChange={(e) =>
                      props.onPatchOrder({
                        placement: { ...order.placement, gapPct: Number(e.target.value) },
                      })
                    }
                    className="w-full accent-[#724628]"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-[13px] text-[#4A3A30]">
                    <span>落脚高低微调</span>
                    <span className="tabular-nums">{order.placement.footOffsetPct > 0 ? `+${order.placement.footOffsetPct}` : order.placement.footOffsetPct}%</span>
                  </div>
                  <input
                    type="range"
                    min={-5}
                    max={5}
                    step={0.5}
                    value={order.placement.footOffsetPct}
                    onChange={(e) =>
                      props.onPatchOrder({
                        placement: { ...order.placement, footOffsetPct: Number(e.target.value) },
                      })
                    }
                    className="w-full accent-[#724628]"
                  />
                </div>
                <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[#3A2A1F]">
                  <input
                    type="checkbox"
                    checked={order.placement.mirror}
                    onChange={(e) =>
                      props.onPatchOrder({
                        placement: { ...order.placement, mirror: e.target.checked },
                      })
                    }
                    className="h-3.5 w-3.5 accent-[#724628]"
                  />
                  <span>水平翻转框外人物</span>
                </label>
              </div>
            </>
          )}
        </div>
      )}

    </>
  );
}
