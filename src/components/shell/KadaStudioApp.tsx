"use client";

import React, { useEffect, useState } from "react";
import { KadaProvider, useKadaStore } from "@/store/kada-store";
import type { WorkspaceId } from "@/types/kada";
import { KadaTopBar } from "@/components/shell/KadaTopBar";
import { KadaStatusBar } from "@/components/shell/KadaStatusBar";
import type { Account } from "@/lib/server/accounts";
import type { PublicReleaseNote, ShipboxClientConfig } from "@/types/shipbox";
import { SettingsModal } from "@/components/shell/SettingsModal";
import { UserGuideModal } from "@/components/shell/UserGuideModal";
import { ShipboxFeedbackProvider } from "@/components/shell/ShipboxFeedbackBridge";
import { ReleaseNotesModal, useUnseenReleaseNotes } from "@/components/shell/ReleaseNotesModal";
import { AppUpdateBanner } from "@/components/shell/AppUpdateBanner";
import { ThemeProductionWorkspace } from "@/components/workspaces/ThemeProductionWorkspace";
import { IdentityReplicateWorkspace } from "@/components/workspaces/IdentityReplicateWorkspace";
import { CreativeLabWorkspace } from "@/components/workspaces/CreativeLabWorkspace";
import { LosslessColorWorkspace } from "@/components/workspaces/LosslessColorWorkspace";
import { UpscaleAndCropWorkspace } from "@/components/workspaces/UpscaleAndCropWorkspace";
import { LayoutStudioWorkspace } from "@/components/workspaces/LayoutStudioWorkspace";
import { ShiguangStudioWorkspace } from "@/components/workspaces/shiguang/ShiguangStudioWorkspace";

const WORKSPACE_SHORTCUT_MAP: Record<string, WorkspaceId> = {
  Digit1: "theme",
  Digit2: "replicate",
  Digit3: "creative",
  Digit4: "color",
  Digit5: "upscale-crop",
  Digit6: "layout-studio",
  Digit7: "shiguang",
  "1": "theme",
  "2": "replicate",
  "3": "creative",
  "4": "color",
  "5": "upscale-crop",
  "6": "layout-studio",
  "7": "shiguang",
};

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  return Boolean(target.isContentEditable || target.closest("[contenteditable='true']"));
}

