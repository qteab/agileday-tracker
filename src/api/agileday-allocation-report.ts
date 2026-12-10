/**
 * AgileDay's allocation report: per-day allocated minutes, precalculated by
 * AgileDay every night. Each row also carries prices, cost rates and personal
 * fields; we copy only the handful the app needs (an allowlist) and drop rows
 * we cannot use.
 */

import type { AllocationDay } from "./types";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The fields we read from a report row. Every one may be missing or wrong. */
export interface AllocationReportRow {
  date?: unknown;
  projectId?: unknown;
  projectName?: unknown;
  openingId?: unknown;
  allocatedMinutes?: unknown;
  allocatedHours?: unknown;
}

export function allocationReportPath(
  employeeId: string,
  startDate: string,
  endDateExclusive: string
): string {
  const id = encodeURIComponent(employeeId);
  const query = new URLSearchParams({ startDate, endDate: endDateExclusive });
  return `/v1/allocation_reporting/employee/id/${id}?${query.toString()}`;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (value.length === 0) return null;
  return value;
}

function rowMinutes(row: AllocationReportRow): number | null {
  if (isFiniteNumber(row.allocatedMinutes)) {
    return row.allocatedMinutes;
  }
  if (isFiniteNumber(row.allocatedHours)) {
    return row.allocatedHours * 60;
  }
  return null;
}

function toAllocationDay(row: AllocationReportRow): AllocationDay | null {
  const date = nonEmptyString(row.date);
  if (date === null || !ISO_DATE.test(date)) return null;

  const projectId = nonEmptyString(row.projectId);
  if (projectId === null) return null;

  const minutes = rowMinutes(row);
  if (minutes === null) return null;
  // Zero or negative time adds nothing to an allocation; skipping it keeps
  // day totals and project totals in step.
  if (minutes <= 0) return null;

  const projectName = nonEmptyString(row.projectName) ?? "";
  const openingId = nonEmptyString(row.openingId);

  return { date, projectId, projectName, openingId, minutes };
}

export function toAllocationDays(rows: unknown): AllocationDay[] {
  // A body of another shape would silently read as "no allocation"; throwing
  // sends the caller to the estimate instead.
  if (!Array.isArray(rows)) {
    throw new Error("Allocation report: expected a list of rows");
  }

  const days: AllocationDay[] = [];
  for (const row of rows as unknown[]) {
    if (row === null || typeof row !== "object") continue;
    const day = toAllocationDay(row);
    if (day !== null) days.push(day);
  }
  return days;
}
