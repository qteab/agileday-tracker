import { useEffect, useLayoutEffect, useMemo, useRef } from "react";

import type { ReviewState } from "../hooks/useClaudeAssist";
import { useApp } from "../store/context";
import {
  descriptionItems,
  draftAdditions,
  pendingChanges,
  type EntriesScope,
  type EntryDraft,
  type PromptEntry,
} from "../utils/claude-assist";
import { AutoGrowTextarea } from "./AutoGrowTextarea";
import { CheckIcon, ClaudeIcon, SourceChips, Spinner, useElapsedLabel } from "./ClaudeIcon";

interface ClaudeFillModalProps {
  onClose: () => void;
  onOpenSettings: () => void;
}

const SCOPE_LABEL: Record<EntriesScope, string> = { day: "Today", week: "This week" };

const primaryButton =
  "px-3 py-1.5 text-xs font-medium text-white bg-primary rounded-lg hover:bg-primary-dark disabled:opacity-40 transition-colors";
const quietButton =
  "px-2.5 py-1.5 text-xs font-medium text-text-muted rounded-lg hover:bg-bg hover:text-text transition-colors";

function formatHours(minutes: number): string {
  const h = Math.round((minutes / 60) * 100) / 100;
  return `${h}h`;
}

function formatDay(date: string): string {
  const d = new Date(`${date}T12:00:00`);
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

/**
 * Review what Claude wants to add to today's or this week's entries. Claude
 * only adds lines; every line can be edited, removed or added to before
 * anything is saved. The run and the edits live in the hook, so closing this
 * doesn't lose them.
 */
export function ClaudeFillModal({ onClose, onOpenSettings }: ClaudeFillModalProps) {
  const { claude } = useApp();
  const { review } = claude;
  const timerBusy = claude.busy === "timer";

  const changes = useMemo(
    () => (review.run ? pendingChanges(review.drafts, review.run.entries) : []),
    [review.drafts, review.run]
  );
  const lineCount = changes.reduce((n, c) => n + c.add.length, 0);
  const canApply = review.status === "ready" && changes.length > 0;

  // Esc closes; ⌘/Ctrl+Enter applies
  const applyRef = useRef(claude.applyReview);
  useLayoutEffect(() => {
    applyRef.current = claude.applyReview;
  });
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && canApply) {
        e.preventDefault();
        void applyRef.current();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose, canApply]);

  const denied = claude.lastRun?.kind === review.scope ? claude.lastRun.deniedTools : [];

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center px-3 pt-8">
      <div className="motion-safe:animate-fade-in fixed inset-0 bg-black/25" onClick={onClose} />
      <div
        role="dialog"
        aria-label="Add to descriptions with Claude"
        className="motion-safe:animate-pop-in relative flex max-h-[88vh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-bg-card shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center gap-2 border-b border-border px-4 pt-3.5 pb-3">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/10">
            <ClaudeIcon className="h-4 w-4 text-primary" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm leading-tight font-semibold text-text">Add to descriptions</div>
            <div className="text-[11px] leading-tight text-text-muted">
              From your meetings and tasks
            </div>
          </div>
          <ScopeToggle
            scope={review.scope}
            disabled={review.status === "running" || review.status === "applying"}
            onChange={claude.setReviewScope}
          />
          <button
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-text-muted transition-colors hover:bg-bg hover:text-text"
            title="Close (Esc)"
          >
            ✕
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto">
          {review.status === "idle" && (
            <IdleState
              scope={review.scope}
              timerBusy={timerBusy}
              onStart={() => void claude.startReview(review.scope)}
            />
          )}
          {review.status === "running" && (
            <RunningState review={review} onCancel={claude.cancelRun} />
          )}
          {review.status === "error" && (
            <ErrorState
              error={review.error}
              onRetry={() => void claude.startReview(review.scope)}
              disabled={timerBusy}
            />
          )}
          {(review.status === "ready" || review.status === "applying") && review.run && (
            <ReviewList
              review={review}
              onUpdate={claude.updateDraft}
              onSelectAll={claude.selectAllDrafts}
              onRunAgain={() => void claude.startReview(review.scope)}
            />
          )}
          {review.status === "applied" && review.applied && (
            <AppliedState
              applied={review.applied}
              onDone={() => {
                claude.resetReview();
                onClose();
              }}
            />
          )}

          {denied.length > 0 && review.status !== "running" && (
            <div className="mx-4 mb-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Claude was blocked from {denied.length} tool{denied.length === 1 ? "" : "s"}, so it
              may have missed something.{" "}
              <button onClick={onOpenSettings} className="font-medium underline">
                Review in Settings
              </button>
            </div>
          )}
        </div>

        {/* Footer */}
        {(review.status === "ready" || review.status === "applying") &&
          review.run &&
          Object.keys(review.drafts).length > 0 && (
            <div className="flex items-center gap-2 border-t border-border bg-bg/40 px-4 py-3">
              <span className="flex-1 text-[10px] text-text-muted">
                {review.error ? (
                  <span className="text-danger">{review.error}</span>
                ) : (
                  <>
                    Nothing is saved until you add.
                    {claude.lastRun?.costUsd != null &&
                      ` Run cost $${claude.lastRun.costUsd.toFixed(2)}.`}
                  </>
                )}
              </span>
              <button
                onClick={() => void claude.applyReview()}
                disabled={!canApply}
                className={`${primaryButton} flex items-center gap-1.5`}
                title="⌘↵"
              >
                {review.status === "applying" ? (
                  <>
                    <Spinner className="h-3 w-3" /> Saving…
                  </>
                ) : changes.length === 0 ? (
                  "Nothing selected"
                ) : (
                  <>
                    Add {lineCount} line{lineCount === 1 ? "" : "s"} to {changes.length}{" "}
                    {changes.length === 1 ? "entry" : "entries"}
                    <kbd className="font-sans text-[10px] text-white/70">⌘↵</kbd>
                  </>
                )}
              </button>
            </div>
          )}
      </div>
    </div>
  );
}

