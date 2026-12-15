import { useEffect, useState } from "react";

import { useApp } from "../store/context";
import { INTERVAL_OPTIONS, isReadOnlyTool, type AssistModel } from "../utils/claude-assist";
import { ClaudeIcon, Spinner } from "./ClaudeIcon";

const MODELS: { id: AssistModel; label: string }[] = [
  { id: "haiku", label: "Haiku — cheapest" },
  { id: "sonnet", label: "Sonnet — recommended" },
  { id: "opus", label: "Opus — most thorough" },
];

const INSTRUCTIONS_PLACEHOLDER = `E.g.
Write descriptions in Swedish.
DHL = Linear team "PIL" and ClickUp space "DHL".
Mention ticket IDs (e.g. PIL-123) when there is one.`;

function timeAgo(at: number): string {
  const mins = Math.round((Date.now() - at) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/** Settings → Claude: the Claude assistant that writes descriptions in the background. */
export function ClaudeAssistSettings() {
  const { claude } = useApp();
  const { settings, install, lastRun } = claude;
  const [instructions, setInstructions] = useState(settings.customInstructions);
  const [saved, setSaved] = useState(false);
  // Take over saved instructions when they change elsewhere (e.g. loaded at startup)
  const [syncedFrom, setSyncedFrom] = useState(settings.customInstructions);
  if (syncedFrom !== settings.customInstructions) {
    setSyncedFrom(settings.customInstructions);
    setInstructions(settings.customInstructions);
  }

  useEffect(() => {
    if (install.state === "unknown") void claude.checkInstall();
  }, [install.state, claude]);

  async function saveInstructions() {
    if (instructions === settings.customInstructions) return;
    await claude.updateSettings({ customInstructions: instructions });
    setSaved(true);
    setTimeout(() => {
      setSaved(false);
    }, 1500);
  }

  const kindLabel = { timer: "Timer", day: "Today", week: "This week" } as const;

  return (
    <div className="space-y-3 rounded-xl border border-border bg-bg-card p-4">
      <div className="flex items-center gap-2">
        <ClaudeIcon className="h-4 w-4 text-primary" />
        <span className="flex-1 text-sm font-medium text-text">Claude assistant</span>
      </div>
      <p className="text-xs text-text-muted">
        Adds to your descriptions from each customer&apos;s meetings and Linear/ClickUp tasks, using
        Claude Code and your connectors. It only reads from them and only adds lines — you edit and
        approve every line before it&apos;s saved.
      </p>

      {/* Install status */}
      <div className="flex items-center gap-2 text-xs">
        {install.state === "checking" || install.state === "unknown" ? (
          <>
            <Spinner className="h-3 w-3 text-text-muted" />
            <span className="text-text-muted">Looking for Claude Code…</span>
          </>
        ) : install.state === "found" ? (
          <span className="flex-1 truncate text-accent-green" title={install.path}>
            ✓ {install.version}
          </span>
        ) : (
          <span className="flex-1 text-danger">{"error" in install ? install.error : null}</span>
        )}
        {(install.state === "found" || install.state === "missing") && (
          <button
            onClick={() => void claude.checkInstall(true)}
            className="shrink-0 text-[10px] text-primary hover:text-primary-dark"
          >
            Check again
          </button>
        )}
      </div>

      {/* Automatic timer suggestions */}
      <div className="flex items-center gap-3">
        <div className="flex-1">
          <div className="text-xs font-medium text-text">Suggest additions for the timer</div>
          <div className="text-[10px] text-text-muted">
            While a timer runs. Waits longer when nothing new turns up.
          </div>
        </div>
        <select
          value={settings.intervalMinutes}
          onChange={(e) => void claude.updateSettings({ intervalMinutes: Number(e.target.value) })}
          disabled={!settings.autoTimer}
          className="rounded-lg border border-border bg-bg px-1.5 py-1 text-xs disabled:opacity-50"
        >
          {INTERVAL_OPTIONS.map((m) => (
            <option key={m} value={m}>
              every {m} min
            </option>
          ))}
        </select>
        <button
          role="switch"
          aria-checked={settings.autoTimer}
          onClick={() => void claude.updateSettings({ autoTimer: !settings.autoTimer })}
          className={`relative h-6 w-10 shrink-0 rounded-full transition-colors ${
            settings.autoTimer ? "bg-primary" : "bg-border"
          }`}
        >
          <span
            className={`absolute top-1 left-1 h-4 w-4 rounded-full bg-white shadow transition-transform ${
              settings.autoTimer ? "translate-x-4" : ""
            }`}
          />
        </button>
      </div>
      {settings.autoTimer && claude.nextTimerRunAt !== null && !claude.busy && (
        <p className="-mt-2 text-[10px] text-text-muted">
          Next check at{" "}
          {new Date(claude.nextTimerRunAt).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          })}
          .
        </p>
      )}

      {/* Local work */}
      <div className="flex items-center gap-3">
        <div className="flex-1">
          <div className="text-xs font-medium text-text">
            Use my Claude Code sessions and commits
          </div>
          <div className="text-[10px] text-text-muted">
            Titles and last prompts of recent sessions, and your git commits in their repos. Read on
            this Mac and sent with Claude&apos;s request; Claude gets no file access.
          </div>
        </div>
        <button
          role="switch"
          aria-checked={settings.useLocalWork}
          aria-label="Use my Claude Code sessions and commits"
          onClick={() => void claude.updateSettings({ useLocalWork: !settings.useLocalWork })}
          className={`relative h-6 w-10 shrink-0 rounded-full transition-colors ${
            settings.useLocalWork ? "bg-primary" : "bg-border"
          }`}
        >
          <span
            className={`absolute top-1 left-1 h-4 w-4 rounded-full bg-white shadow transition-transform ${
              settings.useLocalWork ? "translate-x-4" : ""
            }`}
          />
        </button>
      </div>

      {/* Model */}
      <div className="flex items-center gap-3">
        <span className="flex-1 text-xs font-medium text-text">Model</span>
        <select
          value={settings.model}
          onChange={(e) => void claude.updateSettings({ model: e.target.value as AssistModel })}
          className="rounded-lg border border-border bg-bg px-1.5 py-1 text-xs"
        >
          {MODELS.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </div>

      {/* Custom instructions */}
      <div>
        <div className="mb-1 flex items-center justify-between">
          <span className="text-xs font-medium text-text">Your instructions</span>
          {saved && <span className="text-[10px] text-accent-green">Saved</span>}
        </div>
        <p className="mb-1.5 text-[10px] text-text-muted">
          Used for every suggestion, and by Claude Code when the local API is on. Tell it your
          language, style, and which Linear teams or ClickUp spaces belong to which customer.
        </p>
        <textarea
          value={instructions}
          onChange={(e) => {
            setInstructions(e.target.value);
          }}
          onBlur={() => void saveInstructions()}
          placeholder={INSTRUCTIONS_PLACEHOLDER}
          rows={4}
          maxLength={1000}
          className="w-full resize-y rounded-lg border border-border bg-bg px-3 py-2 text-xs text-text focus:ring-2 focus:ring-primary/30 focus:outline-none"
        />
      </div>

      {/* Last run */}
      {lastRun && (
        <div className="space-y-1 border-t border-border pt-2 text-[10px] text-text-muted">
          <div>
            Last run: {kindLabel[lastRun.kind]} · {timeAgo(lastRun.at)} · {lastRun.summary}
            {lastRun.costUsd != null && ` · $${lastRun.costUsd.toFixed(2)}`}
          </div>
          {lastRun.error && <div className="text-danger">{lastRun.error}</div>}
          {lastRun.deniedTools.length > 0 && (
            <div className="space-y-1">
              <div className="text-amber-800">
                Claude tried to use tools that aren&apos;t allowed:
              </div>
              {lastRun.deniedTools.map((tool) => (
                <div key={tool} className="flex items-center gap-2">
                  <code className="flex-1 truncate" title={tool}>
                    {tool}
                  </code>
                  {isReadOnlyTool(tool) ? (
                    <button
                      onClick={() => void claude.allowTool(tool)}
                      className="shrink-0 text-primary hover:text-primary-dark"
                    >
                      Allow
                    </button>
                  ) : (
                    <span className="shrink-0" title="Only read-only tools can be allowed">
                      can change data — blocked
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {settings.extraAllowedTools.length > 0 && (
        <details className="text-[10px] text-text-muted">
          <summary className="cursor-pointer">
            Extra allowed tools ({settings.extraAllowedTools.length})
          </summary>
          <div className="mt-1 space-y-1">
            {settings.extraAllowedTools.map((tool) => (
              <div key={tool} className="flex items-center gap-2">
                <code className="flex-1 truncate">{tool}</code>
                <button
                  onClick={() =>
                    void claude.updateSettings({
                      extraAllowedTools: settings.extraAllowedTools.filter((t) => t !== tool),
                    })
                  }
                  className="shrink-0 text-danger"
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
