import { load } from "@tauri-apps/plugin-store";

export type MenuBarMode = "off" | "compact" | "full";

/** "system" follows the macOS appearance via prefers-color-scheme. */
export type ThemeMode = "system" | "light" | "dark";

/** Brand palette + typeface. Each has a light and a dark variant (ThemeMode). */
export type Brand = "qte" | "qvik";

/**
 * Which entry cards in the day list start collapsed:
 * - "off":   nothing is auto-collapsed
 * - "days":  everything before today
 * - "weeks": everything before the current week (Monday)
 */
export type ListAutoCollapse = "off" | "days" | "weeks";

/**
 * Which day-list headings stay pinned to the top while scrolling:
 * - "off":  neither
 * - "days": the day heading only
 * - "both": the week heading, with the day heading pinned below it
 */
export type ListStickyHeadings = "off" | "days" | "both";

export const INACTIVITY_MIN_MINUTES = 1;
export const INACTIVITY_MAX_MINUTES = 120;

export interface DisplayPrefs {
  menuBarMode: MenuBarMode;
  /** Show the bear icon next to the menu bar time, or just the text. */
  showTrayIcon: boolean;
  theme: ThemeMode;
  brand: Brand;
  /** Warn after this many idle minutes while a timer runs. Off by default. */
  inactivityEnabled: boolean;
  inactivityMinutes: number;
  /** Which day-list cards start collapsed. */
  listAutoCollapse: ListAutoCollapse;
  /** Render a week heading in the day list whenever a new week starts. */
  listGroupByWeek: boolean;
  /** Let a whole day or week heading fold its entries away. */
  listCollapsibleGroups: boolean;
  /** Which day-list headings stick to the top while scrolling. */
  listStickyHeadings: ListStickyHeadings;
  /** Mark the week's AgileDay timecard submitted after every write the app makes. */
  autoSubmit: boolean;
}

export const DEFAULT_DISPLAY_PREFS: DisplayPrefs = {
  menuBarMode: "compact",
  showTrayIcon: true,
  theme: "system",
  brand: "qte",
  inactivityEnabled: false,
  inactivityMinutes: 10,
  listAutoCollapse: "weeks",
  listGroupByWeek: true,
  listCollapsibleGroups: false,
  listStickyHeadings: "days",
  autoSubmit: false,
};

export function clampInactivityMinutes(minutes: number): number {
  if (!Number.isFinite(minutes)) return DEFAULT_DISPLAY_PREFS.inactivityMinutes;
  return Math.min(INACTIVITY_MAX_MINUTES, Math.max(INACTIVITY_MIN_MINUTES, Math.round(minutes)));
}

const DISPLAY_STORE_FILE = "display.json";
const DISPLAY_KEY = "displayPrefs";

let storeInstance: Awaited<ReturnType<typeof load>> | null = null;

async function getStore() {
  if (!storeInstance) {
    storeInstance = await load(DISPLAY_STORE_FILE, { autoSave: true, defaults: {} });
  }
  return storeInstance;
}

interface LegacyDisplayPrefs {
  showTimerInMenuBar?: boolean;
  menuBarMode?: MenuBarMode;
  showTrayIcon?: boolean;
  theme?: ThemeMode;
  brand?: Brand;
  inactivityEnabled?: boolean;
  inactivityMinutes?: number;
  listAutoCollapse?: ListAutoCollapse;
  listGroupByWeek?: boolean;
  listCollapsibleGroups?: boolean;
  listStickyHeadings?: ListStickyHeadings;
  autoSubmit?: boolean;
}

export function normalizeDisplayPrefs(saved: LegacyDisplayPrefs | null): DisplayPrefs {
  if (!saved) return { ...DEFAULT_DISPLAY_PREFS };
  const theme: ThemeMode = saved.theme ?? DEFAULT_DISPLAY_PREFS.theme;
  const brand: Brand = saved.brand === "qvik" ? "qvik" : "qte";
  const inactivityEnabled = saved.inactivityEnabled ?? DEFAULT_DISPLAY_PREFS.inactivityEnabled;
  const inactivityMinutes = clampInactivityMinutes(
    saved.inactivityMinutes ?? DEFAULT_DISPLAY_PREFS.inactivityMinutes
  );
  const menuBarMode: MenuBarMode = saved.menuBarMode
    ? saved.menuBarMode
    : typeof saved.showTimerInMenuBar === "boolean"
      ? saved.showTimerInMenuBar
        ? "full"
        : "off"
      : DEFAULT_DISPLAY_PREFS.menuBarMode;
  const showTrayIcon = saved.showTrayIcon ?? DEFAULT_DISPLAY_PREFS.showTrayIcon;
  const listAutoCollapse = saved.listAutoCollapse ?? DEFAULT_DISPLAY_PREFS.listAutoCollapse;
  const listGroupByWeek = saved.listGroupByWeek ?? DEFAULT_DISPLAY_PREFS.listGroupByWeek;
  const listCollapsibleGroups =
    saved.listCollapsibleGroups ?? DEFAULT_DISPLAY_PREFS.listCollapsibleGroups;
  const listStickyHeadings = saved.listStickyHeadings ?? DEFAULT_DISPLAY_PREFS.listStickyHeadings;
  const autoSubmit = saved.autoSubmit ?? DEFAULT_DISPLAY_PREFS.autoSubmit;
  return {
    menuBarMode,
    showTrayIcon,
    theme,
    brand,
    inactivityEnabled,
    inactivityMinutes,
    listAutoCollapse,
    listGroupByWeek,
    listCollapsibleGroups,
    listStickyHeadings,
    autoSubmit,
  };
}

export async function loadDisplayPrefs(): Promise<DisplayPrefs> {
  const store = await getStore();
  return normalizeDisplayPrefs((await store.get<LegacyDisplayPrefs>(DISPLAY_KEY)) ?? null);
}

export async function saveDisplayPrefs(prefs: DisplayPrefs): Promise<void> {
  const store = await getStore();
  await store.set(DISPLAY_KEY, prefs);
  await store.save();
}
