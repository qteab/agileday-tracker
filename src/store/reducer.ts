import {
  markSynced,
  upsertAccount,
  type ClickUpStored,
  type ClickUpTask,
  type ClickUpAccount,
  type ClickUpTimeEntry,
} from "../api/clickup";
import type { AllocationDay, Employee, Holiday, Project, Task, TimeEntry } from "../api/types";
import { DEFAULT_DISPLAY_PREFS, type DisplayPrefs } from "./display-store";
import type { FlexConfig } from "./flex-store";
import { mergeUnsaved } from "./unsaved-store";
import type { VacationConfig } from "./vacation-store";

export interface AllocationRange {
  start: string; // YYYY-MM-DD
  endExclusive: string; // YYYY-MM-DD, the day after the last day
}

export type AllocationSource = "agileday" | "estimate";

export interface TimerState {
  isRunning: boolean;
  projectId: string | null;
  taskId: string | null;
  startTime: string | null; // ISO timestamp
  /** Set when tracking a ClickUp task on the project+task card. `timerId` is
   * the ClickUp timer when it was started in ClickUp and adopted here. */
  clickupTask?: (ClickUpTask & { timerId?: string }) | null;
}

export interface InactivityState {
  /** System idle seconds reported by Rust; 0 while the user is active. */
  idleSeconds: number;
  /** True while idle has crossed the configured threshold. */
  isAway: boolean;
  /** Set when the user returns from an away period; holds the frozen away
   * duration awaiting a Discard/Keep decision. Null when nothing is pending. */
  pendingReturn: { awaySeconds: number } | null;
}

export interface AppState {
  employee: Employee | null;
  projects: Project[];
  myProjectIds: string[];
  projectOpeningMap: Record<string, string>;
  tasks: Task[];
  /** Per-task billable flag, used to render billable indicators on entries. */
  taskBillableById: Record<string, boolean>;
  /**
   * Per-project billable fallback: true when the project has at least one
   * billable task. Used for entries whose task can't be resolved (e.g. entries
   * derived from the timesheet summary, which carries no task id).
   */
  projectBillableById: Record<string, boolean>;
  /** Per-task display name, cached across project switches so the menu bar can show the task while paused. */
  taskNamesById: Record<string, string>;
  entries: TimeEntry[];
  /** Allocated time per day per opening, for `allocationRange`. */
  allocationDays: AllocationDay[];
  /** The dates `allocationDays` covers; null until the first fetch. */
  allocationRange: AllocationRange | null;
  /**
   * "agileday" when the days come from AgileDay's allocation report,
   * "estimate" when the report could not be read and they were worked out
   * from the openings instead.
   */
  allocationSource: AllocationSource | null;
  allocationsFetchedAt: number | null;
  timer: TimerState;
  /** What the last stopped timer tracked, so tray Continue resumes it —
   * including its ClickUp task, which the entries alone can't tell. */
  lastTimer: Pick<TimerState, "projectId" | "taskId" | "clickupTask"> | null;
  flexConfig: FlexConfig | null;
  vacationConfig: VacationConfig | null;
  /** Entries fetched before the 30-day window, back to the earliest
   * configured start date (flex and/or vacation). */
  flexEntries: TimeEntry[] | null;
  holidays: Holiday[];
  displayPrefs: DisplayPrefs;
  inactivity: InactivityState;
  /** ClickUp connection + sync bookkeeping (persisted); null = not connected. */
  clickup: ClickUpStored | null;
  /** The user's ClickUp time entries for the list window; null until loaded. */
  clickupEntries: ClickUpTimeEntry[] | null;
  /** Timer running in ClickUp itself, if any. */
  clickupRunning: ClickUpTimeEntry | null;
  loading: boolean;
  error: string | null;
}

export const initialState: AppState = {
  employee: null,
  projects: [],
  myProjectIds: [],
  projectOpeningMap: {},
  tasks: [],
  taskBillableById: {},
  projectBillableById: {},
  taskNamesById: {},
  entries: [],
  allocationDays: [],
  allocationRange: null,
  allocationSource: null,
  allocationsFetchedAt: null,
  timer: {
    isRunning: false,
    projectId: null,
    taskId: null,
    startTime: null,
    clickupTask: null,
  },
  lastTimer: null,
  flexConfig: null,
  vacationConfig: null,
  flexEntries: null,
  holidays: [],
  displayPrefs: DEFAULT_DISPLAY_PREFS,
  inactivity: { idleSeconds: 0, isAway: false, pendingReturn: null },
  clickup: null,
  clickupEntries: null,
  clickupRunning: null,
  loading: false,
  error: null,
};

