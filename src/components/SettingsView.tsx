import { getVersion } from "@tauri-apps/api/app";
import { useEffect, useState, type ReactNode } from "react";

import { createClickUpClient } from "../api/clickup";
import bearIcon from "../assets/bear.png";
import { useLiveFlex } from "../hooks/useLiveFlex";
import { useNow } from "../hooks/useNow";
import { useVacation } from "../hooks/useVacation";
import { posthogClient } from "../posthog";
import { useApp } from "../store/context";
import {
  saveDisplayPrefs,
  clampInactivityMinutes,
  INACTIVITY_MIN_MINUTES,
  INACTIVITY_MAX_MINUTES,
  type Brand,
  type MenuBarMode,
  type ThemeMode,
  type ListAutoCollapse,
  type ListStickyHeadings,
  type DisplayPrefs,
} from "../store/display-store";
import { saveFlexConfig, type FlexConfig } from "../store/flex-store";
import { saveVacationConfig, type VacationConfig } from "../store/vacation-store";
import { formatFlexMinutes } from "../utils/flex";
import { CLAUDE_HOOK_SETTINGS, CLAUDE_MCP_COMMAND, LOCAL_API_PORT } from "../utils/local-api";
import { formatVacationDays } from "../utils/vacation";
import { fmtDate } from "../utils/week";
import { ClaudeAssistSettings } from "./ClaudeAssistSettings";
import { ClaudeIcon } from "./ClaudeIcon";
import { ClickUpLogo } from "./ClickUp";
import { Dropdown } from "./Dropdown";

export type SettingsPage = "flex" | "vacation" | "menubar" | "list" | "clickup" | "integrations";

interface SettingsViewProps {
  onBack: () => void;
  /** Open straight into a sub page. Omit (or null) to land on the page list. */
  initialPage?: SettingsPage | null;
}

const PAGE_TITLES: Record<SettingsPage, string> = {
  flex: "Flex",
  vacation: "Vacation days",
  menubar: "Menu bar",
  list: "Entry list",
  clickup: "ClickUp",
  integrations: "Claude",
};

export function SettingsView({ onBack, initialPage = null }: SettingsViewProps) {
  const [page, setPage] = useState<SettingsPage | null>(initialPage);

  // Back steps out of a sub page first, then out of settings entirely
  const goBack = page
    ? () => {
        setPage(null);
      }
    : onBack;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Header with back button */}
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-3">
        <button
          onClick={goBack}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-text-muted transition-colors hover:bg-bg hover:text-text"
          title="Back"
        >
          <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M15 19l-7-7 7-7"
            />
          </svg>
        </button>
        <span className="text-sm font-semibold text-text">
          {page ? PAGE_TITLES[page] : "Settings"}
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {page === null && <SettingsMenu onOpen={setPage} onSignedOut={onBack} />}
        {page === "flex" && <FlexSettings />}
        {page === "vacation" && <VacationSettings />}
        {page === "menubar" && <MenuBarSettings />}
        {page === "list" && <ListSettings />}
        {page === "clickup" && <ClickUpSettings />}
        {page === "integrations" && <IntegrationSettings />}
      </div>
    </div>
  );
}

const ICONS = {
  timer: "M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z",
  timesheet:
    "M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4",
  flex: "M3 6l3 1m0 0l-3 9a5.002 5.002 0 006.001 0M6 7l3 9M6 7l6-2m6 2l3-1m-3 1l-3 9a5.002 5.002 0 006.001 0M18 7l3 9m-3-9l-6-2m0-2v2m0 16V5m0 16H9m3 0h3",
  vacation:
    "M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z",
  list: "M4 6h16M4 12h16M4 18h7",
  menubar: "M4 9h16M4 6a2 2 0 012-2h12a2 2 0 012 2v12a2 2 0 01-2 2H6a2 2 0 01-2-2V6z",
  // Split circle: reads as "light/dark" whichever theme is picked
  theme: "M12 3a9 9 0 100 18 9 9 0 000-18zM12 3v18",
  // Paint swatch
  brand: "M4 4h16v6H4zM10 10v4h4v-4M11 14h2v6h-2z",
  chevron: "M9 5l7 7-7 7",
  user: "M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z",
};

function Icon({ d, className = "h-5 w-5" }: { d: string; className?: string }) {
  return (
    <svg
      className={`${className} shrink-0 text-text-muted`}
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
    >
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={d} />
    </svg>
  );
}

function Switch({
  checked,
  label,
  onToggle,
}: {
  checked: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
        checked ? "bg-primary" : "bg-border"
      }`}
    >
      <span
        className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
          checked ? "translate-x-4" : ""
        }`}
      />
    </button>
  );
}

function MenuSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-1.5 px-1 text-[11px] font-semibold tracking-wide text-text-muted uppercase">
        {title}
      </h3>
      <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-bg-card">
        {children}
      </div>
    </section>
  );
}

