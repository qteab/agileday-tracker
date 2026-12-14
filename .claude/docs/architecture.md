# Architecture

QTE Time Tracker is a macOS menu bar app for logging time to AgileDay. It uses Tauri v2 (Rust shell) with a React 19 frontend. There is no backend server — AgileDay is the database.

## Three Layers

### 1. Tauri Shell (`src-tauri/src/lib.rs`)

The Rust layer handles:

- **System tray menu**: Show, Continue, Stop, Sync (Cmd+R), New, Finalize (Cmd+F), Settings (Cmd+,), Quit
- **Window lifecycle**: show/hide toggle, Dock visibility (ActivationPolicy), window close = hide (not quit)
- **OAuth callback server**: Localhost HTTP server on `127.0.0.1:19847` captures OAuth redirect
- **Timer status**: `set_timer_status` Tauri command updates tray menu text and button states (also carries the inactivity prefs)
- **Tray tick**: a 1-second background task keeps the menu bar timer advancing while the window is hidden. It reads state on its own thread but hands the actual tray update (`apply_tray_state`) to `run_on_main_thread`. Tray/menu setters called off the main thread block until the main thread runs them, so calling `apply_tray_state` (which holds locks across those setters) from the tick thread deadlocks against `set_timer_status` and freezes the app. Never update the tray from a background thread.
- **Inactivity detection**: while a timer runs and the feature is enabled, the 1-second tray tick reads system-wide idle via `CGEventSourceSecondsSinceLastEventType` (CoreGraphics FFI, no permission prompt). Past the threshold it shows a red status-dot icon (`tray-inactive.png`) + "You've been inactive for Hh Mm" title, and emits an `inactivity` event. Detection is Rust-owned because the WebView can't see input outside its own (usually hidden) window.
- **Claude runner** (`src-tauri/src/claude_runner.rs`): runs Claude Code headless (`claude -p`) for the Claude assistant. Finds the CLI through the user's login shell (`$SHELL -ilc`, since GUI apps don't get the shell PATH) with fallbacks, and runs it locked down: `--tools ""` (no built-in tools), `--permission-mode dontAsk` + `--allowedTools` (read-only connector tools from the frontend), hooks disabled, empty working dir in the app cache, `--no-session-persistence`, `--max-budget-usd`, `--json-schema` for structured output, one run at a time, with a timeout. Commands: `claude_status`, `run_claude`, `set_claude_instructions` (custom instructions also used by the local API's hook text and `describe_timer` prompt).
- **Local API** (`src-tauri/src/local_api.rs`, opt-in via Settings → Claude): HTTP server on `127.0.0.1:19848` so Claude Code and other local tools can read the running timer and set its description. Serves REST (`GET /v1/timer`, `PUT /v1/timer/description`), a plain-text context endpoint for a Claude Code `UserPromptSubmit` hook (`POST /v1/claude/context` with the hook's stdin JSON; throttled by `SessionTracker` to once per 30 min per Claude session and once per new timer) and a stateless MCP server (`POST /mcp`, Streamable HTTP, JSON responses) with `get_current_timer` / `set_timer_description` tools and a `describe_timer` prompt that has Claude gather the customer's meetings and Linear/ClickUp tasks since the timer started. All text tells Claude to describe only work for the timer's customer (`customerName` from the project). Rejects requests with an `Origin` header or a non-localhost `Host`, and writes need `Content-Type: application/json`. The module has no Tauri dependency; its unit tests run with `cargo test --lib`. React pushes a `TimerSnapshot` on every timer change (`update_local_api_timer`, from `src/hooks/useLocalApi.ts`); description changes come back as the `local-api-set-description` event. `set_local_api_enabled` binds the port the first time it's enabled; while disabled, requests get 403.
- **Plugin registration**: store, shell, http (with `unsafe-headers`), deep-link, updater, process, log

Communication between Rust and React uses Tauri events (`sync-data`, `tray-stop-timer`, `tray-continue-last`, `tray-open-settings`, `tray-open-finalize`, `inactivity`, `local-api-set-description`) and Tauri commands (`invoke`).

### 2. React Frontend (`src/`)

Single-page app rendered in a Tauri webview window (450x700, resizable, overlay title bar).

```
src/
  App.tsx              — Root: auth gate → LoginScreen or AuthenticatedApp
  main.tsx             — React root + AppProvider
  api/                 — API abstraction (provider pattern, auth, types)
  components/          — UI components (all .tsx)
  hooks/               — useTimer custom hook
  store/               — Context + useReducer state management
  utils/               — flex calc, week helpers, holiday set
  styles/index.css     — Tailwind CSS theme (custom colors)
```

### 3. API Abstraction (`src/api/`)

`ApiProvider` interface with two implementations:

| Implementation     | File           | Purpose                                                                  |
| ------------------ | -------------- | ------------------------------------------------------------------------ |
| `AgileDayProvider` | `agileday.ts`  | Real REST client with Bearer JWT, token refresh, HTTPS enforcement       |
| `MockProvider`     | `mock-core.ts` | In-memory storage with seeded data, injectable `EntryStore` (tests only) |

Provider is created in `context.tsx` based on auth state. If authenticated, `createAgileDayProvider()` is used. Otherwise `null` (login screen shown).

`global-tasks.ts` sits alongside them as a helper rather than a provider:
`createGlobalDefaultTaskLoader` discovers the tenant's "(global default)" tasks
and is memoised **per provider instance**, so the page-the-whole-catalogue cost
is paid once per session and only on first use. It resolves to `[]` on any
failure, which is what keeps `getTasks` degrading to the project's own tasks
instead of breaking when an undocumented endpoint changes.

## Claude Assistant

`src/hooks/useClaudeAssist.ts` (mounted in `AppProvider`, exposed as `claude` on the context) drives it; prompts, schemas, result parsing, the schedule and the tool allowlist are pure functions in `src/utils/claude-assist.ts`. Settings persist in `claude-assist.json` (`src/store/claude-assist-store.ts`).

- **Additive only.** Users log one entry per customer per day, so Claude never rewrites a description: it returns items to add (`add: string[]`), which are deduplicated against what's there.
- **Timer**: while a timer runs and auto mode is on, a run is due one interval after start, then one interval after each run, doubling (up to 4×) after runs with nothing new. No run while one is busy or a suggestion is pending. The result (`TimerSuggestion.addition`) is shown as an editable line (`ClaudeTimerSuggestion`) and appended with `appendToDescription` only if it's still the same timer.
- **Today / this week** (`ClaudeFillModal`): the review lives in the hook (`review`: idle → running → ready → applying → applied, or error), so closing the modal keeps the run and the edits; the title-bar ✦ spins while busy and shows a dot when results wait. `startReview` fetches fresh entries, keeps editable work entries (`selectEditableEntries`: not SUBMITTED/APPROVED, not `summary-`, not ABSENCE/IDLE) and asks Claude for missing items. Suggestions become editable drafts (`draftsFromSuggestions`); `applyReview` takes `pendingChanges` (selected drafts, edited lines, minus what's already there), re-reads entries, merges with `mergeDescriptions` before PATCHing, then resyncs.
- **Cancel**: `cancelRun` → `cancel_claude` kills the `claude` process (`claude_runner::cancel`); the run resolves as "Cancelled" and the review goes back to idle.
- Blocked tools come back in `permission_denials`; Settings offers **Allow** for read-only-looking ones (`isReadOnlyTool`), stored in `extraAllowedTools`.

## State Management

Uses React Context + `useReducer` (no external state library).

**Context** (`src/store/context.tsx`): `AppProvider` wraps the app. Exposes `{ state, dispatch, api, isConnected, isAuthLoading, logout, onLogin }`.

**Reducer** (`src/store/reducer.ts`): Pure function, 20 action types. State shape:

```typescript
interface AppState {
  employee: Employee | null;
  projects: Project[];
  myProjectIds: string[]; // allocated projects
  projectOpeningMap: Record<string, string>;
  tasks: Task[];
  taskBillableById: Record<string, boolean>;
  entries: TimeEntry[]; // last 30 days + 30 days ahead
  allocationDays: AllocationDay[]; // per day per opening, for allocationRange
  allocationRange: { start: string; endExclusive: string } | null; // this week ∪ this month
  allocationSource: "agileday" | "estimate" | null;
  allocationsFetchedAt: number | null;
  timer: TimerState; // isRunning, projectId, taskId, startTime
  flexConfig: FlexConfig | null;
  flexEntries: TimeEntry[] | null; // entries before the 30-day window (for flex calc)
  holidays: Holiday[];
  displayPrefs: DisplayPrefs; // menuBarMode, theme, inactivity settings
  inactivity: InactivityState; // idleSeconds, isAway, pendingReturn (Discard/Keep)
  loading: boolean;
  error: string | null;
}
```

**Inactivity slice**: Rust emits `inactivity` ({ idle_seconds, is_away }) on each change of away-state or idle-minute; `useInactivitySync` dispatches `SET_INACTIVITY`. The reducer raises a `pendingReturn` (frozen away duration) on the away→active transition — the `InactivityBanner` then shows a persistent Discard/Keep prompt and `useTimer.stop` is blocked until it's resolved (`RESOLVE_RETURN`). Discard shifts the timer's `startTime` forward by the away duration.

**Persistence** (via Tauri store plugin):

- `timer-store.ts` — running timer survives app quit/crash
- `unsaved-store.ts` — entries whose save failed (`syncStatus: "unsaved"`) survive sync and restart; `SET_ENTRIES` keeps them over the fetched copy until the card's Retry succeeds or Discard drops them
- `flex-store.ts` — flex config (startDate + initialHours)
- Auth tokens stored in Tauri store (see auth section)

## Data Loading

On auth, `context.tsx` loads data in this order:

1. `getCurrentEmployee()` — user identity
2. `getProjects()` + `getMyProjects()` — in parallel, enriches projects with type from allocations
3. `getTimeEntries()` — last 30 days + 30 days ahead (local dates, not UTC)
4. Background: flex config → holidays → extended entries (if flex start is older than 30 days)
5. Background: task billable flags for all projects with entries

Sync can be re-triggered via tray menu (Cmd+R) or the `sync-data` event, which increments `syncCounter` and re-runs the data load effect.

## Allocated Hours

AgileDay is the source of truth for allocated hours, so the Allocation tab adds up AgileDay's own per-day numbers instead of working them out. `AllocationView` calls `loadAllocationDays` (`src/utils/load-allocation-days.ts`), which reads `getAllocationDays` (`/v1/allocation_reporting/employee/id/{id}`) for the range covering this week and this month (`allocationFetchRange`). The view sums the days with `allocatedMinutesOn` / `allocatedByProject` (`src/utils/allocation-days.ts`). Minutes may be fractional and are rounded once per figure, after summing: the header total over the period's dates, each project row over its own days. Rows with zero or negative minutes are dropped when the report is read.

If the report can't be read (a role without access, an error, or a body that isn't a list), `loadAllocationDays` falls back to `getAllocations` (`/v2/opening`) and `allocationDaysFromOpenings`: percentage × 8h on each weekday inside the opening, Swedish public holidays left out. The holidays for the range are fetched right there (`getHolidays("SE", …)`), so the estimate doesn't depend on flex being set up; if they can't be fetched, every weekday counts. `allocationSource` is then `"estimate"` and the header shows "Estimated". Both confirmed and tentative openings count, in both modes.

The report is recalculated nightly, so an allocation changed today shows tomorrow. The cache lasts 24h (`isAllocationCacheFresh`), and the data is fetched again when the week or month changes or on manual refresh. Each fetch has a key of employee + range (`allocationRequestKey`); only the answer to the latest fetch is stored, so a fetch overtaken by a new week or month, a logout or an unmount is dropped rather than overwriting newer state. The app only ever asks for the signed-in employee's own report.

## Timer Flow

Timer is card-level — each project card (1:1 with an AgileDay entry) has its own play/stop button. Only Today's cards show timer controls.

1. User clicks play on a project card → `startForCard(projectId, taskId)`
2. Any running timer is stopped first (single-timer invariant)
3. `dispatch SET_TIMER { projectId, taskId, isRunning: true, startTime: now() }`
4. `useTimer` hook calculates elapsed from `now() - startTime` every second (no drift)
5. Tray menu shows elapsed time via `set_timer_status` Tauri command
6. Stop → capture timer state, `dispatch RESET_TIMER`, compute total minutes (entry + session)
7. `api.createTimeEntry()` — sends full state (total minutes + description) to AgileDay
8. On success: mark `synced`. On failure: mark `unsaved`, show error banner.

Timer state no longer includes `description` — descriptions live on entries and are edited inline on cards.

## Entry Layout

The UI uses a **card-per-project-per-day** layout that maps 1:1 to AgileDay's data model. Each card represents one AgileDay entry with:

- Project name + task tag in header
- Billable indicator (display-only)
- Elapsed time + play/stop (Today's cards only)
- Stacked description lines with connector rail (inline-editable)

New cards are created via the floating + button (FAB), which opens a project/task picker dialog.

## Sync Model

**App is source of truth when saving.** The app always sends the full entry state to AgileDay — total minutes and complete description string. No merging, no diffing, no consolidation. `createTimeEntry` checks if an entry already exists for the same (project, task, date); if so, it PATCHes with the app's state; otherwise, it POSTs a new one.

**AgileDay is source of truth when loading.** On startup/sync, entries are fetched and rendered as-is. The card layout maps 1:1 to AgileDay entries.

**One entry per (project, task, date).** Enforced by the FAB (checks before creating) and the provider (PATCHes existing instead of creating duplicates).

## Window Behavior

- Window close hides the window (doesn't quit). Quit only via tray menu.
- When window is visible: app appears in Dock and Cmd+Tab.
- When hidden: app disappears from Dock (ActivationPolicy toggle in Rust).
- Title bar uses macOS overlay style with custom drag region.

## Telemetry (PostHog)

`src/posthog.ts` initialises `posthog-js` and exports `posthogClient` and `posthogLogger`. Both are `undefined` when telemetry is off, so call sites use optional chaining (`posthogClient?.capture(...)`).

**When it runs.** Only when `VITE_POSTHOG_KEY` and `VITE_POSTHOG_HOST` are present at build time. Release builds get them from the GitHub repo variables `POSTHOG_KEY` / `POSTHOG_HOST`. Tests never send. Dev builds send only with `VITE_POSTHOG_ENABLE_IN_DEV=true` in `.env` (see `.env.example`).

**What is sent.**

- Product events: `timer_started`, `time_entry_saved`, `time_entry_updated`, `time_entry_deleted`, `timesheet_submitted`, `timesheet_rounded`, `clickup_connected`. Properties are counts and flags — never descriptions, project or customer names.
- Unhandled errors and promise rejections (`$exception`), scrubbed — see below.
- Logs: `agileday_api_request_failed` / `agileday_api_network_error` from `request()` in `src/api/agileday.ts`, with method, status and duration (no URL).
- Unhandled errors are scrubbed by `scrubExceptionEvent` (`src/utils/telemetry-scrub.ts`, wired as `before_send`): the message is cut at the first `": "` and URLs/emails are redacted, because AgileDay errors embed the request URL (employee ID) and response body.
- **Anonymous by design.** No `identify()`, `person_profiles: "never"`, `$geoip_disable: true`. Each install keeps a random PostHog ID so unique-user counts work, but nothing links it to a person. Never add employee ID, email, name, descriptions, project or customer names to events.
- Every event carries `app_version` (registered from Tauri `getVersion()`).

**What is off.** Autocapture, session replay, heatmaps, dead clicks, surveys, product tours. `disable_external_dependency_loading` is on and the exception/logs extensions are bundled from `posthog-js/dist/*`, so the webview never loads remote scripts. CSP allows `connect-src https://*.posthog.com` only.

**Not covered.** Rust panics in the Tauri shell are not reported.
