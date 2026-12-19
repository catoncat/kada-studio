"use client";
/* eslint-disable @next/next/no-img-element */

import { ImageOutputControls } from "@/components/ui/ImageOutputControls";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Activity,
  AlertCircle,
  BookmarkPlus,
  BookOpen,
  Bot,
  Camera,
  FolderInput,
  ImagePlus,
  Images,
  Play,
  SlidersHorizontal,
  Sun,
  Trash2,
  UserCheck,
  Wand2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  getActiveRevision,
  getDeliveryRevision,
  type AssetSourceKind,
  type DeliverableCard,
  type RawPhotoItem,
  type TaskScope,
} from "@/types/kada";
import {
  T2I_STUDIO_TEMPLATES,
  TEXT_EDIT_QUICK_EFFECTS,
  joinPromptClauses,
  togglePromptSnippet,
} from "@/data/creative-presets";
import { GLOBAL_PRESETS } from "@/data/presets";
import {
  DEFAULT_CAMERA_OPTICAL_PARAMS,
  DEFAULT_LIGHTING_OPTICAL_PARAMS,
  compileCameraPrompt,
  compileLightingPrompt,
  type CameraOpticalParams,
  type LightingOpticalParams,
} from "@/lib/engines";
import {
  CREATIVE_TRANSFER_OPTIONS,
  buildCreativeTransferClause,
  type CreativeTransferKind,
} from "@/lib/layout-studio-prompts";
import {
  CREATIVE_GUARDRAILS,
  CREATIVE_GUARDRAIL_MAP,
  DEFAULT_MULTI_IMAGE_GUARDRAILS,
  DEFAULT_TEXT_EDIT_GUARDRAILS,
  releaseConflictingGuardrails,
  toggleCreativeGuardrail,
  type CreativeGuardrailId,
} from "@/lib/creative-guardrails";
import {
  ensurePortableImageDataUrl,
  executeKadaAgent,
  type KadaGenerateParams,
} from "@/lib/ai-client";
import {
  createKadaId,
  fileToRawPhotoItem,
} from "@/lib/idb";
import {
  useKadaStore,
  type GenerationBatchTask,
} from "@/store/kada-store";
import {
  DccButton,
  DeliverablePickerModal,
  EmptyDropZone,
  PanelSection,
  SegmentedControl,
  collectImageFilesFromDataTransfer,
  type PickedDeliverableItem,
} from "@/components/ui/dcc-primitives";
import { StudioReviewStage } from "@/components/canvas/StudioReviewStage";
import { AutoSaveFolderHint } from "@/components/shell/AutoSaveFolderHint";
import { CreativeIntakeStage } from "@/components/workspaces/CreativeIntakeStage";
import { SaveAsThemeDialog } from "@/components/canvas/SaveAsThemeDialog";
import {
  OpticalCameraPopover,
  type OpticalMountPayload,
} from "@/components/conditioners/OpticalCameraPopover";
import {
  PoseLineArtModal,
  type PoseCandidateImage,
  type PoseLineArtExportResult,
} from "@/components/conditioners/PoseLineArtModal";
import {
  StylePresetPopover,
  type PresetApplyMode,
} from "@/components/conditioners/StylePresetPopover";
import { AgentDirectorDrawer } from "@/components/conditioners/AgentDirectorDrawer";

type CreativeSubMode = "text-edit" | "multi-image" | "text-to-image";
type RefTopologyMode = "single" | "pair" | "one-to-many" | "multiple";
type DrawCountOption = "1" | "2" | "4";

interface CreativeOriginalItem {
  id: string;
  rawPoolId?: string;
  targetDeliverableId?: string;
  parentRevId?: string;
  originFaceUrl?: string;
  sourceKind?: AssetSourceKind;
  name: string;
  dataUrl: string;
  width: number;
  height: number;
  customPrompt: string;
  expanded: boolean;
}

interface CreativeReferenceSlot {
  id: string;
  name: string;
  dataUrl: string;
  kind: "image" | "pose" | "sobel";
  variantPrompt: string;
}

const MAX_REFERENCE_SLOTS = 6;

function stripExt(filename: string): string {
  return filename.replace(/\.[a-zA-Z0-9]+$/, "").trim() || "未命名";
}

function remapRefMentionsOnRemove(text: string, removedNum: number): string {
  if (!text || !text.includes("@参考图")) return text;
  return text
    .replace(/@参考图(\d+)/g, (full, digits: string) => {
      const n = Number(digits);
      if (!Number.isFinite(n) || n <= 0) return full;
      if (n === removedNum) return "";
      if (n > removedNum) return `@参考图${n - 1}`;
      return full;
    })
    .replace(/[ \t]{2,}/g, " ")
    .replace(/^[；;，,\s]+|[ \t]+$/g, "");
}