function ScopeToggle({
  scope,
  disabled,
  onChange,
}: {
  scope: EntriesScope;
  disabled: boolean;
  onChange: (scope: EntriesScope) => void;
}) {
  return (
    <div className="flex rounded-lg bg-bg p-0.5">
      {(["day", "week"] as const).map((s) => (
        <button
          key={s}
          onClick={() => {
            if (s !== scope) onChange(s);
          }}
          disabled={disabled}
          className={`rounded-md px-2 py-1 text-[11px] font-medium transition-all disabled:cursor-not-allowed ${
            scope === s ? "bg-bg-card text-text shadow-sm" : "text-text-muted hover:text-text"
          }`}
        >
          {SCOPE_LABEL[s]}
        </button>
      ))}
    </div>
  );
}

function IdleState({
  scope,
  timerBusy,
  onStart,
}: {
  scope: EntriesScope;
  timerBusy: boolean;
  onStart: () => void;
}) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-8 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-primary/10">
        <ClaudeIcon className="h-5 w-5 text-primary" />
      </div>
      <div className="space-y-1">
        <div className="text-sm font-medium text-text">
          What&apos;s missing from {scope === "day" ? "today" : "this week"}?
        </div>
        <p className="max-w-[18rem] text-xs text-text-muted">
          Claude checks each entry&apos;s customer meetings and tasks and suggests lines to add.
          Your existing text stays as it is, and you can edit every line before it&apos;s saved.
        </p>
      </div>
      <button onClick={onStart} disabled={timerBusy} className={`${primaryButton} px-4 py-2`}>
        Find what&apos;s missing
      </button>
      {timerBusy && (
        <p className="text-[11px] text-text-muted">Claude is checking the timer — one moment.</p>
      )}
      <p className="text-[10px] text-text-muted">Submitted entries and absences are skipped.</p>
    </div>
  );
}