function KadaStudioViewport({
  account,
  shipboxConfig,
  releaseNotes,
  initialBuildId,
}: {
  account: Account;
  shipboxConfig: ShipboxClientConfig | null;
  releaseNotes: readonly PublicReleaseNote[];
  initialBuildId: string;
}) {
  const {
    activeWorkspace,
    setActiveWorkspace,
    persistOrderSession,
    stageSourceMode,
    canvasToolMode,
    setCanvasViewMode,
    setCanvasToolMode,
    settingsOpen,
    setSettingsOpen,
    guideOpen,
    setGuideOpen,
  } = useKadaStore();

  const [releaseNotesOpen, setReleaseNotesOpen] = useState(false);
  const { hasUnseen: hasUnseenReleaseNotes, markSeen: markReleaseNotesSeen } =
    useUnseenReleaseNotes(releaseNotes);

  const [visitedWorkspaces, setVisitedWorkspaces] = useState<
    Record<WorkspaceId, boolean>
  >({
    theme: true,
    replicate: false,
    creative: false,
    color: false,
    "upscale-crop": false,
    "layout-studio": false,
    shiguang: false,
  });

  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      if (cancelled) return;
      setVisitedWorkspaces((prev) =>
        prev[activeWorkspace] ? prev : { ...prev, [activeWorkspace]: true }
      );
    });
    return () => {
      cancelled = true;
    };
  }, [activeWorkspace]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // ⌘, / Ctrl+, toggles Settings Modal globally
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key === ",") {
        e.preventDefault();
        setSettingsOpen((v) => !v);
        return;
      }

      if (e.key === "Escape") {
        if (releaseNotesOpen) {
          e.preventDefault();
          setReleaseNotesOpen(false);
          return;
        }
        if (guideOpen) {
          e.preventDefault();
          setGuideOpen(false);
          return;
        }
        if (settingsOpen) {
          e.preventDefault();
          setSettingsOpen(false);
          return;
        }
        if (
          document.querySelector(
            '[role="dialog"], [data-kada-overlay="true"], [data-shipbox-root="true"][data-sheet-open]',
          )
        ) {
          return;
        }
        if (!isEditableTarget(e.target) && canvasToolMode !== "view") {
          e.preventDefault();
          setCanvasToolMode("view");
        }
        return;
      }

      if (
        (e.key === "?" || e.key === "F1") &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !settingsOpen &&
        !releaseNotesOpen &&
        !isEditableTarget(e.target) &&
        !document.querySelector('[data-shipbox-root="true"][data-sheet-open]')
      ) {
        e.preventDefault();
        setGuideOpen((v) => !v);
        return;
      }

      if (
        guideOpen ||
        settingsOpen ||
        releaseNotesOpen ||
        isEditableTarget(e.target) ||
        document.querySelector(
          '[role="dialog"], [data-kada-overlay="true"], [data-shipbox-root="true"][data-sheet-open]',
        )
      ) {
        return;
      }

      // Alt+1..5 switches between the 5 production workspaces
      if (e.altKey && !e.metaKey && !e.ctrlKey) {
        const ws =
          WORKSPACE_SHORTCUT_MAP[e.code] || WORKSPACE_SHORTCUT_MAP[e.key];
        if (ws) {
          e.preventDefault();
          setActiveWorkspace(ws);
        }
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey || activeWorkspace === "shiguang") {
        return;
      }

      const lower = e.key.toLowerCase();
      if (lower === "g") {
        e.preventDefault();
        setCanvasViewMode("grid");
      } else if (lower === "e") {
        e.preventDefault();
        setCanvasViewMode("loupe");
      } else if (lower === "v") {
        e.preventDefault();
        if (stageSourceMode !== "preview") {
          setCanvasViewMode("loupe");
        }
        setCanvasToolMode("view");
      } else if (e.key === "\\" || e.code === "Backslash") {
        e.preventDefault();
        if (canvasToolMode === "compare") {
          setCanvasToolMode("view");
        } else {
          if (stageSourceMode !== "preview") {
            setCanvasViewMode("loupe");
          }
          setCanvasToolMode("compare");
        }
      } else if (lower === "f") {
        e.preventDefault();
        setCanvasViewMode("loupe");
        setCanvasToolMode("face-restore");
      } else if (lower === "i") {
        e.preventDefault();
        setCanvasViewMode("loupe");
        setCanvasToolMode("inpaint");
      } else if (lower === "c") {
        e.preventDefault();
        setCanvasViewMode("loupe");
        setCanvasToolMode("crop");
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    guideOpen,
    setGuideOpen,
    settingsOpen,
    setSettingsOpen,
    releaseNotesOpen,
    activeWorkspace,
    stageSourceMode,
    canvasToolMode,
    setActiveWorkspace,
    setCanvasViewMode,
    setCanvasToolMode,
  ]);

  const handleOpenReleaseNotes = () => {
    markReleaseNotesSeen();
    setReleaseNotesOpen(true);
  };

  return (
    <ShipboxFeedbackProvider
      config={shipboxConfig}
      account={account}
      workspace={activeWorkspace}
    >
      <div className="h-screen w-screen overflow-hidden flex flex-col select-none bg-[#131315] text-[#E4E4E8]">
        <KadaTopBar
          account={account}
          hasReleaseNotes={releaseNotes.length > 0}
          hasUnseenReleaseNotes={hasUnseenReleaseNotes}
          onOpenReleaseNotes={handleOpenReleaseNotes}
        />

        <AppUpdateBanner
          initialBuildId={initialBuildId}
          onBeforeReload={persistOrderSession}
          onOpenReleaseNotes={releaseNotes.length > 0 ? handleOpenReleaseNotes : undefined}
        />

      <main className="relative flex flex-1 min-h-0 min-w-0 overflow-hidden">
        {(visitedWorkspaces.theme || activeWorkspace === "theme") && (
          <div
            className={
              activeWorkspace === "theme"
                ? "flex flex-1 min-h-0 min-w-0"
                : "hidden"
            }
          >
            <ThemeProductionWorkspace />
          </div>
        )}

        {(visitedWorkspaces.replicate || activeWorkspace === "replicate") && (
          <div
            className={
              activeWorkspace === "replicate"
                ? "flex flex-1 min-h-0 min-w-0"
                : "hidden"
            }
          >
            <IdentityReplicateWorkspace />
          </div>
        )}

        {(visitedWorkspaces.creative || activeWorkspace === "creative") && (
          <div
            className={
              activeWorkspace === "creative"
                ? "flex flex-1 min-h-0 min-w-0"
                : "hidden"
            }
          >
            <CreativeLabWorkspace />
          </div>
        )}

        {(visitedWorkspaces.color || activeWorkspace === "color") && (
          <div
            className={
              activeWorkspace === "color"
                ? "flex flex-1 min-h-0 min-w-0"
                : "hidden"
            }
          >
            <LosslessColorWorkspace />
          </div>
        )}

        {(visitedWorkspaces["upscale-crop"] ||
          activeWorkspace === "upscale-crop") && (
          <div
            className={
              activeWorkspace === "upscale-crop"
                ? "flex flex-1 min-h-0 min-w-0"
                : "hidden"
            }
          >
            <UpscaleAndCropWorkspace />
          </div>
        )}

        {(visitedWorkspaces["layout-studio"] ||
          activeWorkspace === "layout-studio") && (
          <div
            className={
              activeWorkspace === "layout-studio"
                ? "flex flex-1 min-h-0 min-w-0"
                : "hidden"
            }
          >
            <LayoutStudioWorkspace />
          </div>
        )}

        {(visitedWorkspaces.shiguang || activeWorkspace === "shiguang") && (
          <div
            className={
              activeWorkspace === "shiguang"
                ? "flex flex-1 min-h-0 min-w-0"
                : "hidden"
            }
          >
            <ShiguangStudioWorkspace />
          </div>
        )}
      </main>

      {activeWorkspace !== "shiguang" && <KadaStatusBar />}

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
      />

      <UserGuideModal
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
      />

      <ReleaseNotesModal
        open={releaseNotesOpen}
        onClose={() => setReleaseNotesOpen(false)}
        notes={releaseNotes}
        onNavigateWorkspace={(ws) => setActiveWorkspace(ws)}
      />
      </div>
    </ShipboxFeedbackProvider>
  );
}

export function KadaStudioApp({
  account,
  shipboxConfig,
  releaseNotes,
  initialBuildId,
}: {
  account: Account;
  shipboxConfig: ShipboxClientConfig | null;
  releaseNotes: readonly PublicReleaseNote[];
  initialBuildId: string;
}) {
  return (
    <KadaProvider accountId={account.id}>
      <KadaStudioViewport
        account={account}
        shipboxConfig={shipboxConfig}
        releaseNotes={releaseNotes}
        initialBuildId={initialBuildId}
      />
    </KadaProvider>
  );
}
