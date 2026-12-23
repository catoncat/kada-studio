"use client";
/* eslint-disable @next/next/no-img-element */

import React, { useState } from "react";
import { AlertTriangle, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import {
  listWallsForScene,
  SHIGUANG_SCENES,
  type ShiguangWallCard,
  type ShiguangWallLibrary,
} from "@/data/shiguang-wall-cards";
import { uploadShiguangWall } from "@/lib/shiguang-wall-client";
import { ShiguangDropOverlay, useShiguangPhotoDrop } from "./ShiguangWarmPrimitives";
import { ShiguangWallCardEditor } from "./ShiguangWallCardEditor";

function WallTile({ card, badge, onOpen }: {
  readonly card: ShiguangWallCard;
  readonly badge?: string;
  readonly onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group w-[168px] shrink-0 overflow-hidden rounded-[8px] border border-[var(--sg-border)] bg-[var(--sg-bg-card)] text-left transition-colors hover:border-[var(--sg-accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--sg-accent)]"
    >
      <span className="relative block aspect-[2/1] w-full overflow-hidden bg-[var(--sg-bg-canvas-well)]">
        <img src={card.style.thumbUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
        {badge && (
          <span className="absolute left-1.5 top-1.5 rounded-[4px] bg-[var(--sg-primary-bg)] px-1.5 py-0.5 text-[12px] font-semibold text-[var(--sg-primary-fg)]">
            {badge}
          </span>
        )}
      </span>
      <span className="flex items-center justify-between gap-1.5 px-2 py-1.5 text-[13px]">
        <span className="truncate font-medium text-[var(--sg-text)]">{card.style.id} {card.style.label}</span>
        <span className="shrink-0 text-[12px] text-[var(--sg-text-muted)]">{card.tone === "dark" ? "深" : "浅"}</span>
      </span>
    </button>
  );
}

/** 墙模板管理：搭配表由各面墙的卡片汇总得出，改卡片就是改搭配表。 */
export function ShiguangWallManager({ library, onLibraryChange }: {
  readonly library: ShiguangWallLibrary;
  readonly onLibraryChange: (next: ShiguangWallLibrary) => void;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const editing = library.cards.find((card) => card.style.id === editingId);
  const inactive = library.cards.filter((card) => !card.enabled);

  const upload = async (file: File) => {
    if (uploading) return;
    setUploading(true);
    try {
      const saved = await uploadShiguangWall(file);
      onLibraryChange(saved.library);
      setEditingId(saved.id);
      if (saved.recognized) toast.success("AI 已填好卡片，核对后启用");
      else toast.warning("AI 暂时没认出这面墙，请选择它适合的照片类型");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "上传失败，请重试");
    } finally {
      setUploading(false);
    }
  };
  const drop = useShiguangPhotoDrop((file) => void upload(file));

  return (
    <div {...drop.dropHandlers} className="relative flex min-w-0 flex-1 flex-col bg-[var(--sg-bg-page)] text-[var(--sg-text)]">
      {drop.isDragOver && <ShiguangDropOverlay label="松手上传空墙" />}
      <div className="flex-1 overflow-y-auto px-6 py-6">
        <div className="mx-auto max-w-[1280px] space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-1">
              <h1 className="text-[24px] font-semibold tracking-[-0.02em]" style={{ fontFamily: "var(--sg-font-display)" }}>
                墙模板
              </h1>
              <p className="text-[13.5px] text-[var(--sg-text-secondary)]">
                自动出片按这张表选墙。点一面墙可以修改，保存后对所有人生效。
              </p>
            </div>
            <label
              className={[
                "inline-flex h-9 items-center gap-1.5 rounded-[6px] bg-[var(--sg-primary-bg)] px-4 text-[13.5px] font-semibold text-[var(--sg-primary-fg)] transition-colors focus-within:ring-2 focus-within:ring-[var(--sg-accent)]",
                uploading ? "opacity-60" : "cursor-pointer hover:bg-[var(--sg-primary-hover)]",
              ].join(" ")}
            >
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                disabled={uploading}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void upload(file);
                  e.target.value = "";
                }}
              />
              {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              <span>{uploading ? "AI 正在看图…" : "上传空墙"}</span>
            </label>
          </div>

          {inactive.length > 0 && (
            <section aria-label="未启用的墙" className="space-y-2">
              <h2 className="text-[15px] font-semibold">未启用</h2>
              <div className="flex flex-wrap gap-2.5">
                {inactive.map((card) => (
                  <WallTile key={card.style.id} card={card} onOpen={() => setEditingId(card.style.id)} />
                ))}
              </div>
            </section>
          )}

          <section aria-label="搭配表" className="divide-y divide-[var(--sg-border)] border-y border-[var(--sg-border)]">
            {SHIGUANG_SCENES.map((scene) => {
              const walls = listWallsForScene(library, scene.id);
              return (
                <div key={scene.id} data-scene={scene.id} className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center">
                  <h2 className="w-[150px] shrink-0 text-[14.5px] font-semibold">{scene.label}</h2>
                  <div className="flex flex-wrap gap-2.5">
                    {walls.map((card) => (
                      <WallTile
                        key={card.style.id}
                        card={card}
                        badge={library.firstPicks[scene.id] === card.style.id ? "首选" : undefined}
                        onOpen={() => setEditingId(card.style.id)}
                      />
                    ))}
                    {walls.length === 0 && (
                      <p className="flex items-center gap-2 text-[13.5px] text-[var(--sg-warn-text)]">
                        <AlertTriangle className="h-4 w-4 shrink-0" />
                        没有可用的墙，出片时会改用「其他日常照片」的墙
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </section>
        </div>
      </div>

      {editing && (
        <ShiguangWallCardEditor
          key={editing.style.id}
          card={editing}
          library={library}
          onLibraryChange={onLibraryChange}
          onClose={() => setEditingId(null)}
        />
      )}
    </div>
  );
}
