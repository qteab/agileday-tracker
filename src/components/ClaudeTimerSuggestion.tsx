import { useEffect, useRef, useState } from "react";

import { useApp } from "../store/context";
import { findRunningEntry } from "../utils/running-entry";
import { AutoGrowTextarea } from "./AutoGrowTextarea";
import { ClaudeIcon, SourceChips, Spinner, useElapsedLabel } from "./ClaudeIcon";

/**
 * Under the running timer: Claude's progress, then what it suggests adding to
 * the description, one editable line each. Enter adds them, Esc dismisses.
 */
export function ClaudeTimerSuggestion() {
  const { claude, state } = useApp();
  const [dismissedErrorAt, setDismissedErrorAt] = useState<number | null>(null);
  const elapsed = useElapsedLabel(claude.busy === "timer" ? claude.busySince : null);

  if (!state.timer.isRunning) return null;

  if (claude.busy === "timer") {
    return (
      <div className="motion-safe:animate-slide-down mx-3 mb-1 flex items-center gap-2 rounded-lg bg-primary/5 px-3 py-1.5 text-xs text-primary">
        <Spinner />
        <span className="flex-1">Checking meetings and tasks…</span>
        <span className="text-primary/60 tabular-nums">{elapsed}</span>
        <button
          onClick={claude.cancelRun}
          className="rounded-md px-1.5 py-0.5 text-primary/70 transition-colors hover:bg-primary/10 hover:text-primary"
        >
          Cancel
        </button>
      </div>
    );
  }

  const suggestion = claude.timerSuggestion;
  if (suggestion) {
    // Keyed so the draft resets when a new suggestion arrives
    return (
      <SuggestionCard
        key={suggestion.lines.join("\n")}
        current={findRunningEntry(state.timer, state.entries)?.description ?? ""}
        lines={suggestion.lines}
        sources={suggestion.sources}
        onAccept={claude.acceptTimerSuggestion}
        onDismiss={claude.dismissTimerSuggestion}
      />
    );
  }

  const run = claude.lastRun;
  if (run?.kind === "timer" && run.notice && run.at !== dismissedErrorAt) {
    return (
      <div className="motion-safe:animate-slide-down mx-3 mb-1 flex items-start gap-2 rounded-lg bg-bg px-3 py-1.5 text-xs text-text-muted">
        <ClaudeIcon className="mt-px h-3.5 w-3.5 shrink-0 text-primary" />
        <span className="flex-1">{run.notice}</span>
        <button
          onClick={() => {
            setDismissedErrorAt(run.at);
          }}
          className="hover:text-text"
          title="Dismiss"
        >
          ✕
        </button>
      </div>
    );
  }
  if (run?.kind === "timer" && run.error && run.at !== dismissedErrorAt) {
    return (
      <div className="motion-safe:animate-slide-down mx-3 mb-1 flex items-center gap-2 rounded-lg bg-danger/5 px-3 py-1.5 text-xs text-danger">
        <span className="flex-1 truncate" title={run.error}>
          Claude couldn&apos;t check: {run.error}
        </span>
        <button
          onClick={() => {
            setDismissedErrorAt(run.at);
          }}
          className="hover:text-danger/70"
          title="Dismiss"
        >
          ✕
        </button>
      </div>
    );
  }

  return null;
}

interface SuggestionCardProps {
  current: string;
  lines: string[];
  sources: string[];
  onAccept: (lines: string[]) => void;
  onDismiss: () => void;
}

function SuggestionCard({ current, lines, sources, onAccept, onDismiss }: SuggestionCardProps) {
  const [drafts, setDrafts] = useState(lines);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const empty = drafts.every((d) => d.trim() === "");

  // Ready to tweak: focus with the caret at the end, unless the user is typing
  // somewhere else (automatic runs finish in the background)
  useEffect(() => {
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);

  return (
    <div className="motion-safe:animate-pop-in mx-3 mb-1 space-y-2 rounded-xl border border-primary/20 bg-bg-card p-2.5 shadow-sm">
      <div className="flex items-center gap-1.5">
        <ClaudeIcon className="h-3.5 w-3.5 text-primary" />
        <span className="flex-1 text-[10px] font-semibold tracking-wide text-primary uppercase">
          Add to description
        </span>
        <span className="text-[10px] text-text-muted">↵ add · esc dismiss</span>
      </div>
      {current.trim() && (
        <div className="truncate text-xs text-text-muted" title={current}>
          {current}
        </div>
      )}
      <div className="space-y-1">
        {drafts.map((draft, i) => (
          <div key={i} className="group flex gap-1.5">
            <span className="mt-1 self-start text-sm font-medium text-accent-green select-none">
              +
            </span>
            <AutoGrowTextarea
              ref={i === drafts.length - 1 ? inputRef : undefined}
              value={draft}
              onChange={(e) => {
                const value = e.target.value;
                setDrafts((prev) => prev.map((d, j) => (j === i ? value : d)));
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  // One line each: Enter never adds a newline
                  e.preventDefault();
                  if (!empty) onAccept(drafts);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  onDismiss();
                }
              }}
              aria-label={`Line ${i + 1} to add to the description`}
              className="min-w-0 flex-1 rounded-md border border-accent-green/30 bg-accent-green/10 px-2 py-1 text-sm leading-snug text-text focus:ring-2 focus:ring-accent-green/30 focus:outline-none"
            />
            {drafts.length > 1 && (
              <button
                onClick={() => {
                  setDrafts((prev) => prev.filter((_, j) => j !== i));
                }}
                className="mt-1 self-start px-1 text-xs text-text-muted opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 hover:text-text"
                title="Remove line"
                aria-label={`Remove line ${i + 1}`}
              >
                ✕
              </button>
            )}
          </div>
        ))}
      </div>
      <SourceChips sources={sources} />
      <div className="flex justify-end gap-1.5">
        <button
          onClick={onDismiss}
          className="rounded-lg px-2.5 py-1 text-xs font-medium text-text-muted transition-colors hover:bg-bg"
        >
          Dismiss
        </button>
        <button
          onClick={() => {
            onAccept(drafts);
          }}
          disabled={empty}
          className="rounded-lg bg-primary px-3 py-1 text-xs font-medium text-white transition-colors hover:bg-primary-dark disabled:opacity-40"
        >
          Add
        </button>
      </div>
    </div>
  );
}