export type AppAction =
  | { type: "SET_EMPLOYEE"; payload: Employee }
  | { type: "SET_PROJECTS"; payload: Project[] }
  | { type: "SET_MY_PROJECT_IDS"; payload: string[] }
  | { type: "SET_PROJECT_OPENING_MAP"; payload: Record<string, string> }
  | { type: "SET_TASKS"; payload: Task[] }
  | { type: "MERGE_TASK_BILLABLE"; payload: Record<string, boolean> }
  | { type: "MERGE_PROJECT_BILLABLE"; payload: Record<string, boolean> }
  | { type: "MERGE_TASK_NAMES"; payload: Record<string, string> }
  /** Replace entries with a fresh load; entries whose save failed are kept. */
  | { type: "SET_ENTRIES"; payload: TimeEntry[] }
  /** Bring back unsaved entries persisted by a previous run. */
  | { type: "RESTORE_UNSAVED"; payload: TimeEntry[] }
  /** Drop every entry, unsaved ones included (logout). */
  | { type: "CLEAR_ENTRIES" }
  | {
      type: "SET_ALLOCATIONS";
      payload: {
        days: AllocationDay[];
        range: AllocationRange;
        source: AllocationSource;
        fetchedAt: number;
      };
    }
  | { type: "CLEAR_ALLOCATIONS" }
  | { type: "ADD_ENTRY"; payload: TimeEntry }
  | { type: "UPDATE_ENTRY"; payload: { id: string; updates: Partial<TimeEntry> } }
  | { type: "DELETE_ENTRY"; payload: string }
  | { type: "SET_TIMER"; payload: Partial<TimerState> }
  /** `stopped`: the session was saved, so remember it for Continue. */
  | { type: "RESET_TIMER"; stopped?: boolean }
  | { type: "SET_FLEX_CONFIG"; payload: FlexConfig | null }
  | { type: "SET_VACATION_CONFIG"; payload: VacationConfig | null }
  | { type: "SET_FLEX_ENTRIES"; payload: TimeEntry[] | null }
  | { type: "SET_HOLIDAYS"; payload: Holiday[] }
  | { type: "SET_DISPLAY_PREFS"; payload: DisplayPrefs }
  | { type: "SET_INACTIVITY"; payload: { idleSeconds: number; isAway: boolean } }
  | { type: "RESOLVE_RETURN" }
  | { type: "SET_CLICKUP"; payload: ClickUpStored | null }
  | { type: "SET_CLICKUP_ACCOUNT"; payload: ClickUpAccount }
  | { type: "REMOVE_CLICKUP_ACCOUNT"; payload: { token: string } }
  | { type: "MARK_CLICKUP_SYNCED"; payload: Pick<ClickUpTimeEntry, "id" | "start">[] }
  | { type: "SET_CLICKUP_ENTRIES"; payload: ClickUpTimeEntry[] | null }
  | { type: "ADD_CLICKUP_ENTRY"; payload: ClickUpTimeEntry }
  | { type: "REMOVE_CLICKUP_ENTRIES"; payload: string[] }
  | { type: "SET_CLICKUP_RUNNING"; payload: ClickUpTimeEntry | null }
  | { type: "SET_LOADING"; payload: boolean }
  | { type: "SET_ERROR"; payload: string | null };

