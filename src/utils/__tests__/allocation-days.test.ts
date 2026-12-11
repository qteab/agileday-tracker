import { describe, expect, it } from "vitest";

import type { Allocation, AllocationDay } from "../../api/types";
import {
  allocatedByProject,
  allocatedMinutesOn,
  allocationDaysFromOpenings,
  allocationFetchRange,
  allocationRequestKey,
  datesBetween,
  isAllocationCacheFresh,
} from "../allocation-days";

function opening(overrides: Partial<Allocation> = {}): Allocation {
  return {
    projectId: "p1",
    projectName: "Project One",
    startDate: "2026-12-01",
    endDate: "2026-12-31",
    percentage: 50,
    hours: 0,
    allocationMode: "allocation",
    periods: [{ startDate: "2026-12-01", percentage: 50 }],
    ...overrides,
  };
}

function day(overrides: Partial<AllocationDay> = {}): AllocationDay {
  return {
    date: "2026-12-01",
    projectId: "p1",
    projectName: "Project One",
    openingId: "o1",
    minutes: 240,
    ...overrides,
  };
}

const NO_HOLIDAYS = new Set<string>();

describe("allocationDaysFromOpenings", () => {
  it("gives percentage × 8h on each weekday inside the opening", () => {
    // Mon 2026-12-07 .. Sun 2026-12-13
    const days = allocationDaysFromOpenings([opening()], "2026-12-07", "2026-12-14", NO_HOLIDAYS);

    expect(days.map((d) => d.date)).toEqual([
      "2026-12-07",
      "2026-12-08",
      "2026-12-09",
      "2026-12-10",
      "2026-12-11",
    ]);
    expect(days.every((d) => d.minutes === 240)).toBe(true);
  });

  it("leaves public holidays out, as AgileDay does", () => {
    const holidays = new Set(["2026-12-24", "2026-12-25"]);

    const days = allocationDaysFromOpenings([opening()], "2026-12-21", "2026-12-28", holidays);

    expect(days.map((d) => d.date)).toEqual(["2026-12-21", "2026-12-22", "2026-12-23"]);
  });

  it("only counts days between the opening's start and end", () => {
    const short = opening({ startDate: "2026-12-09", endDate: "2026-12-10" });

    const days = allocationDaysFromOpenings([short], "2026-12-07", "2026-12-14", NO_HOLIDAYS);

    expect(days.map((d) => d.date)).toEqual(["2026-12-09", "2026-12-10"]);
  });

  it("uses the latest period that has started", () => {
    const changing = opening({
      periods: [
        { startDate: "2026-12-08", percentage: 100 },
        { startDate: "2026-12-01", percentage: 50 },
      ],
    });

    const days = allocationDaysFromOpenings([changing], "2026-12-07", "2026-12-09", NO_HOLIDAYS);

    expect(days.map((d) => d.minutes)).toEqual([240, 480]);
  });

  it("skips openings without dates and days with zero or invalid percentage", () => {
    const undated = opening({ startDate: null, endDate: null });
    const zero = opening({
      projectId: "p2",
      periods: [{ startDate: "2026-12-01", percentage: 0 }],
    });
    const broken = opening({
      projectId: "p3",
      periods: [{ startDate: "2026-12-01", percentage: Number.NaN }],
    });

    const days = allocationDaysFromOpenings(
      [undated, zero, broken],
      "2026-12-07",
      "2026-12-14",
      NO_HOLIDAYS
    );

    expect(days).toEqual([]);
  });

  it("does not reorder the caller's periods", () => {
    const periods = [
      { startDate: "2026-12-08", percentage: 100 },
      { startDate: "2026-12-01", percentage: 50 },
    ];

    allocationDaysFromOpenings([opening({ periods })], "2026-12-07", "2026-12-09", NO_HOLIDAYS);

    expect(periods[0]?.startDate).toBe("2026-12-08");
  });
});