export function CreativeLabWorkspace(): React.JSX.Element {
  const {
    activeWorkspace,
    orderSessionId,
    orderName,
    settings,
    updateSettings,
    rawPool,
    selectedRawIds,
    deliverables,
    activeDeliverable,
    jobs,
    enqueueGenerationBatch,
    setStageSourceMode,
    pendingCreativeRelay,
    clearPendingCreativeRelay,
    resolveOriginFaceUrl,
    outputDirHandle,
  } = useKadaStore();

  const [assignScratchToOrder, setAssignScratchToOrder] = useState(false);

  const [creativeMode, setCreativeMode] =
    useState<CreativeSubMode>("text-edit");
  const [originals, setOriginals] = useState<CreativeOriginalItem[]>([]);
  const [prevSessionId, setPrevSessionId] = useState(orderSessionId);
  if (prevSessionId !== orderSessionId) {
    setPrevSessionId(orderSessionId);
    setAssignScratchToOrder(false);
    setOriginals((prev) => prev.filter((item) => item.sourceKind === "external"));
  }
  const [selectedOrigId, setSelectedOrigId] = useState<string | null>(null);
  const [refSlots, setRefSlots] = useState<CreativeReferenceSlot[]>([]);
  const [refTopology, setRefTopology] = useState<RefTopologyMode>("single");

  // Main prompt + transparent optical conditioner state
  const [prompt, setPrompt] = useState<string>("");
  const [activeGuardrails, setActiveGuardrails] = useState<CreativeGuardrailId[]>(
    () => [...DEFAULT_TEXT_EDIT_GUARDRAILS]
  );
  const [transferTraits, setTransferTraits] = useState<CreativeTransferKind[]>(
    []
  );
  const [cameraOpticalEnabled, setCameraOpticalEnabled] =
    useState<boolean>(false);
  const [lightingOpticalEnabled, setLightingOpticalEnabled] =
    useState<boolean>(false);
  const [cameraOptical, setCameraOptical] = useState<CameraOpticalParams>(
    DEFAULT_CAMERA_OPTICAL_PARAMS
  );
  const [lightingOptical, setLightingOptical] = useState<LightingOpticalParams>(
    DEFAULT_LIGHTING_OPTICAL_PARAMS
  );

  // Conditioner mount popovers / drawers / modals
  const [opticalOpen, setOpticalOpen] = useState<boolean>(false);
  const [opticalInitialTab, setOpticalInitialTab] = useState<
    "camera" | "lighting"
  >("camera");
  const [presetOpen, setPresetOpen] = useState<boolean>(false);
  const [poseModalOpen, setPoseModalOpen] = useState<boolean>(false);
  const [agentDrawerOpen, setAgentDrawerOpen] = useState<boolean>(false);
  const [saveThemeOpen, setSaveThemeOpen] = useState<boolean>(false);
  const [origPickerOpen, setOrigPickerOpen] = useState<boolean>(false);
  const [refPickerOpen, setRefPickerOpen] = useState<boolean>(false);

  // Batch & single ref reverse-prompt loading states
  const [analyzingAllRefs, setAnalyzingAllRefs] = useState<boolean>(false);
  const [analyzingRefId, setAnalyzingRefId] = useState<string | null>(null);

  // Text-to-image draw count (1 | 2 | 4)
  const [drawCount, setDrawCount] = useState<DrawCountOption>("2");
  const [dismissedFailedJobId, setDismissedFailedJobId] = useState<
    string | null
  >(null);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const origInputRef = useRef<HTMLInputElement | null>(null);
  const refInputRef = useRef<HTMLInputElement | null>(null);
  const promptTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const isMountedRef = useRef<boolean>(true);
  const originalsRef = useRef<CreativeOriginalItem[]>(originals);
  useEffect(() => {
    originalsRef.current = originals;
  }, [originals]);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Consume cross-workspace relay `pendingCreativeRelay` (main / raw-main / reference)
  useEffect(() => {
    if (!pendingCreativeRelay) return;
    const payload = pendingCreativeRelay;
    const timer = window.setTimeout(() => {
      clearPendingCreativeRelay();

      if (payload.role === "main") {
        const items: CreativeOriginalItem[] = [];
        for (const id of payload.deliverableIds) {
          const card = deliverables.find((d) => d.id === id);
          if (!card) continue;
          const rev =
            payload.deliverableIds.length === 1 &&
            typeof payload.preferredRevIndex === "number"
              ? (card.revisions[payload.preferredRevIndex] ??
                getDeliveryRevision(card))
              : getDeliveryRevision(card);
          if (!rev?.dataUrl) continue;
          items.push({
            id: createKadaId("c-orig"),
            rawPoolId: card.originRawId,
            targetDeliverableId: card.id,
            parentRevId: rev.revId,
            originFaceUrl: resolveOriginFaceUrl(card) || rev.dataUrl,
            name: card.title,
            dataUrl: rev.dataUrl,
            width: rev.width || 0,
            height: rev.height || 0,
            customPrompt: "",
            expanded: false,
          });
        }
        if (items.length > 0) {
          setCreativeMode((prev) =>
            prev === "text-to-image" ? "text-edit" : prev
          );
          setOriginals((prev) => {
            const byDelivId = new Map(items.map((it) => [it.targetDeliverableId, it]));
            const retained = prev.filter(
              (o) => !o.targetDeliverableId || !byDelivId.has(o.targetDeliverableId)
            );
            return [...retained, ...items];
          });
          setSelectedOrigId(items[0].id);
          setStageSourceMode("preview");
          toast.success(
            `已载入 ${items.length} 张成片作为自由创作主图（生成后自动回写新版本）`
          );
        }
        return;
      }

      if (payload.role === "raw-main") {
        const items: CreativeOriginalItem[] = [];
        for (const rawId of payload.rawIds) {
          const raw = rawPool.find((r) => r.id === rawId);
          if (!raw?.dataUrl) continue;
          items.push({
            id: createKadaId("c-orig"),
            rawPoolId: raw.id,
            originFaceUrl: raw.dataUrl,
            name: raw.name,
            dataUrl: raw.dataUrl,
            width: raw.width,
            height: raw.height,
            customPrompt: "",
            expanded: false,
          });
        }
        if (items.length > 0) {
          setCreativeMode((prev) =>
            prev === "text-to-image" ? "text-edit" : prev
          );
          setOriginals((prev) => {
            const existingRawIds = new Set(
              prev.map((o) => o.rawPoolId).filter(Boolean)
            );
            const fresh = items.filter(
              (it) => !it.rawPoolId || !existingRawIds.has(it.rawPoolId)
            );
            return fresh.length > 0 ? [...prev, ...fresh] : prev;
          });
          setSelectedOrigId(items[0].id);
          setStageSourceMode("preview");
          toast.success(`已载入 ${items.length} 张客片原图作为自由创作主图`);
        }
        return;
      }

      if (payload.role === "reference") {
        void (async () => {
          const portableItems = await Promise.all(
            payload.items.map(async (item) => ({
              name: item.name,
              dataUrl: await ensurePortableImageDataUrl(item.dataUrl).catch(
                () => item.dataUrl
              ),
            }))
          );
          if (!isMountedRef.current) return;
          setCreativeMode((prev) =>
            prev === "text-edit" ? "multi-image" : prev
          );
          let addedCount = 0;
          let wasFull = false;
          setRefSlots((prev) => {
            const remaining = MAX_REFERENCE_SLOTS - prev.length;
            if (remaining <= 0) {
              wasFull = true;
              return prev;
            }
            const slice = portableItems.slice(0, remaining);
            addedCount = slice.length;
            return [
              ...prev,
              ...slice.map<CreativeReferenceSlot>((item) => ({
                id: createKadaId("c-ref"),
                name: item.name,
                dataUrl: item.dataUrl,
                kind: "image",
                variantPrompt: "",
              })),
            ];
          });
          if (wasFull) {
            toast.warning(`参考与控制槽已满 ${MAX_REFERENCE_SLOTS} 张，请先移除再挂载`);
          } else if (addedCount > 0) {
            toast.success(`已挂载 ${addedCount} 张参考图`);
          }
        })();
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [
    pendingCreativeRelay,
    clearPendingCreativeRelay,
    deliverables,
    rawPool,
    resolveOriginFaceUrl,
    setStageSourceMode,
  ]);

  // Keyboard shortcut: ⌘J / Ctrl+J toggles AgentDirectorDrawer ONLY when CreativeLabWorkspace is visible and no dialog/overlay is active
  useEffect(() => {
    if (activeWorkspace !== "creative") return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "j") {
        if (
          !rootRef.current ||
          rootRef.current.offsetParent === null ||
          document.querySelector('[role="dialog"], [data-kada-overlay="true"], [data-shipbox-root="true"][data-sheet-open]')
        ) {
          return;
        }
        e.preventDefault();
        setAgentDrawerOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeWorkspace]);

  const keepFaceFidelity = activeGuardrails.includes("lock-face");
  const lockColor = activeGuardrails.includes("lock-color");

  const handleToggleGuardrail = useCallback(
    (targetId: CreativeGuardrailId) => {
      const result = toggleCreativeGuardrail(activeGuardrails, targetId, {
        transferTraits,
        cameraOpticalEnabled,
        lightingOpticalEnabled,
      });
      setActiveGuardrails(result.nextGuardrails);
      if (result.removedTraits.length > 0) {
        setTransferTraits((prev) =>
          prev.filter((t) => !result.removedTraits.includes(t))
        );
      }
      if (result.disableCameraOptical) {
        setCameraOpticalEnabled(false);
      }
      if (result.disableLightingOptical) {
        setLightingOpticalEnabled(false);
      }
      const releasedNotes: string[] = [];
      if (result.removedTraits.length > 0) {
        const labels = result.removedTraits
          .map(
            (id) =>
              CREATIVE_TRANSFER_OPTIONS.find((opt) => opt.id === id)?.label ?? id
          )
          .join("、");
        releasedNotes.push(`已自动取消冲突迁移「${labels}」`);
      }
      if (result.disableCameraOptical) releasedNotes.push("已关闭光学镜头覆盖");
      if (result.disableLightingOptical) releasedNotes.push("已关闭光学布光覆盖");
      if (releasedNotes.length > 0) {
        toast.info(
          `已开启「${CREATIVE_GUARDRAIL_MAP[targetId].label}」（${releasedNotes.join("，")}）`
        );
      }
    },
    [
      activeGuardrails,
      transferTraits,
      cameraOpticalEnabled,
      lightingOpticalEnabled,
    ]
  );

  // Keep guardrails reconciled when switching between text-edit and multi-image
  const prevCreativeModeRef = useRef<CreativeSubMode>(creativeMode);
  useEffect(() => {
    const prevMode = prevCreativeModeRef.current;
    prevCreativeModeRef.current = creativeMode;
    if (prevMode === creativeMode) return;
    if (creativeMode === "text-edit" && prevMode === "text-to-image") {
      setActiveGuardrails([...DEFAULT_TEXT_EDIT_GUARDRAILS]);
    } else if (creativeMode === "multi-image" && prevMode === "text-to-image") {
      setActiveGuardrails([...DEFAULT_MULTI_IMAGE_GUARDRAILS]);
    }
  }, [creativeMode]);

  // Compiled optical prompt chips (100% transparent & editable)
  const compiledCameraChip = useMemo(
    () => (cameraOpticalEnabled ? compileCameraPrompt(cameraOptical) : null),
    [cameraOpticalEnabled, cameraOptical]
  );

  const compiledLightingChip = useMemo(
    () =>
      lightingOpticalEnabled ? compileLightingPrompt(lightingOptical) : null,
    [lightingOpticalEnabled, lightingOptical]
  );

  const compiledTransferClause = useMemo(
    () =>
      creativeMode === "multi-image" && refSlots.length > 0
        ? buildCreativeTransferClause(transferTraits)
        : "",
    [creativeMode, refSlots.length, transferTraits]
  );

  const combinedBasePrompt = useMemo(
    () =>
      joinPromptClauses([
        prompt,
        compiledTransferClause,
        compiledCameraChip?.promptClause,
        compiledLightingChip?.promptClause,
      ]),
    [prompt, compiledTransferClause, compiledCameraChip, compiledLightingChip]
  );

  // Candidate images for Pose / Sobel conditioner
  const poseCandidates = useMemo<PoseCandidateImage[]>(() => {
    const list: PoseCandidateImage[] = [];
    for (const o of originals) {
      list.push({ id: o.id, name: `原图 · ${o.name}`, dataUrl: o.dataUrl });
    }
    for (let i = 0; i < refSlots.length; i++) {
      const r = refSlots[i];
      list.push({
        id: r.id,
        name: `@参考图${i + 1} · ${r.name}`,
        dataUrl: r.dataUrl,
      });
    }
    for (const raw of rawPool.slice(0, 6)) {
      if (!list.some((x) => x.dataUrl === raw.dataUrl)) {
        list.push({ id: raw.id, name: `客片 · ${raw.name}`, dataUrl: raw.dataUrl });
      }
    }
    return list;
  }, [originals, refSlots, rawPool]);

  // @Mention tokens available for 1-click insertion at cursor
  const mentionTokens = useMemo(() => {
    if (creativeMode === "text-edit") return [];
    const tokens: string[] = [];
    if (creativeMode === "multi-image" && originals.length > 0) {
      tokens.push("@原图");
    }
    for (let i = 0; i < refSlots.length; i++) {
      tokens.push(`@参考图${i + 1}`);
    }
    return tokens;
  }, [creativeMode, originals.length, refSlots.length]);

  // Topology formula readout & exact batch task count
  const topologyStats = useMemo(() => {
    if (creativeMode === "text-to-image") {
      const n = Number(drawCount) || 1;
      return {
        taskCount: n,
        summary:
          refSlots.length > 0
            ? `文生图抽卡 ${n} 张 · 附带 ${refSlots.length} 张参考控制图`
            : `纯文本创作抽卡 ${n} 张`,
      };
    }

    const m = originals.length;
    if (creativeMode === "text-edit") {
      if (m === 0) {
        return {
          taskCount: 0,
          summary: "请先上传底图，或从客片池/成片引入照片",
        };
      }
      return {
        taskCount: m,
        summary: `${m} 张底图 · 纯文字改图（无需参考图）= ${m} 张成片`,
      };
    }

    const n = refSlots.length;
    if (m === 0) {
      return {
        taskCount: 0,
        summary: "请先上传原图或从客片池引入待创作原片",
      };
    }
    if (n === 0) {
      return {
        taskCount: m,
        summary: `${m} 张原图 · 纯文字改图（未挂载参考图）= ${m} 张成片`,
      };
    }

    switch (refTopology) {
      case "single":
        return {
          taskCount: m,
          summary: `${m} 原图 × 共用 ${n} 参考 = ${m} 张成片（统一风格融合）`,
        };
      case "pair":
        return {
          taskCount: m,
          summary: `${m} 原图 ⇄ ${n} 参考逐张配对 = ${m} 张成片${
            m > n ? "（超量沿用末张）" : ""
          }`,
        };
      case "one-to-many":
        return {
          taskCount: m * n,
          summary: `${m} 原图 × ${n} 参考 = ${m * n} 张成片（M×N 矩阵试片）`,
        };
      case "multiple":
        return {
          taskCount: m,
          summary: `${m} 原图 × @综合 (${n} 参考) = ${m} 张成片（按 @指代分工）`,
        };
    }
  }, [creativeMode, drawCount, originals.length, refSlots.length, refTopology]);

  const runningCreativeJobs = useMemo(
    () =>
      jobs.filter(
        (j) =>
          j.workspace === "creative" &&
          (j.status === "queued" || j.status === "processing")
      ).length,
    [jobs]
  );

  const latestFailedCreativeJob = useMemo(() => {
    const failed = jobs.find(
      (j) => j.workspace === "creative" && j.status === "failed" && j.error
    );
    if (!failed || failed.id === dismissedFailedJobId) return null;
    return failed;
  }, [jobs, dismissedFailedJobId]);

  // Handlers: Originals Queue
  const handleAddOriginalFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      const loaded = await Promise.all(
        files.map((f) => fileToRawPhotoItem(f).catch(() => null))
      );
      const valid = loaded.filter(
        (x): x is NonNullable<typeof x> => x !== null
      );
      if (valid.length === 0) return;

      const created: CreativeOriginalItem[] = valid.map((item) => ({
        id: createKadaId("c-orig"),
        sourceKind: "external",
        name: item.name,
        dataUrl: item.dataUrl,
        width: item.width,
        height: item.height,
        customPrompt: "",
        expanded: false,
      }));
      setOriginals((prev) => [...prev, ...created]);
      setSelectedOrigId(created[0].id);
      setStageSourceMode("preview");
      if (outputDirHandle) {
        toast.success(
          `已加入 ${valid.length} 张外部散图（默认仅留临时画布，不写入「${orderName || outputDirHandle.name}」）`
        );
      } else {
        toast.success(`已加入 ${valid.length} 张原图（临时快修）`);
      }
    },
    [orderName, outputDirHandle, setStageSourceMode]
  );

  const handlePickRawItems = useCallback(
    (items: RawPhotoItem[]) => {
      if (items.length === 0) return;
      const existingRawIds = new Set(
        originals.map((o) => o.rawPoolId).filter(Boolean)
      );
      const fresh = items
        .filter((r) => !existingRawIds.has(r.id))
        .map<CreativeOriginalItem>((r) => ({
          id: createKadaId("c-orig"),
          rawPoolId: r.id,
          sourceKind: r.sourceKind ?? "order",
          name: r.name,
          dataUrl: r.dataUrl,
          width: r.width,
          height: r.height,
          customPrompt: "",
          expanded: false,
        }));
      if (fresh.length === 0) {
        toast.info("所选照片已在当前待改队列中");
        return;
      }
      setOriginals((prev) => [...prev, ...fresh]);
      setSelectedOrigId(fresh[0].id);
      setStageSourceMode("preview");
      toast.success(`已加入 ${fresh.length} 张待改底图`);
    },
    [originals, setStageSourceMode]
  );

  const handlePickDeliverableCards = useCallback(
    (cards: DeliverableCard[]) => {
      if (cards.length === 0) return;
      const existingTargets = new Set(
        originals.map((o) => o.targetDeliverableId).filter(Boolean)
      );
      const fresh = cards
        .filter((c) => !existingTargets.has(c.id))
        .map<CreativeOriginalItem | null>((c) => {
          const rev = getDeliveryRevision(c);
          if (!rev?.dataUrl && !rev?.thumbDataUrl) return null;
          return {
            id: createKadaId("c-orig"),
            rawPoolId: c.originRawId,
            targetDeliverableId: c.id,
            parentRevId: rev.revId,
            originFaceUrl: c.originFaceUrl || resolveOriginFaceUrl(c),
            sourceKind: c.scope === "scratch" ? "external" : "order",
            name: c.title,
            dataUrl: rev.dataUrl || rev.thumbDataUrl || "",
            width: rev.width || 0,
            height: rev.height || 0,
            customPrompt: "",
            expanded: false,
          };
        })
        .filter((x): x is CreativeOriginalItem => x !== null);
      if (fresh.length === 0) {
        toast.info("所选成片已在当前待改队列中");
        return;
      }
      setOriginals((prev) => [...prev, ...fresh]);
      setSelectedOrigId(fresh[0].id);
      setStageSourceMode("preview");
      toast.success(`已加入 ${fresh.length} 张成片回炉修改`);
    },
    [originals, resolveOriginFaceUrl, setStageSourceMode]
  );

  const handleImportFromRawPool = useCallback(() => {
    if (rawPool.length === 0) {
      toast.info("全局客片池当前为空，可先选文件夹或上传原图");
      return;
    }
    const sourceItems =
      selectedRawIds.length > 0
        ? rawPool.filter((r) => selectedRawIds.includes(r.id))
        : rawPool;

    const existingRawIds = new Set(
      originals.map((o) => o.rawPoolId).filter(Boolean)
    );
    const fresh = sourceItems
      .filter((r) => !existingRawIds.has(r.id))
      .map<CreativeOriginalItem>((r) => ({
        id: createKadaId("c-orig"),
        rawPoolId: r.id,
        sourceKind: r.sourceKind ?? "order",
        name: r.name,
        dataUrl: r.dataUrl,
        width: r.width,
        height: r.height,
        customPrompt: "",
        expanded: false,
      }));

    if (fresh.length === 0) {
      toast.info("客片池中的照片已在当前原图队列中");
      return;
    }
    setOriginals((prev) => [...prev, ...fresh]);
    setSelectedOrigId(fresh[0].id);
    setStageSourceMode("preview");
    toast.success(`已从客片池调入 ${fresh.length} 张原片`);
  }, [rawPool, selectedRawIds, originals, setStageSourceMode]);

  // Handlers: Reference Slots (0..6)
  const handleAddReferenceFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      const remaining = MAX_REFERENCE_SLOTS - refSlots.length;
      if (remaining <= 0) {
        toast.warning(`参考与控制槽上限为 ${MAX_REFERENCE_SLOTS} 张`);
        return;
      }

      const loaded = await Promise.all(
        files
          .slice(0, remaining)
          .map((f) => fileToRawPhotoItem(f).catch(() => null))
      );
      const valid = loaded.filter(
        (x): x is NonNullable<typeof x> => x !== null
      );
      if (valid.length === 0) return;

      setRefSlots((prev) =>
        [
          ...prev,
          ...valid.map<CreativeReferenceSlot>((item) => ({
            id: createKadaId("c-ref"),
            name: item.name,
            dataUrl: item.dataUrl,
            kind: "image",
            variantPrompt: "",
          })),
        ].slice(0, MAX_REFERENCE_SLOTS)
      );

      if (files.length > remaining) {
        toast.warning(
          `已添入 ${valid.length} 张参考图（最多 ${MAX_REFERENCE_SLOTS} 槽位）`
        );
      } else {
        toast.success(`已添入 ${valid.length} 张参考图`);
      }
    },
    [refSlots.length]
  );

  const handlePickOriginalsFromDeliverables = useCallback(
    (picked: PickedDeliverableItem[]) => {
      if (picked.length === 0) return;
      const items: CreativeOriginalItem[] = picked.map((p) => ({
        id: createKadaId("c-orig"),
        rawPoolId: p.card.originRawId,
        targetDeliverableId: p.card.id,
        parentRevId: p.revision.revId,
        originFaceUrl: resolveOriginFaceUrl(p.card) || p.revision.dataUrl,
        name: p.card.title,
        dataUrl: p.revision.dataUrl,
        width: p.revision.width || 0,
        height: p.revision.height || 0,
        customPrompt: "",
        expanded: false,
      }));
      setCreativeMode((prev) =>
        prev === "text-to-image" ? "text-edit" : prev
      );
      setOriginals((prev) => {
        const byDelivId = new Map(
          items.map((it) => [it.targetDeliverableId, it])
        );
        const retained = prev.filter(
          (o) => !o.targetDeliverableId || !byDelivId.has(o.targetDeliverableId)
        );
        return [...retained, ...items];
      });
      setSelectedOrigId(items[0].id);
      setStageSourceMode("preview");
      toast.success(
        `已选入 ${items.length} 张成片作为主图（生成后自动回写新版本）`
      );
    },
    [resolveOriginFaceUrl, setStageSourceMode]
  );

  const handlePickRefsFromDeliverables = useCallback(
    async (picked: PickedDeliverableItem[]) => {
      if (picked.length === 0) return;
      const remaining = MAX_REFERENCE_SLOTS - refSlots.length;
      if (remaining <= 0) {
        toast.warning(`参考与控制槽上限为 ${MAX_REFERENCE_SLOTS} 张`);
        return;
      }
      const slice = picked.slice(0, remaining);
      const portable = await Promise.all(
        slice.map(async (p) => ({
          name: p.card.title,
          dataUrl: await ensurePortableImageDataUrl(p.revision.dataUrl).catch(
            () => p.revision.dataUrl
          ),
        }))
      );
      if (!isMountedRef.current) return;
      setRefSlots((prev) =>
        [
          ...prev,
          ...portable.map<CreativeReferenceSlot>((item) => ({
            id: createKadaId("c-ref"),
            name: item.name,
            dataUrl: item.dataUrl,
            kind: "image",
            variantPrompt: "",
          })),
        ].slice(0, MAX_REFERENCE_SLOTS)
      );
      toast.success(`已从成片选入 ${portable.length} 张参考图`);
    },
    [refSlots.length]
  );

  const insertTokenAtCursor = useCallback((token: string) => {
    const el = promptTextareaRef.current;
    if (!el) {
      setPrompt((prev) => (prev ? `${prev} ${token} ` : `${token} `));
      return;
    }
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;
    setPrompt((prev) => {
      const before = prev.slice(0, start);
      const after = prev.slice(end);
      const padLeft =
        before.length > 0 && !/[\s，,；;。]$/.test(before) ? " " : "";
      const padRight = after.length > 0 && !/^[\s，,；;。]/.test(after) ? " " : "";
      const inserted = `${padLeft}${token}${padRight}`;
      const nextCursor = start + inserted.length;
      window.requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(nextCursor, nextCursor);
      });
      return `${before}${inserted}${after}`;
    });
  }, []);

  const handleConfirmPoseOrLineArt = useCallback(
    (result: PoseLineArtExportResult) => {
      if (refSlots.length >= MAX_REFERENCE_SLOTS) {
        toast.warning(
          `参考槽已满 ${MAX_REFERENCE_SLOTS} 张，请先移除一张再添加控制图`
        );
        return;
      }
      const nextIndex = refSlots.length + 1;
      setRefSlots((prev) => [
        ...prev,
        {
          id: createKadaId("c-ref"),
          name: result.name,
          dataUrl: result.dataUrl,
          kind: result.kind,
          variantPrompt: "",
        },
      ]);
      if (result.appendPrompt && result.suggestedPrompt) {
        const refMention = `@参考图${nextIndex}`;
        const clause = `结合${refMention}（${
          result.kind === "pose" ? "17点姿态骨架图" : "Sobel结构线稿图"
        }）：${result.suggestedPrompt}`;
        setPrompt((prev) => joinPromptClauses([prev, clause]));
      }
      toast.success(
        `已挂载至 @参考图${nextIndex}（${
          result.kind === "pose" ? "姿态骨架" : "Sobel线稿"
        }）`
      );
    },
    [refSlots.length]
  );

  // Remove a reference slot and remap @参考图N across main prompt & per-original prompts
  const handleRemoveRefSlot = useCallback((slotId: string, idx: number) => {
    const removedNum = idx + 1;
    setRefSlots((prev) =>
      prev
        .filter((r) => r.id !== slotId)
        .map((r) =>
          r.variantPrompt
            ? {
                ...r,
                variantPrompt: remapRefMentionsOnRemove(
                  r.variantPrompt,
                  removedNum
                ),
              }
            : r
        )
    );
    setPrompt((prev) => remapRefMentionsOnRemove(prev, removedNum));
    setOriginals((prev) =>
      prev.map((o) =>
        o.customPrompt
          ? {
              ...o,
              customPrompt: remapRefMentionsOnRemove(
                o.customPrompt,
                removedNum
              ),
            }
          : o
      )
    );
  }, []);

  // Single Reference Card Reverse-Prompt Analyze
  const handleAnalyzeSingleRef = useCallback(
    async (slot: CreativeReferenceSlot, idx: number) => {
      if (analyzingRefId || analyzingAllRefs) return;
      setAnalyzingRefId(slot.id);
      try {
        const res = await executeKadaAgent(
          {
            mode: "batch-ref-analyze",
            referenceImageDataUrls: [slot.dataUrl],
            currentPrompt: slot.variantPrompt || prompt,
            message: `请提炼 @参考图${idx + 1} 的布光方向、光质光比、色彩影调与场景氛围，输出独立中文生图提示词。`,
          }
        );

        const extracted = (res.optimizedPrompt || res.response).trim();
        if (extracted) {
          setRefSlots((prev) =>
            prev.map((r) =>
              r.id === slot.id ? { ...r, variantPrompt: extracted } : r
            )
          );
          if (refTopology !== "one-to-many") {
            setPrompt((prev) => (prev.trim() ? prev : extracted));
          }
          toast.success(`已反推 @参考图${idx + 1} 风格词`);
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : `@参考图${idx + 1} 识词失败`);
      } finally {
        setAnalyzingRefId(null);
      }
    },
    [
      analyzingRefId,
      analyzingAllRefs,
      prompt,
      refTopology,
    ]
  );

  // Batch Reverse-Prompt Analyze across all reference slots
  const handleBatchAnalyzeRefs = useCallback(async () => {
    if (refSlots.length === 0) {
      toast.info("请先添加至少 1 张参考图再执行批量识词");
      return;
    }
    if (analyzingAllRefs || analyzingRefId) return;

    setAnalyzingAllRefs(true);
    try {
      const results = await Promise.all(
        refSlots.map(async (slot, idx) => {
          const res = await executeKadaAgent(
            {
              mode: "batch-ref-analyze",
              referenceImageDataUrls: [slot.dataUrl],
              currentPrompt: slot.variantPrompt,
              message: `请提炼参考图 #${idx + 1} 的光影、色调与环境风格，输出可直接复刻该氛围且保留原人物五官的中文提示词。`,
            }
          );
          return {
            id: slot.id,
            text: (res.optimizedPrompt || res.response).trim(),
          };
        })
      );

      const byId = new Map(results.map((r) => [r.id, r.text]));
      setRefSlots((prev) =>
        prev.map((slot) => ({
          ...slot,
          variantPrompt: byId.get(slot.id) || slot.variantPrompt,
        }))
      );

      const nonEmpty = results.map((r) => r.text).filter(Boolean);
      if (nonEmpty.length > 0 && refTopology !== "one-to-many") {
        const analyzedPrompt =
          nonEmpty.length === 1
            ? nonEmpty[0]
            : results
                .map((r, i) =>
                  r.text ? `参考 @参考图${i + 1}：${r.text}` : ""
                )
                .filter(Boolean)
                .join("；");
        if (analyzedPrompt) {
          setPrompt((prev) => (prev.trim() ? prev : analyzedPrompt));
        }
      }

      toast.success(`已完成 ${refSlots.length} 张参考图批量反推识词`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "批量识词未完成，请检查网关设置");
    } finally {
      setAnalyzingAllRefs(false);
    }
  }, [refSlots, analyzingAllRefs, analyzingRefId, refTopology]);

  // Apply preset from 672 StylePresetPopover
  const handleApplyStylePreset = useCallback(
    (text: string, mode: PresetApplyMode) => {
      if (mode === "replace") {
        setPrompt(text);
        toast.success("已用所选风格词替换当前提示词");
        return;
      }
      setPrompt((prev) => joinPromptClauses([prev, text]));
    },
    []
  );

  // Confirm Optical Camera + Lighting Conditioner
  const handleConfirmOptical = useCallback((payload: OpticalMountPayload) => {
    setCameraOptical(payload.camera);
    setLightingOptical(payload.lighting);
    setCameraOpticalEnabled(payload.cameraEnabled);
    setLightingOpticalEnabled(payload.lightingEnabled);
    if (payload.cameraEnabled || payload.lightingEnabled) {
      let releasedLabels = "";
      setActiveGuardrails((prev) => {
        const reconciled = releaseConflictingGuardrails(prev, {
          enablingCameraOptical: payload.cameraEnabled,
          enablingLightingOptical: payload.lightingEnabled,
        });
        if (reconciled.released.length > 0) {
          releasedLabels = reconciled.released
            .map((id) => CREATIVE_GUARDRAIL_MAP[id].label)
            .join("、");
        }
        return reconciled.nextGuardrails;
      });
      toast.success(
        releasedLabels
          ? `已挂载光学指令胶囊：${payload.compiled.chipLabel}（已自动释放冲突项「${releasedLabels}」）`
          : `已挂载光学指令胶囊：${payload.compiled.chipLabel}`
      );
    } else {
      toast.info("已移除光学指令胶囊");
    }
  }, []);

  // Build & Dispatch GenerationBatchTask[] via enqueueGenerationBatch
  const handleStartGenerate = useCallback(
    async (targetOriginals?: CreativeOriginalItem[]) => {
      const tasks: GenerationBatchTask<KadaGenerateParams>[] = [];
      const effectiveOriginals = targetOriginals ?? originals;

    if (creativeMode === "text-to-image") {
      if (!combinedBasePrompt && refSlots.length === 0) {
        toast.warning("文生图模式下请输入画面描述提示词，或选用左侧灵感模板");
        return;
      }

      const count = Number(drawCount) || 1;
      const refUrls = refSlots.map((r) => r.dataUrl);
      const refLabels = refSlots.map((r, idx) =>
        r.kind === "pose"
          ? `姿态骨架控制图${idx + 1}`
          : r.kind === "sobel"
            ? `Sobel结构线稿图${idx + 1}`
            : r.name
      );
      const refVariantHints = refSlots
        .map((r, idx) =>
          r.variantPrompt.trim()
            ? `@参考图${idx + 1}风格约束：${r.variantPrompt.trim()}`
            : ""
        )
        .filter(Boolean)
        .join("；");

      const finalPromptText =
        joinPromptClauses([combinedBasePrompt, refVariantHints]) ||
        "商业摄影级高清样片，主体与空间光影层次细腻真实";

      for (let i = 0; i < count; i++) {
        const suffix = count > 1 ? `_#${i + 1}` : "";
        tasks.push({
          title: `文生图创作${suffix}`,
          sourceName: `文生图${suffix}`,
          workspace: "creative",
          mode: "text-to-image",
          compareBaseUrl: refUrls[0],
          recipe: {
            workspace: "creative",
            mode: "text-to-image",
            modelId: settings.imageModelId,
            prompt: finalPromptText,
            ratio: settings.ratio,
            resolution: settings.resolution,
            referenceUrl: refUrls[0],
          },
          payload: {
            mode: "text-to-image",
            prompt: finalPromptText,
            referenceDataUrls: refUrls,
            referenceLabels: refLabels,
            ratio: settings.ratio,
            resolution: settings.resolution,
            modelId: settings.imageModelId,
          },
        });
      }
    } else {
      if (effectiveOriginals.length === 0) {
        toast.warning("请先在左栏添加原图或从客片池引入照片");
        return;
      }

      const buildRefLabel = (r: CreativeReferenceSlot, idx: number) =>
        r.kind === "pose"
          ? `17点姿态骨架控制图（参考图${idx + 1}）`
          : r.kind === "sobel"
            ? `Sobel结构线稿图（参考图${idx + 1}）`
            : `参考图${idx + 1}（${stripExt(r.name)}）`;

      const buildOrigLineage = (
        orig: CreativeOriginalItem,
        allowWriteBack: boolean
      ) => {
        const writeBack = allowWriteBack && Boolean(orig.targetDeliverableId);
        return {
          originRawId: orig.rawPoolId,
          originFaceUrl: orig.originFaceUrl || orig.dataUrl,
          compareBaseUrl: orig.dataUrl,
          inputDataUrl: orig.dataUrl,
          ...(writeBack
            ? {
                targetDeliverableId: orig.targetDeliverableId,
                parentRevId: orig.parentRevId,
                stage: "e1-gen" as const,
                revisionLabel:
                  creativeMode === "text-edit" ? "文字改图" : "自由创作精修",
              }
            : {}),
        };
      };

      if (creativeMode === "text-edit" || refSlots.length === 0) {
        if (
          creativeMode === "text-edit" &&
          !combinedBasePrompt &&
          effectiveOriginals.some((o) => !o.customPrompt.trim())
        ) {
          toast.warning(
            "请输入文字修改指令（如：加星光特效、雪景特效），或点选左侧常用特效"
          );
          return;
        }
        for (const orig of effectiveOriginals) {
          const itemPrompt =
            joinPromptClauses([combinedBasePrompt, orig.customPrompt]) ||
            "保留人物五官与主体构图，执行商业级光影色彩精修";
          tasks.push({
            title: `${stripExt(orig.name)}_${
              creativeMode === "text-edit" ? "文字改图" : "自由创作"
            }`,
            sourceName: orig.name,
            workspace: "creative",
            mode: "text-edit",
            scope:
              outputDirHandle &&
              (orig.sourceKind === "order" || assignScratchToOrder)
                ? "order"
                : "scratch",
            ...buildOrigLineage(orig, true),
            recipe: {
              workspace: "creative",
              mode: "text-edit",
              modelId: settings.imageModelId,
              prompt: itemPrompt,
              ratio: settings.ratio,
              resolution: settings.resolution,
            },
            payload: {
              mode: "text-edit",
              prompt: itemPrompt,
              sourceDataUrl: orig.dataUrl,
              sourceLabel: `待改原图（${stripExt(orig.name)}）`,
              keepFaceFidelity,
              creativeGuardrails: activeGuardrails,
              ratio: settings.ratio,
              resolution: settings.resolution,
              modelId: settings.imageModelId,
            },
          });
        }
      } else if (refTopology === "one-to-many") {
        // M x N Cartesian product matrix (write back only when single refSlot produces 1:1 result)
        const allowMatrixWriteBack = refSlots.length === 1;
        for (const orig of effectiveOriginals) {
          for (let rIdx = 0; rIdx < refSlots.length; rIdx++) {
            const ref = refSlots[rIdx];
            const rawMatrixPrompt =
              joinPromptClauses([
                combinedBasePrompt,
                orig.customPrompt,
                ref.variantPrompt,
              ]) ||
              "保留原图人物五官身份与自然姿态，复刻参考图的场景光影与商业色调";
            // In 1-to-many each task sends 1 reference slot (#2), so remap @参考图k -> @参考图1
            const matrixPrompt = rawMatrixPrompt.replace(
              new RegExp(`@参考图${rIdx + 1}(?!\\d)`, "g"),
              "@参考图1"
            );

            tasks.push({
              title: `${stripExt(orig.name)}_${stripExt(ref.name)}`,
              sourceName: orig.name,
              workspace: "creative",
              mode: "image",
              scope:
                outputDirHandle &&
                (orig.sourceKind === "order" || assignScratchToOrder)
                  ? "order"
                  : "scratch",
              ...buildOrigLineage(orig, allowMatrixWriteBack),
              recipe: {
                workspace: "creative",
                mode: "one-to-many",
                modelId: settings.imageModelId,
                prompt: matrixPrompt,
                ratio: settings.ratio,
                resolution: settings.resolution,
                referenceUrl: ref.dataUrl,
              },
              payload: {
                mode: "image",
                prompt: matrixPrompt,
                sourceDataUrl: orig.dataUrl,
                sourceLabel: `原图主体（${stripExt(orig.name)}）`,
                referenceDataUrls: [ref.dataUrl],
                referenceLabels: [buildRefLabel(ref, 0)],
                referenceMode: "one-to-many",
                keepFaceFidelity,
                creativeGuardrails: activeGuardrails,
                ratio: settings.ratio,
                resolution: settings.resolution,
                modelId: settings.imageModelId,
              },
            });
          }
        }
      } else if (refTopology === "pair") {
        // 1-to-1 paired mapping
        for (let i = 0; i < effectiveOriginals.length; i++) {
          const orig = effectiveOriginals[i];
          const pairedIdx = Math.min(i, refSlots.length - 1);
          const pairedRef = refSlots[pairedIdx];
          const rawPairPrompt =
            joinPromptClauses([
              combinedBasePrompt,
              orig.customPrompt,
              pairedRef.variantPrompt,
            ]) ||
            "保留原图人物五官身份与神态，按配对参考图融合场景氛围、光线与商业影调";
          const pairPrompt = rawPairPrompt.replace(
            new RegExp(`@参考图${pairedIdx + 1}(?!\\d)`, "g"),
            "@参考图1"
          );

          tasks.push({
            title: `${stripExt(orig.name)}_配对#${pairedIdx + 1}`,
            sourceName: orig.name,
            workspace: "creative",
            mode: "image",
            scope:
              outputDirHandle &&
              (orig.sourceKind === "order" || assignScratchToOrder)
                ? "order"
                : "scratch",
            ...buildOrigLineage(orig, true),
            recipe: {
              workspace: "creative",
              mode: "pair",
              modelId: settings.imageModelId,
              prompt: pairPrompt,
              ratio: settings.ratio,
              resolution: settings.resolution,
              referenceUrl: pairedRef.dataUrl,
            },
            payload: {
              mode: "image",
              prompt: pairPrompt,
              sourceDataUrl: orig.dataUrl,
              sourceLabel: `原图主体（${stripExt(orig.name)}）`,
              referenceDataUrls: [pairedRef.dataUrl],
              referenceLabels: [buildRefLabel(pairedRef, 0)],
              referenceMode: "pair",
              keepFaceFidelity,
              creativeGuardrails: activeGuardrails,
              ratio: settings.ratio,
              resolution: settings.resolution,
              modelId: settings.imageModelId,
            },
          });
        }
      } else {
        // "single" (共用统一参考) or "multiple" (@综合多图分工)
        const allRefUrls = refSlots.map((r) => r.dataUrl);
        const allRefLabels = refSlots.map((r, idx) => buildRefLabel(r, idx));
        const sharedVariantClauses = refSlots
          .map((r, idx) =>
            r.variantPrompt.trim()
              ? refSlots.length > 1
                ? `@参考图${idx + 1}特征：${r.variantPrompt.trim()}`
                : r.variantPrompt.trim()
              : ""
          )
          .filter(Boolean)
          .join("；");

        for (const orig of effectiveOriginals) {
          const itemPrompt =
            joinPromptClauses([
              combinedBasePrompt,
              orig.customPrompt,
              sharedVariantClauses,
            ]) ||
            "保留原图人物面部骨相五官与神态，综合提取参考图的光影结构、空间氛围与商业色调";

          tasks.push({
            title: `${stripExt(orig.name)}_${
              refTopology === "multiple" ? "多参合成" : "统一创作"
            }`,
            sourceName: orig.name,
            workspace: "creative",
            mode: "image",
            scope:
              outputDirHandle &&
              (orig.sourceKind === "order" || assignScratchToOrder)
                ? "order"
                : "scratch",
            ...buildOrigLineage(orig, true),
            recipe: {
              workspace: "creative",
              mode: refTopology,
              modelId: settings.imageModelId,
              prompt: itemPrompt,
              ratio: settings.ratio,
              resolution: settings.resolution,
              referenceUrl: allRefUrls[0],
            },
            payload: {
              mode: "image",
              prompt: itemPrompt,
              sourceDataUrl: orig.dataUrl,
              sourceLabel: `原图主体（${stripExt(orig.name)}）`,
              referenceDataUrls: allRefUrls,
              referenceLabels: allRefLabels,
              referenceMode: refTopology,
              keepFaceFidelity,
              creativeGuardrails: activeGuardrails,
              ratio: settings.ratio,
              resolution: settings.resolution,
              modelId: settings.imageModelId,
            },
          });
        }
      }
    }

    if (tasks.length === 0) return;

    setDismissedFailedJobId(null);
    toast.info(
      creativeMode === "text-edit"
        ? `已提交 ${tasks.length} 张文字改图任务至并发队列`
        : `已提交 ${tasks.length} 张自由创作任务至并发队列`
    );

    const shouldGuardColorDrift =
      lockColor &&
      (creativeMode === "text-edit" ||
        (creativeMode === "multi-image" && refSlots.length === 0));

    await enqueueGenerationBatch(
      shouldGuardColorDrift
        ? tasks.map((task) => ({ ...task, guardColorDrift: true }))
        : tasks
    );
  }, [
    assignScratchToOrder,
    creativeMode,
    combinedBasePrompt,
    outputDirHandle,
    refSlots,
    drawCount,
    settings,
    originals,
    refTopology,
    activeGuardrails,
    keepFaceFidelity,
    lockColor,
    enqueueGenerationBatch,
  ]);

  const activeDeliverableUrl = useMemo(
    () => getActiveRevision(activeDeliverable)?.dataUrl,
    [activeDeliverable]
  );

  const activeOriginal = useMemo(
    () =>
      originals.find((o) => o.id === selectedOrigId) ?? originals[0] ?? null,
    [originals, selectedOrigId]
  );

  const activeOriginalIndex = useMemo(
    () =>
      activeOriginal
        ? originals.findIndex((o) => o.id === activeOriginal.id)
        : -1,
    [originals, activeOriginal]
  );

  const canStartSingleTextEdit = useCallback(
    (orig: CreativeOriginalItem | null): boolean => {
      if (!orig || creativeMode !== "text-edit") return false;
      return Boolean(combinedBasePrompt) || Boolean(orig.customPrompt.trim());
    },
    [creativeMode, combinedBasePrompt]
  );

  const activeOrigDeliverables = useMemo(
    () =>
      activeOriginal
        ? deliverables.filter(
            (d) =>
              (activeOriginal.targetDeliverableId &&
                d.id === activeOriginal.targetDeliverableId) ||
              (d.sourceWorkspace === "creative" &&
                d.compareBaseUrl === activeOriginal.dataUrl)
          )
        : [],
    [deliverables, activeOriginal]
  );

  const previewImageForOptical =
    creativeMode === "text-to-image"
      ? (refSlots[0]?.dataUrl ?? activeDeliverableUrl ?? null)
      : (activeOriginal?.dataUrl ??
         (creativeMode === "multi-image" ? refSlots[0]?.dataUrl : null) ??
         activeDeliverableUrl ??
         null);

  const hasValidTextEditPrompt = useMemo(
    () =>
      Boolean(combinedBasePrompt) ||
      (originals.length > 0 &&
        originals.every((o) => Boolean(o.customPrompt.trim()))),
    [combinedBasePrompt, originals]
  );

  const canStartGenerate = useMemo(() => {
    if (topologyStats.taskCount === 0) return false;
    if (creativeMode === "text-to-image") {
      return Boolean(combinedBasePrompt) || refSlots.length > 0;
    }
    if (creativeMode === "text-edit") {
      return hasValidTextEditPrompt;
    }
    return true;
  }, [
    topologyStats.taskCount,
    creativeMode,
    combinedBasePrompt,
    refSlots.length,
    hasValidTextEditPrompt,
  ]);

  return (
    <div
      ref={rootRef}
      className="flex flex-1 min-h-0 min-w-0 overflow-hidden bg-[#131315] text-[#E4E4E8]"
    >
      {/* =================================================================== */}
      {/* 1. LEFT COLUMN (288px) — 输入源与多参考拓扑矩阵                      */}
      {/* =================================================================== */}
      <aside className="flex h-full w-[288px] shrink-0 flex-col border-r border-[#0B0B0C] bg-[#1B1B1D]">
        {/* Top Sub-Mode Switcher */}
        <div className="shrink-0 border-b border-[#0B0B0C] bg-[#18181A] px-2.5 py-2">
          <SegmentedControl<CreativeSubMode>
            size="sm"
            fullWidth
            value={creativeMode}
            onChange={setCreativeMode}
            options={[
              { value: "text-edit", label: "文字改图" },
              { value: "multi-image", label: "多图生图" },
              { value: "text-to-image", label: "文生图" },
            ]}
          />
        </div>

        {/* Scrollable Left Body */}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {creativeMode !== "text-to-image" ? (
            <PanelSection
              title={creativeMode === "text-edit" ? "待改底图" : "原图队列"}
              badge={originals.length}
              rightAction={
                originals.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setOriginals([])}
                    className="inline-flex items-center gap-0.5 text-[10px] text-[#8E8E96] hover:text-[#F0A0A4]"
                  >
                    <Trash2 className="h-2.5 w-2.5" />
                    清空
                  </button>
                ) : null
              }
            >
              <input
                ref={origInputRef}
                type="file"
                accept="image/*"
                multiple
                className="sr-only"
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  void handleAddOriginalFiles(files);
                  e.target.value = "";
                }}
              />

              {/* Quick Import Bar: RawPool + Deliverables + Demo Samples */}
              <div className="grid grid-cols-2 gap-1">
                <DccButton
                  variant="secondary"
                  size="xs"
                  icon={<FolderInput className="h-3 w-3 text-[#C89352]" />}
                  onClick={handleImportFromRawPool}
                  title="将全局客片原图池中的照片引入当前自由创作队列"
                >
                  从客片池引入 ({rawPool.length})
                </DccButton>
                <DccButton
                  variant="secondary"
                  size="xs"
                  disabled={deliverables.length === 0}
                  icon={<Images className="h-3 w-3 text-[#C89352]" />}
                  onClick={() => setOrigPickerOpen(true)}
                  title="从成片墙选择已有成片作为主图（生成后自动回写新版本）"
                >
                  从成片中选择 ({deliverables.length})
                </DccButton>
              </div>

              {originals.length === 0 ? (
                <EmptyDropZone
                  compact
                  onFiles={(files) => void handleAddOriginalFiles(files)}
                  title={
                    creativeMode === "text-edit"
                      ? "拖入待改底图或文件夹"
                      : "拖入待创作原图或文件夹"
                  }
                  subtitle={
                    creativeMode === "text-edit"
                      ? "无需参考图 · 点击选择本地 JPG / PNG / WebP"
                      : "点击选择本地 JPG / PNG / WebP"
                  }
                />
              ) : (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "copy";
                  }}
                  onDrop={async (e) => {
                    e.preventDefault();
                    const files = await collectImageFilesFromDataTransfer(
                      e.dataTransfer
                    );
                    if (files.length > 0) {
                      await handleAddOriginalFiles(files);
                    }
                  }}
                  className="space-y-1.5"
                >
                  <div className="max-h-[224px] space-y-1 overflow-y-auto pr-0.5">
                    {originals.map((orig, idx) => {
                      const hasCustom = Boolean(orig.customPrompt.trim());
                      const isOrigActive = activeOriginal?.id === orig.id;
                      return (
                        <div
                          key={orig.id}
                          onClick={() => {
                            setSelectedOrigId(orig.id);
                            setStageSourceMode("preview");
                          }}
                          className={`cursor-pointer rounded-[2px] border bg-[#141416] p-1.5 transition-colors ${
                            isOrigActive
                              ? "border-[#C89352]"
                              : "border-[#262629] hover:border-[#383840]"
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <div className="relative h-[38px] w-[38px] shrink-0 overflow-hidden rounded-[2px] border border-[#2C2C30] bg-[#111113]">
                              <img
                                src={orig.dataUrl}
                                alt={orig.name}
                                className="h-full w-full object-cover"
                              />
                              <span className="dcc-mono absolute bottom-0 left-0 bg-black/80 px-1 text-[9px] text-[#DCDCE0]">
                                #{idx + 1}
                              </span>
                            </div>

                            <div className="min-w-0 flex-1">
                              <div className="truncate text-[11px] text-[#E4E4E8]">
                                {orig.name}
                              </div>
                              <div className="dcc-mono text-[10px] text-[#787880]">
                                {orig.width > 0
                                  ? `${orig.width}×${orig.height}`
                                  : "原片"}
                                {orig.rawPoolId ? " · 客片溯源" : ""}
                              </div>
                              {orig.targetDeliverableId && (
                                <div className="mt-0.5 flex items-center gap-1">
                                  <span className="rounded-[2px] border border-[#C89352]/45 bg-[#C89352]/12 px-1 py-[1px] text-[9px] text-[#C89352]">
                                    关联成片 · 回写新版
                                  </span>
                                  <button
                                    type="button"
                                    title="切换为生成独立新成片卡，不回写原成片版本栈"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setOriginals((prev) =>
                                        prev.map((item) =>
                                          item.id === orig.id
                                            ? {
                                                ...item,
                                                targetDeliverableId: undefined,
                                                parentRevId: undefined,
                                              }
                                            : item
                                        )
                                      );
                                      toast.info("已切换为另存新成片");
                                    }}
                                    className="rounded-[2px] border border-[#2C2C32] bg-[#18181A] px-1 py-[1px] text-[9px] text-[#9E9EA6] hover:border-[#424248] hover:text-[#E4E4E8]"
                                  >
                                    另存新成片
                                  </button>
                                </div>
                              )}
                            </div>

                            <div className="flex shrink-0 items-center gap-1">
                              {creativeMode === "text-edit" &&
                                originals.length > 1 && (
                                  <button
                                    type="button"
                                    disabled={!canStartSingleTextEdit(orig)}
                                    title={
                                      canStartSingleTextEdit(orig)
                                        ? `仅试生此张 #${idx + 1}（1 张）`
                                        : "请先输入文字改图指令或单张微调词"
                                    }
                                    aria-label={`试生 #${idx + 1} ${orig.name}`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedOrigId(orig.id);
                                      setStageSourceMode("preview");
                                      void handleStartGenerate([orig]);
                                    }}
                                    className={`inline-flex h-[20px] w-[20px] items-center justify-center rounded-[2px] border transition-colors ${
                                      canStartSingleTextEdit(orig)
                                        ? "border-[#C89352]/55 bg-[#C89352]/12 text-[#C89352] hover:border-[#C89352] hover:bg-[#C89352]/22"
                                        : "cursor-not-allowed border-[#262629] bg-[#111113] text-[#56565E]"
                                    }`}
                                  >
                                    <Play className="h-2.5 w-2.5 fill-current" />
                                  </button>
                                )}

                              <button
                                type="button"
                                title="展开/收起该原图独立微调词"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setOriginals((prev) =>
                                    prev.map((item) =>
                                      item.id === orig.id
                                        ? { ...item, expanded: !item.expanded }
                                        : item
                                    )
                                  );
                                }}
                                className={`inline-flex h-[20px] items-center gap-0.5 rounded-[2px] border px-1.5 text-[10px] transition-colors ${
                                  orig.expanded || hasCustom
                                    ? "border-[#C89352]/70 bg-[#C89352]/14 text-[#C89352]"
                                    : "border-[#262629] bg-[#111113] text-[#8E8E96] hover:text-[#DCDCE0]"
                                }`}
                              >
                                <SlidersHorizontal className="h-2.5 w-2.5" />
                                <span>微调</span>
                              </button>

                              <button
                                type="button"
                                aria-label={`移除 ${orig.name}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setOriginals((prev) =>
                                    prev.filter((item) => item.id !== orig.id)
                                  );
                                }}
                                className="inline-flex h-[20px] w-[20px] items-center justify-center rounded-[2px] text-[#7E7E86] hover:bg-[#26262A] hover:text-[#F0A0A4]"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </div>
                          </div>

                          {(orig.expanded || hasCustom) && (
                            <input
                              type="text"
                              value={orig.customPrompt}
                              onChange={(e) => {
                                const val = e.target.value;
                                setOriginals((prev) =>
                                  prev.map((item) =>
                                    item.id === orig.id
                                      ? { ...item, customPrompt: val }
                                      : item
                                  )
                                );
                              }}
                              placeholder="单张独立微调词（如：保留眼镜、微笑表情）..."
                              className="mt-1.5 h-[22px] w-full rounded-[2px] border border-[#262629] bg-[#111113] px-2 text-[11px] text-[#E4E4E8] placeholder:text-[#686870] focus:border-[#C89352] focus:outline-none"
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <DccButton
                    variant="secondary"
                    size="xs"
                    className="w-full"
                    icon={<ImagePlus className="h-3 w-3" />}
                    onClick={() => origInputRef.current?.click()}
                  >
                    + 继续添加原图
                  </DccButton>
                </div>
              )}
            </PanelSection>
          ) : (
            /* 文生图快捷灵感模板 */
            <PanelSection
              title="文生图商业灵感模板"
              badge={T2I_STUDIO_TEMPLATES.length}
            >
              {originals.length > 0 && (
                <div className="mb-1.5 flex items-center justify-between gap-1.5 rounded-[2px] border border-[#C89352]/40 bg-[#C89352]/10 px-2 py-1.5 text-[10px] leading-[14px] text-[#E4D2B8]">
                  <span>
                    当前为无底图纯文生图（不会使用已上传的 {originals.length} 张原图）
                  </span>
                  <button
                    type="button"
                    onClick={() => setCreativeMode("text-edit")}
                    className="shrink-0 rounded-[2px] border border-[#C89352]/60 bg-[#1B1B1D] px-1.5 py-0.5 text-[10px] font-medium text-[#F4CE98] hover:bg-[#C89352]/20"
                  >
                    切至文字改图
                  </button>
                </div>
              )}
              <div className="grid grid-cols-2 gap-1.5">
                {T2I_STUDIO_TEMPLATES.map((tpl) => {
                  const active = prompt.trim() === tpl.prompt;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => {
                        setPrompt(tpl.prompt);
                        updateSettings({ ratio: tpl.ratio, imageOutputSize: undefined });
                        toast.success(`已填入「${tpl.title}」模板 (${tpl.ratio})`);
                      }}
                      title={tpl.prompt}
                      className={`flex flex-col items-start gap-0.5 rounded-[2px] border p-2 text-left transition-colors ${
                        active
                          ? "border-[#C89352] bg-[#C89352]/14 text-[#F0F0F4]"
                          : "border-[#262629] bg-[#141416] text-[#DCDCE0] hover:border-[#3A3A40] hover:bg-[#1E1E22]"
                      }`}
                    >
                      <div className="flex w-full items-center justify-between gap-1">
                        <span className="truncate text-[11px] font-medium">
                          {tpl.title}
                        </span>
                      </div>
                      <span className="dcc-mono text-[10px] text-[#8E8E96]">
                        {tpl.badge} · {tpl.ratio}
                      </span>
                    </button>
                  );
                })}
              </div>
            </PanelSection>
          )}

          {creativeMode === "text-edit" ? (
            /* 文字改图常用特效快捷卡片（无需参考图） */
            <PanelSection
              title="常用改图特效（点击叠加）"
              badge={TEXT_EDIT_QUICK_EFFECTS.length}
            >
              <div className="grid grid-cols-2 gap-1.5">
                {TEXT_EDIT_QUICK_EFFECTS.map((fx) => {
                  const active = prompt.includes(fx.prompt);
                  return (
                    <button
                      key={fx.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        const result = togglePromptSnippet(prompt, fx.prompt);
                        setPrompt(result.next);
                        if (result.added) {
                          const reconciled = releaseConflictingGuardrails(
                            activeGuardrails,
                            { addedQuickEffectId: fx.id }
                          );
                          if (reconciled.released.length > 0) {
                            setActiveGuardrails(reconciled.nextGuardrails);
                            const releasedLabels = reconciled.released
                              .map((id) => CREATIVE_GUARDRAIL_MAP[id].label)
                              .join("、");
                            toast.success(
                              `已叠加「${fx.title}」，并自动释放冲突项「${releasedLabels}」`
                            );
                            return;
                          }
                        }
                        toast.success(
                          result.added
                            ? `已叠加「${fx.title}」指令`
                            : `已移除「${fx.title}」指令`
                        );
                      }}
                      title={fx.prompt}
                      className={`flex flex-col items-start gap-0.5 rounded-[2px] border p-2 text-left transition-colors ${
                        active
                          ? "border-[#C89352] bg-[#C89352]/14 text-[#F0F0F4]"
                          : "border-[#262629] bg-[#141416] text-[#DCDCE0] hover:border-[#3A3A40] hover:bg-[#1E1E22]"
                      }`}
                    >
                      <span className="truncate text-[11px] font-medium">
                        {fx.title}
                      </span>
                      <span className="dcc-mono text-[10px] text-[#8E8E96]">
                        {fx.badge}
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className="text-[10px] leading-[15px] text-[#7E7E86]">
                无需找参考图：点击上方特效或在右侧直接输入文字修改要求，自动保留原图人物五官与主体。
              </p>
            </PanelSection>
          ) : (
          /* Reference & Control Slots (0..6) — Shared across Multi-Image & Optional in T2I */
          <PanelSection
            title={
              creativeMode === "multi-image"
                ? "参考与控制槽 · 可选 (0..6)"
                : "可选风格与结构参考 (0..6)"
            }
            badge={`${refSlots.length}/${MAX_REFERENCE_SLOTS}`}
            rightAction={
              refSlots.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setRefSlots([]);
                    setPrompt((prev) =>
                      prev
                        .replace(/@参考图\d+/g, "")
                        .replace(/[ \t]{2,}/g, " ")
                        .replace(/^[；;，,\s]+|[ \t]+$/g, "")
                    );
                    setOriginals((prev) =>
                      prev.map((o) =>
                        o.customPrompt
                          ? {
                              ...o,
                              customPrompt: o.customPrompt
                                .replace(/@参考图\d+/g, "")
                                .replace(/[ \t]{2,}/g, " ")
                                .replace(/^[；;，,\s]+|[ \t]+$/g, ""),
                            }
                          : o
                      )
                    );
                  }}
                  className="inline-flex items-center gap-0.5 text-[10px] text-[#8E8E96] hover:text-[#F0A0A4]"
                >
                  <Trash2 className="h-2.5 w-2.5" />
                  清空
                </button>
              ) : null
            }
          >
            <input
              ref={refInputRef}
              type="file"
              accept="image/*"
              multiple
              className="sr-only"
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                void handleAddReferenceFiles(files);
                e.target.value = "";
              }}
            />

            {creativeMode === "multi-image" && (
              <div className="space-y-1.5">
                <SegmentedControl<RefTopologyMode>
                  size="xs"
                  fullWidth
                  value={refTopology}
                  onChange={setRefTopology}
                  options={[
                    {
                      value: "single",
                      label: "共用",
                      title: "全部原图统一融合所选参考图",
                    },
                    {
                      value: "pair",
                      label: "配对",
                      title: "第N张原图对应第N张参考图逐一配对",
                    },
                    {
                      value: "one-to-many",
                      label: "矩阵",
                      title: "M张原图 × N张参考图笛卡尔积批量试片",
                    },
                    {
                      value: "multiple",
                      label: "@综合",
                      title: "按提示词中 @参考图1..6 显式分工提取特征",
                    },
                  ]}
                />

                <div className="dcc-mono rounded-[2px] border border-[#242428] bg-[#111113] px-2 py-1 text-[10px] leading-[14px] text-[#B4B4BC]">
                  {topologyStats.summary}
                </div>
              </div>
            )}

            {/* Reference Slot Action Strip */}
            <div className="grid grid-cols-2 gap-1">
              <DccButton
                variant="secondary"
                size="xs"
                disabled={refSlots.length >= MAX_REFERENCE_SLOTS}
                icon={<ImagePlus className="h-3 w-3" />}
                onClick={() => refInputRef.current?.click()}
              >
                + 上传参考
              </DccButton>
              <DccButton
                variant="secondary"
                size="xs"
                disabled={
                  deliverables.length === 0 ||
                  refSlots.length >= MAX_REFERENCE_SLOTS
                }
                icon={<Images className="h-3 w-3 text-[#C89352]" />}
                onClick={() => setRefPickerOpen(true)}
              >
                从成片中选择
              </DccButton>
              <DccButton
                variant="secondary"
                size="xs"
                disabled={refSlots.length >= MAX_REFERENCE_SLOTS}
                icon={<Activity className="h-3 w-3 text-[#C89352]" />}
                onClick={() => setPoseModalOpen(true)}
              >
                + 姿态/线稿
              </DccButton>
              <DccButton
                variant="secondary"
                size="xs"
                loading={analyzingAllRefs}
                disabled={refSlots.length === 0 || Boolean(analyzingRefId)}
                icon={<Wand2 className="h-3 w-3" />}
                onClick={() => void handleBatchAnalyzeRefs()}
                title="调用多模态 Agent 反推每张参考图的风格、光影与色调提示词"
              >
                批量识词
              </DccButton>
            </div>

            {/* Reference Cards List */}
            {refSlots.length === 0 ? (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "copy";
                }}
                onDrop={async (e) => {
                  e.preventDefault();
                  const files = await collectImageFilesFromDataTransfer(
                    e.dataTransfer
                  );
                  if (files.length > 0) {
                    await handleAddReferenceFiles(files);
                  }
                }}
                onClick={() => refInputRef.current?.click()}
                className="flex cursor-pointer flex-col items-center justify-center rounded-[2px] border border-dashed border-[#2A2A2E] bg-[#151517] px-3 py-3.5 text-center hover:border-[#424248] hover:bg-[#18181B] transition-colors"
              >
                <span className="text-[11px] text-[#9E9EA6]">
                  拖放样片参考图，或点击上方构造 17点姿态 / Sobel线稿
                </span>
                <span className="mt-0.5 text-[10px] text-[#686870]">
                  最多挂载 6 槽位 · 支持 @参考图1..6 精确指代
                </span>
              </div>
            ) : (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "copy";
                }}
                onDrop={async (e) => {
                  e.preventDefault();
                  const files = await collectImageFilesFromDataTransfer(
                    e.dataTransfer
                  );
                  if (files.length > 0) {
                    await handleAddReferenceFiles(files);
                  }
                }}
                className="space-y-1.5"
              >
                {refSlots.map((slot, idx) => {
                  const tagLabel = `@参考图${idx + 1}`;
                  const isAnalyzingThis = analyzingRefId === slot.id;
                  const showVariantInput =
                    refTopology === "one-to-many" ||
                    Boolean(slot.variantPrompt.trim());

                  return (
                    <div
                      key={slot.id}
                      className="rounded-[2px] border border-[#262629] bg-[#141416] p-1.5 space-y-1.5"
                    >
                      <div className="flex items-center gap-2">
                        <div className="relative h-[44px] w-[44px] shrink-0 overflow-hidden rounded-[2px] border border-[#2C2C30] bg-[#111113]">
                          <img
                            src={slot.dataUrl}
                            alt={slot.name}
                            className="h-full w-full object-cover"
                          />
                        </div>

                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => insertTokenAtCursor(tagLabel)}
                              title={`点击向提示词光标处插入 ${tagLabel}`}
                              className="dcc-mono rounded-[2px] border border-[#C89352]/55 bg-[#C89352]/12 px-1 py-[1px] text-[10px] text-[#C89352] hover:bg-[#C89352]/22"
                            >
                              {tagLabel}
                            </button>
                            {slot.kind !== "image" && (
                              <span className="rounded-[2px] border border-[#2E2E34] bg-[#111113] px-1 py-[1px] text-[9px] text-[#9E9EA6]">
                                {slot.kind === "pose" ? "姿态骨架" : "Sobel线稿"}
                              </span>
                            )}
                          </div>
                          <div className="truncate text-[11px] text-[#C8C8D0]">
                            {slot.name}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <DccButton
                            variant="secondary"
                            size="xs"
                            loading={isAnalyzingThis}
                            disabled={analyzingAllRefs}
                            onClick={() =>
                              void handleAnalyzeSingleRef(slot, idx)
                            }
                            title="单张视觉反推该参考图的风格与光影提示词"
                            className="px-1.5"
                          >
                            识词
                          </DccButton>
                          <button
                            type="button"
                            aria-label={`删除 ${tagLabel}`}
                            onClick={() => handleRemoveRefSlot(slot.id, idx)}
                            className="inline-flex h-[22px] w-[20px] items-center justify-center rounded-[2px] text-[#7E7E86] hover:bg-[#26262A] hover:text-[#F0A0A4]"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      </div>

                      {showVariantInput && (
                        <input
                          type="text"
                          value={slot.variantPrompt}
                          onChange={(e) => {
                            const val = e.target.value;
                            setRefSlots((prev) =>
                              prev.map((r) =>
                                r.id === slot.id
                                  ? { ...r, variantPrompt: val }
                                  : r
                              )
                            );
                          }}
                          placeholder={
                            refTopology === "one-to-many"
                              ? `${tagLabel} 矩阵变体专属微调词...`
                              : `${tagLabel} 反推风格特征词...`
                          }
                          className="h-[22px] w-full rounded-[2px] border border-[#262629] bg-[#111113] px-2 text-[11px] text-[#E4E4E8] placeholder:text-[#686870] focus:border-[#C89352] focus:outline-none"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </PanelSection>
          )}
        </div>
      </aside>

      {/* =================================================================== */}
      {/* 2. CENTER REVIEW & RESCUE STAGE                                     */}
      {/* =================================================================== */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <StudioReviewStage
          disableRawPoolFallback
          hideExternalImportButton={creativeMode !== "text-to-image"}
          forceEmptyIntakeView={
            creativeMode !== "text-to-image" && originals.length === 0
          }
          onDropFilesOverride={
            creativeMode !== "text-to-image"
              ? (files) => void handleAddOriginalFiles(files)
              : undefined
          }
          dropIntentLabel="松开添加至「自由创作 · 待改底图」"
          customEmptyView={
            creativeMode !== "text-to-image" ? (
              <CreativeIntakeStage
                creativeMode={creativeMode}
                orderName={orderName || outputDirHandle?.name || ""}
                isOrderBound={Boolean(outputDirHandle)}
                rawPool={rawPool}
                selectedRawIds={selectedRawIds}
                deliverables={deliverables}
                onPickRawItems={handlePickRawItems}
                onPickDeliverableCards={handlePickDeliverableCards}
                onDropExternalFiles={(files) => void handleAddOriginalFiles(files)}
              />
            ) : undefined
          }
          emptyHint={
            creativeMode === "text-edit"
              ? "左侧上传底图，右侧输入文字修改指令（如「加星光特效」「雪景特效」）即可生成，无需参考图"
              : creativeMode === "multi-image"
                ? "左侧导入原图与参考控制槽，右侧叠加光学机位或风格词库后开始生成"
                : "左侧点选灵感模板，右侧叠加光学机位与风格词抽卡试片"
          }
          stagePreviewOverride={
            creativeMode !== "text-to-image" && activeOriginal
              ? {
                  url: activeOriginal.dataUrl,
                  title: activeOriginal.name,
                  badge: creativeMode === "text-edit" ? "待改底图" : "当前原图",
                  tabLabel:
                    creativeMode === "text-edit" ? "待改底图" : "当前原图",
                  relatedDeliverableId: activeOrigDeliverables[0]?.id ?? null,
                  relatedDeliverableCount: activeOrigDeliverables.length,
                }
              : null
          }
        />
      </div>

      {/* =================================================================== */}
      {/* 3. RIGHT INSPECTOR (292px) — 结构化提示词导演台与前件挂载            */}
      {/* =================================================================== */}
      <aside className="relative flex h-full w-[292px] shrink-0 flex-col border-l border-[#0B0B0C] bg-[#1B1B1D]">
        {/* Conditioner Quick-Mount Strip (Fixed top header outside overflow-y-auto + Portal mount) */}
        <div className="relative shrink-0 border-b border-[#0B0B0C] bg-[#18181A] px-2.5 py-2">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[11px] font-medium text-[#C8C8D0]">
              前件条件构造器
            </span>
            <span className="text-[10px] text-[#6E6E76]">就近透明编译</span>
          </div>

          <div className="grid grid-cols-3 gap-1">
            <button
              type="button"
              onClick={() => {
                setPresetOpen(false);
                setOpticalInitialTab("camera");
                setOpticalOpen((v) => !v);
              }}
              className={`inline-flex h-[26px] items-center justify-center gap-1 rounded-[2px] border px-1.5 text-[11px] font-medium transition-colors ${
                opticalOpen || cameraOpticalEnabled || lightingOpticalEnabled
                  ? "border-[#C89352] bg-[#C89352]/15 text-[#F0F0F4]"
                  : "border-[#303036] bg-[#242428] text-[#DCDCE0] hover:border-[#42424A] hover:bg-[#2C2C31]"
              }`}
            >
              <Camera className="h-3 w-3 text-[#C89352]" />
              <span>光学机位</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setOpticalOpen(false);
                setPresetOpen((v) => !v);
              }}
              className={`inline-flex h-[26px] items-center justify-center gap-1 rounded-[2px] border px-1.5 text-[11px] font-medium transition-colors ${
                presetOpen
                  ? "border-[#C89352] bg-[#C89352]/15 text-[#F0F0F4]"
                  : "border-[#303036] bg-[#242428] text-[#DCDCE0] hover:border-[#42424A] hover:bg-[#2C2C31]"
              }`}
            >
              <BookOpen className="h-3 w-3 text-[#C89352]" />
              <span>风格词 ({GLOBAL_PRESETS.length})</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setOpticalOpen(false);
                setPresetOpen(false);
                setAgentDrawerOpen((v) => !v);
              }}
              className={`inline-flex h-[26px] items-center justify-center gap-1 rounded-[2px] border px-1.5 text-[11px] font-medium transition-colors ${
                agentDrawerOpen
                  ? "border-[#C89352] bg-[#C89352]/15 text-[#F0F0F4]"
                  : "border-[#303036] bg-[#242428] text-[#DCDCE0] hover:border-[#42424A] hover:bg-[#2C2C31]"
              }`}
            >
              <Bot className="h-3 w-3 text-[#C89352]" />
              <span>AI 助手 ⌘J</span>
            </button>
          </div>

          {/* Mounted only when open AND workspace === "creative" so background WebGL = 0 */}
          {opticalOpen && activeWorkspace === "creative" && (
            <OpticalCameraPopover
              open={opticalOpen}
              onClose={() => setOpticalOpen(false)}
              initialTab={opticalInitialTab}
              initialCamera={cameraOptical}
              initialLighting={lightingOptical}
              initialCameraEnabled={cameraOpticalEnabled || !lightingOpticalEnabled}
              initialLightingEnabled={lightingOpticalEnabled || !cameraOpticalEnabled}
              previewImageUrl={previewImageForOptical}
              onConfirm={handleConfirmOptical}
            />
          )}

          {presetOpen && (
            <StylePresetPopover
              open={presetOpen}
              onClose={() => setPresetOpen(false)}
              onApplyPreset={handleApplyStylePreset}
            />
          )}
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">

          {/* Prompt Director Composer Section */}
          <PanelSection
            title={
              creativeMode === "text-edit"
                ? "文字改图指令"
                : "结构化提示词导演台"
            }
            rightAction={
              <div className="flex items-center gap-1.5">
                {(combinedBasePrompt ||
                  (creativeMode !== "text-edit" && refSlots.length > 0)) && (
                  <button
                    type="button"
                    onClick={() => setSaveThemeOpen(true)}
                    title="将当前参考图与编译后完整提示词沉淀保存至「1. 主题成片」门店主题库"
                    className="inline-flex items-center gap-0.5 text-[10px] text-[#C89352] hover:underline"
                  >
                    <BookmarkPlus className="h-2.5 w-2.5" />
                    存为主题
                  </button>
                )}
                {prompt && (
                  <button
                    type="button"
                    onClick={() => setPrompt("")}
                    className="text-[10px] text-[#7E7E86] hover:text-[#F0A0A4]"
                  >
                    清空
                  </button>
                )}
              </div>
            }
          >
            {/* Honest Compiled Optical Capsules (Click to re-edit, X to remove) */}
            {(compiledCameraChip || compiledLightingChip) && (
              <div className="space-y-1 rounded-[2px] border border-[#2A2A2E] bg-[#141416] p-1.5">
                <div className="flex flex-wrap gap-1">
                  {compiledCameraChip && (
                    <div className="inline-flex max-w-full items-center gap-1 rounded-[2px] border border-[#C89352]/60 bg-[#C89352]/12 px-1.5 py-0.5 text-[10px] text-[#F0F0F4]">
                      <button
                        type="button"
                        onClick={() => {
                          setOpticalInitialTab("camera");
                          setOpticalOpen(true);
                        }}
                        title={`点击回改 3D 机位参数\n编译子句：${compiledCameraChip.promptClause}`}
                        className="inline-flex min-w-0 items-center gap-1 truncate text-left hover:text-[#C89352]"
                      >
                        <Camera className="h-2.5 w-2.5 shrink-0 text-[#C89352]" />
                        <span className="dcc-mono truncate">
                          {compiledCameraChip.chipLabel}
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-label="移除机位光学胶囊"
                        onClick={() => setCameraOpticalEnabled(false)}
                        className="shrink-0 text-[#9E9EA6] hover:text-[#F0A0A4]"
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </div>
                  )}

                  {compiledLightingChip && (
                    <div className="inline-flex max-w-full items-center gap-1 rounded-[2px] border border-[#C89352]/60 bg-[#C89352]/12 px-1.5 py-0.5 text-[10px] text-[#F0F0F4]">
                      <button
                        type="button"
                        onClick={() => {
                          setOpticalInitialTab("lighting");
                          setOpticalOpen(true);
                        }}
                        title={`点击回改 2D 球面布光参数\n编译子句：${compiledLightingChip.promptClause}`}
                        className="inline-flex min-w-0 items-center gap-1 truncate text-left hover:text-[#C89352]"
                      >
                        <Sun className="h-2.5 w-2.5 shrink-0 text-[#C89352]" />
                        <span className="dcc-mono truncate">
                          {compiledLightingChip.chipLabel}
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-label="移除布光光学胶囊"
                        onClick={() => setLightingOpticalEnabled(false)}
                        className="shrink-0 text-[#9E9EA6] hover:text-[#F0A0A4]"
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Transparent verbatim clause echo */}
                <div className="line-clamp-3 text-[10px] leading-[14px] text-[#8E8E96]">
                  {joinPromptClauses([
                    compiledCameraChip?.promptClause,
                    compiledLightingChip?.promptClause,
                  ])}
                </div>
              </div>
            )}

            {/* @Mention Quick-Insert Bar */}
            {mentionTokens.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[10px] text-[#787880]">指代插入:</span>
                {mentionTokens.map((tok) => (
                  <button
                    key={tok}
                    type="button"
                    onClick={() => insertTokenAtCursor(tok)}
                    className="dcc-mono rounded-[2px] border border-[#2A2A2F] bg-[#111113] px-1.5 py-[1px] text-[10px] text-[#C8C8D0] hover:border-[#C89352] hover:text-[#C89352] transition-colors"
                  >
                    {tok}
                  </button>
                ))}
              </div>
            )}

            {/* Main Prompt Textarea */}
            <textarea
              ref={promptTextareaRef}
              rows={6}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && canStartGenerate) {
                  e.preventDefault();
                  void handleStartGenerate();
                }
              }}
              placeholder={
                creativeMode === "text-edit"
                  ? "直接描述想改的效果，无需参考图（如：加点星光特效、加上浪漫雪景飘雪氛围、把背景换成法式花园、去除杂物）..."
                  : creativeMode === "multi-image"
                    ? "输入创作指令（如：保持 @原图 人物五官与穿搭不变，融入 @参考图1 的法式窗景暖阳氛围）..."
                    : "描述想要生成的商业空镜底板、九宫格分镜样片或光影置景..."
              }
              className="w-full resize-y rounded-[2px] border border-[#262629] bg-[#111113] p-2 text-[11px] leading-[16px] text-[#E4E4E8] placeholder:text-[#686870] focus:border-[#C89352] focus:outline-none"
            />

            <div className="flex items-center justify-between gap-2 text-[10px] text-[#787880]">
              <span className="truncate">
                {creativeMode === "text-edit"
                  ? "无需参考图 · 仅按文字修改画面"
                  : ""}
              </span>
              <span className="dcc-mono shrink-0">{combinedBasePrompt.length} 字</span>
            </div>

            {/* Studio Protection Guardrails (Default ON face-lock + sharpness, conflict-aware) */}
            {creativeMode !== "text-to-image" && (
              <div className="space-y-1.5 rounded-[2px] border border-[#262629] bg-[#131315] p-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#E4E4E8]">
                    <UserCheck
                      className={`h-3.5 w-3.5 shrink-0 ${
                        keepFaceFidelity ? "text-[#C89352]" : "text-[#787880]"
                      }`}
                    />
                    <span>保护锁定</span>
                    <span className="text-[10px] font-normal text-[#8E8E96]">
                      {activeGuardrails.length}/{CREATIVE_GUARDRAILS.length}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setActiveGuardrails(
                        creativeMode === "text-edit"
                          ? [...DEFAULT_TEXT_EDIT_GUARDRAILS]
                          : [...DEFAULT_MULTI_IMAGE_GUARDRAILS]
                      )
                    }
                    className="text-[10px] text-[#7E7E86] hover:text-[#C89352] transition-colors"
                    title="恢复当前模式推荐的默认保护锁定"
                  >
                    恢复默认
                  </button>
                </div>

                <div className="flex flex-wrap gap-1">
                  {CREATIVE_GUARDRAILS.map((spec) => {
                    const active = activeGuardrails.includes(spec.id);
                    return (
                      <button
                        key={spec.id}
                        type="button"
                        role="switch"
                        aria-checked={active}
                        title={spec.description}
                        onClick={() => handleToggleGuardrail(spec.id)}
                        className={`inline-flex items-center gap-1 rounded-[2px] border px-1.5 py-1 text-[10px] transition-colors ${
                          active
                            ? "border-[#C89352] bg-[#C89352]/16 font-medium text-[#F4CE98]"
                            : "border-[#262629] bg-[#17171A] text-[#9E9EA6] hover:border-[#3E3E46] hover:text-[#E4E4E8]"
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`h-1.5 w-1.5 rounded-full ${
                            active ? "bg-[#C89352]" : "bg-[#4A4A52]"
                          }`}
                        />
                        <span>{spec.label}</span>
                      </button>
                    );
                  })}
                </div>

                <p className="text-[10px] leading-[14px] text-[#8E8E96]">
                  {keepFaceFidelity && lockColor
                    ? "默认锁定五官与原色温（防小脸变形、防同组批量偏黄偏暖）；与特效或迁移冲突时自动协调。"
                    : keepFaceFidelity
                      ? "五官默认锁定（含远景/全身小脸防变形）；已解除原色温锁定，允许自由调整全图色调。"
                      : lockColor
                        ? "已解除五官锁定，允许按文字修改表情妆容；原色温锁定仍开启，防止整体偏色。"
                        : "已解除五官与原色温锁定，允许按文字指令自由调整人物表情、妆容与全图色调。"}
                </p>
              </div>
            )}
          </PanelSection>

          {/* Beginner-friendly 9-trait visual transfer shortcuts */}
          {creativeMode === "multi-image" && (
            <PanelSection
              title="一键迁移标签 · 可选"
              badge={
                transferTraits.length > 0
                  ? `已选 ${transferTraits.length}`
                  : undefined
              }
              defaultOpen={false}
              rightAction={
                transferTraits.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setTransferTraits([])}
                    className="text-[10px] text-[#7E7E86] hover:text-[#F0A0A4]"
                  >
                    清空
                  </button>
                ) : undefined
              }
            >
              <div className="grid grid-cols-3 gap-1">
                {CREATIVE_TRANSFER_OPTIONS.map((item) => {
                  const active = transferTraits.includes(item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={active}
                      title={item.hint}
                      onClick={() => {
                        const adding = !transferTraits.includes(item.id);
                        setTransferTraits((prev) =>
                          adding
                            ? [...prev, item.id]
                            : prev.filter((k) => k !== item.id)
                        );
                        if (adding) {
                          const reconciled = releaseConflictingGuardrails(
                            activeGuardrails,
                            { addedTrait: item.id }
                          );
                          if (reconciled.released.length > 0) {
                            setActiveGuardrails(reconciled.nextGuardrails);
                            const releasedLabels = reconciled.released
                              .map((id) => CREATIVE_GUARDRAIL_MAP[id].label)
                              .join("、");
                            toast.info(
                              `已自动释放「${releasedLabels}」，以便迁移「${item.label}」`
                            );
                          }
                        }
                      }}
                      className={`rounded-[2px] border px-1.5 py-1 text-[10px] transition-colors ${
                        active
                          ? "border-[#C89352] bg-[#C89352]/16 font-medium text-[#F4CE98]"
                          : "border-[#262629] bg-[#131315] text-[#B4B4BC] hover:border-[#3E3E46] hover:text-[#F0F0F4]"
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
              <p className="text-[10px] leading-relaxed text-[#7E7E86]">
                {refSlots.length > 0
                  ? "仅从左侧参考图迁移选中维度，原图人物身份保持不变，可多选。"
                  : "需先在左栏添加至少 1 张参考图后生效；勾选即可自动拼入提示词。"}
              </p>
            </PanelSection>
          )}

          {/* Output Specifications */}
          <PanelSection title="输出规格">
            <div className="space-y-2">
              <ImageOutputControls />

              {creativeMode === "text-to-image" && (
                <div className="space-y-1 pt-0.5">
                  <label className="block text-[11px] text-[#B4B4BC]">
                    抽卡张数
                  </label>
                  <SegmentedControl<DrawCountOption>
                    size="xs"
                    fullWidth
                    value={drawCount}
                    onChange={setDrawCount}
                    options={[
                      { value: "1", label: "1 张" },
                      { value: "2", label: "2 张" },
                      { value: "4", label: "4 张" },
                    ]}
                  />
                </div>
              )}
            </div>
          </PanelSection>
        </div>

        {/* Sticky Primary Action Bar */}
        <div className="shrink-0 space-y-1.5 border-t border-[#0B0B0C] bg-[#151517] p-2.5">
          {runningCreativeJobs > 0 && (
            <div className="dcc-mono flex items-center justify-between text-[10px] text-[#C89352]">
              <span>自由创作队列并发执行中</span>
              <span>运行中 {runningCreativeJobs} 项</span>
            </div>
          )}

          {latestFailedCreativeJob && (
            <div
              role="alert"
              className="flex items-start gap-1.5 rounded-[2px] border border-[#E08084]/40 bg-[#E08084]/10 px-2 py-1.5 text-[10px] leading-[14px] text-[#F2B2B5]"
            >
              <AlertCircle className="mt-[1px] h-3 w-3 shrink-0 text-[#E08084]" />
              <div className="min-w-0 flex-1 break-words">
                {latestFailedCreativeJob.error}
              </div>
              <button
                type="button"
                aria-label="关闭失败提示"
                onClick={() => setDismissedFailedJobId(latestFailedCreativeJob.id)}
                className="shrink-0 text-[#E08084]/80 hover:text-[#F8D0D2]"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}

          {creativeMode === "text-edit" &&
            originals.length > 0 &&
            !hasValidTextEditPrompt &&
            !(originals.length > 1 && canStartSingleTextEdit(activeOriginal)) && (
              <div className="text-[10px] text-[#9E9EA6]">
                请输入文字改图指令或点选左侧常用特效
              </div>
            )}

          {(() => {
            const creativeTaskScope: TaskScope = !outputDirHandle
              ? "scratch"
              : creativeMode === "text-to-image" ||
                  originals.some((o) => o.sourceKind === "order") ||
                  assignScratchToOrder
                ? "order"
                : "scratch";
            return (
              <AutoSaveFolderHint
                workspace="creative"
                taskScope={creativeTaskScope}
                hasInput={creativeMode === "text-to-image" || originals.length > 0}
                assignToOrder={assignScratchToOrder}
                onToggleAssignToOrder={
                  outputDirHandle && creativeMode !== "text-to-image"
                    ? () => setAssignScratchToOrder((v) => !v)
                    : undefined
                }
              />
            );
          })()}

          {creativeMode === "text-edit" &&
            originals.length > 1 &&
            activeOriginal && (
              <DccButton
                variant="secondary"
                size="sm"
                disabled={!canStartSingleTextEdit(activeOriginal)}
                icon={<Play className="h-3 w-3 fill-current text-[#C89352]" />}
                title={
                  canStartSingleTextEdit(activeOriginal)
                    ? `仅对当前选中的 #${activeOriginalIndex + 1}「${activeOriginal.name}」生成 1 张，保留全部 ${originals.length} 张待改底图`
                    : "请先输入文字改图指令或为当前底图填写微调词"
                }
                onClick={() => void handleStartGenerate([activeOriginal])}
                className="w-full"
              >
                {`试生当前 #${activeOriginalIndex + 1} (1 张)`}
              </DccButton>
            )}

          <DccButton
            variant="primary"
            size="md"
            disabled={!canStartGenerate}
            icon={<Play className="h-3.5 w-3.5 fill-current" />}
            onClick={() => void handleStartGenerate()}
            className="w-full"
          >
            {creativeMode === "text-edit"
              ? `开始文字改图 (${topologyStats.taskCount} 张)`
              : `开始生成 (${topologyStats.taskCount} 张)`}
          </DccButton>
        </div>
      </aside>

      {/* =================================================================== */}
      {/* 4. DOCKED MULTI-TURN AI DIRECTOR DRAWER (⌘J, 0 Canvas Occlusion)     */}
      {/* =================================================================== */}
      <AgentDirectorDrawer
        open={agentDrawerOpen}
        onClose={() => setAgentDrawerOpen(false)}
        settings={settings}
        currentPrompt={combinedBasePrompt}
        creativeMode={creativeMode}
        originalUrls={originals.map((o) => o.dataUrl)}
        referenceUrls={refSlots.map((r) => r.dataUrl)}
        onApplyPrompt={(nextPrompt, mode = "replace") => {
          if (mode === "append") {
            setPrompt((prev) => joinPromptClauses([prev, nextPrompt]));
          } else {
            setPrompt(nextPrompt);
          }
        }}
      />

      {/* =================================================================== */}
      {/* 5. POSE & SOBEL LINE-ART MODAL + SAVE AS STORE THEME DIALOG          */}
      {/* =================================================================== */}
      <PoseLineArtModal
        open={poseModalOpen}
        onClose={() => setPoseModalOpen(false)}
        candidateImages={poseCandidates}
        onConfirm={handleConfirmPoseOrLineArt}
      />

      <SaveAsThemeDialog
        open={saveThemeOpen}
        onClose={() => setSaveThemeOpen(false)}
        defaultCoverUrl={
          activeDeliverableUrl ||
          (creativeMode === "text-edit" ? undefined : refSlots[0]?.dataUrl)
        }
        defaultReferenceUrl={
          (creativeMode === "text-edit" ? undefined : refSlots[0]?.dataUrl) ||
          activeDeliverableUrl
        }
        defaultPrompt={combinedBasePrompt}
        defaultIntentMode="one-click"
      />

      <DeliverablePickerModal
        open={origPickerOpen}
        onClose={() => setOrigPickerOpen(false)}
        multiple
        title="从成片中选择主图"
        subtitle="选中成片生成后将直接回写至原成片版本栈"
        onConfirm={handlePickOriginalsFromDeliverables}
      />

      <DeliverablePickerModal
        open={refPickerOpen}
        onClose={() => setRefPickerOpen(false)}
        multiple
        maxSelect={Math.max(1, MAX_REFERENCE_SLOTS - refSlots.length)}
        title="从成片中选择参考图"
        onConfirm={(picked) => void handlePickRefsFromDeliverables(picked)}
      />
    </div>
  );
}
