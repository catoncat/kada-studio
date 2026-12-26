"use client";

import { useEffect, useState } from "react";
import { LogOut } from "lucide-react";
import { toast } from "sonner";
import { DccButton, type DccButtonVariant } from "@/components/ui/dcc-primitives";
import { announceSessionChange, postJson, SESSION_CHANGE_KEY } from "@/lib/authenticated-fetch";

export function AccountControls({
  username,
  beforeSignOut,
  variant = "secondary",
}: {
  username: string;
  beforeSignOut?: () => Promise<void>;
  variant?: DccButtonVariant;
}) {
  const [busy, setBusy] = useState(false);
  const [saveFailedOnce, setSaveFailedOnce] = useState(false);

  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key === SESSION_CHANGE_KEY) window.location.reload();
    }
    function onPageShow(event: PageTransitionEvent) {
      if (event.persisted) window.location.reload();
    }
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);

  async function signOut() {
    setBusy(true);
    try {
      if (beforeSignOut) {
        try {
          await beforeSignOut();
        } catch (error) {
          console.warn("[kada] Could not save the local order before sign-out", error);
          if (!saveFailedOnce) {
            setSaveFailedOnce(true);
            toast.error("当前制作单尚未保存成功，已取消退出。请先重试保存，若确认放弃未保存改动可再次点击「仍要退出」");
            setBusy(false);
            return;
          }
        }
      }
      await postJson("/api/session", "DELETE", {});
      announceSessionChange();
      window.location.replace("/login");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "退出失败，请重试");
      setBusy(false);
    }
  }

  const label = saveFailedOnce ? "仍要退出" : username;
  const ariaTitle = saveFailedOnce ? `仍要退出账号 ${username}（放弃未保存改动）` : `退出账号 ${username}`;

  return (
    <DccButton variant={variant} size="xs" loading={busy} onClick={signOut} icon={<LogOut size={12} />} aria-label={ariaTitle} title={ariaTitle}>
      <span className="max-w-24 truncate">{label}</span>
    </DccButton>
  );
}