export function appReducer(state: AppState, action: AppAction): AppState {
  switch (action.type) {
    case "SET_EMPLOYEE":
      return { ...state, employee: action.payload };
    case "SET_PROJECTS":
      return { ...state, projects: action.payload };
    case "SET_MY_PROJECT_IDS":
      return { ...state, myProjectIds: action.payload };
    case "SET_PROJECT_OPENING_MAP":
      return { ...state, projectOpeningMap: action.payload };
    case "SET_TASKS":
      return { ...state, tasks: action.payload };
    case "MERGE_TASK_BILLABLE":
      return {
        ...state,
        taskBillableById: { ...state.taskBillableById, ...action.payload },
      };
    case "MERGE_PROJECT_BILLABLE":
      return {
        ...state,
        projectBillableById: { ...state.projectBillableById, ...action.payload },
      };
    case "MERGE_TASK_NAMES":
      return {
        ...state,
        taskNamesById: { ...state.taskNamesById, ...action.payload },
      };
    case "SET_ENTRIES":
      return {
        ...state,
        entries: mergeUnsaved(
          action.payload,
          state.entries.filter((e) => e.syncStatus === "unsaved")
        ),
      };
    case "RESTORE_UNSAVED":
      return { ...state, entries: mergeUnsaved(state.entries, action.payload) };
    case "CLEAR_ENTRIES":
      return { ...state, entries: [] };
    case "SET_ALLOCATIONS":
      return {
        ...state,
        allocationDays: action.payload.days,
        allocationRange: action.payload.range,
        allocationSource: action.payload.source,
        allocationsFetchedAt: action.payload.fetchedAt,
      };
    case "CLEAR_ALLOCATIONS":
      return {
        ...state,
        allocationDays: [],
        allocationRange: null,
        allocationSource: null,
        allocationsFetchedAt: null,
      };
    case "ADD_ENTRY":
      return { ...state, entries: [action.payload, ...state.entries] };
    case "UPDATE_ENTRY":
      return {
        ...state,
        entries: state.entries.map((e) =>
          e.id === action.payload.id ? { ...e, ...action.payload.updates } : e
        ),
      };
    case "DELETE_ENTRY":
      return {
        ...state,
        entries: state.entries.filter((e) => e.id !== action.payload),
      };
    case "SET_TIMER":
      return { ...state, timer: { ...state.timer, ...action.payload } };
    case "RESET_TIMER": {
      if (!action.stopped) return { ...state, timer: initialState.timer };
      const { projectId, taskId, clickupTask } = state.timer;
      // The adopted ClickUp timer is stopped with this session; never resume it.
      let task: ClickUpTask | null = null;
      if (clickupTask) {
        const { timerId: _timerId, ...rest } = clickupTask;
        task = rest;
      }
      return {
        ...state,
        timer: initialState.timer,
        lastTimer: { projectId, taskId, clickupTask: task },
      };
    }
    case "SET_FLEX_CONFIG":
      return { ...state, flexConfig: action.payload };
    case "SET_VACATION_CONFIG":
      return { ...state, vacationConfig: action.payload };
    case "SET_FLEX_ENTRIES":
      return { ...state, flexEntries: action.payload };
    case "SET_HOLIDAYS":
      return { ...state, holidays: action.payload };
    case "SET_DISPLAY_PREFS":
      return { ...state, displayPrefs: action.payload };
    case "SET_INACTIVITY": {
      const prev = state.inactivity;
      // Returning from an away period (away→active) freezes the away duration
      // and raises a Discard/Keep prompt. Any input resets idle to 0 on the
      // Rust side, so the prior idleSeconds is the value to discard.
      const justReturned = prev.isAway && !action.payload.isAway && prev.idleSeconds > 0;
      return {
        ...state,
        inactivity: {
          idleSeconds: action.payload.idleSeconds,
          isAway: action.payload.isAway,
          pendingReturn: justReturned ? { awaySeconds: prev.idleSeconds } : prev.pendingReturn,
        },
      };
    }
    case "RESOLVE_RETURN":
      return {
        ...state,
        inactivity: { ...state.inactivity, pendingReturn: null },
      };
    case "SET_CLICKUP":
      return { ...state, clickup: action.payload };
    case "SET_CLICKUP_ACCOUNT": {
      const clickup = upsertAccount(state.clickup, action.payload);
      // Unchanged on most syncs — keep the same object so nothing re-renders,
      // re-persists, or rebuilds the client.
      return JSON.stringify(clickup) === JSON.stringify(state.clickup)
        ? state
        : { ...state, clickup };
    }
    case "REMOVE_CLICKUP_ACCOUNT": {
      const accounts = (state.clickup?.config.accounts ?? []).filter(
        (a) => a.token !== action.payload.token
      );
      return {
        ...state,
        clickup:
          accounts.length > 0 && state.clickup ? { ...state.clickup, config: { accounts } } : null,
      };
    }
    case "MARK_CLICKUP_SYNCED":
      if (!state.clickup) return state;
      return {
        ...state,
        clickup: { ...state.clickup, sync: markSynced(state.clickup.sync, action.payload) },
      };
    case "SET_CLICKUP_ENTRIES":
      return { ...state, clickupEntries: action.payload };
    case "ADD_CLICKUP_ENTRY":
      // Replace by id: a refetch may already hold the entry just created.
      return {
        ...state,
        clickupEntries: [
          ...(state.clickupEntries ?? []).filter((e) => e.id !== action.payload.id),
          action.payload,
        ],
      };
    case "REMOVE_CLICKUP_ENTRIES":
      return {
        ...state,
        clickupEntries: state.clickupEntries?.filter((e) => !action.payload.includes(e.id)) ?? null,
      };
    case "SET_CLICKUP_RUNNING":
      return { ...state, clickupRunning: action.payload };
    case "SET_LOADING":
      return { ...state, loading: action.payload };
    case "SET_ERROR":
      return { ...state, error: action.payload };
    default:
      return state;
  }
}
