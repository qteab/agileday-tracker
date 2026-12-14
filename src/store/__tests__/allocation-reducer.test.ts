import { describe, expect, it } from "vitest";

import type { AllocationDay } from "../../api/types";
import { appReducer, initialState } from "../reducer";

const DAY: AllocationDay = {
  date: "2026-12-01",
  projectId: "p1",
  projectName: "Project One",
  openingId: "o1",
  minutes: 183.552,
};

describe("allocation reducer", () => {
  it("SET_ALLOCATIONS stores the days, their range, source and fetch time", () => {
    const next = appReducer(initialState, {
      type: "SET_ALLOCATIONS",
      payload: {
        days: [DAY],
        range: { start: "2026-12-01", endExclusive: "2027-01-01" },
        source: "agileday",
        fetchedAt: 1000,
      },
    });

    expect(next.allocationDays).toEqual([DAY]);
    expect(next.allocationRange).toEqual({ start: "2026-12-01", endExclusive: "2027-01-01" });
    expect(next.allocationSource).toBe("agileday");
    expect(next.allocationsFetchedAt).toBe(1000);
  });

  it("CLEAR_ALLOCATIONS forgets everything so the next sign-in fetches fresh", () => {
    const loaded = appReducer(initialState, {
      type: "SET_ALLOCATIONS",
      payload: {
        days: [DAY],
        range: { start: "2026-12-01", endExclusive: "2027-01-01" },
        source: "estimate",
        fetchedAt: 1000,
      },
    });

    const cleared = appReducer(loaded, { type: "CLEAR_ALLOCATIONS" });

    expect(cleared.allocationDays).toEqual([]);
    expect(cleared.allocationRange).toBeNull();
    expect(cleared.allocationSource).toBeNull();
    expect(cleared.allocationsFetchedAt).toBeNull();
  });
});
