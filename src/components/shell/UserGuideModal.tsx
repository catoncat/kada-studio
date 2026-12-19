"use client";

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowRight,
  BookOpen,
  Camera,
  CheckCircle2,
  Grid2x2,
  HelpCircle,
  Keyboard,
  Layers,
  Palette,
  Sparkles,
  UserCheck,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useKadaStore } from "@/store/kada-store";
import { useModifierLabels } from "@/lib/multi-select";
import type { WorkspaceId } from "@/types/kada";
import { DccButton } from "@/components/ui/dcc-primitives";

export interface UserGuideModalProps {
  open: boolean;
  onClose: () => void;
}

type GuideSectionId =
  | "quickstart"
  | "scene-theme"
  | "scene-replicate"
  | "scene-creative"
  | "scene-color"
  | "scene-upscale"
  | "shortcuts";

interface GuideNavItem {
  id: GuideSectionId;
  label: string;
  badge?: string;
  icon: React.ReactNode;
}

const GUIDE_NAV_ITEMS: GuideNavItem[] = [
  {
    id: "quickstart",
    label: "30 秒快速上手",
    badge: "必读",
    icon: <BookOpen className="h-3.5 w-3.5" />,
  },
  {
    id: "scene-theme",
    label: "1. 客片套商业主题",
    badge: "Alt+1",
    icon: <Layers className="h-3.5 w-3.5" />,
  },
  {
    id: "scene-replicate",
    label: "2. 锁脸复刻外部样片",
    badge: "Alt+2",
    icon: <UserCheck className="h-3.5 w-3.5" />,
  },
  {
    id: "scene-creative",
    label: "3. 自由打光与机位创作",
    badge: "Alt+3",
    icon: <Camera className="h-3.5 w-3.5" />,
  },
  {
    id: "scene-color",
    label: "4. 本地无损一键统色",
    badge: "Alt+4",
    icon: <Palette className="h-3.5 w-3.5" />,
  },
  {
    id: "scene-upscale",
    label: "5. 超清放大与宫格切图",
    badge: "Alt+5",
    icon: <Grid2x2 className="h-3.5 w-3.5" />,
  },
  {
    id: "shortcuts",
    label: "快捷键与常见问题",
    badge: "?",
    icon: <Keyboard className="h-3.5 w-3.5" />,
  },
];

export function UserGuideModal({ open, onClose }: UserGuideModalProps) {
  if (!open) return null;
  return <UserGuideModalContent onClose={onClose} />;
}

