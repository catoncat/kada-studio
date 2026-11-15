"use client";

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Settings,
  Sparkles,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useKadaStore } from "@/store/kada-store";
import {
  DEFAULT_KADA_SETTINGS,
  FALLBACK_UPSTREAM_ENDPOINT,
  GATEWAY_PRESET_OPTIONS,
} from "@/types/kada";
import { extractAccessCodeFromInput } from "@/lib/access-code-input";
import {
  DccButton,
  SegmentedControl,
} from "@/components/ui/dcc-primitives";

export interface AccessUnlockModalProps {
  open: boolean;
  onClose: () => void;
}

type UnlockTab = "passcode" | "byok";

export function AccessUnlockModal({ open, onClose }: AccessUnlockModalProps) {
  if (!open) return null;
  return <AccessUnlockModalContent onClose={onClose} />;
}

function AccessUnlockModalContent({ onClose }: { onClose: () => void }) {
  const {
    settings,
    updateSettings,
    gatewayStatus,
    pingGateway,
    rawPool,
    loadSampleStudioOrder,
    isLoadingSampleOrder,
    setGuideOpen,
    setSettingsOpen,
  } = useKadaStore();

  const [tab, setTab] = useState<UnlockTab>(() =>
    settings.apiMode === "direct" ? "byok" : "passcode"
  );
  const [codeDraft, setCodeDraft] = useState(settings.accessCode);
  const [showCode, setShowCode] = useState(false);

  const [endpointDraft, setEndpointDraft] = useState(settings.endpoint);
  const [apiKeyDraft, setApiKeyDraft] = useState(settings.apiKey);
  const [apiModeDraft, setApiModeDraft] = useState<"proxy" | "direct">(
    settings.apiMode
  );
  const [showApiKey, setShowApiKey] = useState(false);

  const [verifying, setVerifying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [allowBypassSave, setAllowBypassSave] = useState(false);

  const dialogRef = useRef<HTMLDivElement>(null);
  const passcodeInputRef = useRef<HTMLInputElement>(null);
  const apiKeyInputRef = useRef<HTMLInputElement>(null);

  const hadRejectedSavedCode = Boolean(
    settings.accessCode.trim() &&
      gatewayStatus.accessCodeRequired &&
      gatewayStatus.accessCodeVerified === false
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (tab === "passcode") {
        passcodeInputRef.current?.focus();
        passcodeInputRef.current?.select();
      } else {
        apiKeyInputRef.current?.focus();
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [tab]);

  useEffect(() => {
    const previousActive = document.activeElement as HTMLElement | null;

    const handleKeyDown = (e: KeyboardEvent) => {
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
          if (
            !active ||
            active === first ||
            !dialogRef.current.contains(active)
          ) {
            e.preventDefault();
            last.focus();
          }
        } else if (
          !active ||
          active === last ||
          !dialogRef.current.contains(active)
        ) {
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

  const handleSwitchTab = (nextTab: UnlockTab) => {
    setTab(nextTab);
    setErrorMsg(null);
    setAllowBypassSave(false);
  };

  const handleVerifyPasscode = async () => {
    const cleanCode = extractAccessCodeFromInput(codeDraft);
    if (!cleanCode) {
      setErrorMsg("请输入团队访问口令，或直接粘贴带 #unlock=... 的完整解锁链接");
      passcodeInputRef.current?.focus();
      return;
    }

    setVerifying(true);
    setErrorMsg(null);
    try {
      const nextCandidate = {
        ...settings,
        apiMode: "proxy" as const,
        accessCode: cleanCode,
      };
      const res = await pingGateway(nextCandidate);

      if (res.accessCodeRequired && !res.accessCodeVerified) {
        setErrorMsg(
          "口令验证未通过，请向分享人/管理员核对最新口令，或切换至「自有 API Key」免口令使用"
        );
        return;
      }

      updateSettings({
        apiMode: "proxy",
        accessCode: cleanCode,
      });

      if (res.ok) {
        toast.success("验证通过，已解锁内置 AI 创作额度");
      } else {
        toast.warning(
          `口令已验证并保存（上游网关提示：${res.message || "暂未就绪"}）`
        );
      }
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "验证请求失败，请检查网络连接后重试"
      );
    } finally {
      setVerifying(false);
    }
  };

  const handleVerifyByok = async () => {
    const cleanKey = apiKeyDraft.trim();
    const cleanEndpoint =
      endpointDraft.trim() ||
      DEFAULT_KADA_SETTINGS.endpoint ||
      FALLBACK_UPSTREAM_ENDPOINT;

    if (!cleanKey) {
      setErrorMsg("请填写你自己的 API Key（如 sk-...）");
      apiKeyInputRef.current?.focus();
      return;
    }

    setVerifying(true);
    setErrorMsg(null);
    setAllowBypassSave(false);

    try {
      const candidate = {
        ...settings,
        endpoint: cleanEndpoint,
        apiKey: cleanKey,
        apiMode: apiModeDraft,
      };
      const res = await pingGateway(candidate);

      if (res.ok) {
        updateSettings({
          endpoint: cleanEndpoint,
          apiKey: cleanKey,
          apiMode: apiModeDraft,
        });
        toast.success(
          `API Key 连通正常 (${res.latencyMs ?? 1}ms)，已启用免口令创作`
        );
        onClose();
        return;
      }

      setErrorMsg(
        res.message || "网关连通测速未通过，请检查接口 Base URL 与 API Key"
      );
      setAllowBypassSave(true);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "连通测速异常，请检查地址与网络"
      );
      setAllowBypassSave(true);
    } finally {
      setVerifying(false);
    }
  };

  const handleForceSaveByok = () => {
    const cleanKey = apiKeyDraft.trim();
    if (!cleanKey) return;
    const cleanEndpoint =
      endpointDraft.trim() ||
      DEFAULT_KADA_SETTINGS.endpoint ||
      FALLBACK_UPSTREAM_ENDPOINT;
    updateSettings({
      endpoint: cleanEndpoint,
      apiKey: cleanKey,
      apiMode: apiModeDraft,
    });
    toast.success("已保存自有 API Key 配置");
    onClose();
  };

  const handleLoadSampleAndExplore = async () => {
    try {
      const res = await loadSampleStudioOrder();
      toast.success(
        `已载入演示客单 (${res.rawPool.length} 张原图 + 三视图身份卡)`
      );
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "载入演示客单失败");
    }
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      data-kada-overlay="true"
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/70 p-3 sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="kada-unlock-modal-title"
        tabIndex={-1}
        data-kada-overlay="true"
        className="relative flex w-[496px] max-w-[calc(100vw-24px)] max-h-[calc(100vh-32px)] flex-col overflow-hidden rounded-[4px] border border-[#2C2C32] bg-[#18181A] text-[#E4E4E8] shadow-[0_24px_64px_rgba(0,0,0,0.85)] focus:outline-none"
      >
        {/* Subtle Darkroom Amber Top Accent */}
        <div
          aria-hidden="true"
          className="h-[2px] w-full shrink-0 bg-gradient-to-r from-[#C89352]/80 via-[#E8BA7E] to-[#C89352]/30"
        />

        {/* Header */}
        <div className="flex h-[38px] shrink-0 items-center justify-between border-b border-[#0B0B0C] bg-[#1D1D20] px-4">
          <div className="flex items-center gap-2">
            <KeyRound className="h-3.5 w-3.5 shrink-0 text-[#C89352]" />
            <h2
              id="kada-unlock-modal-title"
              className="text-[12.5px] font-semibold text-[#F0F0F4]"
            >
              欢迎来到 KADA Studio · 解锁 AI 创作额度
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭解锁引导"
            className="inline-flex h-[24px] w-[24px] items-center justify-center rounded-[2px] text-[#9A9AA2] hover:bg-[#26262B] hover:text-[#F0F0F4] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#C89352]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3.5">
          {/* Status Explanation */}
          <div className="rounded-[3px] border border-[#3A2E1F] bg-[#211C15] px-3 py-2.5 text-[11.5px] leading-[1.6] text-[#DFCDAE]">
            {hadRejectedSavedCode ? (
              <p>
                当前浏览器中保存的访问口令<strong>未通过校验</strong>（可能已更新或输入有误）。请向分享人/管理员索取最新口令，或填写<strong>自有 API Key</strong> 免口令使用。
              </p>
            ) : (
              <p>
                当前访问未携带解锁凭证（Token）。线上内置 AI 生图额度受保护，请<strong>向分享人/管理员索取访问口令</strong>，或填写<strong>自有 API Key (BYOK)</strong> 免口令使用。
              </p>
            )}
          </div>

          {/* Unlock Path Switcher */}
          <SegmentedControl<UnlockTab>
            size="md"
            fullWidth
            value={tab}
            onChange={handleSwitchTab}
            options={[
              { value: "passcode", label: "1. 输入团队访问口令" },
              { value: "byok", label: "2. 填写自有 API Key (免口令)" },
            ]}
          />

          {/* Tab 1: Team Access Code */}
          {tab === "passcode" && (
            <div className="rounded-[3px] border border-[#26262A] bg-[#141416] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="kada-guide-passcode-input"
                  className="text-[11.5px] font-medium text-[#E4E4E8]"
                >
                  团队访问口令 / 专属解锁链接
                </label>
                <span className="text-[10.5px] text-[#8E8E96]">
                  向分享人或管理员索取
                </span>
              </div>

              <div className="relative flex items-center">
                <input
                  ref={passcodeInputRef}
                  id="kada-guide-passcode-input"
                  type={showCode ? "text" : "password"}
                  value={codeDraft}
                  onChange={(e) => {
                    setCodeDraft(e.target.value);
                    if (errorMsg) setErrorMsg(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleVerifyPasscode();
                    }
                  }}
                  placeholder="输入口令，或直接粘贴带 #unlock=... 的完整解锁链接"
                  className="dcc-mono h-[30px] w-full rounded-[2px] border border-[#2E2E34] bg-[#0F0F11] pl-2.5 pr-8 text-[11.5px] text-[#F0F0F4] placeholder:text-[#5C5C66] hover:border-[#42424A] focus:border-[#C89352] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowCode((v) => !v)}
                  aria-label={showCode ? "隐藏访问口令" : "显示访问口令"}
                  className="absolute right-1.5 inline-flex h-[20px] w-[20px] items-center justify-center rounded-[2px] text-[#7E7E86] hover:text-[#E4E4E8]"
                >
                  {showCode ? (
                    <EyeOff className="h-3.5 w-3.5" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>

              <div className="flex items-start gap-1.5 text-[10.5px] leading-[1.5] text-[#8E8E96]">
                <CheckCircle2 className="mt-[2px] h-3 w-3 shrink-0 text-[#7E7E86]" />
                <span>
                  验证通过后会自动加密校验并保存在当前浏览器本地，下次打开无需重复填写。
                </span>
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="flex items-start gap-1.5 rounded-[2px] border border-[#5A2B2E] bg-[#241416] px-2.5 py-2 text-[11px] leading-[1.5] text-[#E89498]"
                >
                  <AlertCircle className="mt-[2px] h-3.5 w-3.5 shrink-0 text-[#E08084]" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div className="pt-0.5 flex justify-end">
                <DccButton
                  variant="primary"
                  size="md"
                  loading={verifying}
                  onClick={() => void handleVerifyPasscode()}
                  className="w-full sm:w-auto sm:min-w-[148px]"
                >
                  验证并解锁 AI 额度
                </DccButton>
              </div>
            </div>
          )}

          {/* Tab 2: Bring Your Own API Key (BYOK) */}
          {tab === "byok" && (
            <div className="rounded-[3px] border border-[#26262A] bg-[#141416] p-3.5 space-y-2.5">
              <p className="text-[11px] leading-[1.55] text-[#9A9AA2]">
                支持任意兼容 OpenAI 接口规范的生图/多模态网关。你的密钥仅保存在本机浏览器{" "}
                <code className="dcc-mono text-[#C8C8D0]">localStorage</code>{" "}
                中，无需团队口令即可使用。
              </p>

              <div className="space-y-2">
                <div className="space-y-1.5">
                  <div className="grid grid-cols-[84px_1fr] items-center gap-2">
                    <label
                      htmlFor="kada-guide-endpoint-input"
                      className="text-[11px] text-[#A4A4AC]"
                    >
                      接口 Base URL
                    </label>
                    <input
                      id="kada-guide-endpoint-input"
                      type="text"
                      value={endpointDraft}
                      onChange={(e) => {
                        setEndpointDraft(e.target.value);
                        if (errorMsg) setErrorMsg(null);
                      }}
                      placeholder="https://api.siliconflow.cn/v1"
                      className="dcc-mono h-[28px] w-full rounded-[2px] border border-[#2E2E34] bg-[#0F0F11] px-2.5 text-[11px] text-[#F0F0F4] placeholder:text-[#5C5C66] hover:border-[#42424A] focus:border-[#C89352] focus:outline-none"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-1 pl-[92px]">
                    <span className="text-[10px] text-[#6E6E76]">快捷预设:</span>
                    {GATEWAY_PRESET_OPTIONS.map((preset) => {
                      const isActive =
                        endpointDraft.trim().replace(/\/+$/, "") ===
                        preset.endpoint;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          title={`${preset.endpoint} — ${preset.hint}`}
                          onClick={() => {
                            setEndpointDraft(preset.endpoint);
                            if (errorMsg) setErrorMsg(null);
                          }}
                          className={`rounded-[2px] border px-1.5 py-[1px] text-[10px] transition-colors ${
                            isActive
                              ? "border-[#C89352]/70 bg-[#C89352]/15 text-[#F0C87D]"
                              : "border-[#26262A] bg-[#0F0F11] text-[#8E8E96] hover:border-[#3A3A40] hover:text-[#DCDCE2]"
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-[84px_1fr] items-center gap-2">
                  <label
                    htmlFor="kada-guide-apikey-input"
                    className="text-[11px] text-[#A4A4AC]"
                  >
                    API Key
                  </label>
                  <div className="relative flex items-center">
                    <input
                      ref={apiKeyInputRef}
                      id="kada-guide-apikey-input"
                      type={showApiKey ? "text" : "password"}
                      value={apiKeyDraft}
                      onChange={(e) => {
                        setApiKeyDraft(e.target.value);
                        if (errorMsg) setErrorMsg(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void handleVerifyByok();
                        }
                      }}
                      placeholder="sk-..."
                      className="dcc-mono h-[28px] w-full rounded-[2px] border border-[#2E2E34] bg-[#0F0F11] pl-2.5 pr-8 text-[11px] text-[#F0F0F4] placeholder:text-[#5C5C66] hover:border-[#42424A] focus:border-[#C89352] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowApiKey((v) => !v)}
                      aria-label={showApiKey ? "隐藏 API Key" : "显示 API Key"}
                      className="absolute right-1.5 inline-flex h-[20px] w-[20px] items-center justify-center rounded-[2px] text-[#7E7E86] hover:text-[#E4E4E8]"
                    >
                      {showApiKey ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-[84px_1fr] items-center gap-2">
                  <span className="text-[11px] text-[#A4A4AC]">路由模式</span>
                  <SegmentedControl<"proxy" | "direct">
                    size="xs"
                    value={apiModeDraft}
                    onChange={setApiModeDraft}
                    options={[
                      { value: "proxy", label: "同源代理 (防跨域推荐)" },
                      { value: "direct", label: "浏览器直连" },
                    ]}
                  />
                </div>
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="flex items-start gap-1.5 rounded-[2px] border border-[#5A2B2E] bg-[#241416] px-2.5 py-2 text-[11px] leading-[1.5] text-[#E89498]"
                >
                  <AlertCircle className="mt-[2px] h-3.5 w-3.5 shrink-0 text-[#E08084]" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div className="pt-0.5 flex flex-wrap items-center justify-end gap-2">
                {allowBypassSave && Boolean(apiKeyDraft.trim()) && (
                  <DccButton
                    variant="secondary"
                    size="md"
                    onClick={handleForceSaveByok}
                  >
                    跳过测速直接保存
                  </DccButton>
                )}
                <DccButton
                  variant="primary"
                  size="md"
                  loading={verifying}
                  onClick={() => void handleVerifyByok()}
                  className="w-full sm:w-auto sm:min-w-[148px]"
                >
                  测速保存并启用
                </DccButton>
              </div>
            </div>
          )}

          {/* Free / Offline Explore Section */}
          <div className="rounded-[3px] border border-[#25252A] bg-[#141416]/90 p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[#DCDCE2]">
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#C89352]" />
              <span>手头暂时没有口令？可先浏览工作台与离线暗房工具</span>
            </div>
            <p className="text-[11px] leading-[1.55] text-[#94949E]">
              免口令即可查看全部<strong>商业摄影主题样片</strong>，载入演示客单，并使用纯本地零消耗运行的{" "}
              <span className="text-[#D4D4DC]">4. 无损调色</span>（CIE Lab 毫秒级统色）、
              <span className="text-[#D4D4DC]">5. 超清切图</span>（宫格自动分割）与画布对比/裁切工具；稍后随时可点顶栏{" "}
              <span className="text-[#E8BA7E]">「未解锁 · 点击解锁」</span> 填入口令。
            </p>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#0B0B0C] bg-[#151517] px-4 py-2.5">
          <div className="flex items-center gap-1.5">
            <DccButton
              variant="ghost"
              size="sm"
              icon={<BookOpen className="h-3 w-3 text-[#C89352]" />}
              onClick={() => {
                onClose();
                setGuideOpen(true);
              }}
            >
              使用指南 (?)
            </DccButton>
            <DccButton
              variant="ghost"
              size="sm"
              icon={<Settings className="h-3 w-3" />}
              onClick={() => {
                onClose();
                setSettingsOpen(true);
              }}
            >
              高级设置
            </DccButton>
          </div>

          <div className="flex items-center gap-1.5">
            {rawPool.length === 0 && (
              <DccButton
                variant="secondary"
                size="sm"
                loading={isLoadingSampleOrder}
                onClick={() => void handleLoadSampleAndExplore()}
              >
                载入演示客单体验
              </DccButton>
            )}
            <DccButton
              variant={rawPool.length === 0 ? "ghost" : "secondary"}
              size="sm"
              onClick={onClose}
            >
              先浏览工作台
            </DccButton>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
