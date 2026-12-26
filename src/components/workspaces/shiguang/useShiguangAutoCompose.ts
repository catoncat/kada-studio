"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import type { ShiguangOrderState } from "@/data/shiguang-catalog";
import type { ShiguangWallLibrary } from "@/data/shiguang-wall-cards";
import { runAutoWallPickStage } from "@/lib/shiguang-auto-runner";
import { computeGazeVectorSummary } from "@/lib/shiguang-compositor";
import type { SavedShiguangProjectSummary } from "@/lib/shiguang-idb";
import { getShiguangOrderStore, type ShiguangOrderStore } from "@/lib/shiguang-order-store";
import type { GazeVectorSummary } from "@/lib/shiguang-prompts";
import { loadShiguangSceneAssets } from "@/lib/shiguang-scene-assets";
import { getShiguangTaskQueue, type ShiguangTaskQueue } from "@/lib/shiguang-task-queue";
import type { KadaSettings } from "@/types/kada";
import type { ShiguangNavMode } from "./ShiguangEditorShell";

export interface AutoPhoto {
  readonly url: string;
  readonly name: string;
  readonly rawId?: string;
}

/** 这一单正在做什么，制作过程和各处的等待提示都看它。 */
export interface ShiguangAutoActivity {
  readonly agent?: "pick";
  readonly figure?: { readonly step: "make" | "check"; readonly since: number; readonly status?: string };
}

/**
 * 轻量响应式适配器：所有识图建单、选墙、生图与质检均委托给 ShiguangTaskQueue 与 ShiguangOrderStore，
 * Stage 1 完成后仅在用户仍停留在发起页时打开编辑器，否则弹出不抢焦点的提示通知。
 */
