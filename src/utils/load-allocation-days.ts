/**
 * Loads the allocated days the Allocation view shows.
 *
 * AgileDay's allocation report is the source of truth. If it cannot be read,
 * the days are estimated from the employee's openings, with public holidays
 * for the same range fetched here so the estimate never depends on whether
 * flex (which also loads holidays) is configured.
 */

import type { ApiProvider } from "../api/provider";
import type { AllocationDay } from "../api/types";
import type { AllocationRange, AllocationSource } from "../store/reducer";
import { allocationDaysFromOpenings } from "./allocation-days";
import { holidaySet } from "./holidays";

const HOLIDAY_COUNTRY = "SE";

export interface LoadedAllocationDays {
  days: AllocationDay[];
  source: AllocationSource;
}

/** Holiday dates in the range; empty if they cannot be fetched. */
async function holidaysInRange(api: ApiProvider, range: AllocationRange): Promise<Set<string>> {
  try {
    const holidays = await api.getHolidays(HOLIDAY_COUNTRY, range.start, range.endExclusive);
    return holidaySet(holidays);
  } catch {
    return new Set();
  }
}

/**
 * AgileDay's own per-day numbers when the report can be read; otherwise an
 * estimate worked out from the openings. Throws only if the openings fail too.
 */
export async function loadAllocationDays(
  api: ApiProvider,
  employeeId: string,
  range: AllocationRange
): Promise<LoadedAllocationDays> {
  try {
    const days = await api.getAllocationDays(employeeId, range.start, range.endExclusive);
    return { days, source: "agileday" };
  } catch {
    // The report can be refused (role) or fail; estimate from openings instead.
  }

  const [openings, holidays] = await Promise.all([
    api.getAllocations(employeeId),
    holidaysInRange(api, range),
  ]);
  const days = allocationDaysFromOpenings(openings, range.start, range.endExclusive, holidays);
  return { days, source: "estimate" };
}
