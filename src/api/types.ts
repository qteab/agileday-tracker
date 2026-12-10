export type ProjectType = "INTERNAL" | "EXTERNAL" | "ABSENCE" | "IDLE";

export interface Project {
  id: string;
  name: string;
  customerName?: string;
  color: string;
  projectType?: ProjectType;
}

export interface Task {
  id: string;
  projectId: string;
  name: string;
  billable: boolean;
  active: boolean;
  /**
   * True for AgileDay's tenant-level "(global default)" task — a catalogue row
   * with no project of its own that every project may log against. Absent on
   * ordinary project-owned tasks.
   */
  defaultTemplate?: boolean;
}

export type TimeEntryStatus = "NEW" | "SAVED" | "CHANGE_REQUESTED" | "SUBMITTED" | "APPROVED";

export type SyncStatus = "synced" | "unsaved" | "pending";

export interface TimeEntry {
  id: string;
  description: string;
  projectId: string;
  projectName?: string | undefined;
  projectType?: ProjectType | undefined;
  openingId?: string | undefined;
  taskId?: string | undefined;
  date: string; // YYYY-MM-DD
  startTime: string; // ISO timestamp
  endTime?: string | undefined; // ISO timestamp (null = running)
  minutes: number;
  status: TimeEntryStatus;
  syncStatus: SyncStatus;
}

export interface Employee {
  id: string;
  name: string;
  email: string;
}

export interface AllocationPeriod {
  /** Allocation percentage (0-100) for this period */
  percentage: number;
  startDate: string;
}

export interface Allocation {
  projectId: string;
  projectName: string;
  /** Null when the opening has no allocation periods (dates are derived from them) */
  startDate: string | null;
  endDate: string | null;
  /** Overall allocation percentage */
  percentage: number;
  /** Total hours for this opening */
  hours: number;
  /** Allocation mode: "allocation" (percentage) or "hours" */
  allocationMode: string;
  /** Allocation periods with changing percentages */
  periods: AllocationPeriod[];
}

/**
 * One opening's allocated time on one day, as AgileDay calculates it
 * (working days only, public holidays already left out).
 */
export interface AllocationDay {
  date: string; // YYYY-MM-DD
  projectId: string;
  projectName: string;
  openingId: string | null;
  /** May be fractional (e.g. 183.552); round only when displaying. */
  minutes: number;
}

export interface Holiday {
  date: string; // YYYY-MM-DD
  name: string;
}