function StepBlock({
  step,
  title,
  children,
}: {
  step: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-[3px] border border-[#26262A] bg-[#141416] p-3">
      <div className="flex items-center gap-2">
        <span className="dcc-mono inline-flex h-5 min-w-[20px] items-center justify-center rounded-[2px] bg-[#C89352]/20 px-1.5 text-[11px] font-semibold text-[#E8BA7E]">
          {step}
        </span>
        <h4 className="text-[12px] font-semibold text-[#F0F0F4]">{title}</h4>
      </div>
      <div className="mt-2 space-y-1.5 text-[11.5px] leading-[1.65] text-[#B8B8C2]">
        {children}
      </div>
    </div>
  );
}

function TipBox({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-[3px] border border-[#3A2E1F] bg-[#211C15] p-3">
      <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[#E8BA7E]">
        <Sparkles className="h-3.5 w-3.5 shrink-0" />
        <span>{title}</span>
      </div>
      <div className="mt-1.5 space-y-1 text-[11px] leading-[1.6] text-[#D8C6AC]">
        {children}
      </div>
    </div>
  );
}

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="dcc-mono inline-flex items-center rounded-[2px] border border-[#34343A] bg-[#202024] px-1.5 py-0.5 text-[10px] text-[#E4E4EA]">
      {children}
    </kbd>
  );
}

function BtnTag({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center rounded-[2px] border border-[#323238] bg-[#222227] px-1.5 py-0.5 text-[11px] font-medium text-[#F0F0F4]">
      {children}
    </span>
  );
}

function UserGuideModalContent({ onClose }: { onClose: () => void }) {
  const {
    setActiveWorkspace,
    loadSampleStudioOrder,
    isLoadingSampleOrder,
    rawPool,
    setSettingsOpen,
  } = useKadaStore();

  const [section, setSection] = useState<GuideSectionId>("quickstart");
  const modLabels = useModifierLabels();
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const previousActive = document.activeElement as HTMLElement | null;
    const dialogEl = dialogRef.current;
    if (dialogEl) {
      const focusable = dialogEl.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      (focusable[0] || dialogEl).focus();
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key === "Tab" && dialogRef.current) {
        const focusable = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null);
        if (focusable.length === 0) {
          e.preventDefault();
          dialogRef.current.focus();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (e.shiftKey) {
          if (!active || active === first || !dialogRef.current.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !dialogRef.current.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      if (previousActive && typeof previousActive.focus === "function") {
        previousActive.focus();
      }
    };
  }, []);

  const jumpToWorkspace = (ws: WorkspaceId) => {
    setActiveWorkspace(ws);
    onClose();
  };

  const handleLoadSampleAndJump = async () => {
    try {
      const res = await loadSampleStudioOrder();
      toast.success(
        `已载入演示客单 (${res.rawPool.length} 张原图 + 三视图身份卡)`
      );
      setActiveWorkspace("theme");
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "载入演示客单失败");
    }
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="KADA 使用说明书"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 sm:p-5"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="flex h-[min(86vh,700px)] w-full max-w-[900px] flex-col overflow-hidden rounded-[4px] border border-[#2C2C32] bg-[#18181A] shadow-[0_24px_64px_rgba(0,0,0,0.85)] focus:outline-none"
      >
        {/* Header */}
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-[#0B0B0C] bg-[#1D1D20] px-4">
          <div className="flex items-center gap-2">
            <HelpCircle className="h-4 w-4 text-[#C89352]" />
            <span className="text-[13px] font-semibold text-[#F0F0F4]">
              KADA Studio 使用说明书
            </span>
            <span className="hidden sm:inline text-[11px] text-[#8E8E96]">
              · 按商业摄影真实场景拆解，点右侧按钮可直接跳转对应工作台
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭使用说明书"
            className="inline-flex h-7 w-7 items-center justify-center rounded-[2px] text-[#9A9AA2] hover:bg-[#26262B] hover:text-[#F0F0F4] transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          {/* Left TOC */}
          <nav
            aria-label="说明书章节目录"
            className="flex shrink-0 gap-1 overflow-x-auto border-b border-[#0B0B0C] bg-[#151517] p-2 sm:w-[220px] sm:flex-col sm:overflow-y-auto sm:border-b-0 sm:border-r"
          >
            {GUIDE_NAV_ITEMS.map((item) => {
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={[
                    "flex shrink-0 items-center justify-between gap-2 rounded-[2px] px-2.5 py-2 text-left text-[11.5px] transition-colors",
                    active
                      ? "bg-[#252529] font-medium text-[#F0F0F4] border-l-2 border-[#C89352]"
                      : "text-[#9A9AA2] hover:bg-[#1E1E22] hover:text-[#DCDCE0]",
                  ].join(" ")}
                >
                  <span className="flex items-center gap-2 truncate">
                    <span className={active ? "text-[#C89352]" : "text-[#7E7E86]"}>
                      {item.icon}
                    </span>
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge && (
                    <span className="dcc-mono shrink-0 rounded-[2px] bg-[#1B1B1E] px-1 py-0.5 text-[9.5px] text-[#7E7E86]">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Right Content */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
            {section === "quickstart" && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#25252A] pb-3">
                  <div>
                    <h3 className="text-[15px] font-semibold text-[#F0F0F4]">
                      30 秒看懂 KADA 怎么用
                    </h3>
                    <p className="mt-0.5 text-[11.5px] text-[#9A9AA2]">
                      顶栏 5 个页签按「修片 → 创作 → 调色 → 放大交片」顺序排列，用哪个点哪个。
                    </p>
                  </div>
                  {rawPool.length === 0 && (
                    <DccButton
                      variant="primary"
                      size="sm"
                      loading={isLoadingSampleOrder}
                      onClick={() => void handleLoadSampleAndJump()}
                    >
                      一键载入演示客单试手
                    </DccButton>
                  )}
                </div>

                <div className="grid gap-2.5 sm:grid-cols-3">
                  <div className="rounded-[3px] border border-[#26262A] bg-[#141416] p-3">
                    <div className="text-[11px] font-semibold text-[#C89352]">
                      左栏：放素材 / 选样式
                    </div>
                    <p className="mt-1 text-[11px] leading-[1.55] text-[#B4B4BE]">
                      上传你的客片原图、客户三视图，或者挑选商业主题样片、色标参考图。
                    </p>
                  </div>
                  <div className="rounded-[3px] border border-[#26262A] bg-[#141416] p-3">
                    <div className="text-[11px] font-semibold text-[#C89352]">
                      中栏：看片 / 对比 / 精修
                    </div>
                    <p className="mt-1 text-[11px] leading-[1.55] text-[#B4B4BE]">
                      随时拖拉分屏对比修前修后，对人脸不满意可按 <Kbd>F</Kbd> 本地五官贴回；底部胶片条切换选片。
                    </p>
                  </div>
                  <div className="rounded-[3px] border border-[#26262A] bg-[#141416] p-3">
                    <div className="text-[11px] font-semibold text-[#C89352]">
                      右栏：定规格 / 点生成
                    </div>
                    <p className="mt-1 text-[11px] leading-[1.55] text-[#B4B4BE]">
                      确认当前配对方案、画幅比例和分辨率；点击 <BtnTag>开始生成</BtnTag> 先出当前这张，或点 <BtnTag>全部 N 张</BtnTag> 批量跑全单。
                    </p>
                  </div>
                </div>

                <StepBlock step="选" title="第一次打开先做哪两件事？">
                  <p>
                    1. <strong>确认团队模型</strong>：点右上角齿轮{" "}
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        setSettingsOpen(true);
                      }}
                      className="underline text-[#E8BA7E] hover:text-[#F4CE98]"
                    >
                      偏好设置 ({modLabels.settings})
                    </button>{" "}
                    查看管理员启用的模型，也可调整默认保存目录；在各工序点「选文件夹」导入原图后，所有成片都会默认自动存进该原图文件夹的「特效」子文件夹，免去逐张下载。
                  </p>
                  <p>
                    2. <strong>载入试手素材</strong>：点顶栏右侧 <BtnTag>载入演示客单</BtnTag>，系统会自动填入演示客片与客户三视图身份卡，零门槛试跑全流程。
                  </p>
                </StepBlock>

                <TipBox title="新手最省心的「黄金流转顺序」">
                  <p>
                    ① 用 <BtnTag>1. 主题成片</BtnTag> 或 <BtnTag>2. 锁脸复刻</BtnTag> 出大图 → ② 若觉得整套片色调还不够统一，直接把成片送进{" "}
                    <BtnTag>4. 无损调色</BtnTag> 秒级统色（不改人脸）→ ③ 最后在 <BtnTag>5. 超清切图</BtnTag> 放大到 2K/4K 打包交片。
                  </p>
                </TipBox>
              </>
            )}

            {section === "scene-theme" && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#25252A] pb-3">
                  <div>
                    <h3 className="text-[15px] font-semibold text-[#F0F0F4]">
                      场景 1：给客片一键套用商业主题（主题成片）
                    </h3>
                    <p className="mt-0.5 text-[11.5px] text-[#9A9AA2]">
                      保留客户本人长相、衣服和动作，直接换掉背景、光线与商业大片质感。
                    </p>
                  </div>
                  <DccButton
                    variant="primary"
                    size="sm"
                    onClick={() => jumpToWorkspace("theme")}
                  >
                    <span>去主题成片</span>
                    <ArrowRight className="ml-1 h-3.5 w-3.5" />
                  </DccButton>
                </div>

                <StepBlock step="1" title="导入客片并选中要修的图">
                  <p>
                    • 没图试手：点顶栏 <BtnTag>载入演示客单</BtnTag>。<br />
                    • 传自己的图：点底部胶片条的 <BtnTag>选文件夹</BtnTag> 可直接导入原图并把成片自动存进该文件夹的「特效」子文件夹；也可拖放或点 <BtnTag>添加客片</BtnTag> 导入散图，再点选你要修的客片（支持多选）。
                  </p>
                </StepBlock>

                <StepBlock step="2" title="左栏挑喜欢的商业主题样片">
                  <p>
                    • 点击左栏任意商业主题（或门店自建主题），进入该主题的子方案页挑选一张光影和构图最贴近的样片（<BtnTag>#1</BtnTag>、<BtnTag>#2</BtnTag>…）。<br />
                    • <strong>整单混搭排片</strong>：按住 <Kbd>Shift</Kbd> 连选、按住 <Kbd>{modLabels.primary}</Kbd> 逐张点选，或按 <Kbd>{modLabels.selectAll}</Kbd> 全选客片后，可在右栏分别锁定不同主题方案。
                  </p>
                </StepBlock>

                <StepBlock step="3" title="右栏核对配对，一键生成">
                  <p>
                    • <BtnTag>智能溶图</BtnTag>（最常用）：锁人物与穿搭，完整替换背景和环境光。<br />
                    • <BtnTag>一键同款</BtnTag>：去掉样片原模特，把客片融进商业样片同款布光与氛围。<br />
                    • <BtnTag>AI 追光</BtnTag>：原背景与人物不动，按参考图的光线方向、明暗和光色给客片重新布光。<br />
                    • <BtnTag>AI 影调</BtnTag>：不动场景和构图，只按参考图进行胶片影调重绘。<br />
                    • 右栏实时预览「当前客片 → 所选方案」配对，点右下角 <BtnTag>开始生成</BtnTag> 出当前张，或点 <BtnTag>全部 N 张</BtnTag> 跑整单。
                  </p>
                </StepBlock>

                <TipBox title="成片小贴士">
                  <p>
                    按 <Kbd>\</Kbd> 随时左右分屏对比修前/修后；如果觉得人脸细节还能更像原片，按 <Kbd>F</Kbd> 进入「人脸精修」，在脸上轻刷几下就能把原图高清五官自然贴回。
                  </p>
                </TipBox>
              </>
            )}

            {section === "scene-replicate" && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#25252A] pb-3">
                  <div>
                    <h3 className="text-[15px] font-semibold text-[#F0F0F4]">
                      场景 2：客户换脸 / 三视图高保真复刻（锁脸复刻）
                    </h3>
                    <p className="mt-0.5 text-[11.5px] text-[#9A9AA2]">
                      客户看中了某套爆款样片或外部参考图，用正脸+全身+侧脸把客户精准“放进去”。
                    </p>
                  </div>
                  <DccButton
                    variant="primary"
                    size="sm"
                    onClick={() => jumpToWorkspace("replicate")}
                  >
                    <span>去锁脸复刻</span>
                    <ArrowRight className="ml-1 h-3.5 w-3.5" />
                  </DccButton>
                </div>

                <StepBlock step="1" title="左栏上方：填入「客户三视图身份卡」">
                  <p>
                    • 最少放 1 张高清正脸；同时放齐<strong>正脸 + 全身 + 侧脸</strong>三张时，侧面/全身角度的五官与身材还原最稳。<br />
                    • 也可以点三视图右上角的演示填充按钮直接体验。
                  </p>
                </StepBlock>

                <StepBlock step="2" title="左栏下方：放入「目标样片队列」">
                  <p>
                    • 把从外部找的参考样片拖进 <BtnTag>目标样片队列</BtnTag>（一次最多 30 张），也可以点内置按钮从商业样片库挑选单张测试。
                  </p>
                </StepBlock>

                <StepBlock step="3" title="右栏确认身份锚点并生成">
                  <p>
                    • 右栏 <BtnTag>身份锚点状态</BtnTag> 会显示已锚定的槽位数量，可在 <BtnTag>细节保留补充</BtnTag> 里注明「保留雀斑/酒窝/眼镜」等特征。<br />
                    • 选好画幅比例与分辨率后点击 <BtnTag>开始复刻</BtnTag>，出图后同样支持按 <Kbd>\</Kbd> 对比和按 <Kbd>F</Kbd> 五官精修。
                  </p>
                </StepBlock>
              </>
            )}

            {section === "scene-creative" && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#25252A] pb-3">
                  <div>
                    <h3 className="text-[15px] font-semibold text-[#F0F0F4]">
                      场景 3：自由调整机位、打光与反推配方（自由创作）
                    </h3>
                    <p className="mt-0.5 text-[11.5px] text-[#9A9AA2]">
                      想精确指定俯拍/仰拍机位、双灯位布光、多图融合，或把好配方存成门店以后量产用的主题。
                    </p>
                  </div>
                  <DccButton
                    variant="primary"
                    size="sm"
                    onClick={() => jumpToWorkspace("creative")}
                  >
                    <span>去自由创作</span>
                    <ArrowRight className="ml-1 h-3.5 w-3.5" />
                  </DccButton>
                </div>

                <StepBlock step="1" title="选「文字改图」「多图生图」或「文生图」">
                  <p>
                    • <BtnTag>文字改图</BtnTag>（无需参考图）：左栏上传底图后，右侧直接输入文字修改指令（如「加星光特效」「雪景特效」），或点选左侧常用特效卡片即可一键出片，默认保留原图人物五官与主体。<br />
                    • <BtnTag>多图生图</BtnTag>：放入原图并挂载参考样片，点击参考图上的反推按钮即可提取光影与色调描述词。<br />
                    • <BtnTag>文生图</BtnTag>：不传原图，点选 <BtnTag>文生图商业灵感模板</BtnTag> 抽卡研发新样片。
                  </p>
                </StepBlock>

                <StepBlock step="2" title="用「光学机位」和「AI 助手」控场">
                  <p>
                    • 点击画布右上方 <BtnTag>光学机位</BtnTag>，可直接拖动 3D 相机球（俯视/平视/仰拍/焦段）与 2D 双灯位方向、色温。<br />
                    • 点击 <BtnTag>AI 助手 ⌘J</BtnTag> 可以像和修图师聊天一样提要求（如“裙摆再飘逸一点、背景虚化加深”），它会自动帮你改写提示词。
                  </p>
                </StepBlock>

                <StepBlock step="3" title="满意后「存为门店主题」反哺量产">
                  <p>
                    • 试出满意效果后，点击右栏 <BtnTag>结构化提示词导演台</BtnTag> 旁的存为主题按钮，就能把它保存到 <BtnTag>1. 主题成片</BtnTag> 的门店库，以后全店客片直接一键套用。
                  </p>
                </StepBlock>
              </>
            )}

            {section === "scene-color" && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#25252A] pb-3">
                  <div>
                    <h3 className="text-[15px] font-semibold text-[#F0F0F4]">
                      场景 4：不改变五官的纯本地像素级统色（无损调色）
                    </h3>
                    <p className="mt-0.5 text-[11.5px] text-[#9A9AA2]">
                      100% 本地 CIE Lab 数学计算，12ms 实时出预览、0 消耗 API 额度、绝对不动人物脸型与像素细节。
                    </p>
                  </div>
                  <DccButton
                    variant="primary"
                    size="sm"
                    onClick={() => jumpToWorkspace("color")}
                  >
                    <span>去无损调色</span>
                    <ArrowRight className="ml-1 h-3.5 w-3.5" />
                  </DccButton>
                </div>

                <StepBlock step="1" title="左栏放入 1 张「色标参考图」">
                  <p>
                    • 拖入一张你最喜欢的成片或商业样片到左栏顶部 <BtnTag>色标参考图</BtnTag>（也可以直接点内置暖阳电影感样片试用）。
                  </p>
                </StepBlock>

                <StepBlock step="2" title="放入 1~50 张「待统色队列」">
                  <p>
                    • 把需要统一色调的照片拖入 <BtnTag>待统色队列</BtnTag>（也可从其他工作台成片栏直接接力送入）。
                  </p>
                </StepBlock>

                <StepBlock step="3" title="右栏微调保护并全分辨率导出">
                  <p>
                    • 拖动右栏的 <BtnTag>色彩迁移算法</BtnTag> 滑块实时看中间画布的左右分屏对比。<br />
                    • 打开 <BtnTag>主体与礼服保护</BtnTag>，即使套用很浓郁的暖金/胶片色调，人物肤色、深棕发丝和白纱依然保持干净不偏色。<br />
                    • 确认后点全分辨率写回或一键打包下载 ZIP。
                  </p>
                </StepBlock>
              </>
            )}

            {section === "scene-upscale" && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#25252A] pb-3">
                  <div>
                    <h3 className="text-[15px] font-semibold text-[#F0F0F4]">
                      场景 5：2K/4K 高清放大与多宫格切图（超清切图）
                    </h3>
                    <p className="mt-0.5 text-[11.5px] text-[#9A9AA2]">
                      交片前最后一步：把小图重建成 2K/4K 高清大图，或把九宫格拼图一键去白边切分成单张。
                    </p>
                  </div>
                  <DccButton
                    variant="primary"
                    size="sm"
                    onClick={() => jumpToWorkspace("upscale-crop")}
                  >
                    <span>去超清切图</span>
                    <ArrowRight className="ml-1 h-3.5 w-3.5" />
                  </DccButton>
                </div>

                <StepBlock step="A" title="用法 A：2× / 4K 超清放大">
                  <p>
                    • 在左栏 <BtnTag>待超清队列</BtnTag> 拖入图片，或点「从成片中选择」把刚生成的成片拉进来。<br />
                    • 右栏选择 <BtnTag>超清倍率与重建档位</BtnTag>（2× / 4K）和导出格式（PNG / JPG / WebP），点生成即可。
                  </p>
                </StepBlock>

                <StepBlock step="B" title="用法 B：四宫格 / 九宫格自动切图">
                  <p>
                    • 切换到切图模式后，右栏在 <BtnTag>网格布局检测</BtnTag> 选择 2×2 ~ 5×5 网格，系统自动标出分割线。<br />
                    • 调整 <BtnTag>边缘裁切与去白边</BtnTag> 去掉拼图缝隙，一键切分并批量下载全部单张。
                  </p>
                </StepBlock>
              </>
            )}

            {section === "shortcuts" && (
              <>
                <div className="border-b border-[#25252A] pb-3">
                  <h3 className="text-[15px] font-semibold text-[#F0F0F4]">
                    高频快捷键与常见卡点排查
                  </h3>
                  <p className="mt-0.5 text-[11.5px] text-[#9A9AA2]">
                    记住下面 5 个按键，修图效率直接翻倍。
                  </p>
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  {[
                    ["Alt + 1 ~ 6", "快速切换顶部 6 个工作台"],
                    ["Shift + 点击", "客片原图 / 成片墙区间连续多选"],
                    [`${modLabels.primaryClick}`, "客片原图 / 成片墙逐项多选切换"],
                    [modLabels.selectAll, "全选当前客片或成片（输入框内不误触）"],
                    ["\\", "开/关「修前原图 vs 成片」分屏对比"],
                    ["F", "人脸精修（原图五官本地贴回）"],
                    ["I / C / V", "局部涂抹重绘 / 裁切 / 回到查看"],
                    ["G / E", "在画布多图网格与单张放大间切换"],
                    [`${modLabels.settings}`, "打开偏好设置（团队模型、默认保存文件夹与导出格式）"],
                    ["?", "随时打开 / 关闭本使用说明书"],
                    ["Esc", "清空多选、关闭当前弹窗或退出画笔工具"],
                  ].map(([keys, desc]) => (
                    <div
                      key={keys}
                      className="flex items-center justify-between rounded-[2px] border border-[#26262A] bg-[#141416] px-3 py-2"
                    >
                      <span className="text-[11px] text-[#C8C8D0]">{desc}</span>
                      <Kbd>{keys}</Kbd>
                    </div>
                  ))}
                </div>

                <div className="space-y-2.5 pt-1">
                  <div className="rounded-[3px] border border-[#26262A] bg-[#141416] p-3">
                    <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#F0F0F4]">
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#58C48B]" />
                      <span>Q1：工作台没有可用的生图模型？</span>
                    </div>
                    <p className="mt-1 text-[11px] leading-[1.6] text-[#A8A8B2]">
                      请管理员在「管理后台 → 模型接入」启用生图模型，再打开「偏好设置 → 团队模型」刷新模型列表。
                    </p>
                  </div>

                  <div className="rounded-[3px] border border-[#26262A] bg-[#141416] p-3">
                    <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#F0F0F4]">
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#58C48B]" />
                      <span>Q2：AI 生成后感觉人物五官有轻微变化怎么办？</span>
                    </div>
                    <p className="mt-1 text-[11px] leading-[1.6] text-[#A8A8B2]">
                      直接在中间画布按 <Kbd>F</Kbd> 打开「人脸精修」，在五官区域轻涂即可把原图真实五官无痕贴回；如果只想要色调和氛围统一、完全不碰脸，改用 <BtnTag>4. 无损调色</BtnTag>。
                    </p>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
