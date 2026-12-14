import { describe, it, expect } from "vitest";

import type { TimeEntry } from "../../api/types";
import type { TimerState } from "../../store/reducer";
import { findRunningEntry } from "../running-entry";

const START = "2026-12-14T09:00:00";

function makeEntry(overrides: Partial<TimeEntry> = {}): TimeEntry {
  return {
    id: "e1",
    description: "- Fix login",
    projectId: "p1",
    taskId: "t1",
    date: "2026-12-14",
    startTime: START,
    minutes: 30,
    status: "SAVED",
    syncStatus: "synced",
    ...overrides,
  };
}

function makeTimer(overrides: Partial<TimerState> = {}): TimerState {
  return { isRunning: true, projectId: "p1", taskId: "t1", startTime: START, ...overrides };
}

describe("findRunningEntry", () => {
  it("finds the entry for the timer's project, task and start date", () => {
    const entry = makeEntry();
    const entries = [makeEntry({ id: "other", taskId: "t2" }), entry];
    expect(findRunningEntry(makeTimer(), entries)).toBe(entry);
  });

  it("ignores the same project and task on another day", () => {
    const entries = [makeEntry({ date: "2026-12-13" })];
    expect(findRunningEntry(makeTimer(), entries)).toBeNull();
  });

  it("returns null when no timer is running", () => {
    expect(findRunningEntry(makeTimer({ isRunning: false }), [makeEntry()])).toBeNull();
  });

  it("returns null for a ClickUp task timer, which writes to its own line", () => {
    const timer = makeTimer({ clickupTask: { id: "cu1", name: "Checkout" } });
    expect(findRunningEntry(timer, [makeEntry()])).toBeNull();
  });
});