const ROW = "flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left";

/** A row that opens a sub page. `status` is the page's current value, if it has one worth showing. */
function PageRow({
  label,
  icon,
  status,
  onClick,
}: {
  label: string;
  icon: ReactNode;
  status?: string | undefined;
  onClick: () => void;
}) {
  return (
    <button onClick={onClick} className={`${ROW} transition-colors hover:bg-bg`}>
      {icon}
      <div className="min-w-0 flex-1 text-sm font-medium text-text">{label}</div>
      {status && <span className="shrink-0 text-xs text-text-muted">{status}</span>}
      <Icon d={ICONS.chevron} className="-mr-1 h-4 w-4" />
    </button>
  );
}

/** A setting edited right in the menu — for anything that would otherwise be a page with one control. */
function InlineRow({
  label,
  hint,
  icon,
  onClick,
  children,
}: {
  label: string;
  hint?: ReactNode;
  icon: ReactNode;
  /** Makes the whole row a click target for a mouse; the control inside stays the keyboard target. */
  onClick?: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className={`${ROW} ${onClick ? "cursor-pointer transition-colors hover:bg-bg" : ""}`}
      onClick={onClick}
    >
      {icon}
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-text">{label}</div>
        {hint && <div className="mt-0.5 text-xs text-text-muted">{hint}</div>}
      </div>
      {children}
    </div>
  );
}

function usePersistPrefs() {
  const { dispatch } = useApp();
  return async (next: DisplayPrefs) => {
    dispatch({ type: "SET_DISPLAY_PREFS", payload: next });
    await saveDisplayPrefs(next).catch(() => {});
  };
}

function InactivityRow() {
  const { displayPrefs } = useApp().state;
  const persist = usePersistPrefs();
  const [minutesInput, setMinutesInput] = useState(String(displayPrefs.inactivityMinutes));

  async function commitMinutes() {
    const clamped = clampInactivityMinutes(parseInt(minutesInput, 10));
    setMinutesInput(String(clamped));
    await persist({ ...displayPrefs, inactivityMinutes: clamped });
  }

  function toggle() {
    void persist({ ...displayPrefs, inactivityEnabled: !displayPrefs.inactivityEnabled });
  }

  return (
    <InlineRow
      label="Inactivity warning"
      icon={<Icon d={ICONS.timer} />}
      onClick={toggle}
      hint={
        displayPrefs.inactivityEnabled ? (
          <span className="flex items-center gap-1.5">
            Warn after
            <input
              type="number"
              aria-label="Minutes of inactivity before the warning"
              min={INACTIVITY_MIN_MINUTES}
              max={INACTIVITY_MAX_MINUTES}
              value={minutesInput}
              onClick={(e) => {
                e.stopPropagation();
              }}
              onChange={(e) => {
                setMinutesInput(e.target.value);
              }}
              onBlur={() => {
                void commitMinutes();
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              }}
              className="-my-[3px] w-10 [appearance:textfield] rounded-md border border-border bg-bg px-1 py-0.5 text-center text-xs text-text tabular-nums focus:ring-2 focus:ring-primary/30 focus:outline-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
            min away from the computer
          </span>
        ) : (
          "Warn when a timer keeps running while you're away"
        )
      }
    >
      <Switch
        checked={displayPrefs.inactivityEnabled}
        label="Warn when a timer keeps running while I'm away"
        onToggle={toggle}
      />
    </InlineRow>
  );
}

function AutoSubmitRow() {
  const { displayPrefs } = useApp().state;
  const persist = usePersistPrefs();

  function toggle() {
    void persist({ ...displayPrefs, autoSubmit: !displayPrefs.autoSubmit });
  }

  return (
    <InlineRow
      label="Submit timesheet automatically"
      hint="Submits the week in AgileDay after every save"
      icon={<Icon d={ICONS.timesheet} />}
      onClick={toggle}
    >
      <Switch
        checked={displayPrefs.autoSubmit}
        label="Submit timesheet automatically"
        onToggle={toggle}
      />
    </InlineRow>
  );
}

