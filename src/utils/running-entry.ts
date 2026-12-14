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
