"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { DccButton } from "@/components/ui/dcc-primitives";
import { useRouter } from "next/navigation";
import type { ManagedAccount } from "@/lib/server/accounts";
import type { ManagedModel } from "@/lib/server/models";
import type { AppEdition } from "@/lib/edition";
import { BILLING_OWNER_LABELS, DELIVERY_MODE_LABELS, type BillingOwner, type DeliveryMode } from "@/types/billing";
import { postJson } from "@/lib/authenticated-fetch";

const input = "kada-account-input mt-1 block w-full";

function Editor({
  resource,
  id,
  deleteLabel,
  children,
}: {
  resource: "users" | "models";
  id?: string;
  deleteLabel?: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean }>();
  const url = `/api/admin/${resource}`;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const data = { ...Object.fromEntries(fields), enabled: fields.get("enabled") === "on", id };
    setBusy(true);
    setFeedback(undefined);
    try {
      await postJson(url, id ? "PATCH" : "POST", data);
      if (!id) form.reset();
      else form.querySelectorAll<HTMLInputElement>('input[type="password"]').forEach((field) => { field.value = ""; });
      setFeedback({ text: id ? "已保存" : "已添加", error: false });
      router.refresh();
    } catch (error) {
      setFeedback({ text: error instanceof Error ? error.message : "保存失败", error: true });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!id || !window.confirm(`确认${deleteLabel}？`)) return;
    setBusy(true);
    setFeedback(undefined);
    try {
      await postJson(url, "DELETE", { id });
      router.refresh();
    } catch (error) {
      setFeedback({ text: error instanceof Error ? error.message : "删除失败", error: true });
      setBusy(false);
    }
  }

  return (
    <form method="post" onSubmit={submit} className="space-y-4">
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2 disabled:opacity-65">
        {children}
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <DccButton type="submit" variant="accent" size="md" loading={busy}>{id ? "保存" : "添加"}</DccButton>
        {id && <DccButton variant="danger" size="md" disabled={busy} onClick={remove}>{deleteLabel}</DccButton>}
        {feedback && <p role={feedback.error ? "alert" : "status"} className={`text-sm ${feedback.error ? "text-rose-300" : "text-emerald-300"}`}>{feedback.text}</p>}
      </div>
    </form>
  );
}

export function UserEditor({ user }: { user?: ManagedAccount }) {
  return (
    <Editor resource="users" id={user?.id} deleteLabel="删除账号">
      <label className="text-sm text-[var(--kada-text-secondary)]">账号
        <input name="username" required minLength={2} maxLength={40} defaultValue={user?.username} className={input} autoComplete="off" />
      </label>
      <label className="text-sm text-[var(--kada-text-secondary)]">{user ? "重置密码" : "密码"}
        <input name="password" type="password" required={!user} minLength={8} maxLength={256} placeholder={user ? "留空保留现有密码" : "至少 8 个字符"} className={input} autoComplete="new-password" />
      </label>
      {user && (
        <label className="inline-flex items-center gap-2 text-sm text-[var(--kada-text-secondary)]">
          <input name="enabled" type="checkbox" defaultChecked={user.enabled === 1} className="accent-[var(--kada-amber)]" />
          允许登录
        </label>
      )}
    </Editor>
  );
}

