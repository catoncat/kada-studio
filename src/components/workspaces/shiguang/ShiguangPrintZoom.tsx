import React, { useCallback, useState } from "react";
import { Minus, Plus } from "lucide-react";

type Size = { width: number; height: number };
type Point = { x: number; y: number };
type View = Size & Point & { percent: number | null };

const center = { x: 0, y: 0 };
const fit = { ...center, percent: null };
const maxZoom = 200;
const step = 1.15;
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

function fitPercent(view: Size, image: Size) {
  return Math.max(1, 100 * Math.min((view.width - 12) / image.width, (view.height - 12) / image.height, 1));
}

function bound(view: View, image: Size): View {
  if (view.percent === null) return view;
  const dx = Math.max(0, (image.width * view.percent / 100 - view.width) / 2);
  const dy = Math.max(0, (image.height * view.percent / 100 - view.height) / 2);
  return { ...view, x: clamp(view.x, -dx, dx), y: clamp(view.y, -dy, dy) };
}

// Keep the same image point under the cursor or between the two moving fingers.
function zoomAt(view: View, image: Size, factor: number, from = center, to = from): View {
  const fitted = fitPercent(view, image);
  const current = view.percent ?? fitted;
  const percent = clamp(current * factor, Math.min(5, fitted), maxZoom);
  const ratio = percent / current;
  return bound({
    ...view, percent,
    x: to.x + (view.x - from.x) * ratio,
    y: to.y + (view.y - from.y) * ratio,
  }, image);
}

function pointer(el: HTMLElement, event: MouseEvent): Point {
  const rect = el.getBoundingClientRect();
  return { x: event.clientX - rect.left - rect.width / 2, y: event.clientY - rect.top - rect.height / 2 };
}

function gesture(points: Map<number, Point>) {
  const [a, b] = points.values();
  if (!b) return { point: a, distance: 1 };
  return {
    point: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
  };
}

export function usePrintZoom(image: Size) {
  const [view, setView] = useState<View>({ width: 0, height: 0, ...fit });
  const fitted = fitPercent(view, image);
  const percent = view.percent ?? fitted;
  const min = Math.min(5, fitted);
  const reset = () => setView((v) => ({ ...v, ...fit }));
  const resize = (factor: number) => setView((v) => zoomAt(v, image, factor));
  const setPercent = (value: number) => setView((v) => zoomAt(v, image, value / (v.percent ?? fitPercent(v, image))));

  const viewportRef = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const measure = () => {
      const width = el.clientWidth;
      const height = el.clientHeight;
      setView((v) => bound({ ...v, width, height }, image));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    const points = new Map<number, Point>();
    const events = new AbortController();
    const { signal } = events;
    el.addEventListener("wheel", (e) => {
      e.preventDefault();
      if (!e.deltaY) return;
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1;
      const delta = clamp(e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.0016), -0.3, 0.3);
      const anchor = pointer(el, e);
      setView((v) => zoomAt(v, image, Math.exp(-delta), anchor));
    }, { passive: false, signal });
    el.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || points.size >= 2) return;
      el.setPointerCapture(e.pointerId);
      points.set(e.pointerId, pointer(el, e));
    }, { signal });
    el.addEventListener("pointermove", (e) => {
      if (!points.has(e.pointerId)) return;
      const before = gesture(points);
      points.set(e.pointerId, pointer(el, e));
      const after = gesture(points);
      const factor = after.distance / before.distance;
      setView((v) => v.percent === null && factor === 1 ? v : zoomAt(v, image, factor, before.point, after.point));
    }, { signal });
    const release = (e: PointerEvent) => points.delete(e.pointerId);
    el.addEventListener("pointerup", release, { signal });
    el.addEventListener("pointercancel", release, { signal });
    el.addEventListener("lostpointercapture", release, { signal });
    el.addEventListener("dblclick", (e) => {
      const anchor = pointer(el, e);
      setView((v) => v.percent === null ? zoomAt(v, image, 2, anchor) : { ...v, ...fit });
    }, { signal });
    return () => {
      observer.disconnect();
      events.abort();
    };
  }, [image]);

  const width = image.width * percent / 100;
  const height = image.height * percent / 100;
  const pannable = width > view.width || height > view.height;
  return {
    reset,
    viewportRef,
    pannable,
    style: { width, height, transform: `translate3d(${view.x}px, ${view.y}px, 0)` },
    controls: { percent, min, fitted: view.percent === null, reset, resize, setPercent },
  };
}

const button = "inline-flex h-9 items-center justify-center rounded-md px-2 hover:bg-[var(--sg-bg-hover)] disabled:opacity-35 disabled:pointer-events-none";

export function PrintZoomControls({ percent, min, fitted, reset, resize, setPercent }: ReturnType<typeof usePrintZoom>["controls"]) {
  const [draft, setDraft] = useState<string | null>(null);
  const display = Math.round(percent);
  return (
    <div role="group" aria-label="查看比例" className="flex items-center gap-1">
      <button type="button" className={`${button} aria-pressed:bg-[var(--sg-bg-seg-active)]`} aria-pressed={fitted} onClick={reset}>适应窗口</button>
      <button type="button" className={button} aria-label="缩小" disabled={percent <= min} onClick={() => resize(1 / step)}><Minus className="size-4" /></button>
      <input
        type="range" aria-label="看图缩放" aria-valuetext={`${display}%`}
        min={Math.floor(min)} max={maxZoom} value={display}
        onChange={(e) => setPercent(e.target.valueAsNumber)}
        className="h-8 w-[clamp(100px,16vw,240px)] cursor-pointer accent-[var(--sg-accent)]"
      />
      <button type="button" className={button} aria-label="放大" disabled={percent >= maxZoom} onClick={() => resize(step)}><Plus className="size-4" /></button>
      <label className="flex h-8 items-center gap-0.5 rounded-md border border-[var(--sg-border)] bg-[var(--sg-bg-input)] px-2 tabular-nums focus-within:border-[var(--sg-accent)]">
        <input
          aria-label="缩放百分比" inputMode="numeric" maxLength={3} className="w-[3.5ch] bg-transparent text-right outline-none"
          value={draft ?? display}
          onFocus={(e) => e.target.select()}
          onChange={(e) => { if (/^\d*$/.test(e.target.value)) setDraft(e.target.value); }}
          onBlur={() => {
            if (draft) setPercent(Number(draft));
            setDraft(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") {
              e.preventDefault();
              setDraft(null);
              e.currentTarget.select();
            }
          }}
        />%
      </label>
    </div>
  );
}
