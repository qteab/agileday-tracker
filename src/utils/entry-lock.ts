import type { TimeEntryStatus } from "../api/types";
import { fmtDate, getTimesheetPeriod, getWeekStart } from "./week";

/**
 * Whether an entry is beyond editing from inside the app.
 *
 * APPROVED is always locked — a manager signed it off. SUBMITTED is only a
 * workflow state, so while auto-submit is on (which submits every week the app
 * writes to) it must stay editable, or the app would lock the user out of
 * everything it just saved.
 */
export function isEntryLocked(entry: { status: TimeEntryStatus }, autoSubmit: boolean): boolean {
  if (entry.status === "APPROVED") return true;
  if (entry.status === "SUBMITTED") return !autoSubmit;
  return false;
}

/**
 * Whether the entry list should present an entry as locked.
 *
 * Same rule as `isEntryLocked`, except auto-submit only reopens the week being
 * worked in. Older weeks are finished business: the provider could still write
 * to them, but offering Delete and inline editing on every past row invites
 * changes to time that has already been reported.
 */
export function isEntryLockedInList(
  entry: { status: TimeEntryStatus; date: string },
  autoSubmit: boolean,
  now: Date
): boolean {
  if (isEntryLocked(entry, autoSubmit)) return true;
  if (entry.status !== "SUBMITTED") return false;
  return getTimesheetPeriod(entry.date).weekStart !== fmtDate(getWeekStart(now));
}
