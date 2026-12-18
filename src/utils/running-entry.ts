import type { TimeEntry } from "../api/types";
import type { TimerState } from "../store/reducer";
import { fmtDate } from "./week";

/**
 * The entry the running timer adds its time to: the timer's project and task
 * on the day it started. ClickUp task timers write their own line, so they
 * have no entry description to edit here.
 */
export function findRunningEntry(
  timer: TimerState,
  entries: readonly TimeEntry[]
): TimeEntry | null {
  if (!timer.isRunning || !timer.startTime || timer.clickupTask) return null;
  const date = fmtDate(new Date(timer.startTime));
  return (
    entries.find(
      (e) =>
        e.projectId === timer.projectId &&
        (e.taskId ?? null) === (timer.taskId ?? null) &&
        e.date === date
    ) ?? null
  );
}

/** One entry per project, task and day: the key that survives a save. */
export function entryKey(entry: Pick<TimeEntry, "date" | "projectId" | "taskId">): string {
  return `${entry.date}|${entry.projectId}|${entry.taskId ?? ""}`;
}

/** The key of the entry the running timer adds its time to. */
export function runningEntryKey(timer: TimerState): string | null {
  if (!timer.isRunning || !timer.startTime || timer.clickupTask || !timer.projectId) return null;
  return entryKey({
    date: fmtDate(new Date(timer.startTime)),
    projectId: timer.projectId,
    taskId: timer.taskId ?? undefined,
  });
}