describe("allocatedMinutesOn", () => {
  it("sums every opening on the given dates and ignores the rest", () => {
    const days = [
      day({ date: "2026-12-01", minutes: 100 }),
      day({ date: "2026-12-01", projectId: "p2", minutes: 50 }),
      day({ date: "2026-12-02", minutes: 30 }),
      day({ date: "2026-12-09", minutes: 999 }),
    ];

    const minutes = allocatedMinutesOn(days, ["2026-12-01", "2026-12-02"]);

    expect(minutes).toBe(180);
  });

  it("sums fractional minutes before rounding once", () => {
    const days = Array.from({ length: 23 }, (_, i) =>
      day({ date: `2026-12-${String(i + 1).padStart(2, "0")}`, minutes: 183.552 })
    );
    const dates = days.map((d) => d.date);

    // 23 × 183.552 = 4221.696 → 4222. Rounding each day first would give 23 × 184 = 4232.
    expect(allocatedMinutesOn(days, dates)).toBe(4222);
  });
});

describe("allocatedByProject", () => {
  it("merges openings on the same project into one row, in range only", () => {
    const days = [
      day({ date: "2026-12-01", openingId: "o1", minutes: 100.4 }),
      day({ date: "2026-12-01", openingId: "o2", minutes: 50.4 }),
      day({ date: "2026-12-02", projectId: "p2", projectName: "Two", minutes: 60 }),
      day({ date: "2027-01-04", minutes: 999 }),
    ];

    const rows = allocatedByProject(days, "2026-12-01", "2026-12-31");

    expect(rows).toEqual([
      { projectId: "p1", projectName: "Project One", minutes: 151 },
      { projectId: "p2", projectName: "Two", minutes: 60 },
    ]);
  });

  it("drops projects that round to zero minutes", () => {
    const rows = allocatedByProject([day({ minutes: 0.2 })], "2026-12-01", "2026-12-31");

    expect(rows).toEqual([]);
  });
});

describe("allocationFetchRange", () => {
  it("covers the whole month when the week is inside it", () => {
    // Wed 2026-12-09
    const range = allocationFetchRange(new Date(2026, 11, 9, 10));

    expect(range).toEqual({ start: "2026-12-01", endExclusive: "2027-01-01" });
  });

  it("reaches back into the previous month when the week starts there", () => {
    // Wed 2026-12-02, its week starts Mon 2026-11-30
    const range = allocationFetchRange(new Date(2026, 11, 2, 10));

    expect(range).toEqual({ start: "2026-11-30", endExclusive: "2027-01-01" });
  });

  it("reaches into the next month when the week ends there", () => {
    // Wed 2026-12-30, its week ends Sun 2027-01-03
    const range = allocationFetchRange(new Date(2026, 11, 30, 10));

    expect(range).toEqual({ start: "2026-12-01", endExclusive: "2027-01-04" });
  });
});

describe("datesBetween", () => {
  it("lists every date in an inclusive range, across a year boundary", () => {
    expect(datesBetween("2026-12-30", "2027-01-02")).toEqual([
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
    ]);
  });
});

describe("allocationRequestKey", () => {
  it("differs when the range or the employee changes", () => {
    const december = { start: "2026-11-30", endExclusive: "2027-01-04" };
    const january = { start: "2026-12-28", endExclusive: "2027-02-01" };

    const base = allocationRequestKey("emp-1", december);

    expect(allocationRequestKey("emp-1", december)).toBe(base);
    expect(allocationRequestKey("emp-1", january)).not.toBe(base);
    expect(allocationRequestKey("emp-2", december)).not.toBe(base);
  });
});

describe("isAllocationCacheFresh", () => {
  const RANGE = { start: "2026-11-30", endExclusive: "2027-01-04" };
  const HOUR = 60 * 60 * 1000;
  const TTL = 24 * HOUR;
  const FETCHED_AT = 1_000_000_000;

  it("is fresh for the same range inside the TTL", () => {
    const nowMs = FETCHED_AT + HOUR;
    expect(isAllocationCacheFresh(RANGE, FETCHED_AT, RANGE, nowMs, TTL)).toBe(true);
  });

  it("is stale once the TTL has passed", () => {
    const nowMs = FETCHED_AT + TTL;
    expect(isAllocationCacheFresh(RANGE, FETCHED_AT, RANGE, nowMs, TTL)).toBe(false);
  });

  it("is stale when the week or month has moved on", () => {
    const nextRange = { start: "2026-12-28", endExclusive: "2027-02-01" };
    const nowMs = FETCHED_AT + HOUR;
    expect(isAllocationCacheFresh(RANGE, FETCHED_AT, nextRange, nowMs, TTL)).toBe(false);
  });

  it("is stale when nothing has been fetched yet", () => {
    expect(isAllocationCacheFresh(null, null, RANGE, FETCHED_AT, TTL)).toBe(false);
  });
});