function RunningState({ review, onCancel }: { review: ReviewState; onCancel: () => void }) {
  const elapsed = useElapsedLabel(review.startedAt);
  return (
    <div className="space-y-3 px-4 py-4">
      <div className="flex items-center gap-3 rounded-xl bg-primary/5 p-3">
        <Spinner className="h-4 w-4 text-primary" />
        <div className="min-w-0 flex-1">
          <div className="text-xs font-medium text-text">
            Reading {review.scope === "day" ? "today's" : "this week's"} meetings and tasks…
          </div>
          <div className="text-[11px] text-text-muted">
            Usually 1–3 minutes. You can close this; the result waits here.
          </div>
        </div>
        <span className="text-xs text-primary/70 tabular-nums">{elapsed}</span>
      </div>
      {/* Skeleton of what's coming */}
      {[0, 1].map((i) => (
        <div key={i} className="space-y-2 rounded-xl border border-border p-3">
          <div className="motion-safe:animate-shimmer h-2.5 w-1/2 rounded bg-gradient-to-r from-bg via-border/60 to-bg bg-[length:200%_100%]" />
          <div className="motion-safe:animate-shimmer h-2 w-3/4 rounded bg-gradient-to-r from-bg via-border/60 to-bg bg-[length:200%_100%]" />
          <div className="motion-safe:animate-shimmer h-2 w-2/3 rounded bg-gradient-to-r from-accent-green/5 via-accent-green/20 to-accent-green/5 bg-[length:200%_100%]" />
        </div>
      ))}
      <div className="flex justify-center">
        <button onClick={onCancel} className={quietButton}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function ErrorState({
  error,
  onRetry,
  disabled,
}: {
  error: string | null;
  onRetry: () => void;
  disabled: boolean;
}) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-8 text-center">
      <div className="flex h-10 w-10 items-center justify-center rounded-full bg-danger/10 text-lg text-danger">
        !
      </div>
      <div className="space-y-1">
        <div className="text-sm font-medium text-text">Claude couldn&apos;t finish</div>
        <p className="max-w-[20rem] text-xs break-words text-text-muted">{error}</p>
      </div>
      <button onClick={onRetry} disabled={disabled} className={primaryButton}>
        Try again
      </button>
    </div>
  );
}

function AppliedState({
  applied,
  onDone,
}: {
  applied: NonNullable<ReviewState["applied"]>;
  onDone: () => void;
}) {
  return (
    <div className="motion-safe:animate-pop-in flex flex-col items-center gap-3 px-6 py-8 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-full bg-accent-green/10 text-accent-green">
        <CheckIcon className="h-6 w-6" />
      </div>
      <div className="space-y-1">
        <div className="text-sm font-medium text-text">
          {applied.entries > 0
            ? `Added ${applied.lines} line${applied.lines === 1 ? "" : "s"} to ${applied.entries} ${
                applied.entries === 1 ? "entry" : "entries"
              }`
            : "Nothing was added"}
        </div>
        <p className="text-xs text-text-muted">
          {applied.failed > 0
            ? `${applied.failed} ${applied.failed === 1 ? "entry was" : "entries were"} submitted or removed in the meantime and left alone.`
            : "Saved to AgileDay."}
        </p>
      </div>
      <button onClick={onDone} className={primaryButton}>
        Done
      </button>
    </div>
  );
}

