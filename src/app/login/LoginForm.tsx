"use client";

import { useState, type FormEvent } from "react";
import { DccButton } from "@/components/ui/dcc-primitives";
import { announceSessionChange, postJson } from "@/lib/authenticated-fetch";

export default function LoginForm() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setError("");
    setBusy(true);
    try {
      await postJson("/api/session", "POST", {
        username: fields.get("username"),
        password: fields.get("password"),
      });
      announceSessionChange();
      window.location.replace("/");
    } catch (error) {
      setError(error instanceof Error ? error.message : "登录失败，请重试");
      setBusy(false);
    }
  }

  return (
    <form method="post" onSubmit={submit} className="space-y-4">
      <label className="block text-[var(--kada-text-secondary)]">
        账号
        <input className="kada-account-input mt-1.5 w-full" name="username" autoComplete="username" required maxLength={40} />
      </label>
      <label className="block text-[var(--kada-text-secondary)]">
        密码
        <input className="kada-account-input mt-1.5 w-full" name="password" type="password" autoComplete="current-password" required maxLength={256} />
      </label>
      {error && <p role="alert" className="text-[#F0A0A4]">{error}</p>}
      <DccButton type="submit" variant="accent" size="md" loading={busy} className="w-full">
        {busy ? "正在登录…" : "登录"}
      </DccButton>
    </form>
  );
}
