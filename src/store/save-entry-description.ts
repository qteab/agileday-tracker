import type { ApiProvider } from "../api/provider";
import type { TimeEntry } from "../api/types";
import type { AppAction } from "./reducer";

/** Save a new description for one entry, with the card's pending/unsaved states. */
export async function saveEntryDescription(
  api: ApiProvider,
  dispatch: React.Dispatch<AppAction>,
  employeeId: string,
  entry: TimeEntry,
  description: string
): Promise<void> {
  if (description === entry.description) return;
  dispatch({
    type: "UPDATE_ENTRY",
    payload: { id: entry.id, updates: { description, syncStatus: "pending" } },
  });
  try {
    const saved = await api.updateTimeEntry(employeeId, entry.id, { description });
    dispatch({
      type: "UPDATE_ENTRY",
      payload: { id: entry.id, updates: { description: saved.description, syncStatus: "synced" } },
    });
  } catch {
    dispatch({
      type: "UPDATE_ENTRY",
      payload: { id: entry.id, updates: { syncStatus: "unsaved" } },
    });
  }
}
