import { describe, expect, it, vi } from "vitest";

import type { ApiProvider } from "../../api/provider";
import type { Allocation, AllocationDay, Holiday } from "../../api/types";
import { loadAllocationDays } from "../load-allocation-days";

// Mon 2026-12-21 .. Sun 2026-12-27: Christmas Eve and Christmas Day fall on Thu/Fri
const CHRISTMAS_WEEK = { start: "2026-12-21", endExclusive: "2026-12-28" };

const HALF_TIME_OPENING: Allocation = {
  projectId: "p1",
  projectName: "Project One",
  startDate: "2026-12-01",
  endDate: "2026-12-31",
  percentage: 50,
  hours: 0,
  allocationMode: "allocation",
  periods: [{ startDate: "2026-12-01", percentage: 50 }],
};

const CHRISTMAS_HOLIDAYS: Holiday[] = [
  { date: "2026-12-24", name: "Julafton" },
  { date: "2026-12-25", name: "Juldagen" },
];

const REPORT_DAY: AllocationDay = {
  date: "2026-12-21",
  projectId: "p1",
  projectName: "Project One",
  openingId: "o1",
  minutes: 240,
};

interface FakeApiOptions {
  report?: () => Promise<AllocationDay[]>;
  holidays?: () => Promise<Holiday[]>;
}

function fakeApi(options: FakeApiOptions = {}) {
  const report = options.report ?? (() => Promise.resolve([REPORT_DAY]));
  const holidays = options.holidays ?? (() => Promise.resolve(CHRISTMAS_HOLIDAYS));
  const fake = {
    getAllocationDays: vi.fn<() => Promise<AllocationDay[]>>(report),
    getAllocations: vi.fn<() => Promise<Allocation[]>>(() => Promise.resolve([HALF_TIME_OPENING])),
    getHolidays: vi.fn<() => Promise<Holiday[]>>(holidays),
  };
  const api = fake as unknown as ApiProvider;
  return { api, fake };
}

function refused(): Promise<never> {
  return Promise.reject(new Error("AgileDay API error 403: Forbidden"));
}

describe("loadAllocationDays", () => {
  it("uses AgileDay's report when it can be read", async () => {
    const { api, fake } = fakeApi();

    const loaded = await loadAllocationDays(api, "emp-1", CHRISTMAS_WEEK);

    expect(loaded).toEqual({ days: [REPORT_DAY], source: "agileday" });
    expect(fake.getAllocationDays).toHaveBeenCalledWith("emp-1", "2026-12-21", "2026-12-28");
    expect(fake.getAllocations).not.toHaveBeenCalled();
    expect(fake.getHolidays).not.toHaveBeenCalled();
  });

  it("estimates from openings with the range's own holidays when the report fails", async () => {
    const { api, fake } = fakeApi({ report: refused });

    const loaded = await loadAllocationDays(api, "emp-1", CHRISTMAS_WEEK);

    expect(loaded.source).toBe("estimate");
    expect(fake.getHolidays).toHaveBeenCalledWith("SE", "2026-12-21", "2026-12-28");
    // Mon–Wed only: Thu 24 and Fri 25 are holidays, the weekend is skipped
    const dates = loaded.days.map((d) => d.date);
    expect(dates).toEqual(["2026-12-21", "2026-12-22", "2026-12-23"]);
    expect(loaded.days.every((d) => d.minutes === 240)).toBe(true);
  });

  it("still estimates, counting every weekday, when holidays cannot be fetched", async () => {
    const { api } = fakeApi({ report: refused, holidays: refused });

    const loaded = await loadAllocationDays(api, "emp-1", CHRISTMAS_WEEK);

    expect(loaded.source).toBe("estimate");
    expect(loaded.days).toHaveLength(5);
  });

  it("throws when both the report and the openings fail", async () => {
    const { api, fake } = fakeApi({ report: refused });
    fake.getAllocations.mockImplementationOnce(refused);

    await expect(loadAllocationDays(api, "emp-1", CHRISTMAS_WEEK)).rejects.toThrow(/403/);
  });
});
