import { describe, expect, it } from "vitest";

import { isEntryLocked, isEntryLockedInList } from "../entry-lock";

describe("isEntryLocked", () => {
  it("locks APPROVED whether or not auto-submit is on", () => {
    expect(isEntryLocked({ status: "APPROVED" }, false)).toBe(true);
    expect(isEntryLocked({ status: "APPROVED" }, true)).toBe(true);
  });

  it("locks SUBMITTED only when auto-submit is off", () => {
    expect(isEntryLocked({ status: "SUBMITTED" }, false)).toBe(true);
    expect(isEntryLocked({ status: "SUBMITTED" }, true)).toBe(false);
  });

  it("never locks an editable status", () => {
    for (const status of ["NEW", "SAVED", "CHANGE_REQUESTED"] as const) {
      expect(isEntryLocked({ status }, false)).toBe(false);
      expect(isEntryLocked({ status }, true)).toBe(false);
    }
  });
});

describe("isEntryLockedInList", () => {
  // Monday 2026-11-30. Last week is 2026-11-23..2026-11-29.
  const now = new Date("2026-11-30T12:00:00");

  it("keeps a submitted entry in the current week editable under auto-submit", () => {
    expect(isEntryLockedInList({ status: "SUBMITTED", date: "2026-11-30" }, true, now)).toBe(false);
    expect(isEntryLockedInList({ status: "SUBMITTED", date: "2026-12-06" }, true, now)).toBe(false);
  });

  it("locks a submitted entry from an earlier week even under auto-submit", () => {
    expect(isEntryLockedInList({ status: "SUBMITTED", date: "2026-11-29" }, true, now)).toBe(true);
    expect(isEntryLockedInList({ status: "SUBMITTED", date: "2026-11-23" }, true, now)).toBe(true);
  });

  it("locks a submitted entry with auto-submit off, whatever the week", () => {
    expect(isEntryLockedInList({ status: "SUBMITTED", date: "2026-11-30" }, false, now)).toBe(true);
    expect(isEntryLockedInList({ status: "SUBMITTED", date: "2026-11-23" }, false, now)).toBe(true);
  });

  it("always locks APPROVED", () => {
    expect(isEntryLockedInList({ status: "APPROVED", date: "2026-11-30" }, true, now)).toBe(true);
  });

  it("leaves unsubmitted entries from earlier weeks editable", () => {
    for (const status of ["NEW", "SAVED", "CHANGE_REQUESTED"] as const) {
      expect(isEntryLockedInList({ status, date: "2026-11-23" }, true, now)).toBe(false);
      expect(isEntryLockedInList({ status, date: "2026-11-23" }, false, now)).toBe(false);
    }
  });
});
