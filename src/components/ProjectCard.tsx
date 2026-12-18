import { useState, useEffect, useRef, useCallback, useMemo } from "react";

import { isClickupOnly, nonClickupLines, parseClickupLine } from "../api/clickup";
import type { ProjectType, TimeEntry } from "../api/types";
import { useNow } from "../hooks/useNow";
import { useTimer, formatTime, formatMinutes } from "../hooks/useTimer";
import { posthogClient } from "../posthog";
import { useApp, useApi } from "../store/context";
import { splitDescriptions, joinDescriptions } from "../utils/descriptions";
import { isEntryLockedInList } from "../utils/entry-lock";
import { ClaudeIcon } from "./ClaudeIcon";
import { ClaudeTimerSuggestion } from "./ClaudeTimerSuggestion";
import { Collapsible } from "./Collapsible";
import {
  parseDurationInput,
  formatDurationInput,
  computeRunningTimeEdit,
  isLocalOnlyEntry,
  usedTaskIds,
} from "./entry-edit";
import { Modal } from "./Modal";
import { ProjectPicker } from "./ProjectPicker";
import { TaskPicker } from "./TaskPicker";

export { splitDescriptions, joinDescriptions };

/** Status dot: green for active/external, purple for internal, intense for absence/idle. */
export function projectDotColor(projectType: ProjectType | undefined): string {
  if (projectType === "ABSENCE" || projectType === "IDLE") return "bg-primary-light";
  if (projectType === "INTERNAL") return "bg-primary";
  return "bg-[#18a058]";
}

