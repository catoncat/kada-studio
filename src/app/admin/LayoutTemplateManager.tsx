"use client";

import React, { useMemo, useRef, useState } from "react";
import { FolderUp, Loader2, Search, Trash2, Upload } from "lucide-react";
import {
  LAYOUT_TEMPLATE_CATEGORIES,
  type LayoutTemplateCategory,
} from "@/data/layout-templates";
import type { SharedLayoutTemplateRecord } from "@/lib/server/layout-templates";
import { sessionFetch } from "@/lib/authenticated-fetch";

export interface LayoutTemplateManagerProps {
  initialItems: SharedLayoutTemplateRecord[];
  initialTotalBytes: number;
  maxCount: number;
}

const ACCEPTED_RE = /^image\/(jpeg|png|webp)$/i;
const MAX_LONG_EDGE = 1600;
const JPEG_QUALITY = 0.85;
const UPLOAD_CHUNK_SIZE = 4;

const panel =
  "rounded-[3px] border border-[var(--kada-border-strong)] bg-[var(--kada-panel)] p-5 sm:p-6";
const control =
  "h-9 rounded-[2px] border border-[var(--kada-border-strong)] bg-[var(--kada-recessed)] px-2.5 text-sm text-[var(--kada-text)] focus:border-[var(--kada-amber)] focus:outline-none";
const btn =
  "inline-flex h-9 items-center gap-1.5 rounded-[2px] border border-[var(--kada-border-strong)] bg-[var(--kada-raised)] px-3 text-sm text-[var(--kada-text)] hover:bg-[var(--kada-hover)] disabled:opacity-50";
const btnPrimary =
  "inline-flex h-9 items-center gap-1.5 rounded-[2px] border border-[var(--kada-amber)] bg-[var(--kada-amber)] px-3 text-sm font-medium text-[#141416] hover:brightness-110 disabled:opacity-50";

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 MB";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * 在浏览器端将模板图压缩到长边 ≤ 1600px JPEG（单张约 150–250 KB），
 * 80 款跨页总占用约 15–20 MB，多门店加载迅速且不影响 AI 版式参考质量。
 */
async function compressTemplateFile(file: File): Promise<File> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const nw = img.naturalWidth || img.width;
        const nh = img.naturalHeight || img.height;
        if (!nw || !nh) {
          resolve(file);
          return;
        }
        const maxSide = Math.max(nw, nh);
        if (maxSide <= MAX_LONG_EDGE && file.size <= 350 * 1024) {
          resolve(file);
          return;
        }
        const scale = Math.min(1, MAX_LONG_EDGE / maxSide);
        const tw = Math.max(1, Math.round(nw * scale));
        const th = Math.max(1, Math.round(nh * scale));
        const canvas = document.createElement("canvas");
        canvas.width = tw;
        canvas.height = th;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(file);
          return;
        }
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, tw, th);
        ctx.drawImage(img, 0, 0, tw, th);
        canvas.toBlob(
          (blob) => {
            canvas.width = 0;
            canvas.height = 0;
            if (!blob || blob.size >= file.size) {
              resolve(file);
              return;
            }
            const base = file.name.replace(/\.[^/.]+$/, "") || "template";
            resolve(new File([blob], `${base}.jpg`, { type: "image/jpeg" }));
          },
          "image/jpeg",
          JPEG_QUALITY
        );
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(file);
    };
    img.src = url;
  });
}

