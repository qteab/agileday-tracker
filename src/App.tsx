import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState } from "react";

import { AllocationView } from "./components/AllocationView";
import { ClaudeFillModal } from "./components/ClaudeFillModal";
import { ClaudeIcon, Spinner } from "./components/ClaudeIcon";
import { ClickUpBanner } from "./components/ClickUp";
import { Fab } from "./components/Fab";
import { FinalizeView } from "./components/FinalizeView";
import { FlexBadge } from "./components/FlexBadge";
import { FlexSetupAlert } from "./components/FlexSetupAlert";
import { FlexView } from "./components/FlexView";
import { InactivityBanner } from "./components/InactivityBanner";
import { LoginScreen } from "./components/LoginScreen";
import { ProjectCardList } from "./components/ProjectCardList";
import { SettingsView, type SettingsPage } from "./components/SettingsView";
import { SubmissionAlert } from "./components/SubmissionAlert";
import { TabSwitcher } from "./components/TabSwitcher";
import { UpdateChecker } from "./components/UpdateChecker";
import { useTrayTimerListeners } from "./hooks/useTimer";
import { useApp } from "./store/context";

export function App() {
  const { isConnected, isAuthLoading, onLogin } = useApp();

  if (isAuthLoading) {
    return (
      <div className="flex h-screen items-center justify-center bg-bg">
        <span className="text-sm text-text-muted">Loading...</span>
      </div>
    );
  }

  if (!isConnected) {
    return <LoginScreen onLoginSuccess={onLogin} />;
  }

  return <AuthenticatedApp />;
}

/** Title-bar entry to the Claude review: spins while Claude works, dots when results wait. */
function ClaudeButton({ onClick }: { onClick: () => void }) {
  const { claude } = useApp();
  const working = claude.busy === "day" || claude.busy === "week";
  const ready = claude.review.status === "ready" && Object.keys(claude.review.drafts).length > 0;
  const title = working
    ? "Claude is reading your meetings and tasks…"
    : ready
      ? "Claude has additions for you to review"
      : "Add to descriptions with Claude";
  return (
    <button
      onClick={onClick}
      className={`relative flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-bg ${
        working || ready ? "text-primary" : "text-text-muted hover:text-primary"
      }`}
      title={title}
      aria-label={title}
    >
      {working ? <Spinner className="h-4 w-4" /> : <ClaudeIcon />}
      {ready && !working && (
        <span className="motion-safe:animate-pop-in absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-primary ring-2 ring-bg-card" />
      )}
    </button>
  );
}