/** Padlock shown with the "Submitted in AgileDay" label. */
export function LockIcon() {
  return (
    <svg
      width="10"
      height="10"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0"
    >
      <rect x="4" y="11" width="16" height="11" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

/** Tag icon shown before a task name. */
export function TaskIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0 text-text-subtle"
    >
      <path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z" />
      <circle cx="7.5" cy="7.5" r="1.2" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** POST-or-PATCH the entry with overridden fields (description and/or minutes). */
export function usePersistEntry(entry: TimeEntry) {
  const { state, dispatch } = useApp();
  const api = useApi();
  return useCallback(
    async (overrides: { description?: string; minutes?: number }) => {
      dispatch({
        type: "UPDATE_ENTRY",
        payload: { id: entry.id, updates: { ...overrides, syncStatus: "pending" } },
      });

      try {
        if (!state.employee) throw new Error("Not signed in");
        const saved = await api.createTimeEntry(state.employee.id, {
          description: overrides.description ?? entry.description,
          projectId: entry.projectId,
          projectName: entry.projectName,
          openingId: entry.openingId,
          taskId: entry.taskId,
          date: entry.date,
          startTime: entry.startTime,
          minutes: overrides.minutes ?? entry.minutes,
          status: entry.status,
        });
        dispatch({
          type: "UPDATE_ENTRY",
          payload: {
            id: entry.id,
            updates: {
              id: saved.id,
              description: saved.description,
              minutes: saved.minutes,
              status: saved.status,
              syncStatus: "synced",
            },
          },
        });
        posthogClient?.capture("time_entry_updated", {
          description_changed: overrides.description !== undefined,
          minutes_changed: overrides.minutes !== undefined,
        });
      } catch {
        dispatch({
          type: "UPDATE_ENTRY",
          payload: { id: entry.id, updates: { syncStatus: "unsaved" } },
        });
      }
    },
    [api, dispatch, entry, state.employee]
  );
}

interface ProjectCardProps {
  entry: TimeEntry;
  isToday: boolean;
  /** Start collapsed, per the list's auto-collapse preference. */
  autoCollapsed?: boolean;
  /** Set when the entry's ClickUp lines render as their own cards: the minutes
   * those cards hold. This card then shows and edits only the rest. */
  clickupMinutes?: number;
}

type EditMode = "none" | "time" | "project" | "task" | "delete" | "discard";

export function ProjectCard({
  entry,
  isToday,
  autoCollapsed = false,
  clickupMinutes,
}: ProjectCardProps) {
  const { state, dispatch, resync, claude } = useApp();
  const api = useApi();
  const {
    isRunning,
    projectId: timerProjectId,
    taskId: timerTaskId,
    clickupTask: timerClickupTask,
    elapsed,
    startForCard,
    stop,
  } = useTimer();

  const project = state.projects.find((p) => p.id === entry.projectId);
  const taskName = entry.taskId ? state.taskNamesById[entry.taskId] : undefined;
  const now = useNow();
  const isSubmitted = isEntryLockedInList(entry, state.displayPrefs.autoSubmit, now);
  const isEditable = !isSubmitted && entry.syncStatus !== "pending";

  const isThisRunning =
    isRunning &&
    timerProjectId === entry.projectId &&
    (timerTaskId ?? null) === (entry.taskId ?? null) &&
    !timerClickupTask &&
    isToday;

  // With split-out ClickUp cards, this card owns the non-ClickUp lines and the
  // minutes left over; the ClickUp lines and minutes ride along on every save.
  const split = clickupMinutes !== undefined;
  const ownLines = useCallback(
    (desc: string) => (split ? nonClickupLines(desc) : splitDescriptions(desc)),
    [split]
  );
  const clickupLines = useMemo(
    () => (split ? splitDescriptions(entry.description).filter((l) => parseClickupLine(l)) : []),
    [split, entry.description]
  );
  const cuMinutes = clickupMinutes ?? 0;
  const ownMinutes = Math.max(0, entry.minutes - cuMinutes);

  // Project/task are editable on any non-submitted card. When the card's timer
  // is running, the timer state is re-pointed to the new project/task so it
  // keeps counting on the re-categorized entry (see handleProject/TaskSelect).
  const canEditMeta = isEditable;

  // Descriptions state for inline editing
  const [descriptions, setDescriptions] = useState(() => ownLines(entry.description));
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  // Re-sync descriptions when the entry changes from the server or editing ends.
  const [descSync, setDescSync] = useState({
    description: entry.description,
    editingIndex,
    ownLines,
  });
  if (
    descSync.description !== entry.description ||
    descSync.editingIndex !== editingIndex ||
    descSync.ownLines !== ownLines
  ) {
    setDescSync({ description: entry.description, editingIndex, ownLines });
    if (editingIndex === null) setDescriptions(ownLines(entry.description));
  }
  const editRef = useRef<HTMLSpanElement>(null);

  // Collapsed cards keep the header (project, task, description count, time)
  // and animate everything below it away. The auto-collapse preference sets the
  // baseline; toggling the card overrides it until the preference changes.
  // A running card forces itself open so its descriptions stay in view. Otherwise a changed preference drops any manual override and
  // the card falls back to the new baseline.
  const [collapseOverride, setCollapseOverride] = useState<boolean | null>(
    isThisRunning ? false : null
  );
  const [collapseSync, setCollapseSync] = useState({ isThisRunning, autoCollapsed });
  if (
    collapseSync.isThisRunning !== isThisRunning ||
    collapseSync.autoCollapsed !== autoCollapsed
  ) {
    setCollapseSync({ isThisRunning, autoCollapsed });
    setCollapseOverride(isThisRunning ? false : null);
  }
  const collapsed = collapseOverride ?? autoCollapsed;
  const setCollapsed = setCollapseOverride;

  // Inline field editing (time / project / task / delete-confirm)
  const [editMode, setEditMode] = useState<EditMode>("none");
  const [timeInput, setTimeInput] = useState("");
  const timeInputRef = useRef<HTMLInputElement>(null);
  // Value the time editor was seeded with — an unchanged input commits as a
  // no-op so a running timer keeps its sub-minute seconds.
  const timeSeedRef = useRef("");
  const [actionError, setActionError] = useState<string | null>(null);

  // Snapshot of the entry's project/task taken when a project change begins, so
  // cancelling (clicking outside) restores it instead of leaving a half-changed
  // entry. Cleared once a task is committed.
  const pendingRevertRef = useRef<{
    projectId: string;
    projectName?: string | undefined;
    openingId?: string | undefined;
    taskId?: string | undefined;
    wasRunning: boolean;
  } | null>(null);

  // Focus newly added description line
  useEffect(() => {
    if (editingIndex !== null && editRef.current) {
      editRef.current.focus();
    }
  }, [editingIndex]);

  // Focus the time input when it opens
  useEffect(() => {
    if (editMode === "time" && timeInputRef.current) {
      timeInputRef.current.focus();
      timeInputRef.current.select();
    }
  }, [editMode]);

  // Transitions stay off for the first paint so nothing animates on mount.
  const [animated, setAnimated] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      setAnimated(true);
    });
    return () => {
      cancelAnimationFrame(id);
    };
  }, []);
  const motion = animated
    ? "transition-all duration-200 ease-out motion-reduce:transition-none"
    : "";

  // Collapsing closes any open inline editor, which would otherwise be hidden
  // mid-edit inside the collapsed section.
  const handleCollapse = useCallback(() => {
    setEditMode("none");
    setCollapsed(true);
  }, [setCollapsed]);

  // Re-render every second while running for elapsed time display
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!isThisRunning) return;
    const id = setInterval(() => {
      setTick((t) => t + 1);
    }, 1000);
    return () => {
      clearInterval(id);
    };
  }, [isThisRunning]);

  const persistViaCreate = usePersistEntry(entry);

  const saveDescriptions = useCallback(
    async (newLines: string[]) => {
      if (joinDescriptions(newLines) === joinDescriptions(ownLines(entry.description))) return;
      await persistViaCreate({ description: joinDescriptions([...newLines, ...clickupLines]) });
    },
    [entry.description, persistViaCreate, ownLines, clickupLines]
  );

  const handleBlur = useCallback(
    (index: number, text: string) => {
      const trimmed = text.trim();
      const newLines = [...descriptions];
      if (!trimmed) {
        // Remove empty lines
        newLines.splice(index, 1);
      } else {
        newLines[index] = trimmed;
      }
      setDescriptions(newLines);
      setEditingIndex(null);
      void saveDescriptions(newLines);
    },
    [descriptions, saveDescriptions]
  );

  const handleAddDescription = useCallback(() => {
    if (!isEditable) return;
    const newLines = [...descriptions, ""];
    setDescriptions(newLines);
    setEditingIndex(newLines.length - 1);
  }, [descriptions, isEditable]);

  // Show accumulated total: entry.minutes + current session elapsed
  const totalSeconds = isThisRunning ? ownMinutes * 60 + elapsed : ownMinutes * 60;
  const displayTime = isThisRunning ? formatTime(totalSeconds) : formatMinutes(ownMinutes);

  /** Open the inline time editor seeded with the current total. */
  const openTimeEdit = useCallback(() => {
    if (!isEditable) return;
    const seed = formatDurationInput(Math.round(totalSeconds / 60));
    timeSeedRef.current = seed;
    setTimeInput(seed);
    setEditMode("time");
  }, [isEditable, totalSeconds]);

  /** Commit the inline time edit. While running, snap the clock and keep counting. */
  const commitTime = useCallback(() => {
    setEditMode("none");
    // Untouched input → treat as cancel, so a running timer keeps its seconds.
    if (timeInput === timeSeedRef.current) return;
    const mins = parseDurationInput(timeInput);
    if (mins === null) return;
    if (isThisRunning) {
      const { bankedMinutes } = computeRunningTimeEdit(mins);
      // Reset the timer start so the clock continues from the entered total.
      dispatch({ type: "SET_TIMER", payload: { startTime: new Date().toISOString() } });
      if (bankedMinutes !== ownMinutes)
        void persistViaCreate({ minutes: bankedMinutes + cuMinutes });
    } else {
      if (mins !== ownMinutes) void persistViaCreate({ minutes: mins + cuMinutes });
    }
  }, [timeInput, isThisRunning, ownMinutes, cuMinutes, dispatch, persistViaCreate]);

  // Task ids already used for this (project, date) — hidden from the inline picker
  // so changing the task can't create a duplicate entry.
  const usedTasks = useMemo(
    () => usedTaskIds(state.entries, entry.id, entry.projectId, entry.date),
    [state.entries, entry.id, entry.projectId, entry.date]
  );

  /** Change the project: update locally, clear task, then prompt for a new task. */
  const handleProjectSelect = useCallback(
    (newProjectId: string) => {
      if (newProjectId === entry.projectId) {
        setEditMode("none");
        return;
      }
      // Remember the pre-change state (only the first change in this session)
      // so cancelling can restore it.
      if (!pendingRevertRef.current) {
        pendingRevertRef.current = {
          projectId: entry.projectId,
          projectName: entry.projectName,
          openingId: entry.openingId,
          taskId: entry.taskId,
          wasRunning: isThisRunning,
        };
      }
      const newProject = state.projects.find((p) => p.id === newProjectId);
      const openingId = state.projectOpeningMap[newProjectId];
      dispatch({
        type: "UPDATE_ENTRY",
        payload: {
          id: entry.id,
          updates: {
            projectId: newProjectId,
            projectName: newProject?.name,
            openingId,
            taskId: undefined,
          },
        },
      });
      // If this card's timer is running, re-point it to the new project so it
      // keeps counting (task cleared until the user picks one below).
      if (isThisRunning) {
        dispatch({ type: "SET_TIMER", payload: { projectId: newProjectId, taskId: null } });
      }
      // Force a task selection for the new project before persisting.
      setEditMode("task");
    },
    [
      entry.id,
      entry.projectId,
      entry.projectName,
      entry.openingId,
      entry.taskId,
      state.projects,
      state.projectOpeningMap,
      dispatch,
      isThisRunning,
    ]
  );

  /** Change the task (and persist the project+task change). */
  const handleTaskSelect = useCallback(
    async (newTaskId: string | null) => {
      setEditMode("none");
      if (!newTaskId || newTaskId === entry.taskId) return;
      setActionError(null);
      // A task was chosen — the project/task change is committed, nothing to revert.
      pendingRevertRef.current = null;

      dispatch({
        type: "UPDATE_ENTRY",
        payload: { id: entry.id, updates: { taskId: newTaskId, syncStatus: "pending" } },
      });

      // Keep a running timer pointed at the re-categorized project+task so it
      // keeps counting and stop() finds this entry.
      if (isThisRunning) {
        dispatch({
          type: "SET_TIMER",
          payload: { projectId: entry.projectId, taskId: newTaskId },
        });
      }

      // Local-only entries aren't on AgileDay yet — they'll be POSTed correctly
      // on the next save (timer stop / description / minutes edit).
      if (isLocalOnlyEntry(entry)) {
        dispatch({
          type: "UPDATE_ENTRY",
          payload: { id: entry.id, updates: { syncStatus: "synced" } },
        });
        return;
      }

      try {
        if (!state.employee) throw new Error("Not signed in");
        const saved = await api.updateTimeEntry(state.employee.id, entry.id, {
          projectId: entry.projectId,
          openingId: entry.openingId,
          taskId: newTaskId,
          date: entry.date,
        });
        dispatch({
          type: "UPDATE_ENTRY",
          payload: {
            id: entry.id,
            updates: {
              projectId: saved.projectId,
              taskId: saved.taskId,
              status: saved.status,
              syncStatus: "synced",
            },
          },
        });
        posthogClient?.capture("time_entry_updated", { task_changed: true });
      } catch (err) {
        dispatch({
          type: "UPDATE_ENTRY",
          payload: { id: entry.id, updates: { syncStatus: "unsaved" } },
        });
        setActionError(err instanceof Error ? err.message : "Failed to update task");
      }
    },
    [api, dispatch, entry, state.employee, isThisRunning]
  );

  /** Exit project/task editing. Restores the pre-change project/task if a
   *  project change was started but no task was committed. */
  const handleCancelEdit = useCallback(() => {
    const snap = pendingRevertRef.current;
    pendingRevertRef.current = null;
    if (snap) {
      dispatch({
        type: "UPDATE_ENTRY",
        payload: {
          id: entry.id,
          updates: {
            projectId: snap.projectId,
            projectName: snap.projectName,
            openingId: snap.openingId,
            taskId: snap.taskId,
          },
        },
      });
      if (snap.wasRunning) {
        dispatch({
          type: "SET_TIMER",
          payload: { projectId: snap.projectId, taskId: snap.taskId ?? null },
        });
      }
    }
    setEditMode("none");
  }, [dispatch, entry.id]);

  const closeDeleteModal = useCallback(() => {
    setEditMode("none");
  }, []);

  /** Re-send a failed save. PATCH by id when AgileDay has the entry, so a
   *  failed project/task change can't turn into a second entry. */
  const retrySave = useCallback(async () => {
    setActionError(null);
    if (isLocalOnlyEntry(entry)) {
      await persistViaCreate({});
      return;
    }
    dispatch({
      type: "UPDATE_ENTRY",
      payload: { id: entry.id, updates: { syncStatus: "pending" } },
    });
    try {
      if (!state.employee) throw new Error("Not signed in");
      const saved = await api.updateTimeEntry(state.employee.id, entry.id, {
        projectId: entry.projectId,
        openingId: entry.openingId,
        taskId: entry.taskId,
        date: entry.date,
        minutes: entry.minutes,
        description: entry.description,
      });
      dispatch({
        type: "UPDATE_ENTRY",
        payload: {
          id: entry.id,
          updates: {
            description: saved.description,
            minutes: saved.minutes,
            status: saved.status,
            syncStatus: "synced",
          },
        },
      });
    } catch (err) {
      dispatch({
        type: "UPDATE_ENTRY",
        payload: { id: entry.id, updates: { syncStatus: "unsaved" } },
      });
      setActionError(err instanceof Error ? err.message : "Failed to save entry");
    }
  }, [api, dispatch, entry, persistViaCreate, state.employee]);

  /** Drop the unsaved local version; the next sync shows what AgileDay has. */
  const confirmDiscard = useCallback(() => {
    setEditMode("none");
    setActionError(null);
    dispatch({ type: "DELETE_ENTRY", payload: entry.id });
    if (!isLocalOnlyEntry(entry)) resync();
  }, [dispatch, entry, resync]);

  /** Delete the entry (after the confirmation modal). */
  const confirmDelete = useCallback(async () => {
    setEditMode("none");
    setActionError(null);

    // Discard any running session for this card — we're removing it.
    if (isThisRunning) dispatch({ type: "RESET_TIMER" });

    // ClickUp cards still live on this entry — remove only this card's share.
    if (clickupLines.length > 0) {
      const keep = { description: joinDescriptions(clickupLines), minutes: cuMinutes };
      if (isLocalOnlyEntry(entry))
        dispatch({ type: "UPDATE_ENTRY", payload: { id: entry.id, updates: keep } });
      else await persistViaCreate(keep);
      return;
    }

    // Local-only entries were never persisted — remove without an API call.
    if (isLocalOnlyEntry(entry)) {
      dispatch({ type: "DELETE_ENTRY", payload: entry.id });
      posthogClient?.capture("time_entry_deleted", { persisted: false });
      return;
    }

    try {
      await api.deleteTimeEntry([entry.id], [entry.date]);
      dispatch({ type: "DELETE_ENTRY", payload: entry.id });
      posthogClient?.capture("time_entry_deleted", { persisted: true });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to delete entry");
    }
  }, [api, dispatch, entry, isThisRunning, clickupLines, cuMinutes, persistViaCreate]);

  // Quick-open: from a past-day card, start a new entry today with the same
  // project + task. Blocked if that project+task is already tracked today.
  const todayStr = (() => {
    const n = now;
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
  })();
  const showTimerButton = isToday && !isSubmitted;
  // Submitted cards keep their expand chevron in the header button slot (the
  // bottom-right corner holds the lock label); editable cards put it bottom-right
  // so it never shares a spot with the timer button.
  const expandInHeader = collapsed && isSubmitted;
  const canQuickOpen = !isToday && !!entry.taskId;
  const todayEntry = entry.taskId
    ? state.entries.find(
        (e) => e.projectId === entry.projectId && e.taskId === entry.taskId && e.date === todayStr
      )
    : undefined;
  // A ClickUp-only entry today may have no visible card to press play on, so
  // "Start today" resumes it instead of being blocked.
  const alreadyTrackedToday = !!todayEntry && !isClickupOnly(todayEntry);

  const handleQuickOpen = useCallback(() => {
    if (!entry.taskId || alreadyTrackedToday || !state.employee) return;
    const proj = state.projects.find((p) => p.id === entry.projectId);
    const openingId = state.projectOpeningMap[entry.projectId];
    if (!todayEntry) {
      dispatch({
        type: "ADD_ENTRY",
        payload: {
          id: `local-${crypto.randomUUID()}`,
          description: "",
          projectId: entry.projectId,
          projectName: proj?.name ?? entry.projectName,
          openingId,
          taskId: entry.taskId,
          date: todayStr,
          startTime: new Date().toISOString(),
          minutes: 0,
          status: "SAVED",
          syncStatus: "synced",
        },
      });
    }
    void startForCard(entry.projectId, entry.taskId);
  }, [
    entry.taskId,
    entry.projectId,
    entry.projectName,
    alreadyTrackedToday,
    todayEntry,
    state.employee,
    state.projects,
    state.projectOpeningMap,
    todayStr,
    dispatch,
    startForCard,
  ]);

  // What the collapsed header has to repeat from the hidden detail section: a
  // failed or in-flight save, an action error, or the submitted lock.
  const collapsedStatus: "unsaved" | "error" | "pending" | null = actionError
    ? "error"
    : entry.syncStatus === "unsaved"
      ? "unsaved"
      : entry.syncStatus === "pending"
        ? "pending"
        : null;

  const dotColor = projectDotColor(entry.projectType ?? project?.projectType);

  return (
    <div
      className={`relative rounded-xl border border-border bg-bg-card shadow-[0_1px_2px_rgba(11,4,21,0.04)]`}
    >
      {/* Submitted lock — the expanded card shows it in the footer, which is
          folded away when collapsed, so mirror it in the bottom-right corner. */}
      {isSubmitted && (
        <span
          className={`pointer-events-none absolute right-3 bottom-[10px] flex items-center gap-1 text-[10px] leading-none text-text-muted/50 ${motion} ${
            collapsed ? "opacity-100" : "opacity-0"
          }`}
          aria-hidden={!collapsed}
        >
          <LockIcon />
          Submitted in AgileDay
        </span>
      )}
      {/* Editable cards: "Expand" sits exactly where the footer's "Collapse"
          does, so the toggle never moves and stays clear of the timer button. */}
      {!isSubmitted && (
        <button
          type="button"
          onClick={() => {
            setCollapsed(false);
          }}
          tabIndex={collapsed ? undefined : -1}
          aria-hidden={!collapsed}
          aria-label="Expand entry"
          aria-expanded={false}
          className={`absolute right-4 bottom-3 inline-flex cursor-pointer items-center gap-1.5 text-[12px] leading-[13px] text-text-subtle hover:text-primary ${motion} ${
            collapsed ? "opacity-100" : "pointer-events-none opacity-0"
          }`}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="shrink-0"
          >
            <polyline points="6 9 12 15 18 9" />
          </svg>
          <span>Expand</span>
        </button>
      )}
      {/* Header — gains a bottom strip when collapsed, so the corner label /
          Expand link above has room of its own. */}
      <div
        className={`px-4 pt-[14px] ${motion} ${
          collapsed ? (isSubmitted ? "pb-[26px]" : "pb-[33px]") : "pb-3"
        }`}
      >
        {/* Row 1: project name, time, play/stop */}
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            {editMode === "project" ? (
              <ProjectPicker
                selectedId={entry.projectId}
                onSelect={handleProjectSelect}
                variant="chip"
                usageDate={entry.date}
                onClose={handleCancelEdit}
              />
            ) : (
              <button
                type="button"
                onClick={() => {
                  if (canEditMeta) setEditMode("project");
                }}
                disabled={!canEditMeta}
                className={`block w-full truncate text-left text-[17px] leading-[1.25] font-bold text-text ${
                  canEditMeta
                    ? "cursor-pointer transition-colors hover:text-primary"
                    : "cursor-default"
                }`}
              >
                {project?.name ?? entry.projectName ?? "Unknown project"}
              </button>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-3">
            {editMode === "time" ? (
              <input
                ref={timeInputRef}
                type="text"
                value={timeInput}
                onChange={(e) => {
                  setTimeInput(e.target.value);
                }}
                onBlur={commitTime}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitTime();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    setEditMode("none");
                  }
                }}
                className="w-[72px] rounded-md border border-primary bg-bg-edit px-2 py-0.5 text-right text-[17px] font-semibold tabular-nums outline-none focus:ring-2 focus:ring-primary/25"
                aria-label="Edit time"
              />
            ) : (
              <span
                onClick={openTimeEdit}
                className={`text-[17px] font-semibold tabular-nums ${
                  isThisRunning ? "text-primary" : "text-text"
                } ${isEditable ? "cursor-pointer hover:opacity-70" : ""}`}
              >
                {displayTime}
              </span>
            )}
            {/* Sync state and the submitted lock live in the collapsed section,
                so a collapsed card would otherwise hide a failed save. Repeat
                them here as a compact marker. */}
            <span
              aria-hidden={!collapsed}
              className={`flex items-center overflow-hidden whitespace-nowrap ${motion} ${
                collapsed && collapsedStatus ? "max-w-[70px] opacity-100" : "max-w-0 opacity-0"
              }`}
            >
              {collapsedStatus === "unsaved" && (
                <span className="text-[11px] font-semibold text-danger">Unsaved</span>
              )}
              {collapsedStatus === "error" && (
                <span className="text-[11px] font-semibold text-danger">Error</span>
              )}
              {collapsedStatus === "pending" && (
                <span className="text-[11px] font-medium text-text-muted">Saving…</span>
              )}
            </span>

            {/* Button slot: on submitted cards the quick-open button cross-fades
                with the expand chevron when collapsed. Fixed size so the header
                text never shifts as they swap. */}
            <div
              className={`relative h-[36px] shrink-0 overflow-hidden ${motion} ${
                expandInHeader || showTimerButton || canQuickOpen ? "w-[36px]" : "w-0"
              }`}
            >
              {showTimerButton && (
                <button
                  onClick={() => {
                    if (isThisRunning) {
                      void stop();
                    } else if (entry.taskId) {
                      void startForCard(entry.projectId, entry.taskId);
                    }
                  }}
                  disabled={!entry.taskId && !isThisRunning}
                  className={`absolute inset-0 flex items-center justify-center rounded-full text-white transition-all duration-200 active:scale-[0.94] disabled:cursor-not-allowed disabled:opacity-40 ${
                    isThisRunning
                      ? "bg-danger hover:bg-[#d8363c]"
                      : "bg-primary hover:bg-primary-dark"
                  }`}
                  aria-label={isThisRunning ? "Stop timer" : "Start timer"}
                >
                  {isThisRunning ? (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                      <rect x="6" y="6" width="12" height="12" rx="2.5" />
                    </svg>
                  ) : (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                      <polygon points="6 4 20 12 6 20 6 4" />
                    </svg>
                  )}
                </button>
              )}
              {canQuickOpen && (
                <button
                  onClick={handleQuickOpen}
                  disabled={alreadyTrackedToday}
                  tabIndex={expandInHeader ? -1 : undefined}
                  aria-hidden={expandInHeader}
                  title={alreadyTrackedToday ? "Already tracked today" : "Start today"}
                  className={`absolute inset-0 flex items-center justify-center rounded-full border-2 border-primary text-primary transition-all duration-200 hover:bg-primary hover:text-white active:scale-[0.94] disabled:cursor-not-allowed disabled:border-border disabled:text-text-subtle disabled:hover:bg-transparent disabled:hover:text-text-subtle ${
                    expandInHeader
                      ? "pointer-events-none scale-90 opacity-0"
                      : "opacity-100 disabled:opacity-40"
                  }`}
                  aria-label="Start today"
                >
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor">
                    <polygon points="6 4 20 12 6 20 6 4" />
                  </svg>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setCollapsed(false);
                }}
                tabIndex={expandInHeader ? undefined : -1}
                aria-hidden={!expandInHeader}
                aria-label="Expand entry"
                aria-expanded={false}
                title="Expand"
                className={`absolute inset-0 flex cursor-pointer items-center justify-center rounded-full text-text-subtle transition-all duration-200 hover:bg-bg-edit hover:text-primary ${
                  expandInHeader ? "opacity-100" : "pointer-events-none scale-90 opacity-0"
                }`}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <polyline points="6 9 12 15 18 9" />
                </svg>
              </button>
            </div>
          </div>
        </div>

        {/* Row 2: status dot + task selector (full width) */}
        <div className="mt-1 flex items-center gap-2 text-[13.5px] text-text-muted">
          <span className={`h-[9px] w-[9px] shrink-0 rounded-full ${dotColor}`} />
          {editMode === "task" ? (
            <TaskPicker
              projectId={entry.projectId}
              selectedId={entry.taskId ?? null}
              onSelect={(taskId) => {
                void handleTaskSelect(taskId);
              }}
              excludeIds={usedTasks}
              variant="chip"
              onClose={handleCancelEdit}
            />
          ) : (
            <button
              type="button"
              onClick={() => {
                if (canEditMeta) setEditMode("task");
              }}
              disabled={!canEditMeta}
              className={`flex min-w-0 items-center gap-[5px] ${
                canEditMeta
                  ? "cursor-pointer transition-colors hover:text-primary"
                  : "cursor-default"
              }`}
            >
              <TaskIcon />
              <span className="truncate">{taskName ?? "Select task"}</span>
            </button>
          )}
          {/* Description count — collapsed only, so it grows in from zero
              width rather than pushing the task name on every render. */}
          <span
            aria-hidden={!collapsed}
            className={`flex shrink-0 items-center gap-1.5 overflow-hidden whitespace-nowrap text-text-subtle ${motion} ${
              collapsed ? "max-w-[80px] opacity-100" : "max-w-0 opacity-0"
            }`}
          >
            <span>·</span>
            <span className="inline-flex items-center gap-[3px] tabular-nums">
              <svg
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              >
                <line x1="8" y1="6" x2="21" y2="6" />
                <line x1="8" y1="12" x2="21" y2="12" />
                <line x1="8" y1="18" x2="21" y2="18" />
                <line x1="3" y1="6" x2="3.01" y2="6" />
                <line x1="3" y1="12" x2="3.01" y2="12" />
                <line x1="3" y1="18" x2="3.01" y2="18" />
              </svg>
              {descriptions.length}
            </span>
          </span>
        </div>
      </div>

      {/* Everything below the header collapses away. */}
      <Collapsible collapsed={collapsed}>
        {/* Empty description warning while running */}
        {isThisRunning && descriptions.length === 0 && (
          <div className="mx-4 mb-2 flex items-center gap-2 rounded-lg bg-amber-50 px-3 py-1.5 text-xs text-amber-700">
            <svg
              className="h-3.5 w-3.5 shrink-0"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
              />
            </svg>
            <span>No description — the customer sees this on the invoice</span>
          </div>
        )}

        {(isThisRunning || isEditable) && (
          <>
            <ClaudeTimerSuggestion entry={entry} />
            <div className="flex justify-end px-3 pb-1">
              <button
                onClick={() => void claude.suggestForEntry(entry)}
                disabled={claude.busy !== null}
                title="Ask Claude what to add, from the customer's meetings and Linear/ClickUp tasks"
                className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-text-muted transition-colors hover:bg-bg hover:text-primary disabled:opacity-40"
              >
                <ClaudeIcon className="h-3.5 w-3.5" />
                Suggest
              </button>
            </div>
          </>
        )}

        {/* Sync status indicators */}
        {entry.syncStatus === "unsaved" && (
          <div className="flex items-center gap-3 px-4 pb-2 text-xs font-medium">
            <span className="text-danger">Unsaved</span>
            <button onClick={() => void retrySave()} className="text-primary hover:underline">
              Retry
            </button>
            <button
              onClick={() => {
                setEditMode("discard");
              }}
              className="text-text-muted hover:underline"
            >
              Discard
            </button>
          </div>
        )}
        {entry.syncStatus === "pending" && (
          <div className="px-4 pb-2">
            <span className="text-xs font-medium text-text-muted">Saving...</span>
          </div>
        )}

        {/* Action error */}
        {actionError && (
          <div className="px-4 pb-2">
            <span className="text-xs font-medium text-danger">{actionError}</span>
          </div>
        )}

        {/* Description stack */}
        <div className="px-4 pb-3">
          <div className="ml-1 flex flex-col gap-[9px] border-l-2 border-border pl-[14px]">
            {descriptions.map((desc, i) => (
              <div key={i} className="flex items-start gap-[9px] text-sm leading-[1.4] text-text">
                <span className="mt-[7px] h-[5px] w-[5px] shrink-0 rounded-full bg-primary" />
                {isEditable ? (
                  <span
                    ref={editingIndex === i ? editRef : undefined}
                    contentEditable
                    suppressContentEditableWarning
                    className="desc-editable flex-1 rounded-[4px] outline-none focus:bg-bg-edit focus:ring-2 focus:ring-primary/25"
                    data-placeholder="Describe what you worked on…"
                    onFocus={() => {
                      setEditingIndex(i);
                    }}
                    onBlur={(e) => {
                      handleBlur(i, e.currentTarget.textContent);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        (e.target as HTMLElement).blur();
                      }
                    }}
                  >
                    {desc}
                  </span>
                ) : (
                  <span className="flex-1">{desc || "—"}</span>
                )}
              </div>
            ))}

            {/* Empty state placeholder */}
            {descriptions.length === 0 && !isEditable && (
              <div className="text-sm text-text-subtle">No description</div>
            )}

            {/* Add description button */}
            {isEditable && (
              <button
                onClick={handleAddDescription}
                className="-ml-1 inline-flex items-center gap-[6px] py-1 text-[13px] font-semibold text-text-subtle transition-colors hover:text-primary"
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                >
                  <line x1="12" y1="5" x2="12" y2="19" />
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
                add description
              </button>
            )}
          </div>
        </div>

        {/* Footer: collapse (right), lock indicator when submitted. Delete sits in
            the same row's bottom-left corner, outside, so it shows collapsed too. */}
        {/* Locked cards have no "add description" row, so the footer needs its own gap. */}
        <div className={`flex items-center gap-3 px-4 pb-3 ${isSubmitted ? "mt-0.5" : "-mt-1"}`}>
          {isSubmitted && (
            <span className="flex items-center gap-1 text-[10px] leading-none text-text-muted/50">
              <LockIcon />
              Submitted — edit in AgileDay
            </span>
          )}
          <button
            type="button"
            onClick={handleCollapse}
            className="ml-auto inline-flex cursor-pointer items-center gap-1.5 text-[12px] leading-[13px] text-text-subtle transition-colors hover:text-primary"
            aria-label="Collapse entry"
            aria-expanded={true}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="shrink-0"
            >
              <polyline points="18 15 12 9 6 15" />
            </svg>
            <span>Collapse</span>
          </button>
        </div>
      </Collapsible>

      {/* Delete, bottom-left both collapsed and expanded: lines up with the
          footer row, which keeps its height via "Collapse". */}
      {isEditable && (
        <button
          onClick={() => {
            setActionError(null);
            setEditMode("delete");
          }}
          className="absolute bottom-3 left-4 inline-flex cursor-pointer items-center gap-1.5 text-[12px] leading-[13px] text-text-subtle transition-colors hover:text-danger"
          aria-label="Delete entry"
        >
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="shrink-0"
          >
            <polyline points="3 6 5 6 21 6" />
            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
            <line x1="10" y1="11" x2="10" y2="17" />
            <line x1="14" y1="11" x2="14" y2="17" />
          </svg>
          <span>Delete</span>
        </button>
      )}

      {/* Delete confirmation modal */}
      {editMode === "delete" && (
        <Modal
          onClose={closeDeleteModal}
          title="Delete this entry?"
          subtitle={`${entry.projectName ?? "This entry"} · ${displayTime}${
            isThisRunning ? " — the running timer will be discarded." : ""
          } This can't be undone.`}
          actions={[
            { label: "Cancel", variant: "secondary", onClick: closeDeleteModal },
            {
              label: "Delete",
              variant: "danger",
              autoFocus: true,
              onClick: () => void confirmDelete(),
            },
          ]}
        />
      )}
      {editMode === "discard" && (
        <Modal
          onClose={closeDeleteModal}
          title="Discard unsaved changes?"
          subtitle={`${entry.projectName ?? "This entry"} · ${displayTime} was not saved to AgileDay. ${
            isLocalOnlyEntry(entry)
              ? "Discarding removes it."
              : "Discarding brings back the version AgileDay has."
          }`}
          actions={[
            { label: "Cancel", variant: "secondary", onClick: closeDeleteModal },
            { label: "Discard", variant: "danger", autoFocus: true, onClick: confirmDiscard },
          ]}
        />
      )}
    </div>
  );
}
