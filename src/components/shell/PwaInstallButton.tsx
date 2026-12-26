"use client";

import React, { useState } from "react";
import { MonitorDown } from "lucide-react";
import { usePwaInstallPrompt } from "./PwaRegister";

export function PwaInstallButton({
  className,
  iconClassName = "h-3.5 w-3.5 shrink-0",
}: {
  readonly className: string;
  readonly iconClassName?: string;
}) {
  const { canInstall, triggerInstall } = usePwaInstallPrompt();
  const [busy, setBusy] = useState(false);

  if (!canInstall) return null;

  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void triggerInstall().finally(() => setBusy(false));
      }}
      title="安装到桌面，独立窗口运行"
      className={className}
    >
      <MonitorDown className={iconClassName} />
      <span>安装应用</span>
    </button>
  );
}
