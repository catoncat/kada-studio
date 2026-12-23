"use client";
/* eslint-disable @next/next/no-img-element */

import React, { useLayoutEffect, useRef, useState } from "react";
import { RotateCcw, X } from "lucide-react";
import { toast } from "sonner";
import {
  SHIGUANG_SCENES,
  type ShiguangTone,
  type ShiguangWallCard,
  type ShiguangWallCardField,
  type ShiguangWallCardValues,
  type ShiguangWallLibrary,
} from "@/data/shiguang-wall-cards";
import { editWallCard, setSceneFirstPick, uploadShiguangWall } from "@/lib/shiguang-wall-client";
import { INPUT_FIELD } from "./ShiguangStepControlsTypes";
import { CompactSlider, SegmentedPills } from "./ShiguangWarmPrimitives";

const MAX_SCENES = 3;
const secondaryButton =
  "inline-flex h-9 items-center justify-center rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-3.5 text-[13px] font-medium text-[var(--sg-text)] transition-colors hover:border-[var(--sg-accent)] disabled:opacity-45";

export function ShiguangWallCardEditor({ card, library, onLibraryChange, onClose }: {
  readonly card: ShiguangWallCard;
  readonly library: ShiguangWallLibrary;
  readonly onLibraryChange: (next: ShiguangWallLibrary) => void;
  readonly onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<Partial<ShiguangWallCardValues>>({});
  const [busy, setBusy] = useState(false);
  // 弹窗盖住了页面提示，失败原因要显示在弹窗里。
  const [failure, setFailure] = useState("");

  useLayoutEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);

  const { style } = card;
  const value = {
    label: style.label, scenes: card.scenes, tone: card.tone,
    horizon: style.horizon, foot: style.foot, ink: style.ink, ...draft,
  };
  const dirty = Object.keys(draft).length > 0;
  const change = (next: Partial<ShiguangWallCardValues>) => setDraft((prev) => ({ ...prev, ...next }));

  const run = async (task: () => Promise<ShiguangWallLibrary>, message: string): Promise<boolean> => {
    setBusy(true);
    setFailure("");
    try {
      onLibraryChange(await task());
      toast.success(message);
      return true;
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "保存失败，请重试");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const save = async (enabled?: boolean) => {
    const edits = enabled === undefined ? draft : { ...draft, enabled };
    const message = enabled === undefined ? "已保存，对所有人生效" : enabled ? "已启用，自动出片会用到这面墙" : "已停用，旧制作单不受影响";
    if (await run(() => editWallCard(style.id, edits), message)) onClose();
  };

  const restore = (field: ShiguangWallCardField) => {
    void run(() => editWallCard(style.id, { [field]: null }), card.builtin ? "已恢复默认" : "已恢复成 AI 的判断").then((ok) => {
      if (!ok) return;
      setDraft((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => key !== field)));
    });
  };

  const heading = (field: ShiguangWallCardField, text: string) => (
    <div className="mb-1.5 flex min-h-5 items-center justify-between gap-2 text-[12.5px]">
      <span className="font-medium text-[var(--sg-text-secondary)]">{text}</span>
      {card.editedFields.includes(field) && (
        <button
          type="button"
          disabled={busy}
          onClick={() => restore(field)}
          className="inline-flex items-center gap-1 text-[var(--sg-accent-text)] hover:underline disabled:opacity-45"
        >
          <RotateCcw className="h-3 w-3" />
          {card.builtin ? "恢复默认" : "恢复 AI 判断"}
        </button>
      )}
    </div>
  );

  return (
    <dialog
      ref={dialog}
      aria-label={`${style.id} ${style.label}`}
      data-kada-overlay="true"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !dirty) onClose();
      }}
      className="m-auto w-[min(960px,calc(100vw-32px))] max-w-none overflow-hidden rounded-[12px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-panel)] p-0 text-[var(--sg-text)] shadow-2xl backdrop:bg-[var(--sg-overlay)]"
    >
      <div className="flex max-h-[88vh] flex-col">
        <div className="flex items-center justify-between gap-3 border-b border-[var(--sg-border)] px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="truncate text-[17px] font-semibold">{style.id} {value.label}</h2>
            {card.updatedBy && (
              <p className="text-[12.5px] text-[var(--sg-text-muted)]">
                {card.updatedBy} 于 {new Date(card.updatedAt).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })} 修改
              </p>
            )}
          </div>
          <button type="button" onClick={onClose} aria-label="关闭" className="rounded-[6px] p-1.5 text-[var(--sg-text-muted)] hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)]">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid flex-1 gap-5 overflow-y-auto p-5 md:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-4">
            <div className="relative aspect-[2/1] w-full overflow-hidden rounded-[6px] bg-[var(--sg-bg-canvas-well)]">
              <img src={style.thumbUrl} alt={`${style.id} ${style.label}`} className="h-full w-full object-cover" />
              <span
                className="absolute left-[19%] top-[30%] text-[clamp(14px,2.4vw,26px)] font-semibold leading-tight"
                style={{ color: value.ink, fontFamily: '"Songti SC", "STSong", serif' }}
              >
                时光<br />对望
              </span>
              <span className="absolute inset-x-0 border-t border-dashed border-white mix-blend-difference" style={{ top: `${value.horizon * 100}%` }} />
              <span
                aria-hidden="true"
                className="absolute left-[83%] w-[7%] rounded-t-full bg-black/45"
                style={{ height: "50%", bottom: `${(1 - value.foot) * 100}%` }}
              />
            </div>
            <div>
              {heading("horizon", "墙脚线（图中虚线）")}
              <CompactSlider label="上下位置" min={78} max={96} step={0.1} value={Number((value.horizon * 100).toFixed(1))} unit="%" onChange={(v) => change({ horizon: Number((v / 100).toFixed(3)) })} />
            </div>
            <div>
              {heading("foot", "人物站立位置（图中人影）")}
              <CompactSlider label="上下位置" min={78} max={98.8} step={0.1} value={Number((value.foot * 100).toFixed(1))} unit="%" onChange={(v) => change({ foot: Number((v / 100).toFixed(3)) })} />
            </div>
          </div>

          <div className="space-y-4">
            <div>
              {heading("label", "名称")}
              <input aria-label="名称" maxLength={20} value={value.label} onChange={(e) => change({ label: e.target.value })} className={INPUT_FIELD} />
            </div>
            <div>
              {heading("scenes", `适合什么照片（最多 ${MAX_SCENES} 类）`)}
              <div className="flex flex-wrap gap-1.5">
                {SHIGUANG_SCENES.map((scene) => {
                  const active = value.scenes.includes(scene.id);
                  return (
                    <button
                      key={scene.id}
                      type="button"
                      aria-pressed={active}
                      disabled={!active && value.scenes.length >= MAX_SCENES}
                      onClick={() => change({ scenes: active ? value.scenes.filter((id) => id !== scene.id) : [...value.scenes, scene.id] })}
                      className={[
                        "rounded-[6px] border px-2.5 py-1 text-[13px] transition-colors disabled:opacity-40",
                        active
                          ? "border-[var(--sg-accent)] bg-[var(--sg-accent-soft)] font-medium text-[var(--sg-text)]"
                          : "border-[var(--sg-border)] bg-[var(--sg-bg-card)] text-[var(--sg-text-secondary)] hover:border-[var(--sg-border-strong)]",
                      ].join(" ")}
                    >
                      {scene.label}
                    </button>
                  );
                })}
              </div>
              {value.scenes.length === 0 && (
                <p className="mt-1.5 text-[13px] text-[var(--sg-warn-text)]">请至少选一类照片，选好才能{card.enabled ? "保存" : "启用"}</p>
              )}
            </div>
            {card.enabled && (
              <div className="space-y-1.5">
                {SHIGUANG_SCENES.filter((scene) => card.scenes.includes(scene.id)).map((scene) => {
                  const isFirst = library.firstPicks[scene.id] === style.id;
                  return (
                    <div key={scene.id} className="flex min-h-7 items-center justify-between gap-2 text-[13px]">
                      <span className="text-[var(--sg-text-secondary)]">{scene.label}</span>
                      {isFirst ? (
                        <span className="font-medium text-[var(--sg-accent-text)]">首选</span>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void run(() => setSceneFirstPick(scene.id, style.id), `已设为「${scene.label}」首选`)}
                          className="text-[var(--sg-accent-text)] hover:underline disabled:opacity-45"
                        >
                          设为首选
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            <div>
              {heading("tone", "墙的深浅")}
              <SegmentedPills<ShiguangTone>
                ariaLabel="墙的深浅"
                value={value.tone}
                onChange={(tone) => change({ tone })}
                options={[{ value: "light", label: "浅墙" }, { value: "dark", label: "深墙" }]}
              />
            </div>
            <div>
              {heading("ink", "文字颜色")}
              <label className="flex h-9 cursor-pointer items-center gap-2.5 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-input)] px-2.5 text-[13px] focus-within:border-[var(--sg-accent)]">
                <span aria-hidden="true" className="h-5 w-5 rounded-[4px] border border-[var(--sg-border-strong)]" style={{ backgroundColor: value.ink }} />
                <span className="tabular-nums">{value.ink}</span>
                <input type="color" aria-label="文字颜色" value={value.ink} onChange={(e) => change({ ink: e.target.value })} className="sr-only" />
              </label>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-[var(--sg-border)] px-5 py-3.5">
          {failure && <p role="alert" className="w-full text-[13px] text-[var(--sg-danger-text)]">{failure}</p>}
          {!card.builtin && (
            <label title="用过这面墙的旧制作单也会一起换" className={`${secondaryButton} ${busy ? "opacity-45" : "cursor-pointer"}`}>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                disabled={busy}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void run(async () => (await uploadShiguangWall(file, style.id)).library, "已换图，旧制作单里的这面墙也会一起换");
                  e.target.value = "";
                }}
              />
              更换图片
            </label>
          )}
          {card.enabled && (
            <button type="button" disabled={busy} onClick={() => void save(false)} className={secondaryButton}>停用</button>
          )}
          <button
            type="button"
            disabled={busy || (card.enabled && !dirty) || value.scenes.length === 0}
            onClick={() => void save(card.enabled ? undefined : true)}
            className="ml-auto inline-flex h-9 items-center rounded-[6px] bg-[var(--sg-primary-bg)] px-5 text-[13.5px] font-semibold text-[var(--sg-primary-fg)] transition-colors hover:bg-[var(--sg-primary-hover)] disabled:opacity-45"
          >
            {card.enabled ? "保存" : "启用"}
          </button>
        </div>
      </div>
    </dialog>
  );
}