export function LayoutTemplateManager({
  initialItems,
  initialTotalBytes,
  maxCount,
}: LayoutTemplateManagerProps) {
  const [items, setItems] = useState<SharedLayoutTemplateRecord[]>(initialItems);
  const [totalBytes, setTotalBytes] = useState<number>(initialTotalBytes);
  const [uploadCategory, setUploadCategory] =
    useState<LayoutTemplateCategory>("门店自建");
  const [filterCategory, setFilterCategory] = useState<
    LayoutTemplateCategory | "all"
  >("all");
  const [keyword, setKeyword] = useState("");
  const [isDragOver, setIsDragOver] = useState(false);

  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(
    null
  );
  const [message, setMessage] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const filesInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return items.filter((item) => {
      if (filterCategory !== "all" && item.category !== filterCategory) {
        return false;
      }
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [items, filterCategory, keyword]);

  const handleUploadFiles = async (fileList: FileList | File[]) => {
    const raw = Array.from(fileList).filter((f) => ACCEPTED_RE.test(f.type));
    if (raw.length === 0) {
      setErrorMsg("未检测到 JPG、PNG 或 WebP 图片文件。");
      return;
    }
    raw.sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true }));

    setUploading(true);
    setErrorMsg("");
    setMessage("");
    setProgress({ done: 0, total: raw.length });

    const createdAll: SharedLayoutTemplateRecord[] = [];
    const failedNames: string[] = [];
    let latestBytes = totalBytes;

    try {
      for (let i = 0; i < raw.length; i += UPLOAD_CHUNK_SIZE) {
        const chunk = raw.slice(i, i + UPLOAD_CHUNK_SIZE);
        const compressed = await Promise.all(chunk.map(compressTemplateFile));
        const form = new FormData();
        form.set("category", uploadCategory);
        for (const f of compressed) {
          form.append("files", f, f.name);
        }
        const res = await sessionFetch("/api/admin/layout-templates", {
          method: "POST",
          body: form,
        });
        const data = (await res.json().catch(() => null)) as {
          created?: SharedLayoutTemplateRecord[];
          failed?: Array<{ name: string; error: string }>;
          totalBytes?: number;
          error?: string;
        } | null;

        if (res.ok && data?.created?.length) {
          createdAll.push(...data.created);
          if (typeof data.totalBytes === "number") latestBytes = data.totalBytes;
          if (data.failed?.length) {
            failedNames.push(...data.failed.map((f) => `${f.name}（${f.error}）`));
          }
        } else {
          failedNames.push(
            ...chunk.map((f) => `${f.name}（${data?.error || `HTTP ${res.status}`}）`)
          );
          if (data?.error?.includes("上限")) break;
        }

        setProgress({
          done: Math.min(raw.length, i + chunk.length),
          total: raw.length,
        });
      }

      if (createdAll.length > 0) {
        setItems((prev) =>
          [...createdAll, ...prev].sort((a, b) =>
            a.name.localeCompare(b.name, "zh-CN", { numeric: true })
          )
        );
        setTotalBytes(latestBytes);
        setMessage(
          `已上传 ${createdAll.length} 款模板至「${uploadCategory}」，所有门店账号刷新工作台即可使用。`
        );
      }
      if (failedNames.length > 0) {
        setErrorMsg(
          `有 ${failedNames.length} 张未上传：${failedNames.slice(0, 3).join("；")}${
            failedNames.length > 3 ? "…" : ""
          }`
        );
      }
    } finally {
      setUploading(false);
      setProgress(null);
    }
  };

  const handleUpdateCategory = async (
    id: string,
    category: LayoutTemplateCategory
  ) => {
    setBusyId(id);
    setErrorMsg("");
    try {
      const res = await sessionFetch("/api/admin/layout-templates", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, category }),
      });
      const data = (await res.json().catch(() => null)) as {
        item?: SharedLayoutTemplateRecord;
        error?: string;
      } | null;
      if (!res.ok || !data?.item) {
        throw new Error(data?.error || "更新分类失败");
      }
      setItems((prev) => prev.map((it) => (it.id === id ? data.item! : it)));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "更新分类失败");
    } finally {
      setBusyId(null);
    }
  };

  const handleRename = async (id: string, name: string, fallback: string) => {
    const trimmed = name.trim();
    if (!trimmed || trimmed === fallback) return;
    setBusyId(id);
    setErrorMsg("");
    try {
      const res = await sessionFetch("/api/admin/layout-templates", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, name: trimmed }),
      });
      const data = (await res.json().catch(() => null)) as {
        item?: SharedLayoutTemplateRecord;
        error?: string;
      } | null;
      if (!res.ok || !data?.item) {
        throw new Error(data?.error || "重命名失败");
      }
      setItems((prev) =>
        prev
          .map((it) => (it.id === id ? data.item! : it))
          .sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true }))
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "重命名失败");
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    setErrorMsg("");
    try {
      const res = await sessionFetch("/api/admin/layout-templates", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const data = (await res.json().catch(() => null)) as {
        totalBytes?: number;
        error?: string;
      } | null;
      if (!res.ok) throw new Error(data?.error || "删除失败");
      setItems((prev) => prev.filter((it) => it.id !== id));
      if (typeof data?.totalBytes === "number") setTotalBytes(data.totalBytes);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "删除失败");
    } finally {
      setBusyId(null);
    }
  };

  const handleClearAll = async () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setConfirmClear(false);
    setUploading(true);
    setErrorMsg("");
    try {
      const res = await sessionFetch("/api/admin/layout-templates", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ all: true }),
      });
      if (!res.ok) throw new Error("清空失败");
      setItems([]);
      setTotalBytes(0);
      setMessage("已清空所有服务器共享模板。");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "清空失败");
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-5">
      <input
        ref={filesInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        className="sr-only"
        onChange={(e) => {
          if (e.target.files?.length) void handleUploadFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        {...({
          webkitdirectory: "",
          directory: "",
        } as React.InputHTMLAttributes<HTMLInputElement>)}
        className="sr-only"
        onChange={(e) => {
          if (e.target.files?.length) void handleUploadFiles(e.target.files);
          e.target.value = "";
        }}
      />

      {/* Stats + Upload Section */}
      <section className={panel}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="font-semibold text-[var(--kada-text)]">
              全店共享特色版模板库
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[var(--kada-text-secondary)]">
              管理员统一上传后，所有门店账号在「特色排版」工作区自动同步使用（员工不可删除总部模板）。上传前会在浏览器自动压缩至长边 1600px JPEG（单张约 150–250 KB，80 款约 15–20 MB），存放在服务器数据卷中。
            </p>
          </div>
          {items.length > 0 && (
            <button
              type="button"
              disabled={uploading}
              onClick={() => void handleClearAll()}
              className={`inline-flex h-8 items-center gap-1.5 rounded-[2px] border px-2.5 text-xs ${
                confirmClear
                  ? "border-rose-500/70 bg-rose-500/20 text-rose-200"
                  : "border-[var(--kada-border-strong)] text-[var(--kada-text-secondary)] hover:border-rose-500/50 hover:text-rose-300"
              }`}
            >
              <Trash2 className="size-3.5" />
              {confirmClear ? "再次点击确认清空全部" : "清空全部模板"}
            </button>
          )}
        </div>

        <dl className="my-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div className="rounded-[2px] border border-[var(--kada-border-strong)] bg-[var(--kada-recessed)] p-3">
            <dt className="text-xs text-[var(--kada-text-secondary)]">共享模板数</dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums">
              {items.length} <span className="text-xs font-normal text-[var(--kada-text-muted)]">/ {maxCount}</span>
            </dd>
          </div>
          <div className="rounded-[2px] border border-[var(--kada-border-strong)] bg-[var(--kada-recessed)] p-3">
            <dt className="text-xs text-[var(--kada-text-secondary)]">服务器磁盘占用</dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums">
              {formatBytes(totalBytes)}
            </dd>
          </div>
          <div className="col-span-2 rounded-[2px] border border-[var(--kada-border-strong)] bg-[var(--kada-recessed)] p-3 sm:col-span-1">
            <dt className="text-xs text-[var(--kada-text-secondary)]">自动压缩规格</dt>
            <dd className="mt-1 text-sm font-medium text-[var(--kada-amber)]">
              ≤ 1600px JPEG · 85%
            </dd>
          </div>
        </dl>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragOver(true);
          }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragOver(false);
            if (!uploading && e.dataTransfer.files?.length) {
              void handleUploadFiles(e.dataTransfer.files);
            }
          }}
          className={`flex flex-col items-center justify-between gap-3 rounded-[2px] border border-dashed p-4 transition-colors sm:flex-row ${
            isDragOver
              ? "border-[var(--kada-amber)] bg-[var(--kada-amber)]/10"
              : "border-[var(--kada-border-strong)] bg-[var(--kada-recessed)]"
          }`}
        >
          <div className="flex flex-wrap items-center gap-2.5">
            <label className="text-xs text-[var(--kada-text-secondary)]">
              上传归属分类
            </label>
            <select
              aria-label="上传归属分类"
              disabled={uploading}
              value={uploadCategory}
              onChange={(e) =>
                setUploadCategory(e.target.value as LayoutTemplateCategory)
              }
              className={control}
            >
              {LAYOUT_TEMPLATE_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
            <span className="text-xs text-[var(--kada-text-muted)]">
              支持拖拽图片到此处，或整文件夹导入（如 01.jpg–80.jpg）
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              disabled={uploading}
              onClick={() => filesInputRef.current?.click()}
              className={btnPrimary}
            >
              {uploading ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Upload className="size-4" />
              )}
              <span>批量选图</span>
            </button>
            <button
              type="button"
              disabled={uploading}
              onClick={() => folderInputRef.current?.click()}
              className={btn}
            >
              <FolderUp className="size-4" />
              <span>导入文件夹</span>
            </button>
          </div>
        </div>

        {progress && (
          <div className="mt-3 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-[var(--kada-text-secondary)]">
              <span>正在压缩并分批上传到服务器…</span>
              <span className="tabular-nums">
                {progress.done} / {progress.total}
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-[var(--kada-recessed)]">
              <div
                className="h-full bg-[var(--kada-amber)] transition-all"
                style={{
                  width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%`,
                }}
              />
            </div>
          </div>
        )}

        {message && (
          <p role="status" className="mt-3 text-xs text-emerald-300">
            {message}
          </p>
        )}
        {errorMsg && (
          <p role="alert" className="mt-3 text-xs text-rose-300">
            {errorMsg}
          </p>
        )}
      </section>

      {/* Template Grid */}
      <section className={panel}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setFilterCategory("all")}
              className={`rounded-[2px] border px-2.5 py-1 text-xs ${
                filterCategory === "all"
                  ? "border-[var(--kada-amber)] bg-[var(--kada-amber)]/15 text-[var(--kada-amber)]"
                  : "border-[var(--kada-border-strong)] bg-[var(--kada-recessed)] text-[var(--kada-text-secondary)] hover:text-[var(--kada-text)]"
              }`}
            >
              全部 ({items.length})
            </button>
            {LAYOUT_TEMPLATE_CATEGORIES.map((cat) => {
              const count = items.filter((it) => it.category === cat).length;
              if (count === 0) return null;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setFilterCategory(cat)}
                  className={`rounded-[2px] border px-2.5 py-1 text-xs ${
                    filterCategory === cat
                      ? "border-[var(--kada-amber)] bg-[var(--kada-amber)]/15 text-[var(--kada-amber)]"
                      : "border-[var(--kada-border-strong)] bg-[var(--kada-recessed)] text-[var(--kada-text-secondary)] hover:text-[var(--kada-text)]"
                  }`}
                >
                  {cat} ({count})
                </button>
              );
            })}
          </div>
          <div className="relative w-56">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[var(--kada-text-muted)]" />
            <input
              type="text"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="搜索款式编号或名称…"
              className={`${control} w-full pl-8 text-xs`}
            />
          </div>
        </div>

        {filtered.length === 0 ? (
          <p className="py-10 text-center text-sm text-[var(--kada-text-secondary)]">
            {items.length === 0
              ? "尚未上传全店共享模板。请点击上方「批量选图」或「导入文件夹」上传门店 2:1 跨页样册。"
              : "没有符合筛选条件的模板。"}
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {filtered.map((item) => {
              const busy = busyId === item.id;
              return (
                <div
                  key={item.id}
                  className="overflow-hidden rounded-[2px] border border-[var(--kada-border-strong)] bg-[var(--kada-recessed)]"
                >
                  <div className="relative aspect-[2/1] w-full overflow-hidden bg-[#0E0E10]">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={item.imageUrl}
                      alt={item.name}
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                    <span className="absolute bottom-1 right-1 rounded-[1px] bg-black/75 px-1 text-[10px] tabular-nums text-zinc-200">
                      {item.width}×{item.height} · {formatBytes(item.sizeBytes)}
                    </span>
                  </div>
                  <div className="space-y-1.5 p-2">
                    <input
                      type="text"
                      defaultValue={item.name}
                      disabled={busy}
                      aria-label={`模板名称 ${item.name}`}
                      onBlur={(e) =>
                        void handleRename(item.id, e.target.value, item.name)
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          (e.target as HTMLInputElement).blur();
                        }
                      }}
                      className="h-7 w-full rounded-[2px] border border-transparent bg-transparent px-1 text-xs font-medium text-[var(--kada-text)] hover:border-[var(--kada-border-strong)] focus:border-[var(--kada-amber)] focus:bg-[var(--kada-panel)] focus:outline-none"
                    />
                    <div className="flex items-center justify-between gap-1.5">
                      <select
                        aria-label={`修改 ${item.name} 分类`}
                        value={item.category}
                        disabled={busy}
                        onChange={(e) =>
                          void handleUpdateCategory(
                            item.id,
                            e.target.value as LayoutTemplateCategory
                          )
                        }
                        className="h-6 flex-1 rounded-[2px] border border-[var(--kada-border-strong)] bg-[var(--kada-panel)] px-1.5 text-[11px] text-[var(--kada-text-secondary)] focus:border-[var(--kada-amber)] focus:outline-none"
                      >
                        {LAYOUT_TEMPLATE_CATEGORIES.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={busy}
                        title="删除该模板"
                        aria-label={`删除 ${item.name}`}
                        onClick={() => void handleDelete(item.id)}
                        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[2px] border border-[var(--kada-border-strong)] text-[var(--kada-text-secondary)] hover:border-rose-500/60 hover:text-rose-300 disabled:opacity-40"
                      >
                        <Trash2 className="size-3" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
