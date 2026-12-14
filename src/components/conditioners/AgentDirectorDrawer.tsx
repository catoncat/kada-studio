"use client";
/* eslint-disable @next/next/no-img-element */

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Bot,
  Check,
  Copy,
  ImagePlus,
  RotateCcw,
  Send,
  X,
} from "lucide-react";
import { toast } from "sonner";
import type {
  AgentBatchStrategy,
  AgentConflictRule,
  AgentHistoryMessage,
  AgentPromptStyle,
  AgentWorkspaceSummary,
  KadaSettings,
} from "@/types/kada";
import { executeKadaAgent } from "@/lib/ai-client";
import { createKadaId, fileToDataUrl } from "@/lib/idb";
import {
  DccButton,
  DccCheckbox,
  SegmentedControl,
  collectImageFilesFromDataTransfer,
} from "@/components/ui/dcc-primitives";

export interface AgentDirectorDrawerProps {
  open: boolean;
  onClose: () => void;
  settings: KadaSettings;
  currentPrompt: string;
  creativeMode: "text-edit" | "multi-image" | "text-to-image";
  originalUrls: string[];
  referenceUrls: string[];
  onApplyPrompt: (prompt: string, mode?: "replace" | "append") => void;
}

interface TempAgentImage {
  id: string;
  name: string;
  dataUrl: string;
}

interface ChatTurnItem {
  id: string;
  role: "user" | "assistant";
  text: string;
  optimizedPrompt?: string;
  attachedCount?: number;
  routeUsed?: "direct" | "proxy" | "local-fallback";
}

const MAX_TURN_IMAGES = 6;

const STYLE_HINTS: Record<AgentPromptStyle, string> = {
  "multi-image": "保留 @原图 / @参考图1 编号，明确各图角色分工边界",
  instruction: "不使用编号占位符，明确列出锁定不变项与修改执行项",
  description: "输出纯粹终稿画面描写，不含修图动词（适合文生图）",
};

const QUICK_PROMPTS_TEXT_EDIT = [
  "给画面加一点梦幻星光特效，保留原图人物和衣服不变",
  "叠加唯美冬日雪景飘雪氛围，前景雪花自然虚化",
  "把光线调成日落暖金逆光，增强发丝轮廓与空气感",
];

const QUICK_PROMPTS_MULTI = [
  "分析参考图的光线方向与影调，保留原图人物五官生成融合词",
  "把整体光感调为日落暖金逆光，强化发丝轮廓与通透肤质",
  "去除前景杂物遮挡，改为极简商业杂志大片构图",
];

const QUICK_PROMPTS_T2I = [
  "生成一套极简欧式拱门商业影棚空镜底板描述词",
  "扩写为 3×3 九宫格同模特多景别情绪分镜商业样片词",
  "强化丁达尔体积光束、85mm 浅景深与胶片颗粒质感",
];

const INITIAL_WELCOME_TURN: ChatTurnItem = {
  id: "agent-welcome",
  role: "assistant",
  text: "已就绪。支持多轮连续推演、读取当前工作区原图与参考图（或直接 Ctrl+V 粘贴参考截图），生成结果可一键采纳写入导演台。",
};