const THEME_OPTIONS: { value: ThemeMode; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

const BRAND_OPTIONS: { value: Brand; label: string }[] = [
  { value: "qte", label: "QTE" },
  { value: "qvik", label: "Qvik" },
];

function ThemeRow() {
  return (
    <>
      <SegmentedPrefRow label="Theme" icon={ICONS.brand} field="brand" options={BRAND_OPTIONS} />
      <SegmentedPrefRow
        label="Appearance"
        icon={ICONS.theme}
        field="theme"
        options={THEME_OPTIONS}
      />
    </>
  );
}

function SegmentedPrefRow<K extends "theme" | "brand">({
  label,
  icon,
  field,
  options,
}: {
  label: string;
  icon: string;
  field: K;
  options: { value: DisplayPrefs[K]; label: string }[];
}) {
  const { displayPrefs } = useApp().state;
  const persist = usePersistPrefs();

  return (
    <InlineRow label={label} icon={<Icon d={icon} />}>
      <div className="flex shrink-0 overflow-hidden rounded-full border border-border">
        {options.map((opt) => (
          <button
            key={opt.value}
            aria-pressed={displayPrefs[field] === opt.value}
            onClick={() => {
              if (opt.value !== displayPrefs[field]) {
                void persist({ ...displayPrefs, [field]: opt.value });
              }
            }}
            className={`rounded-full px-3 py-1 text-xs font-medium transition-all ${
              displayPrefs[field] === opt.value
                ? "bg-primary text-white"
                : "bg-transparent text-text-muted hover:text-text"
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </InlineRow>
  );
}

function SettingsMenu({
  onOpen,
  onSignedOut,
}: {
  onOpen: (page: SettingsPage) => void;
  onSignedOut: () => void;
}) {
  const { state, logout, localApi } = useApp();
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [version, setVersion] = useState<string | null>(null);

  useEffect(() => {
    // Rejects outside the Tauri shell (plain `npm run dev`); the line just stays hidden
    void getVersion().then(setVersion, () => {});
  }, []);

  const open = (page: SettingsPage) => () => {
    onOpen(page);
  };
  const clickUpAccounts = state.clickup?.config.accounts.length ?? 0;
  const menuBarMode = state.displayPrefs.menuBarMode;
  const { flex } = useLiveFlex();
  const vacation = useVacation();

  return (
    <div className="space-y-4 px-4 py-4">
      <MenuSection title="Tracking">
        <InactivityRow />
        <AutoSubmitRow />
        <PageRow
          label="ClickUp"
          icon={
            <span className="flex shrink-0">
              <ClickUpLogo size={20} />
            </span>
          }
          status={
            clickUpAccounts === 0
              ? "Not connected"
              : clickUpAccounts === 1
                ? "Connected"
                : `${clickUpAccounts} accounts`
          }
          onClick={open("clickup")}
        />
        <PageRow
          label="Claude"
          icon={
            <span className="flex shrink-0 text-primary">
              <ClaudeIcon className="h-5 w-5" />
            </span>
          }
          status={localApi.enabled ? "Local API on" : undefined}
          onClick={open("integrations")}
        />
      </MenuSection>

      <MenuSection title="Balances">
        <PageRow
          label="Flex"
          icon={<Icon d={ICONS.flex} />}
          status={flex ? formatFlexMinutes(flex.totalMinutes) : "Not set up"}
          onClick={open("flex")}
        />
        <PageRow
          label="Vacation days"
          icon={<Icon d={ICONS.vacation} />}
          status={vacation ? `${formatVacationDays(vacation.remainingDays)} days` : "Not set up"}
          onClick={open("vacation")}
        />
      </MenuSection>

      <MenuSection title="Display">
        <ThemeRow />
        <PageRow label="Entry list" icon={<Icon d={ICONS.list} />} onClick={open("list")} />
        <PageRow
          label="Menu bar"
          icon={<Icon d={ICONS.menubar} />}
          status={menuBarMode.charAt(0).toUpperCase() + menuBarMode.slice(1)}
          onClick={open("menubar")}
        />
      </MenuSection>

      <MenuSection title="Account">
        <InlineRow
          label={state.employee?.name ?? "Signed in"}
          hint={state.employee?.email}
          icon={<Icon d={ICONS.user} />}
        >
          {showLogoutConfirm ? (
            <>
              <button
                onClick={() => {
                  setShowLogoutConfirm(false);
                }}
                className="shrink-0 rounded-lg bg-bg px-3 py-1.5 text-xs font-medium text-text-muted transition-colors hover:bg-border"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  void logout();
                  onSignedOut();
                }}
                className="shrink-0 rounded-lg bg-danger px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-danger/90"
              >
                Confirm sign out
              </button>
            </>
          ) : (
            <button
              onClick={() => {
                setShowLogoutConfirm(true);
              }}
              className="shrink-0 rounded-lg bg-danger/10 px-3 py-1.5 text-xs font-medium text-danger transition-colors hover:bg-danger/20"
            >
              Sign out
            </button>
          )}
        </InlineRow>
      </MenuSection>

      {version && (
        <p className="text-center text-[11px] text-text-muted">QTE Time Tracker {version}</p>
      )}
    </div>
  );
}

function MenuBarSettings() {
  const { state, dispatch } = useApp();
  const { displayPrefs } = state;

  async function persist(next: DisplayPrefs) {
    dispatch({ type: "SET_DISPLAY_PREFS", payload: next });
    await saveDisplayPrefs(next).catch(() => {});
  }

  async function setMode(mode: MenuBarMode) {
    if (mode === displayPrefs.menuBarMode) return;
    await persist({ ...displayPrefs, menuBarMode: mode });
  }

  async function toggleTrayIcon() {
    await persist({ ...displayPrefs, showTrayIcon: !displayPrefs.showTrayIcon });
  }

  const withIcon = displayPrefs.showTrayIcon;
  const options: { value: MenuBarMode; label: string; hint: string }[] = [
    { value: "off", label: "Off", hint: withIcon ? "Icon only" : "Play/pause only" },
    { value: "compact", label: "Compact", hint: withIcon ? "Icon + time" : "Time only" },
    { value: "full", label: "Full", hint: withIcon ? "Icon + time + task" : "Time + task" },
  ];

  return (
    <div className="space-y-4 px-4 py-4">
      <div className="rounded-xl border border-border bg-bg-card p-4">
        <div className="text-sm font-medium text-text">Menu bar display</div>
        <p className="mt-1 mb-3 text-xs text-text-muted">
          How much detail to show next to the menu bar icon while a timer is running.
        </p>
        <div className="flex overflow-hidden rounded-full border border-border">
          {options.map((opt) => {
            const active = displayPrefs.menuBarMode === opt.value;
            return (
              <button
                key={opt.value}
                onClick={() => {
                  void setMode(opt.value);
                }}
                className={`flex-1 rounded-full py-1.5 text-xs font-medium transition-all ${
                  active
                    ? "bg-primary text-white"
                    : "bg-transparent text-text-muted hover:text-text"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
        <div className="mt-1.5 flex">
          {options.map((opt) => (
            <div
              key={opt.value}
              className={`flex-1 text-center text-[10px] ${
                displayPrefs.menuBarMode === opt.value ? "text-text" : "text-text-muted"
              }`}
            >
              {opt.hint}
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-border bg-bg-card p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <img
              src={bearIcon}
              alt=""
              className={`h-5 w-5 shrink-0 transition-opacity ${
                displayPrefs.showTrayIcon ? "opacity-100" : "opacity-30"
              }`}
            />
            <div className="text-sm font-medium text-text">Bear icon</div>
          </div>
          <button
            role="switch"
            aria-checked={displayPrefs.showTrayIcon}
            aria-label="Show the bear icon in the menu bar"
            onClick={() => {
              void toggleTrayIcon();
            }}
            className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
              displayPrefs.showTrayIcon ? "bg-primary" : "bg-border"
            }`}
          >
            <span
              className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
                displayPrefs.showTrayIcon ? "translate-x-4" : ""
              }`}
            />
          </button>
        </div>
        <p className="mt-1 text-xs text-text-muted">
          Show the bear icon in the menu bar. Turn it off for a text-only tray — the play/pause
          control and the dropdown keep working.
        </p>
      </div>
    </div>
  );
}

function ListSettings() {
  const { state, dispatch } = useApp();
  const { displayPrefs } = state;

  async function persist(next: DisplayPrefs) {
    dispatch({ type: "SET_DISPLAY_PREFS", payload: next });
    await saveDisplayPrefs(next).catch(() => {});
  }

  async function setAutoCollapse(mode: ListAutoCollapse) {
    if (mode === displayPrefs.listAutoCollapse) return;
    await persist({ ...displayPrefs, listAutoCollapse: mode });
  }

  async function toggleGroupByWeek() {
    await persist({ ...displayPrefs, listGroupByWeek: !displayPrefs.listGroupByWeek });
  }

  async function setStickyHeadings(mode: ListStickyHeadings) {
    if (mode === displayPrefs.listStickyHeadings) return;
    await persist({ ...displayPrefs, listStickyHeadings: mode });
  }

  async function toggleCollapsibleGroups() {
    await persist({
      ...displayPrefs,
      listCollapsibleGroups: !displayPrefs.listCollapsibleGroups,
    });
  }

  const stickyOptions: { value: ListStickyHeadings; label: string; hint: string }[] = [
    { value: "off", label: "Never", hint: "Scroll away" },
    { value: "days", label: "Days", hint: "Day pinned" },
    { value: "both", label: "Days + weeks", hint: "Both pinned" },
  ];

  const collapseOptions: { value: ListAutoCollapse; label: string; hint: string }[] = [
    { value: "off", label: "Never", hint: "All expanded" },
    { value: "days", label: "Past days", hint: "Today expanded" },
    { value: "weeks", label: "Past weeks", hint: "This week expanded" },
  ];

  return (
    <div className="space-y-4 px-4 py-4">
      <div className="rounded-xl border border-border bg-bg-card p-4">
        <div className="text-sm font-medium text-text">Collapse entries</div>
        <p className="mt-1 mb-3 text-xs text-text-muted">
          Which entries start collapsed to a single line. You can still expand or collapse any card
          by hand.
        </p>
        <div className="flex overflow-hidden rounded-full border border-border">
          {collapseOptions.map((opt) => {
            const active = displayPrefs.listAutoCollapse === opt.value;
            return (
              <button
                key={opt.value}
                onClick={() => {
                  void setAutoCollapse(opt.value);
                }}
                className={`flex-1 rounded-full py-1.5 text-xs font-medium transition-all ${
                  active
                    ? "bg-primary text-white"
                    : "bg-transparent text-text-muted hover:text-text"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
        <div className="mt-1.5 flex">
          {collapseOptions.map((opt) => (
            <div
              key={opt.value}
              className={`flex-1 text-center text-[10px] ${
                displayPrefs.listAutoCollapse === opt.value ? "text-text" : "text-text-muted"
              }`}
            >
              {opt.hint}
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-border bg-bg-card p-4">
        <div className="flex items-center justify-between">
          <div className="text-sm font-medium text-text">Group by week</div>
          <button
            role="switch"
            aria-checked={displayPrefs.listGroupByWeek}
            aria-label="Group the day list by week"
            onClick={() => {
              void toggleGroupByWeek();
            }}
            className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
              displayPrefs.listGroupByWeek ? "bg-primary" : "bg-border"
            }`}
          >
            <span
              className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
                displayPrefs.listGroupByWeek ? "translate-x-4" : ""
              }`}
            />
          </button>
        </div>
        <p className="mt-1 text-xs text-text-muted">
          Add a heading with the week's total whenever a new week starts in the list.
        </p>
      </div>

      <div className="rounded-xl border border-border bg-bg-card p-4">
        <div className="text-sm font-medium text-text">Pinned headings</div>
        <p className="mt-1 mb-3 text-xs text-text-muted">
          Keep the heading you're scrolling through at the top of the list. Week headings can only
          pin while "Group by week" is on.
        </p>
        <div className="flex overflow-hidden rounded-full border border-border">
          {stickyOptions.map((opt) => {
            const active = displayPrefs.listStickyHeadings === opt.value;
            return (
              <button
                key={opt.value}
                onClick={() => {
                  void setStickyHeadings(opt.value);
                }}
                className={`flex-1 rounded-full py-1.5 text-xs font-medium transition-all ${
                  active
                    ? "bg-primary text-white"
                    : "bg-transparent text-text-muted hover:text-text"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
        <div className="mt-1.5 flex">
          {stickyOptions.map((opt) => (
            <div
              key={opt.value}
              className={`flex-1 text-center text-[10px] ${
                displayPrefs.listStickyHeadings === opt.value ? "text-text" : "text-text-muted"
              }`}
            >
              {opt.hint}
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-border bg-bg-card p-4">
        <div className="flex items-center justify-between">
          <div className="text-sm font-medium text-text">Foldable days and weeks</div>
          <button
            role="switch"
            aria-checked={displayPrefs.listCollapsibleGroups}
            aria-label="Let day and week headings fold their entries away"
            onClick={() => {
              void toggleCollapsibleGroups();
            }}
            className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
              displayPrefs.listCollapsibleGroups ? "bg-primary" : "bg-border"
            }`}
          >
            <span
              className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
                displayPrefs.listCollapsibleGroups ? "translate-x-4" : ""
              }`}
            />
          </button>
        </div>
        <p className="mt-1 text-xs text-text-muted">
          Click a day or week heading to fold every entry under it away, leaving just the heading
          and its total.
        </p>
      </div>
    </div>
  );
}

// Derive month from a stored start date (which is the last day of a month)
function dateToMonth(dateStr: string): string {
  const d = new Date(dateStr + "T12:00:00");
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function getDefaultMonth(): string {
  const now = new Date();
  // Default to previous month
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}`;
}
function monthToLastDay(monthStr: string): string {
  const [year = 0, month = 0] = monthStr.split("-").map(Number);
  const lastDay = new Date(year, month, 0); // day 0 of next month = last day of this month
  return fmtDate(lastDay);
}

function FlexSettings() {
  const { state, dispatch, resync } = useApp();
  const { flexConfig } = state;
  const now = useNow();

  const [paycheckMonth, setPaycheckMonth] = useState(
    flexConfig?.startDate ? dateToMonth(flexConfig.startDate) : getDefaultMonth()
  );
  const [initialHours, setInitialHours] = useState(flexConfig?.initialHours.toString() ?? "0");
  const [resetMonths, setResetMonths] = useState<string[]>(flexConfig?.resetMonths ?? []);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  // Selectable reset months: first counted month (after the paycheck month)
  // through the current month
  function resetMonthOptions(): string[] {
    if (!paycheckMonth) return [];
    const [y = 0, m = 0] = paycheckMonth.split("-").map(Number);
    const cursor = new Date(y, m, 1); // month after paycheck month
    const current = now;
    const currentKey = `${current.getFullYear()}-${String(current.getMonth() + 1).padStart(2, "0")}`;
    const options: string[] = [];
    for (let i = 0; i < 48; i++) {
      const key = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}`;
      if (key > currentKey) break;
      options.push(key);
      cursor.setMonth(cursor.getMonth() + 1);
    }
    return options;
  }

  function toggleResetMonth(key: string) {
    setResetMonths((prev) => (prev.includes(key) ? prev.filter((m) => m !== key) : [...prev, key]));
  }

  async function handleSave() {
    const hours = parseFloat(initialHours);
    if (!paycheckMonth || isNaN(hours)) return;

    setSaving(true);
    const startDate = monthToLastDay(paycheckMonth);
    const config: FlexConfig = {
      startDate,
      initialHours: hours,
      resetMonths: [...resetMonths].sort(),
    };
    try {
      await saveFlexConfig(config);
      dispatch({ type: "SET_FLEX_CONFIG", payload: config });
      // The pre-window entries (flexEntries) were fetched for the old start
      // date — reload so an earlier start date gets its entries
      resync();
      setSaved(true);
      setTimeout(() => {
        setSaved(false);
      }, 2000);
    } catch {
      dispatch({ type: "SET_ERROR", payload: "Failed to save flex config" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4 px-4 py-4">
      {/* Balance config */}
      <div className="space-y-3 rounded-xl border border-border bg-bg-card p-4">
        <h3 className="text-sm font-semibold text-text">Flex balance</h3>
        <div>
          <label className="mb-1 block text-xs text-text-muted">Latest paycheck month</label>
          <input
            type="month"
            value={paycheckMonth}
            onChange={(e) => {
              setPaycheckMonth(e.target.value);
            }}
            className="w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text focus:ring-2 focus:ring-primary/30 focus:outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs text-text-muted">Initial flex balance (hours)</label>
          <p className="mb-1.5 text-[10px] text-text-muted">
            Check your latest Fortnox paycheck for the current flex value.
          </p>
          <input
            type="number"
            step="0.5"
            value={initialHours}
            onChange={(e) => {
              setInitialHours(e.target.value);
            }}
            className="w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text focus:ring-2 focus:ring-primary/30 focus:outline-none"
          />
        </div>
      </div>

      {/* Reset config */}
      <div className="space-y-3 rounded-xl border border-border bg-bg-card p-4">
        <h3 className="text-sm font-semibold text-text">Flex resets</h3>
        <div>
          <p className="mb-1.5 text-[10px] text-text-muted">
            At the end of a reset month, flex above 50h is paid out and the balance is floored to
            50h. Usually quarterly (Mar, Jun, Sep, Dec).
          </p>
          <div className="flex flex-wrap gap-1.5">
            {resetMonthOptions().map((key) => {
              const active = resetMonths.includes(key);
              const label = new Date(key + "-15T12:00:00").toLocaleDateString("en-US", {
                month: "short",
                year: "2-digit",
              });
              return (
                <button
                  key={key}
                  onClick={() => {
                    toggleResetMonth(key);
                  }}
                  className={`rounded-full border px-2.5 py-1 text-xs transition-colors ${
                    active
                      ? "border-primary bg-primary text-white"
                      : "border-border bg-transparent text-text-muted hover:text-text"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <button
        onClick={() => {
          void handleSave();
        }}
        disabled={saving || !paycheckMonth}
        className="w-full rounded-lg bg-primary py-2 text-sm font-medium text-white transition-colors hover:bg-primary/90 disabled:opacity-50"
      >
        {saved ? "Saved!" : saving ? "Saving..." : "Save"}
      </button>
    </div>
  );
}

function VacationSettings() {
  const { state, dispatch, resync } = useApp();
  const { vacationConfig, projects } = state;

  const [payslipMonth, setPayslipMonth] = useState(
    vacationConfig?.startDate ? dateToMonth(vacationConfig.startDate) : getDefaultMonth()
  );
  const [initialDays, setInitialDays] = useState(vacationConfig?.initialDays.toString() ?? "");
  const [projectId, setProjectId] = useState(vacationConfig?.projectId ?? "");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const absenceProjects = projects
    .filter((p) => p.projectType === "ABSENCE")
    .sort((a, b) => a.name.localeCompare(b.name));

  async function handleSave() {
    const days = parseFloat(initialDays);
    if (!payslipMonth || isNaN(days) || !projectId) return;

    setSaving(true);
    const config: VacationConfig = {
      startDate: monthToLastDay(payslipMonth),
      initialDays: days,
      projectId,
    };
    try {
      await saveVacationConfig(config);
      dispatch({ type: "SET_VACATION_CONFIG", payload: config });
      // Pre-window entries were fetched for the old start date — reload so an
      // earlier start date gets its vacation entries
      resync();
      setSaved(true);
      setTimeout(() => {
        setSaved(false);
      }, 2000);
    } catch {
      dispatch({ type: "SET_ERROR", payload: "Failed to save vacation config" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4 px-4 py-4">
      <div className="space-y-3 rounded-xl border border-border bg-bg-card p-4">
        <h3 className="text-sm font-semibold text-text">Vacation day balance</h3>
        <div>
          <label className="mb-1 block text-xs text-text-muted">Latest payslip month</label>
          <input
            type="month"
            value={payslipMonth}
            onChange={(e) => {
              setPayslipMonth(e.target.value);
            }}
            className="w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text focus:ring-2 focus:ring-primary/30 focus:outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs text-text-muted">Vacation days remaining</label>
          <p className="mb-1.5 text-[10px] text-text-muted">
            Check your latest Fortnox payslip for your remaining vacation days.
          </p>
          <input
            type="number"
            step="0.5"
            value={initialDays}
            onChange={(e) => {
              setInitialDays(e.target.value);
            }}
            className="w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text focus:ring-2 focus:ring-primary/30 focus:outline-none"
          />
        </div>
      </div>

      <div className="space-y-3 rounded-xl border border-border bg-bg-card p-4">
        <h3 className="text-sm font-semibold text-text">Vacation project</h3>
        <div>
          <p className="mb-1.5 text-[10px] text-text-muted">
            Days logged on this AgileDay project after the payslip month count down your balance (8h
            = 1 day).
          </p>
          <Dropdown
            options={absenceProjects.map((p) => ({ id: p.id, label: p.name, color: p.color }))}
            selectedId={projectId || null}
            onSelect={setProjectId}
            placeholder="Select a project…"
            emptyLabel="No absence projects found"
          />
        </div>
      </div>

      <button
        onClick={() => {
          void handleSave();
        }}
        disabled={saving || !payslipMonth || !projectId || initialDays.trim() === ""}
        className="w-full rounded-lg bg-primary py-2 text-sm font-medium text-white transition-colors hover:bg-primary/90 disabled:opacity-50"
      >
        {saved ? "Saved!" : saving ? "Saving..." : "Save"}
      </button>
    </div>
  );
}

async function openClickUpTokenPage() {
  const { open } = await import("@tauri-apps/plugin-shell");
  await open("https://app.clickup.com/settings/apps");
}

function ClickUpSettings() {
  const { state, dispatch } = useApp();
  const accounts = state.clickup?.config.accounts ?? [];
  // The add form starts open when nothing is connected yet.
  const [adding, setAdding] = useState(false);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const showForm = adding || accounts.length === 0;

  async function addAccount() {
    const value = token.trim();
    setError(null);
    if (accounts.some((a) => a.token === value)) {
      setError("That account is already connected");
      return;
    }
    setBusy(true);
    try {
      const account = await createClickUpClient([]).getAccount(value);
      if (account.teams.length === 0) throw new Error("No workspaces on this account");
      // ClickUp time from today on is offered for AgileDay; older time is
      // assumed to be logged already.
      dispatch({ type: "SET_CLICKUP_ACCOUNT", payload: account });
      posthogClient?.capture("clickup_connected", { workspace_count: account.teams.length });
      setToken("");
      setAdding(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't reach ClickUp");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 px-4 py-4">
      {accounts.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-border bg-bg-card">
          {accounts.map((a, i) => (
            <div
              key={a.token}
              className={`flex items-center gap-3 px-4 py-3 ${i > 0 ? "border-t border-border" : ""}`}
            >
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium text-text">
                  {a.email || "ClickUp account"}
                </div>
                <div className="mt-0.5 truncate text-xs text-text-muted">
                  {a.teams.map((t) => t.name).join(", ")}
                </div>
              </div>
              <button
                onClick={() => {
                  dispatch({ type: "REMOVE_CLICKUP_ACCOUNT", payload: { token: a.token } });
                }}
                className="rounded-lg bg-danger/10 px-3 py-1.5 text-xs font-medium text-danger transition-colors hover:bg-danger/20"
              >
                Remove
              </button>
            </div>
          ))}
        </div>
      )}

      {showForm ? (
        <div className="space-y-3 rounded-xl border border-border bg-bg-card p-4">
          <h3 className="text-sm font-semibold text-text">
            {accounts.length > 0 ? "Add another ClickUp account" : "Connect ClickUp"}
          </h3>
          <div>
            <label className="mb-1 block text-xs text-text-muted">Personal API token</label>
            <ol className="mb-2 list-decimal space-y-0.5 pl-4 text-[11px] text-text-muted">
              <li>
                <button
                  type="button"
                  onClick={() => void openClickUpTokenPage()}
                  className="cursor-pointer font-semibold text-primary hover:underline"
                >
                  Open ClickUp → Settings → Apps
                </button>
                {accounts.length > 0 && " while signed in to the other account"}
              </li>
              <li>
                Under <b className="text-text">API Token</b>, click Generate (or Copy if you already
                have one).
              </li>
              <li>
                Paste it below — it starts with <code>pk_</code>.
              </li>
            </ol>
            <input
              type="password"
              value={token}
              onChange={(e) => {
                setToken(e.target.value);
              }}
              onKeyDown={(e) => e.key === "Enter" && token.trim() && !busy && void addAccount()}
              placeholder="pk_…"
              className="w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text focus:ring-2 focus:ring-primary/30 focus:outline-none"
            />
          </div>
          {error && <p className="text-xs text-danger">{error}</p>}
          <div className="flex gap-2">
            {accounts.length > 0 && (
              <button
                onClick={() => {
                  setAdding(false);
                  setToken("");
                  setError(null);
                }}
                className="rounded-lg bg-bg px-4 py-2 text-sm font-medium text-text-muted transition-colors hover:text-text"
              >
                Cancel
              </button>
            )}
            <button
              onClick={() => void addAccount()}
              disabled={busy || !token.trim()}
              className="flex-1 rounded-lg bg-primary py-2 text-sm font-medium text-white transition-colors hover:bg-primary/90 disabled:opacity-50"
            >
              {busy ? "Checking…" : "Connect"}
            </button>
          </div>
        </div>
      ) : (
        <button
          onClick={() => {
            setAdding(true);
          }}
          className="w-full rounded-lg border border-border bg-bg-card py-2 text-sm font-medium text-primary transition-colors hover:bg-bg"
        >
          + Add another ClickUp account
        </button>
      )}

      <p className="px-1 text-[11px] text-text-muted">
        Use + → ClickUp task to track a task from any connected account. Its time is logged in
        ClickUp and added to the AgileDay entry for the project you pick.
      </p>
    </div>
  );
}

function IntegrationSettings() {
  const { localApi } = useApp();
  const [busy, setBusy] = useState(false);

  async function toggle() {
    setBusy(true);
    try {
      await localApi.setEnabled(!localApi.enabled);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 px-4 py-4">
      <ClaudeAssistSettings />

      <div className="space-y-3 rounded-xl border border-border bg-bg-card p-4">
        <div className="flex items-start gap-3">
          <div className="flex-1">
            <div className="text-sm font-medium text-text">Local API for Claude Code</div>
            <p className="mt-1 text-xs text-text-muted">
              Lets Claude Code (and other tools on this Mac) see your running timer and write its
              description based on what you&apos;re working on. Only reachable from this computer,
              on port {LOCAL_API_PORT}.
            </p>
          </div>
          <button
            role="switch"
            aria-checked={localApi.enabled}
            onClick={() => {
              void toggle();
            }}
            disabled={busy}
            className={`relative h-6 w-10 shrink-0 rounded-full transition-colors disabled:opacity-50 ${
              localApi.enabled ? "bg-primary" : "bg-border"
            }`}
          >
            <span
              className={`absolute top-1 left-1 h-4 w-4 rounded-full bg-white shadow transition-transform ${
                localApi.enabled ? "translate-x-4" : ""
              }`}
            />
          </button>
        </div>
        {localApi.error && <p className="text-xs text-danger">{localApi.error}</p>}
      </div>

      {localApi.enabled && (
        <div className="space-y-3 rounded-xl border border-border bg-bg-card p-4">
          <div className="text-sm font-medium text-text">Set up Claude Code</div>
          <SetupStep
            title="1. Give Claude the timer tools (run once in a terminal)"
            code={CLAUDE_MCP_COMMAND}
          />
          <SetupStep
            title="2. Optional: remind Claude about the timer, at most every 30 min per session (add to ~/.claude/settings.json)"
            code={CLAUDE_HOOK_SETTINGS}
          />
          <p className="text-xs text-text-muted">
            To write the description from this customer&apos;s meetings and Linear/ClickUp tasks,
            run <code className="text-[10px]">/mcp__qte-time-tracker__describe_timer</code> in
            Claude Code.
          </p>
          <p className="text-[10px] text-text-muted">
            Claude only describes work for the timer&apos;s customer, and can only change the
            description of a running timer — never its project, task or time. The description is
            saved to AgileDay when you stop the timer, as usual.
          </p>
        </div>
      )}
    </div>
  );
}

function SetupStep({ title, code }: { title: string; code: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => {
        setCopied(false);
      }, 2000);
    } catch {
      // Clipboard unavailable — the text is selectable
    }
  }

  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="text-xs text-text-muted">{title}</span>
        <button
          onClick={() => {
            void copy();
          }}
          className="shrink-0 text-[10px] font-medium text-primary hover:text-primary-dark"
        >
          {copied ? "Copied!" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto rounded-lg border border-border bg-bg p-2 text-[10px] leading-snug whitespace-pre select-text">
        {code}
      </pre>
    </div>
  );
}
