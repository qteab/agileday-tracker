import { useEffect, useRef, useState } from "react";

import type { TimeEntry } from "../api/types";
import { useApp } from "../store/context";
import type { LineUpdate } from "../utils/claude-assist";
import { entryKey } from "../utils/running-entry";
import { AutoGrowTextarea } from "./AutoGrowTextarea";
import { ClaudeIcon, SourceChips, Spinner, useElapsedLabel } from "./ClaudeIcon";

/**
 * On an entry: Claude's progress, then what it suggests adding to the
 * description: edits to existing lines and new lines, each editable.
 * Enter applies them, Esc dismisses.
 */
export function ClaudeTimerSuggestion({ entry }: { entry: TimeEntry }) {
  const { claude } = useApp();
  const [dismissedErrorAt, setDismissedErrorAt] = useState<number | null>(null);
  const key = entryKey(entry);
  const busyHere = claude.busy === "timer" && claude.busyEntryKey === key;
  const elapsed = useElapsedLabel(busyHere ? claude.busySince : null);

  if (busyHere) {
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
  if (suggestion?.entryKey === key) {
    // Keyed so the draft resets when a new suggestion arrives
    return (
      <SuggestionCard
        key={JSON.stringify([suggestion.lines, suggestion.updates])}
        current={entry.description}
        lines={suggestion.lines}
        updates={suggestion.updates}
        sources={suggestion.sources}
        onAccept={claude.acceptTimerSuggestion}
        onDismiss={claude.dismissTimerSuggestion}
      />
    );
  }

  const run = claude.lastRun?.entryKey === key ? claude.lastRun : null;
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

/** An edit to an existing line (`from`) or a new line (`from` null). */
interface Row {
  from: string | null;
  text: string;
}

interface SuggestionCardProps {
  current: string;
  lines: string[];
  updates: LineUpdate[];
  sources: string[];
  onAccept: (edited: { lines: string[]; updates: LineUpdate[] }) => void;
  onDismiss: () => void;
}

function SuggestionCard({
  current,
  lines,
  updates,
  sources,
  onAccept,
  onDismiss,
}: SuggestionCardProps) {
  const [rows, setRows] = useState<Row[]>(() => [
    ...updates.map((u) => ({ from: u.from, text: u.to })),
    ...lines.map((text) => ({ from: null, text })),
  ]);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const empty = rows.every((r) => r.text.trim() === "");
  const edited = () => ({
    lines: rows.filter((r) => r.from === null).map((r) => r.text),
    updates: rows.flatMap((r) => (r.from === null ? [] : [{ from: r.from, to: r.text }])),
  });
  const hasUpdates = rows.some((r) => r.from !== null);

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
          {hasUpdates ? "Update description" : "Add to description"}
        </span>
        <span className="text-[10px] text-text-muted">↵ apply · esc dismiss</span>
      </div>
      {current.trim() && !hasUpdates && (
        <div className="truncate text-xs text-text-muted" title={current}>
          {current}
        </div>
      )}
      <div className="space-y-1.5">
        {rows.map((row, i) => (
          <div key={i} className="group flex gap-1.5">
            <span
              className={`mt-1 self-start text-sm font-medium select-none ${row.from === null ? "text-accent-green" : "text-primary"}`}
              title={row.from === null ? "New line" : "Updates a line"}
            >
              {row.from === null ? "+" : "~"}
            </span>
            <div className="min-w-0 flex-1 space-y-0.5">
              {row.from !== null && (
                <div className="px-2 text-xs leading-snug text-text-muted line-through">
                  {row.from}
                </div>
              )}
              <AutoGrowTextarea
                ref={i === rows.length - 1 ? inputRef : undefined}
                value={row.text}
                onChange={(e) => {
                  const text = e.target.value;
                  setRows((prev) => prev.map((r, j) => (j === i ? { ...r, text } : r)));
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    // One line each: Enter never adds a newline
                    e.preventDefault();
                    if (!empty) onAccept(edited());
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    onDismiss();
                  }
                }}
                aria-label={
                  row.from === null
                    ? `Line ${i + 1} to add to the description`
                    : `New wording for "${row.from}"`
                }
                className={`w-full rounded-md border px-2 py-1 text-sm leading-snug text-text focus:ring-2 focus:outline-none ${
                  row.from === null
                    ? "border-accent-green/30 bg-accent-green/10 focus:ring-accent-green/30"
                    : "border-primary/30 bg-primary/10 focus:ring-primary/30"
                }`}
              />
            </div>
            {rows.length > 1 && (
              <button
                onClick={() => {
                  setRows((prev) => prev.filter((_, j) => j !== i));
                }}
                className="mt-1 self-start px-1 text-xs text-text-muted opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 hover:text-text"
                title={row.from === null ? "Remove line" : "Keep the line as it is"}
                aria-label={`Remove suggestion ${i + 1}`}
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
            onAccept(edited());
          }}
          disabled={empty}
          className="rounded-lg bg-primary px-3 py-1 text-xs font-medium text-white transition-colors hover:bg-primary-dark disabled:opacity-40"
        >
          {hasUpdates ? "Apply" : "Add"}
        </button>
      </div>
    </div>
  );
}