export function AgentDirectorDrawer({
  open,
  onClose,
  settings,
  currentPrompt,
  creativeMode,
  originalUrls,
  referenceUrls,
  onApplyPrompt,
}: AgentDirectorDrawerProps): React.JSX.Element | null {
  const [styleOverride, setStyleOverride] = useState<AgentPromptStyle | null>(
    null
  );
  const [batchStrategy, setBatchStrategy] =
    useState<AgentBatchStrategy | null>(null);
  const [conflictRule, setConflictRule] = useState<AgentConflictRule | null>(
    null
  );
  const [includeOriginals, setIncludeOriginals] = useState<boolean>(true);
  const [includeReferences, setIncludeReferences] = useState<boolean>(true);
  const [tempImages, setTempImages] = useState<TempAgentImage[]>([]);
  const [turns, setTurns] = useState<ChatTurnItem[]>([INITIAL_WELCOME_TURN]);
  const [input, setInput] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(false);
  const [appliedTurnId, setAppliedTurnId] = useState<string | null>(null);
  const [copiedTurnId, setCopiedTurnId] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const effectiveStyle: AgentPromptStyle = useMemo(() => {
    if (styleOverride) return styleOverride;
    if (creativeMode === "text-edit") {
      return "instruction";
    }
    if (creativeMode === "text-to-image" && referenceUrls.length === 0) {
      return "description";
    }
    if (referenceUrls.length > 0) {
      return "multi-image";
    }
    return "instruction";
  }, [styleOverride, creativeMode, referenceUrls.length]);

  const attachmentPlan = useMemo(() => {
    const tempUrls = tempImages.map((t) => t.dataUrl).filter(Boolean);
    const workspaceOriginals =
      includeOriginals && creativeMode !== "text-to-image"
        ? originalUrls.filter(Boolean)
        : [];
    const rawOriginals = [...tempUrls, ...workspaceOriginals];
    const rawRefs =
      creativeMode === "text-edit"
        ? []
        : (includeReferences ? referenceUrls : []).filter(Boolean);

    const origQuota =
      rawRefs.length > 0
        ? Math.max(
            Math.min(tempUrls.length, MAX_TURN_IMAGES),
            MAX_TURN_IMAGES - Math.min(rawRefs.length, 3)
          )
        : MAX_TURN_IMAGES;
    const attachedOriginals = rawOriginals.slice(0, origQuota);
    const rem = Math.max(0, MAX_TURN_IMAGES - attachedOriginals.length);
    const attachedRefs = rawRefs.slice(0, rem);

    const badges: Array<{ key: string; url: string; tag: string; isTemp?: string }> =
      [];
    attachedOriginals.forEach((url, idx) => {
      const matchedTemp = tempImages.find((t) => t.dataUrl === url);
      badges.push({
        key: `orig-${idx}`,
        url,
        tag:
          attachedOriginals.length === 1 ? "@原图" : `@原图${idx + 1}`,
        isTemp: matchedTemp?.id,
      });
    });
    attachedRefs.forEach((url, idx) => {
      badges.push({
        key: `ref-${idx}`,
        url,
        tag: `@参考图${idx + 1}`,
      });
    });

    return {
      attachedOriginals,
      attachedRefs,
      badges,
    };
  }, [
    includeOriginals,
    includeReferences,
    creativeMode,
    originalUrls,
    referenceUrls,
    tempImages,
  ]);

  useEffect(() => {
    if (open && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [open, turns, loading]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const addTempFiles = useCallback(async (files: File[]) => {
    const imageFiles = files.filter((f) => f.type.startsWith("image/"));
    if (imageFiles.length === 0) return;

    const added: TempAgentImage[] = [];
    for (const f of imageFiles.slice(0, MAX_TURN_IMAGES)) {
      try {
        const dataUrl = await fileToDataUrl(f);
        added.push({
          id: createKadaId("agent-img"),
          name: f.name || "截图.png",
          dataUrl,
        });
      } catch {
        // skip unreadable item
      }
    }
    if (added.length > 0) {
      setTempImages((prev) => [...prev, ...added].slice(0, MAX_TURN_IMAGES));
      toast.success(`已附带 ${added.length} 张临时参考图`);
    }
  }, []);

  const handlePaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items ?? []);
    const pastedFiles: File[] = [];
    for (const item of items) {
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const f = item.getAsFile();
        if (f) pastedFiles.push(f);
      }
    }
    if (pastedFiles.length > 0) {
      e.preventDefault();
      await addTempFiles(pastedFiles);
    }
  };

  const sendTurn = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (loading) return;
    if (!text && attachmentPlan.badges.length === 0) {
      toast.warning("请输入创作修改需求，或勾选附带工作区图片");
      return;
    }

    const effectiveUserMsg =
      text || "请结合本轮附带图片与当前提示词，推演并优化商业摄影生图提示词。";

    const userTurn: ChatTurnItem = {
      id: createKadaId("turn-u"),
      role: "user",
      text: effectiveUserMsg,
      attachedCount: attachmentPlan.badges.length,
    };

    const historyPayload: AgentHistoryMessage[] = turns
      .filter((t) => t.id !== "agent-welcome")
      .slice(-16)
      .map((t) => ({
        role: t.role,
        text: t.text,
        optimizedPrompt: t.optimizedPrompt,
      }));

    const workspaceSummary: AgentWorkspaceSummary = {
      activeTool:
        creativeMode === "text-edit"
          ? "自由创作 · 文字改图"
          : creativeMode === "multi-image"
            ? "自由创作 · 多图生图"
            : "自由创作 · 文生图",
      originalCount:
        creativeMode !== "text-to-image" ? originalUrls.length : 0,
      referenceCount: creativeMode === "text-edit" ? 0 : referenceUrls.length,
      modelId: settings.imageModelId,
      ratio: settings.ratio,
      resolution: settings.resolution,
    };

    if (!overrideText) {
      setInput("");
    }
    setTurns((prev) => [...prev, userTurn]);
    setLoading(true);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await executeKadaAgent(
        {
          mode: "chat",
          message: effectiveUserMsg,
          originalImageDataUrls: attachmentPlan.attachedOriginals,
          referenceImageDataUrls: attachmentPlan.attachedRefs,
          currentPrompt,
          history: historyPayload,
          promptStyle: effectiveStyle,
          ...(batchStrategy ? { batchStrategy } : {}),
          ...(conflictRule ? { conflictRule } : {}),
          workspaceSummary,
          signal: controller.signal,
        }
      );

      if (controller.signal.aborted) return;

      const assistantTurn: ChatTurnItem = {
        id: createKadaId("turn-a"),
        role: "assistant",
        text: res.response || "已完成提示词编译优化。",
        optimizedPrompt: res.optimizedPrompt || undefined,
        routeUsed: res.routeUsed,
      };
      setTurns((prev) => [...prev, assistantTurn]);
    } catch (err) {
      if (controller.signal.aborted) return;
      setTurns((prev) => [
        ...prev,
        {
          id: createKadaId("turn-err"),
          role: "assistant",
          text:
            err instanceof Error
              ? `请求异常：${err.message}`
              : "多模态助手暂时无响应，请稍后重试。",
        },
      ]);
    } finally {
      if (abortRef.current === controller) {
        setLoading(false);
      }
    }
  };

  if (!open) return null;

  const quickPrompts =
    creativeMode === "text-edit"
      ? QUICK_PROMPTS_TEXT_EDIT
      : creativeMode === "multi-image"
        ? QUICK_PROMPTS_MULTI
        : QUICK_PROMPTS_T2I;

  return (
    <aside
      aria-label="AI 视觉创作助手抽屉"
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }}
      onDrop={async (e) => {
        e.preventDefault();
        const files = await collectImageFilesFromDataTransfer(e.dataTransfer);
        if (files.length > 0) {
          await addTempFiles(files);
        }
      }}
      className="flex h-full w-[300px] shrink-0 flex-col border-l border-[#0B0B0C] bg-[#18181A] text-[#E4E4E8]"
    >
      {/* Drawer Header */}
      <div className="flex h-[32px] shrink-0 items-center justify-between border-b border-[#0B0B0C] bg-[#1B1B1D] px-2.5">
        <div className="flex items-center gap-1.5">
          <Bot className="h-3.5 w-3.5 text-[#C89352]" />
          <span className="text-[11px] font-medium text-[#F0F0F4]">
            AI 创作导演助手
          </span>
          <span className="dcc-mono rounded-[2px] border border-[#262629] bg-[#111113] px-1 py-[1px] text-[10px] text-[#8E8E96]">
            ⌘J
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            title="清空多轮对话并重新开始"
            onClick={() => {
              abortRef.current?.abort();
              setLoading(false);
              setTurns([INITIAL_WELCOME_TURN]);
              setTempImages([]);
            }}
            className="inline-flex h-[20px] w-[20px] items-center justify-center rounded-[2px] text-[#8E8E96] hover:bg-[#26262A] hover:text-[#E4E4E8]"
          >
            <RotateCcw className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="收起 AI 助手"
            className="inline-flex h-[20px] w-[20px] items-center justify-center rounded-[2px] text-[#8E8E96] hover:bg-[#26262A] hover:text-[#E4E4E8]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* 3 Prompt Syntax Modes */}
      <div className="shrink-0 space-y-1 border-b border-[#0B0B0C] bg-[#161618] px-2.5 py-2">
        <SegmentedControl<AgentPromptStyle>
          size="xs"
          fullWidth
          value={effectiveStyle}
          onChange={setStyleOverride}
          options={[
            { value: "multi-image", label: "多图分工" },
            { value: "instruction", label: "修改指令" },
            { value: "description", label: "纯画面描述" },
          ]}
        />
        <div className="truncate text-[10px] text-[#7E7E86]">
          {STYLE_HINTS[effectiveStyle]}
        </div>
        {attachmentPlan.attachedOriginals.length > 1 && (
          <div className="space-y-1 pt-1">
            <div className="text-[10px] text-[#8E8E96]">批量策略</div>
            <SegmentedControl<"auto" | AgentBatchStrategy>
              size="xs"
              fullWidth
              value={batchStrategy ?? "auto"}
              onChange={(val) =>
                setBatchStrategy(val === "auto" ? null : val)
              }
              options={[
                { value: "auto", label: "自动" },
                { value: "unified", label: "整组统一" },
                { value: "grouped", label: "按组统一" },
                { value: "per-image", label: "逐张适配" },
              ]}
            />
          </div>
        )}
        {attachmentPlan.attachedRefs.length > 0 && (
          <div className="space-y-1 pt-1">
            <div className="text-[10px] text-[#8E8E96]">冲突时</div>
            <SegmentedControl<"auto" | AgentConflictRule>
              size="xs"
              fullWidth
              value={conflictRule ?? "auto"}
              onChange={(val) =>
                setConflictRule(val === "auto" ? null : val)
              }
              options={[
                { value: "auto", label: "自动" },
                { value: "protect-original", label: "原图优先" },
                { value: "reference-first", label: "参考图优先" },
                { value: "blend", label: "融合" },
              ]}
            />
          </div>
        )}
      </div>

      {/* Context Image Attachment Bar */}
      <div className="shrink-0 space-y-1.5 border-b border-[#0B0B0C] bg-[#141416] px-2.5 py-1.5">
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-2.5">
            {creativeMode !== "text-to-image" && (
              <DccCheckbox
                checked={includeOriginals}
                onChange={setIncludeOriginals}
                label={
                  <span className="text-[11px]">
                    读原图 ({originalUrls.length})
                  </span>
                }
              />
            )}
            {creativeMode !== "text-edit" && (
              <DccCheckbox
                checked={includeReferences}
                onChange={setIncludeReferences}
                label={
                  <span className="text-[11px]">
                    读参考 ({referenceUrls.length})
                  </span>
                }
              />
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            className="sr-only"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              void addTempFiles(files);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="临时上传截图供 AI 助手看图推词（单轮上限 6 张）"
            className="inline-flex h-[20px] items-center gap-1 rounded-[2px] border border-[#262629] bg-[#111113] px-1.5 text-[10px] text-[#9E9EA6] hover:border-[#3A3A40] hover:text-[#E4E4E8]"
          >
            <ImagePlus className="h-2.5 w-2.5" />
            <span>贴图</span>
          </button>
        </div>

        {attachmentPlan.badges.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            {attachmentPlan.badges.map((b) => (
              <div
                key={b.key}
                className="group relative inline-flex h-[22px] items-center gap-1 rounded-[2px] border border-[#262629] bg-[#111113] pl-0.5 pr-1.5"
              >
                <img
                  src={b.url}
                  alt={b.tag}
                  className="h-[18px] w-[18px] rounded-[1px] object-cover"
                />
                <span className="dcc-mono text-[10px] text-[#B4B4BC]">
                  {b.tag}
                </span>
                {b.isTemp && (
                  <button
                    type="button"
                    aria-label="移除临时图片"
                    onClick={() =>
                      setTempImages((prev) =>
                        prev.filter((t) => t.id !== b.isTemp)
                      )
                    }
                    className="ml-0.5 text-[#7E7E86] hover:text-[#F0A0A4]"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Multi-turn Transcript */}
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto px-2.5 py-2 space-y-2"
      >
        {turns.map((turn) => {
          const isUser = turn.role === "user";
          const isApplied = appliedTurnId === turn.id;
          const isCopied = copiedTurnId === turn.id;

          return (
            <div
              key={turn.id}
              className={`rounded-[2px] border p-2 text-[11px] leading-[16px] ${
                isUser
                  ? "ml-4 border-[#323238] bg-[#242429] text-[#E4E4E8]"
                  : "mr-1 border-[#242428] bg-[#131315] text-[#C8C8D0]"
              }`}
            >
              {isUser && typeof turn.attachedCount === "number" && turn.attachedCount > 0 && (
                <div className="dcc-mono mb-1 text-[10px] text-[#8E8E96]">
                  附带视觉参考 {turn.attachedCount} 张
                </div>
              )}

              <div className="whitespace-pre-wrap break-words">{turn.text}</div>

              {turn.optimizedPrompt && (
                <div className="mt-2 space-y-1.5 rounded-[2px] border border-[#2C2C32] bg-[#111113] p-2">
                  <div className="flex items-center justify-between text-[10px] text-[#8E8E96]">
                    <span className="text-[#C89352]">编译提示词成品</span>
                    {turn.routeUsed === "local-fallback" && (
                      <span className="dcc-mono">离线结构化保底</span>
                    )}
                  </div>
                  <div className="select-text whitespace-pre-wrap break-words text-[11px] leading-[15px] text-[#EAEAEF]">
                    {turn.optimizedPrompt}
                  </div>
                  <div className="flex items-center gap-1 pt-0.5">
                    <DccButton
                      variant="accent"
                      size="xs"
                      className="flex-1"
                      icon={
                        isApplied ? <Check className="h-3 w-3" /> : undefined
                      }
                      onClick={() => {
                        if (!turn.optimizedPrompt) return;
                        onApplyPrompt(turn.optimizedPrompt, "replace");
                        setAppliedTurnId(turn.id);
                        toast.success("已采纳并写入主提示词框");
                      }}
                    >
                      {isApplied ? "已采纳写入" : "采纳写入提示词"}
                    </DccButton>
                    <DccButton
                      variant="secondary"
                      size="xs"
                      onClick={() => {
                        if (!turn.optimizedPrompt) return;
                        onApplyPrompt(turn.optimizedPrompt, "append");
                        toast.success("已追加至当前提示词末尾");
                      }}
                    >
                      追加
                    </DccButton>
                    <button
                      type="button"
                      title="复制提示词"
                      onClick={async () => {
                        if (!turn.optimizedPrompt) return;
                        try {
                          await navigator.clipboard.writeText(
                            turn.optimizedPrompt
                          );
                          setCopiedTurnId(turn.id);
                          setTimeout(() => setCopiedTurnId(null), 1500);
                        } catch {
                          toast.error("复制失败");
                        }
                      }}
                      className="inline-flex h-[22px] w-[22px] items-center justify-center rounded-[2px] border border-[#2C2C30] bg-[#18181A] text-[#9E9EA6] hover:text-[#E4E4E8]"
                    >
                      {isCopied ? (
                        <Check className="h-3 w-3 text-[#C89352]" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {loading && (
          <div className="rounded-[2px] border border-[#242428] bg-[#131315] px-2.5 py-2 text-[11px] text-[#8E8E96]">
            正在结合视觉输入推演结构化提示词...
          </div>
        )}
      </div>

      {/* Quick Starters + Composer */}
      <div className="shrink-0 space-y-1.5 border-t border-[#0B0B0C] bg-[#1B1B1D] p-2">
        <div className="flex min-w-0 flex-col gap-1">
          {quickPrompts.map((qp) => (
            <button
              key={qp}
              type="button"
              disabled={loading}
              onClick={() => void sendTurn(qp)}
              className="truncate block w-full text-left rounded-[2px] border border-[#262629] bg-[#111113] px-2 py-0.5 text-[10px] leading-[15px] text-[#9E9EA6] hover:border-[#C89352]/60 hover:text-[#E4E4E8] disabled:opacity-45 transition-colors"
              title={qp}
            >
              {qp}
            </button>
          ))}
        </div>

        <div className="flex items-end gap-1.5">
          <textarea
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onPaste={(e) => void handlePaste(e)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void sendTurn();
              }
            }}
            placeholder="输入修改要求（如：改为暖金伦勃朗侧光），回车发送..."
            className="min-h-[46px] flex-1 resize-none rounded-[2px] border border-[#262629] bg-[#111113] px-2 py-1.5 text-[11px] leading-[15px] text-[#E4E4E8] placeholder:text-[#686870] focus:border-[#C89352] focus:outline-none"
          />
          <DccButton
            variant="primary"
            size="sm"
            loading={loading}
            icon={<Send className="h-3 w-3" />}
            onClick={() => void sendTurn()}
            className="h-[46px] px-2.5"
          >
            发送
          </DccButton>
        </div>
      </div>
    </aside>
  );
}