function ReviewList({
  review,
  onUpdate,
  onSelectAll,
  onRunAgain,
}: {
  review: ReviewState;
  onUpdate: (entryId: string, patch: Partial<Omit<EntryDraft, "entryId">>) => void;
  onSelectAll: (selected: boolean) => void;
  onRunAgain: () => void;
}) {
  const run = review.run;
  if (!run) return null;
  const withDrafts = run.entries.filter((e) => review.drafts[e.id]);
  const untouched = run.entries.length - withDrafts.length;
  const allSelected = withDrafts.every((e) => review.drafts[e.id]?.selected);
  const disabled = review.status === "applying";

  if (run.entries.length === 0 || withDrafts.length === 0) {
    return (
      <div className="motion-safe:animate-pop-in flex flex-col items-center gap-3 px-6 py-8 text-center">
        <div className="flex h-11 w-11 items-center justify-center rounded-full bg-accent-green/10 text-accent-green">
          <CheckIcon className="h-6 w-6" />
        </div>
        <div className="space-y-1">
          <div className="text-sm font-medium text-text">
            {run.entries.length === 0 ? "No entries to complement" : "Nothing missing"}
          </div>
          <p className="max-w-[18rem] text-xs text-text-muted">
            {run.entries.length === 0
              ? `There are no editable entries ${run.scope === "day" ? "today" : "this week"}.`
              : `Claude didn't find anything to add to your ${run.entries.length} ${
                  run.entries.length === 1 ? "entry" : "entries"
                }.`}
          </p>
        </div>
        <button onClick={onRunAgain} className={quietButton}>
          Check again
        </button>
      </div>
    );
  }

  // Group by day (oldest first), only when there's more than one
  const days = [...new Set(withDrafts.map((e) => e.date))];

  return (
    <div className="space-y-3 px-4 py-3">
      <div className="flex items-center gap-2 text-[11px] text-text-muted">
        <span className="flex-1">
          {withDrafts.length} {withDrafts.length === 1 ? "entry" : "entries"} with additions
          {untouched > 0 && ` · ${untouched} already complete`}
        </span>
        {withDrafts.length > 1 && (
          <button
            onClick={() => {
              onSelectAll(!allSelected);
            }}
            disabled={disabled}
            className="hover:text-text"
          >
            {allSelected ? "Select none" : "Select all"}
          </button>
        )}
        <span className="text-border">|</span>
        <button onClick={onRunAgain} disabled={disabled} className="hover:text-text">
          Run again
        </button>
      </div>

      {days.map((day) => (
        <div key={day} className="space-y-2">
          {days.length > 1 && (
            <div className="pt-1 text-[10px] font-semibold tracking-wide text-text-muted uppercase">
              {formatDay(day)}
            </div>
          )}
          {withDrafts
            .filter((e) => e.date === day)
            .map((entry) => {
              const draft = review.drafts[entry.id];
              return draft ? (
                <EntryCard
                  key={entry.id}
                  entry={entry}
                  draft={draft}
                  showDate={days.length === 1 && run.scope === "week"}
                  disabled={disabled}
                  onUpdate={(patch) => {
                    onUpdate(entry.id, patch);
                  }}
                />
              ) : null;
            })}
        </div>
      ))}
    </div>
  );
}