function AuthenticatedApp() {
  const { state, dispatch } = useApp();
  useTrayTimerListeners();
  const [activeTab, setActiveTab] = useState<"list" | "allocation">("list");
  const [showSettings, setShowSettings] = useState(false);
  const [settingsPage, setSettingsPage] = useState<SettingsPage | null>(null);
  const [showFinalize, setShowFinalize] = useState(false);
  const [showFlex, setShowFlex] = useState(false);
  const [showClaudeFill, setShowClaudeFill] = useState(false);

  function openSettings(page: SettingsPage | null = null) {
    setShowFinalize(false);
    setShowFlex(false);
    setSettingsPage(page);
    setShowSettings(true);
  }

  function closeSettings() {
    setShowSettings(false);
    setSettingsPage(null);
  }

  // Listen for tray menu items
  useEffect(() => {
    const unlistenSettings = listen("tray-open-settings", () => {
      setShowFinalize(false);
      setShowFlex(false);
      setSettingsPage(null);
      setShowSettings(true);
    });
    const unlistenFinalize = listen("tray-open-finalize", () => {
      setShowSettings(false);
      setSettingsPage(null);
      setShowFlex(false);
      setShowFinalize(true);
    });
    return () => {
      unlistenSettings
        .then((fn) => {
          fn();
        })
        .catch(() => {});
      unlistenFinalize
        .then((fn) => {
          fn();
        })
        .catch(() => {});
    };
  }, []);

  const showMainContent = !showSettings && !showFinalize && !showFlex;

  return (
    <div className="relative flex h-screen flex-col bg-bg">
      {/* Draggable title bar */}
      <div
        onMouseDown={(e) => {
          if (e.button === 0 && e.detail === 1) {
            e.preventDefault();
            getCurrentWindow()
              .startDragging()
              .catch(() => {});
          }
        }}
        className="grid cursor-default grid-cols-[1fr_auto_1fr] items-center border-b border-border bg-bg-card px-4 pt-7 pb-0.5"
      >
        {/* Left cell: flex badge, left-aligned on the same row as the right-side
            buttons. The equal 1fr side columns keep the title centered no matter
            what either side contains. */}
        <div className="flex min-w-0 items-center justify-start">
          <FlexBadge
            onClick={() => {
              setShowFinalize(false);
              closeSettings();
              setShowFlex(true);
            }}
          />
        </div>
        <button
          onClick={() => {
            closeSettings();
            setShowFinalize(false);
            setShowFlex(false);
          }}
          className="h-8 text-xs font-semibold tracking-wide text-primary uppercase transition-opacity hover:opacity-70"
          title="Home"
        >
          QTE Time Tracker
        </button>
        <div className="flex items-center justify-end gap-1">
          <ClaudeButton
            onClick={() => {
              setShowClaudeFill(true);
            }}
          />
          <button
            onClick={() => {
              closeSettings();
              setShowFlex(false);
              setShowFinalize(true);
            }}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-text-muted transition-colors hover:bg-bg hover:text-text"
            title="Finalize Timesheet"
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4"
              />
            </svg>
          </button>
          <button
            onClick={() => {
              openSettings();
            }}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-text-muted transition-colors hover:bg-bg hover:text-text"
            title="Settings"
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
              />
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
              />
            </svg>
          </button>
        </div>
      </div>

      {showClaudeFill && (
        <ClaudeFillModal
          onClose={() => {
            setShowClaudeFill(false);
          }}
          onOpenSettings={() => {
            setShowClaudeFill(false);
            openSettings("integrations");
          }}
        />
      )}

      {/* Update banner */}
      <UpdateChecker />

      {/* Submission deadline alert */}
      <SubmissionAlert
        entries={state.entries}
        onOpenFinalize={() => {
          closeSettings();
          setShowFinalize(true);
        }}
      />

      {/* Flex setup prompt */}
      <FlexSetupAlert
        onOpenSettings={() => {
          openSettings("flex");
        }}
      />

      {/* Error banner */}
      {state.error && (
        <div className="flex items-center justify-between bg-danger/10 px-4 py-2 text-xs text-danger">
          <span>{state.error}</span>
          <button
            onClick={() => {
              dispatch({ type: "SET_ERROR", payload: null });
            }}
            className="hover:text-danger/70"
          >
            <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M6 18L18 6M6 6l12 12"
              />
            </svg>
          </button>
        </div>
      )}

      {showSettings ? (
        <SettingsView
          key={settingsPage ?? "root"}
          onBack={closeSettings}
          initialPage={settingsPage}
        />
      ) : showFlex ? (
        <FlexView
          onBack={() => {
            setShowFlex(false);
          }}
          onOpenSettings={(page) => {
            openSettings(page);
          }}
        />
      ) : showFinalize ? (
        <FinalizeView
          onBack={() => {
            setShowFinalize(false);
          }}
        />
      ) : (
        <>
          {/* Tab switcher */}
          <TabSwitcher active={activeTab} onChange={setActiveTab} />

          {/* Tab content */}
          {activeTab === "list" ? (
            <>
              <InactivityBanner />
              <ClickUpBanner />
              <ProjectCardList />
            </>
          ) : (
            <AllocationView />
          )}
        </>
      )}

      {/* FAB — only visible on the list tab */}
      {showMainContent && activeTab === "list" && <Fab />}
    </div>
  );
}