export function useShiguangAutoCompose({
  accountId,
  settings,
  library,
  order,
  gazeSummary = null,
  store,
  queue,
  navMode = "start",
  onOrderCreated,
  onJumpToOrder,
  resetOrderClean,
  onReady,
}: {
  readonly accountId: string;
  readonly settings: KadaSettings;
  readonly library: ShiguangWallLibrary | null;
  readonly order: ShiguangOrderState;
  readonly gazeSummary?: GazeVectorSummary | null;
  readonly store?: ShiguangOrderStore | null;
  readonly queue?: ShiguangTaskQueue | null;
  readonly navMode?: ShiguangNavMode;
  readonly onOrderCreated?: (createdOrder: ShiguangOrderState) => void;
  readonly onJumpToOrder?: (projectId: string) => void;
  readonly resetOrderClean?: (next: ShiguangOrderState) => void;
  readonly setFreshCutout?: (url: string, label: string, extra?: Partial<ShiguangOrderState>) => void;
  readonly setOrder?: React.Dispatch<React.SetStateAction<ShiguangOrderState>>;
  readonly onFigureUnknown?: (projectId: string, requestId: string | undefined) => void;
  readonly onProjectSaved?: (summary: SavedShiguangProjectSummary) => void;
  readonly projects?: readonly SavedShiguangProjectSummary[];
  readonly onReady?: () => void;
}) {
  const activeStore = useMemo(
    () => store ?? getShiguangOrderStore(accountId),
    [accountId, store],
  );
  const activeQueue = useMemo(
    () => queue ?? getShiguangTaskQueue(accountId),
    [accountId, queue],
  );
  const queueSnapshot = useSyncExternalStore(
    activeQueue.subscribe,
    activeQueue.getSnapshot,
    activeQueue.getSnapshot,
  );

  const [reading, setReading] = useState(false);
  const [preparingJobId, setPreparingJobId] = useState<string | null>(null);
  const [agentBusyByProject, setAgentBusyByProject] = useState<Readonly<Record<string, boolean>>>({});
  const agentSeqRef = useRef<Map<string, number>>(new Map());
  const navRef = useRef({ navMode, projectId: order.projectId });
  useEffect(() => {
    navRef.current = { navMode, projectId: order.projectId };
  }, [navMode, order.projectId]);

  useEffect(() => {
    if (!preparingJobId) return;
    const job = queueSnapshot.jobs.find((j) => j.jobId === preparingJobId);
    if (!job) return;
    const terminal =
      job.status === "failed" ||
      job.status === "cancelled" ||
      job.status === "interrupted_unconfirmed" ||
      job.status === "completed" ||
      job.status === "postprocess_failed" ||
      job.status === "persist_failed";
    if (!terminal && job.stage === "prepare") return;
    const timer = window.setTimeout(() => {
      setPreparingJobId(null);
      setReading(false);
      if (job.status === "failed") {
        toast.error(job.errorMessage || "照片读取失败，请换一张再试");
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [preparingJobId, queueSnapshot.jobs]);

  const runAgent = useCallback(
    (from: ShiguangOrderState) => {
      if (!library || !from.auto) return;
      if (activeStore.tabLock.getRole() === "readonly") {
        toast.error("当前标签页为只读模式，请先接管编辑权");
        return;
      }
      const { projectId } = from;
      const nextSeq = (agentSeqRef.current.get(projectId) ?? 0) + 1;
      agentSeqRef.current.set(projectId, nextSeq);
      const isLatest = () => agentSeqRef.current.get(projectId) === nextSeq;
      setAgentBusyByProject((prev) => ({ ...prev, [projectId]: true }));
      void (async () => {
        try {
          await activeStore.flushProject(projectId);
          await runAutoWallPickStage({
            store: activeStore,
            projectId,
            fromOrder: from,
            library,
            isLatest,
          });
        } catch {
          // Keep existing layout when AI wall picking fails
        } finally {
          if (isLatest()) {
            setAgentBusyByProject((prev) => ({ ...prev, [projectId]: false }));
          }
        }
      })();
    },
    [activeStore, library],
  );

  const runFigure = useCallback(
    async (from: ShiguangOrderState, mayRedo = false) => {
      void mayRedo;
      try {
        await activeStore.tabLock.ready();
        if (!activeStore.tabLock.isLeader()) {
          toast.error("当前标签页为只读模式，请先接管编辑权");
          return;
        }
        const cached = activeStore.getCachedOrder(from.projectId);
        if (cached) {
          await activeStore.flushProject(from.projectId);
        } else {
          const existing = await activeStore.openProject(from.projectId);
          if (existing) await activeStore.flushProject(from.projectId);
          else await activeStore.registerNewOrder(from, { immediate: true });
        }
        const kind = from.figureSource === "ai-matting" ? "ai-matting" : "ai-outside";
        let resolvedGaze = from.projectId === order.projectId ? gazeSummary : null;
        if (kind === "ai-outside" && !resolvedGaze) {
          try {
            resolvedGaze = computeGazeVectorSummary(from, await loadShiguangSceneAssets(from, ""));
          } catch {
            resolvedGaze = null;
          }
        }
        await activeQueue.enqueueFigureJob({
          projectId: from.projectId,
          kind,
          settings,
          gazeSummary: resolvedGaze,
        });
        toast.success("已加入框外人物生成队列");
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "人物生成请求未能启动");
      }
    },
    [activeQueue, activeStore, gazeSummary, order.projectId, settings],
  );

  const start = useCallback(
    async (
      photos: readonly [AutoPhoto, AutoPhoto],
      assignRoles: boolean,
      customerName: string,
      orderNo = "",
      projectId?: string,
    ) => {
      if (!library || reading) return;
      const originMode = navRef.current.navMode;
      setReading(true);
      try {
        const { jobId } = await activeQueue.enqueueAutoCompose({
          photos,
          assignRoles,
          customerName: customerName.trim(),
          orderNo: orderNo.trim(),
          projectId,
          library,
          settings,
          allowAutoRedo: true,
          onDraftReady: (createdPid, createdOrder) => {
            setPreparingJobId(null);
            setReading(false);
            const stillOnStart = originMode === "start" && navRef.current.navMode === "start";
            const stillOnSwapOrder =
              Boolean(projectId) &&
              originMode === "editor" &&
              navRef.current.navMode === "editor" &&
              navRef.current.projectId === projectId;
            if (stillOnStart || stillOnSwapOrder) {
              if (onOrderCreated) {
                onOrderCreated(createdOrder);
              } else {
                resetOrderClean?.(createdOrder);
                onReady?.();
              }
            } else {
              toast.info("新制作单已就绪，正在后台生成人物", {
                action: onJumpToOrder
                  ? { label: "查看", onClick: () => onJumpToOrder(createdPid) }
                  : undefined,
              });
            }
          },
        });
        setPreparingJobId(jobId);
      } catch (error) {
        setPreparingJobId(null);
        setReading(false);
        toast.error(error instanceof Error ? error.message : "照片读取失败，请换一张再试");
      }
    },
    [activeQueue, library, onJumpToOrder, onOrderCreated, onReady, reading, resetOrderClean, settings],
  );

  const projectState = queueSnapshot.projectStates[order.projectId];
  const isProjectActive = Boolean(
    projectState && (projectState.status === "queued" || projectState.status === "inflight"),
  );
  const agentBusy = Boolean(projectState?.agentBusy || agentBusyByProject[order.projectId]);
  const isPreparing = Boolean(
    isProjectActive && projectState?.activeKind === "auto-compose" && projectState?.activeStage === "prepare",
  );

  const activity = useMemo<ShiguangAutoActivity | undefined>(() => {
    if (!agentBusy && !projectState?.figureStep && !isProjectActive) return undefined;
    const figure = projectState?.figureStep
      ? {
          step: projectState.figureStep,
          since: projectState.figureSince ?? 0,
          status: projectState.figureStatus,
        }
      : isProjectActive
        ? {
            step: (projectState?.activeStage === "check" || projectState?.activeStage === "redo-check"
              ? "check"
              : "make") as "make" | "check",
            since: projectState?.figureSince ?? 0,
            status: projectState?.status === "queued" ? "排队中" : projectState?.figureStatus,
          }
        : undefined;
    return {
      agent: agentBusy ? "pick" : undefined,
      figure,
    };
  }, [agentBusy, isProjectActive, projectState]);

  const figure = activity?.figure;
  const runLabel = reading || isPreparing
    ? "正在出片"
    : figure
      ? figure.step === "check"
        ? "正在检查人物"
        : `正在生成人物${figure.status ? `（${figure.status}）` : ""}`
      : activity?.agent
        ? "正在选墙配色"
        : undefined;

  return { reading, start, runFigure, runAgent, activity, runLabel };
}