function EntryCard({
  entry,
  draft,
  showDate,
  disabled,
  onUpdate,
}: {
  entry: PromptEntry;
  draft: EntryDraft;
  showDate: boolean;
  disabled: boolean;
  onUpdate: (patch: Partial<Omit<EntryDraft, "entryId">>) => void;
}) {
  const inputs = useRef<(HTMLTextAreaElement | null)[]>([]);
  // Line to focus once a newly inserted or removed line has rendered
  const pendingFocus = useRef<number | null>(null);
  const existing = descriptionItems(entry.description);
  const adding = draftAdditions(entry.description, draft).length;

  function focusLine(i: number) {
    const el = inputs.current[i];
    if (!el) return;
    el.focus();
    // Caret at the end when moving between lines
    el.setSelectionRange(el.value.length, el.value.length);
  }

  useLayoutEffect(() => {
    if (pendingFocus.current === null) return;
    focusLine(pendingFocus.current);
    pendingFocus.current = null;
  });

  function setLine(i: number, value: string) {
    onUpdate({ lines: draft.lines.map((l, j) => (j === i ? value : l)) });
  }
  function insertLine(after: number) {
    const lines = [...draft.lines];
    lines.splice(after + 1, 0, "");
    onUpdate({ lines, selected: true });
    pendingFocus.current = after + 1;
  }
  function removeLine(i: number) {
    onUpdate({ lines: draft.lines.filter((_, j) => j !== i) });
    pendingFocus.current = Math.max(0, i - 1);
  }

  return (
    <div
      className={`rounded-xl border transition-colors ${
        draft.selected ? "border-primary/25 bg-bg-card shadow-sm" : "border-border bg-bg/40"
      }`}
    >
      <label className="flex cursor-pointer items-start gap-2.5 px-3 pt-2.5 pb-1.5">
        <input
          type="checkbox"
          checked={draft.selected}
          disabled={disabled}
          onChange={(e) => {
            onUpdate({ selected: e.target.checked });
          }}
          className="mt-0.5 accent-primary"
        />
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-medium text-text">
            {showDate && <span className="text-text-muted">{formatDay(entry.date)} · </span>}
            {entry.customerName ?? entry.projectName}
          </div>
          <div className="truncate text-[10px] text-text-muted">
            {entry.projectName}
            {entry.taskName ? ` · ${entry.taskName}` : ""} · {formatHours(entry.minutes)}
          </div>
        </div>
        {draft.selected && adding > 0 && (
          <span className="rounded-full bg-accent-green/10 px-1.5 py-0.5 text-[10px] font-medium text-accent-green">
            +{adding}
          </span>
        )}
      </label>

      <div className={`space-y-1 pr-3 pb-2.5 pl-8 ${draft.selected ? "" : "opacity-50"}`}>
        {existing.map((line, i) => (
          <div key={`e${i}`} className="flex gap-1.5 text-[11px] leading-snug text-text-muted">
            <span className="select-none">•</span>
            <span className="min-w-0 break-words">{line}</span>
          </div>
        ))}
        {draft.lines.map((line, i) => (
          <div key={i} className="group flex items-start gap-1.5">
            <span className="mt-0.5 w-2 text-xs font-medium text-accent-green select-none">+</span>
            <AutoGrowTextarea
              ref={(el) => {
                inputs.current[i] = el;
              }}
              value={line}
              disabled={disabled}
              placeholder="New line"
              onChange={(e) => {
                setLine(i, e.target.value);
              }}
              onFocus={() => {
                if (!draft.selected) onUpdate({ selected: true });
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
                  e.preventDefault();
                  insertLine(i);
                } else if (e.key === "Backspace" && line === "" && draft.lines.length > 1) {
                  e.preventDefault();
                  removeLine(i);
                } else if (
                  e.key === "ArrowDown" &&
                  i < draft.lines.length - 1 &&
                  e.currentTarget.selectionStart === e.currentTarget.value.length
                ) {
                  e.preventDefault();
                  focusLine(i + 1);
                } else if (e.key === "ArrowUp" && i > 0 && e.currentTarget.selectionStart === 0) {
                  e.preventDefault();
                  focusLine(i - 1);
                }
              }}
              aria-label={`Line ${i + 1} to add`}
              className="min-w-0 flex-1 rounded-md border border-transparent bg-accent-green/10 px-1.5 py-0.5 text-[11px] leading-snug text-text transition-colors placeholder:text-text-subtle hover:border-accent-green/30 focus:border-accent-green/50 focus:bg-bg-card focus:ring-2 focus:ring-accent-green/20 focus:outline-none"
            />
            <button
              onClick={() => {
                removeLine(i);
              }}
              disabled={disabled}
              tabIndex={-1}
              title="Remove line"
              className="mt-0.5 flex h-4 w-4 items-center justify-center rounded text-[10px] text-text-muted opacity-0 transition-opacity group-hover:opacity-100 hover:bg-danger/10 hover:text-danger"
            >
              ✕
            </button>
          </div>
        ))}
        <button
          onClick={() => {
            insertLine(draft.lines.length - 1);
          }}
          disabled={disabled}
          className="ml-3.5 text-[10px] text-text-muted transition-colors hover:text-primary"
        >
          + Add line
        </button>
        {draft.sources.length > 0 && (
          <div className="pt-1">
            <SourceChips sources={draft.sources} />
          </div>
        )}
      </div>
    </div>
  );
}
