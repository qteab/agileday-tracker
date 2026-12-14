/**
 * Allocated time as a list of days.
 *
 * The Allocation view reads AgileDay's own per-day numbers
 * (`ApiProvider.getAllocationDays`). When that report cannot be read, it
 * estimates the same list from the employee's openings with
 * `allocationDaysFromOpenings`. Either way, the view only adds days up.
 */

import type { Allocation, AllocationDay } from "../api/types";
import { addDays } from "./date-range";
import { fmtDate, getWeekStart } from "./week";

const WORKDAY_MINUTES = 480; // 8 hours

function isWeekday(dateStr: string): boolean {
  const d = new Date(dateStr + "T12:00:00");
  const day = d.getDay();
  return day !== 0 && day !== 6;
}

/** The percentage in force on a date: the latest period that has started. */
function percentageOnDate(alloc: Allocation, dateStr: string): number {
  let latestStart = "";
  let percentage = 0;
  for (const period of alloc.periods) {
    const hasStarted = period.startDate <= dateStr;
    const isLater = period.startDate >= latestStart;
    if (hasStarted && isLater) {
      latestStart = period.startDate;
      percentage = period.percentage;
    }
  }
  // Defensive: never let bad upstream data surface as "NaNh NaNm".
  if (!Number.isFinite(percentage)) return 0;
  return percentage;
}

function minutesForOpeningOnDate(
  alloc: Allocation,
  dateStr: string,
  holidays: ReadonlySet<string>
): number {
  // Openings with no allocation periods have null start/end dates
  if (!alloc.startDate || !alloc.endDate) return 0;
  if (dateStr < alloc.startDate || dateStr > alloc.endDate) return 0;
  if (!isWeekday(dateStr)) return 0;
  // AgileDay leaves public holidays out of allocated hours.
  if (holidays.has(dateStr)) return 0;

  const percentage = percentageOnDate(alloc, dateStr);
  return Math.round((percentage / 100) * WORKDAY_MINUTES);
}

/**
 * Estimate AgileDay's per-day allocation from openings: percentage × 8h on
 * each weekday inside the opening, public holidays left out. Used only when
 * AgileDay's report cannot be read.
 */
export function allocationDaysFromOpenings(
  allocations: Allocation[],
  startDate: string,
  endDateExclusive: string,
  holidays: ReadonlySet<string>
): AllocationDay[] {
  const days: AllocationDay[] = [];
  for (let date = startDate; date < endDateExclusive; date = addDays(date, 1)) {
    for (const alloc of allocations) {
      const minutes = minutesForOpeningOnDate(alloc, date, holidays);
      if (minutes <= 0) continue;
      days.push({
        date,
        projectId: alloc.projectId,
        projectName: alloc.projectName,
        openingId: null,
        minutes,
      });
    }
  }
  return days;
}

/** Total allocated minutes on the given dates, rounded once at the end. */
export function allocatedMinutesOn(days: AllocationDay[], dates: Iterable<string>): number {
  const wanted = new Set(dates);
  let total = 0;
  for (const day of days) {
    if (wanted.has(day.date)) total += day.minutes;
  }
  return Math.round(total);
}

export interface ProjectAllocation {
  projectId: string;
  projectName: string;
  minutes: number;
}

/**
 * Allocated minutes per project for the inclusive range [start, end].
 * Several openings on one project are merged into one row. Projects with
 * no time in range are left out.
 */
export function allocatedByProject(
  days: AllocationDay[],
  start: string,
  end: string
): ProjectAllocation[] {
  const byProject = new Map<string, ProjectAllocation>();
  for (const day of days) {
    if (day.date < start || day.date > end) continue;
    const existing = byProject.get(day.projectId);
    if (existing) {
      existing.minutes += day.minutes;
    } else {
      byProject.set(day.projectId, {
        projectId: day.projectId,
        projectName: day.projectName,
        minutes: day.minutes,
      });
    }
  }

  const rows: ProjectAllocation[] = [];
  for (const row of byProject.values()) {
    const minutes = Math.round(row.minutes);
    if (minutes > 0) rows.push({ ...row, minutes });
  }
  return rows;
}

/**
 * The dates to fetch so both the week view and the month view are complete:
 * from the earlier of this week's Monday and the 1st of the month, up to the
 * later of this week's Sunday and the month's last day. The end is exclusive.
 */
export function allocationFetchRange(now: Date): { start: string; endExclusive: string } {
  const monday = fmtDate(getWeekStart(now));
  const sunday = addDays(monday, 6);
  const monthFirst = fmtDate(new Date(now.getFullYear(), now.getMonth(), 1));
  const monthLast = fmtDate(new Date(now.getFullYear(), now.getMonth() + 1, 0));

  const start = monday < monthFirst ? monday : monthFirst;
  const end = sunday > monthLast ? sunday : monthLast;
  return { start, endExclusive: addDays(end, 1) };
}

/** Every date in the inclusive range [start, end]. */
export function datesBetween(start: string, end: string): string[] {
  const dates: string[] = [];
  for (let date = start; date <= end; date = addDays(date, 1)) {
    dates.push(date);
  }
  return dates;
}

interface DateRange {
  start: string;
  endExclusive: string;
}

/** Identifies one allocation fetch: who it is for and which dates it covers. */
export function allocationRequestKey(employeeId: string, range: DateRange): string {
  return `${employeeId}|${range.start}|${range.endExclusive}`;
}

/**
 * True when the cached days already cover `range` and are younger than
 * `ttlMs`, so a non-forced fetch can be skipped.
 */
export function isAllocationCacheFresh(
  cachedRange: DateRange | null,
  fetchedAt: number | null,
  range: DateRange,
  nowMs: number,
  ttlMs: number
): boolean {
  if (cachedRange === null || fetchedAt === null) return false;

  const isSameRange =
    cachedRange.start === range.start && cachedRange.endExclusive === range.endExclusive;
  const age = nowMs - fetchedAt;
  return isSameRange && age < ttlMs;
}