export function AdminPasswordForm() {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean }>();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const currentPassword = String(fields.get("currentPassword") ?? "");
    const newPassword = String(fields.get("newPassword") ?? "");
    const confirmPassword = String(fields.get("confirmPassword") ?? "");
    if (newPassword !== confirmPassword) {
      setFeedback({ text: "两次输入的新密码不一致", error: true });
      return;
    }
    setBusy(true);
    setFeedback(undefined);
    try {
      await postJson("/api/session/password", "PATCH", { currentPassword, newPassword });
      form.reset();
      setFeedback({ text: "密码已更新，其他设备需重新登录", error: false });
    } catch (error) {
      setFeedback({ text: error instanceof Error ? error.message : "密码修改失败", error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form method="post" onSubmit={submit} className="space-y-4">
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2 disabled:opacity-65">
        <label className="text-sm text-[var(--kada-text-secondary)] sm:col-span-2">当前密码
          <input name="currentPassword" type="password" required maxLength={256} className={input} autoComplete="current-password" />
        </label>
        <label className="text-sm text-[var(--kada-text-secondary)]">新密码
          <input name="newPassword" type="password" required minLength={8} maxLength={256} placeholder="至少 8 个字符" className={input} autoComplete="new-password" />
        </label>
        <label className="text-sm text-[var(--kada-text-secondary)]">确认新密码
          <input name="confirmPassword" type="password" required minLength={8} maxLength={256} placeholder="再次输入新密码" className={input} autoComplete="new-password" />
        </label>
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <DccButton type="submit" variant="accent" size="md" loading={busy}>更新密码</DccButton>
        {feedback && <p role={feedback.error ? "alert" : "status"} className={`text-sm ${feedback.error ? "text-rose-300" : "text-emerald-300"}`}>{feedback.text}</p>}
      </div>
    </form>
  );
}

export function ModelEditor({ model, edition = "kada" }: { model?: ManagedModel; edition?: AppEdition }) {
  const shiguang = edition === "shiguang";
  const defaultPriceYuan = model?.pricePerImageMicroCny != null ? String(model.pricePerImageMicroCny / 1_000_000) : "";
  const [billingOwner, setBillingOwner] = useState<BillingOwner>(model?.billingOwner ?? "provider");
  const [deliveryMode, setDeliveryMode] = useState<DeliveryMode>(model?.deliveryMode ?? (shiguang ? "proxy" : "direct"));
  const effectiveDeliveryMode: DeliveryMode = shiguang && billingOwner === "provider" ? "proxy" : deliveryMode;

  return (
    <Editor resource="models" id={model?.id} deleteLabel="删除模型">
      <label className="text-sm text-[var(--kada-text-secondary)]">显示名称
        <input name="name" required maxLength={100} defaultValue={model?.name} className={input} />
      </label>
      <label className="text-sm text-[var(--kada-text-secondary)]">模型用途
        <select name="kind" defaultValue={model?.kind || "image"} className={input}>
          <option value="image">生图</option>
          {(edition !== "shiguang" || model?.kind === "agent") && <option value="agent">视觉助手</option>}
        </select>
      </label>
      <label className="text-sm text-[var(--kada-text-secondary)]">上游 Base URL
        <input name="baseUrl" type="url" required maxLength={512} placeholder="https://gateway.example.com/v1" defaultValue={model?.baseUrl} className={input} />
      </label>
      <label className="text-sm text-[var(--kada-text-secondary)]">模型 ID
        <input name="modelId" required maxLength={200} defaultValue={model?.modelId} placeholder="上游提供的模型 ID" className={input} />
      </label>
      <label className="text-sm text-[var(--kada-text-secondary)]">计费归属
        <select
          name="billingOwner"
          value={billingOwner}
          onChange={(event) => {
            const next = event.target.value as BillingOwner;
            setBillingOwner(next);
            if (shiguang) setDeliveryMode(next === "provider" ? "proxy" : "direct");
          }}
          className={input}
        >
          <option value="provider">{BILLING_OWNER_LABELS.provider}</option>
          <option value="customer">{BILLING_OWNER_LABELS.customer}</option>
        </select>
      </label>
      <label className="text-sm text-[var(--kada-text-secondary)]">单张价格（元 / 张）
        <input
          name="pricePerImageYuan"
          type="number"
          min="0"
          max="100000"
          step="0.0001"
          defaultValue={defaultPriceYuan}
          placeholder="留空表示未设单价"
          className={input}
        />
      </label>
      {shiguang && (
        <div className="sm:col-span-2">
          <input type="hidden" name="deliveryMode" value={effectiveDeliveryMode} />
          {billingOwner === "provider" ? (
            <p className="text-xs text-[var(--kada-text-secondary)]">
              调用方式：<span className="text-[var(--kada-text)]">{DELIVERY_MODE_LABELS.proxy}</span>（我方接口强制服务端转发，保护密钥并确保精确对账）
            </p>
          ) : (
            <div className="space-y-1.5">
              <label className="block text-sm text-[var(--kada-text-secondary)]">调用方式
                <select
                  value={deliveryMode}
                  onChange={(event) => setDeliveryMode(event.target.value as DeliveryMode)}
                  className={input}
                >
                  <option value="direct">{DELIVERY_MODE_LABELS.direct}（节省服务器带宽）</option>
                  <option value="proxy">{DELIVERY_MODE_LABELS.proxy}（保留统一记账）</option>
                </select>
              </label>
              {deliveryMode === "direct" && (
                <p className="text-xs text-[var(--kada-text-secondary)]">
                  直连模式下密钥仅登录后在浏览器内存按次下发，不落盘；如使用共享渠道，建议先在上游为客户签发限额子 Key。
                </p>
              )}
            </div>
          )}
        </div>
      )}
      <label className="text-sm text-[var(--kada-text-secondary)] sm:col-span-2">API Key
        <input name="apiKey" type="password" autoComplete="new-password" required={!model} maxLength={2048} placeholder={model ? "已配置，留空保留原 Key" : "上游 API Key"} className={input} />
      </label>
      <label className="inline-flex items-center gap-2 text-sm text-[var(--kada-text-secondary)] sm:col-span-2">
        <input name="enabled" type="checkbox" defaultChecked={!model || model.enabled === 1} className="accent-[var(--kada-amber)]" />
        启用
      </label>
      {edition !== "shiguang" && (
        <p className="text-xs text-[var(--kada-text-secondary)] sm:col-span-2">生图模型可同时启用多个。启用新的视觉助手模型会自动停用原助手模型。</p>
      )}
    </Editor>
  );
}
