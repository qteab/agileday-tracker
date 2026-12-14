import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import type { ApiProvider } from "../api/provider";
import { loadLocalApiEnabled, saveLocalApiEnabled } from "../store/local-api-store";
import type { AppAction, AppState } from "../store/reducer";
import { saveEntryDescription } from "../store/save-entry-description";
import { mergeDescriptions } from "../utils/descriptions";
import { buildTimerSnapshot } from "../utils/local-api";
import { findRunningEntry } from "../utils/running-entry";

export interface LocalApiControls {
  enabled: boolean;
  error: string | null;
  setEnabled: (enabled: boolean) => Promise<void>;
}

/**
 * Bridges app state to the local API server in the Tauri shell, which lets
 * local tools (e.g. Claude Code) read the running timer and set its description.
 * Mounted once, in AppProvider.
 */
export function useLocalApi(
  state: AppState,
  dispatch: React.Dispatch<AppAction>,
  api: ApiProvider | null
): LocalApiControls {
  const [enabled, setEnabledState] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stateRef = useRef(state);
  const apiRef = useRef(api);
  useLayoutEffect(() => {
    stateRef.current = state;
    apiRef.current = api;
  });

  const apply = useCallback(async (next: boolean) => {
    try {
      await invoke("set_local_api_enabled", { enabled: next });
      setEnabledState(next);
      setError(null);
    } catch (err) {
      setEnabledState(false);
      setError(typeof err === "string" ? err : err instanceof Error ? err.message : String(err));
    }
  }, []);

  // Restore the saved preference on startup.
  useEffect(() => {
    loadLocalApiEnabled()
      .then((saved) => (saved ? apply(true) : undefined))
      .catch(() => {
        // Store read failed — the API stays off
      });
  }, [apply]);

  const setEnabled = useCallback(
    async (next: boolean) => {
      await apply(next);
      await saveLocalApiEnabled(next).catch(() => {});
    },
    [apply]
  );

  // Keep the shell's copy of the timer current.
  const runningEntry = findRunningEntry(state.timer, state.entries);
  const snapshot = buildTimerSnapshot(
    state.timer,
    runningEntry?.description ?? "",
    state.projects,
    state.tasks
  );
  const snapshotKey = JSON.stringify(snapshot);
  useEffect(() => {
    invoke("update_local_api_timer", { snapshot: JSON.parse(snapshotKey) }).catch(() => {});
  }, [snapshotKey]);

  // Description changes coming in through the API are merged into the running
  // entry line by line, so a tool can't wipe what's already logged for the day.
  useEffect(() => {
    const unlisten = listen<string>("local-api-set-description", (event) => {
      const current = stateRef.current;
      const entry = findRunningEntry(current.timer, current.entries);
      const client = apiRef.current;
      if (!entry || !client || !current.employee) return;
      const description = splitIncoming(event.payload).reduce(mergeDescriptions, entry.description);
      void saveEntryDescription(client, dispatch, current.employee.id, entry, description);
    });
    return () => {
      unlisten
        .then((fn) => {
          fn();
        })
        .catch(() => {});
    };
  }, [dispatch]);

  return { enabled, error, setEnabled };
}

function splitIncoming(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim().replace(/^[-•*]\s*/, ""))
    .filter(Boolean);
}
