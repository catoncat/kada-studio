"use client";

import React, { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import { getShiguangCopyByNo, getShiguangStyleById } from "@/data/shiguang-catalog";
import { sceneLabel, type ShiguangAutoPlan } from "@/lib/shiguang-auto-plan";
import { rgbToHex } from "@/lib/shiguang-tone";
import type { ShiguangAutoActivity } from "./useShiguangAutoCompose";

interface Step {
  readonly id: string;
  readonly title: string;
  readonly detail?: string;
  readonly swatch?: string;
  readonly active?: boolean;
  readonly failed?: boolean;
  /** 进行中的步骤从这时开始计秒。 */
  readonly since?: number;
  readonly seconds?: number;
}

function layoutSteps(plan: ShiguangAutoPlan, agent: ShiguangAutoActivity["agent"]): readonly Step[] {
  if (agent === "pick") return [{ id: "pick", title: "选墙、配色、选文案", active: true }];
  if (agent === "judge") return [{ id: "compare", title: "比较小样", active: true }];
  const [look] = plan.looks;
  const style = getShiguangStyleById(look.wallId);
  const compared = plan.trace?.compared;
  return [
    ...(compared ? [{ id: "compare", title: `比较 ${compared.count} 套小样`, detail: compared.why }] : []),
    { id: "wall", title: `墙：${style.label}`, detail: look.whyWall },
    { id: "tone", title: "背景色", detail: look.whyTone, swatch: look.wallTone?.tintHex ?? rgbToHex(...style.wallToneRgb) },
    { id: "copy", title: `文案：${getShiguangCopyByNo(look.copyNo).label.replace(/（.*）$/, "")}`, detail: look.whyCopy },
  ];
}

function figureSteps(plan: ShiguangAutoPlan, figure: ShiguangAutoActivity["figure"]): readonly Step[] {
  const tries = plan.trace?.figures ?? [];
  return tries.flatMap(({ seconds, issues, failed }, i): readonly Step[] => {
    const now = i === tries.length - 1 ? figure : undefined;
    const making = now?.step === "make";
    const title = i === 0 ? "生成人物" : `生成人物（第 ${i + 1} 次）`;
    if (!making && seconds === undefined && !failed) return [];
    const make: Step = failed && seconds === undefined
      ? { id: `make-${i}`, title, failed: true, detail: failed === "unknown" ? "结果待确认" : "没有成功" }
      : { id: `make-${i}`, title, active: making, since: making ? now.since : undefined, seconds, detail: making ? now.status : undefined };
    if (issues === undefined) return now?.step === "check" ? [make, { id: `check-${i}`, title: "检查人物", active: true }] : [make];
    const found = issues === null ? "没能检查" : issues.length > 0 ? issues.join("、") : "没有发现问题";
    return [make, { id: `check-${i}`, title: "检查人物", detail: i < tries.length - 1 ? `${found}，重做一次` : found }];
  });
}

function Seconds({ since }: { readonly since: number }) {
  const [now, setNow] = useState(since);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, 1000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [since]);
  return <>{Math.max(0, Math.round((now - since) / 1000))} 秒</>;
}

export function ShiguangTimelineList({ steps }: { readonly steps: readonly Step[] }) {
  return (
    <ol className="pt-2.5">
      {steps.map((step, i) => (
        <li
          key={step.id}
          className="sg-step-in relative pb-3 pl-[18px] text-[12.5px] leading-[1.5] last:pb-0"
          style={{ animationDelay: `${Math.min(i, 6) * 70}ms` }}
        >
          {i < steps.length - 1 && (
            <span aria-hidden="true" className="absolute bottom-[-6px] left-[3px] top-[13px] w-px bg-[var(--sg-border-strong)]" />
          )}
          <span
            aria-hidden="true"
            className={[
              "absolute left-0 top-[6px] size-[7px] rounded-full",
              step.active ? "animate-pulse bg-[var(--sg-accent)] ring-[3px] ring-[var(--sg-accent-soft)]"
                : step.failed ? "bg-[var(--sg-warn-text)]" : "bg-[var(--sg-text-muted)]",
            ].join(" ")}
          />
          <span className={`flex items-center gap-1.5 ${step.active ? "text-[var(--sg-accent-text)]" : "text-[var(--sg-text-secondary)]"}`}>
            <span className="min-w-0 truncate">{step.title}</span>
            {step.swatch && (
              <span aria-hidden="true" className="size-3 shrink-0 rounded-[3px] border border-[var(--sg-border-strong)]" style={{ backgroundColor: step.swatch }} />
            )}
            {(step.since !== undefined || step.seconds !== undefined) && (
              <span className="ml-auto shrink-0 tabular-nums text-[var(--sg-text-muted)]">
                {step.since !== undefined ? <Seconds since={step.since} /> : `${step.seconds} 秒`}
              </span>
            )}
          </span>
          {step.detail && <span className="mt-0.5 block text-[var(--sg-text-muted)]">{step.detail}</span>}
        </li>
      ))}
    </ol>
  );
}

/** AI 的制作过程：边做边长，做完收起，点开还能看到每一步的理由。 */
export function ShiguangAutoTimeline({ plan, activity }: {
  readonly plan: ShiguangAutoPlan;
  readonly activity: ShiguangAutoActivity | undefined;
}) {
  const [pinned, setPinned] = useState<boolean | null>(null);
  const trace = plan.trace;
  if (!trace) return null;
  const working = Boolean(activity?.agent || activity?.figure);
  const open = pinned ?? working;
  const steps: readonly Step[] = [
    { id: "read", title: "看照片", detail: trace.saw ?? (plan.read ? sceneLabel(plan.read.scene) : "没认出照片类型") },
    ...layoutSteps(plan, activity?.agent),
    ...figureSteps(plan, activity?.figure),
  ];
  return (
    <section aria-label="AI 制作过程" className="border-b border-[var(--sg-border)] pb-3.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setPinned(!open)}
        className="flex w-full items-center gap-1.5 text-[12.5px] font-medium text-[var(--sg-text-secondary)] transition-colors hover:text-[var(--sg-text)]"
      >
        AI 制作过程
        {!working && trace.seconds !== undefined && (
          <span className="font-normal tabular-nums text-[var(--sg-text-muted)]">用时 {trace.seconds} 秒</span>
        )}
        <ChevronDown aria-hidden="true" className={`ml-auto size-3.5 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && <ShiguangTimelineList steps={steps} />}
    </section>
  );
}
