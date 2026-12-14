# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev              # Start Vite dev server (port 1420)
npm run tauri dev        # Start full Tauri app in dev mode (Rust + Vite)
npm run check            # Run all checks: typecheck → lint → format:check → test
npm run test             # Vitest (single run)
npm run test:watch       # Vitest watch mode
npm run lint             # oxlint, type-aware strict (src/ only)
npm run typecheck        # tsc --noEmit
npm run format           # oxfmt write (sorts imports + Tailwind classes)
npm run format:check     # oxfmt check (CI uses this)
```

Building the app:

```bash
source "$HOME/.cargo/env"    # Rust must be in PATH
npx tauri build --bundles app   # Build .app only (faster)
npx tauri build                 # Build .app + .dmg
```

The built app lands at `src-tauri/target/release/bundle/macos/QTE Time Tracker.app`.

## Architecture

macOS menu bar time tracker that syncs to AgileDay. Tauri v2 (Rust) shell + React 19 frontend.

**No backend.** AgileDay is the database. Users must sign in with AgileDay OAuth — there is no offline/mock mode for end users (mock provider exists only for tests).

### Three layers

1. **Tauri shell** (`src-tauri/src/lib.rs`) — system tray menu (Show, Sync, New, Stop, Quit), window lifecycle (show/hide, Dock visibility toggle), localhost OAuth callback server, plugin registration. `src-tauri/src/local_api.rs` is the opt-in local API on `127.0.0.1:19848` (REST + MCP + Claude hook context) that lets Claude Code set the running timer's description; Rust tests: `cd src-tauri && cargo test --lib`. `src-tauri/src/claude_runner.rs` runs Claude Code headless (read-only connector tools only) for the Claude assistant, driven by `src/hooks/useClaudeAssist.ts` with pure logic in `src/utils/claude-assist.ts`
2. **React frontend** (`src/`) — UI components, state via Context+useReducer, timer logic
3. **API abstraction** (`src/api/provider.ts`) — `ApiProvider` interface with two implementations:
   - `mock-core.ts` → in-memory storage, seeded data, testable via injectable `EntryStore` (tests only)
   - `agileday.ts` → real REST API client with Bearer JWT, token refresh, HTTPS enforcement, Origin header override

### Provider switching

`src/store/context.tsx` checks auth state on mount. If authenticated → `createAgileDayProvider()`, otherwise → `null` (login screen shown). Data reloads when `isConnected` or `syncCounter` changes. Sync can be triggered via tray menu (Cmd+R).

### Auth flow (OAuth 2.1 PKCE)

`src/api/auth.ts` has the PKCE primitives. `src/api/auth-manager.ts` orchestrates the flow using a localhost HTTP server on port 19847 to capture the OAuth callback redirect. Constants (tenant `qvik`, client_id) are hardcoded in `auth-manager.ts` for company-wide use. Background token refresh runs every 30s, refreshes when < 1 min to expiry.

### State shape

`src/store/reducer.ts` — `AppState` holds: employee, projects, myProjectIds (allocated projects), tasks, entries (last 30 days), timer (running state + timestamps), loading, error. The timer uses timestamp-based elapsed calculation (no drift).

### ClickUp (optional)

`src/api/clickup.ts` + `src/components/ClickUp.tsx`. Users connect one or more ClickUp accounts (Settings → ClickUp), each with its own personal API token; no OAuth since there is no backend to hold a client secret. Time entries and tasks carry their workspace (`teamId`), and the client picks the token of the account that workspace belongs to. Tracking a ClickUp task still writes to the day's single AgileDay entry for the chosen project+task — the task appears as one `- CU-<id> <name>` comment line and its minutes are added to the total. Each session is also logged as a ClickUp time entry (start + duration). The list renders each `CU-` line as its own card, with minutes taken from ClickUp time entries; the project card shows the remainder. Which ClickUp entries are already counted in AgileDay is kept locally in `clickup.json` (`sync.synced`, plus `sync.since[teamId]` = start of the day each workspace was connected). Unsynced ClickUp time on a task already linked that day is added automatically; other unsynced time and timers running in ClickUp are offered in `ClickUpBanner`.

### Telemetry (PostHog)

`src/posthog.ts` — product events, unhandled JS errors and AgileDay API error logs, EU host. Only active in builds that get `VITE_POSTHOG_KEY`/`VITE_POSTHOG_HOST` (release CI reads repo variables `POSTHOG_KEY`/`POSTHOG_HOST`); never in tests, and in dev only with `VITE_POSTHOG_ENABLE_IN_DEV=true`. Anonymous: no `identify()`, no person profiles, no GeoIP, exception messages scrubbed (`src/utils/telemetry-scrub.ts`). Explicit events only — no autocapture, no session replay, no remote scripts. Never put employee ID, email, name, entry descriptions, project or customer names in events. See `.claude/docs/architecture.md` → Telemetry.

## API endpoints used

AgileDay requires `Origin: https://qvik.agileday.io` header on all requests (Tauri HTTP plugin with `unsafe-headers` feature).

- Reading entries: `/v1/time_entry/employee/id/{id}?startDate=&endDate=` — filtered by work date, all statuses, with descriptions. `endDate` is **exclusive**, so callers pass `endDate + 1 day`.
- Fallback (only if the primary read fails): `/v1/time_entry/employee/id/{id}/updated` with a 400-day `updatedAfter` lookback. This param filters by last-update time, not work date — never use it as a date range.
- Top-up: `/v1/timesheets/{id}/summary` (all statuses, no descriptions), fetched for **every** month the window touches.
- Creating: `POST /v1/time_entry/employee/id/{id}` — checks for existing entry first (same project+date+description), PATCHes if found, creates if not. Multiple duplicates are consolidated (create new total, delete old).
- Submitting: `POST /v1/timesheets/by-employee/month/{month}` (employee filter) to find the timecard for week+month, then `POST /v1/time_entry/employee/id/{id}/time_card/id/{timeCardId}` with `{status: "SUBMITTED"}`. AgileDay keeps one timecard per week **per month**, so a week crossing a month boundary is two timesheets (`getTimesheetPeriod` in `src/utils/week.ts`).
- Projects: `GET /v1/project?projectStage=ACTIVE`
- Allocated projects: `GET /v2/opening` with employee filter
- Allocated hours (Allocation tab): `GET /v1/allocation_reporting/employee/id/{id}?startDate=&endDate=` — AgileDay's per-day numbers, `endDate` exclusive, up to a day behind. Falls back to an estimate from `/v2/opening` if it fails.
- Tasks: `GET /v1/project/id/{id}/task`

## Testing

Tests live mostly in `src/api/__tests__/` (plus `src/utils/__tests__/` and `src/store/__tests__/`):

- `mock-provider.test.ts` — 45 tests for the ApiProvider contract via mock implementation
- `agileday-provider.test.ts` — 61 tests for the AgileDay client (mocked fetch, JWT decode, auth flow, global default tasks, allocation report)
- `entry-sync.test.ts` — 15 tests for the create/update/delete/read sync journey
- `global-tasks.test.ts` — 13 tests for tenant global-default discovery via `/v2/task`
- Plus flex, vacation, rounding, holidays, date-range, week, description, task-picker, inactivity and allocation suites

Total: 487 tests. Run a single file: `npx vitest run src/api/__tests__/mock-provider.test.ts`

## CI/CD

- **CI** (`.github/workflows/ci.yml`): runs on push to main + PRs. Typecheck, lint, format, test.
- **Release** (`.github/workflows/release.yml`): manual dispatch from GitHub Actions. Choose patch/minor/major → auto-bumps version in 3 files (`package.json`, `tauri.conf.json`, `Cargo.toml`), commits, tags, builds macOS DMG + updater artifacts, publishes GitHub Release.

Secrets: `TAURI_SIGNING_PRIVATE_KEY` (Tauri-generated key for update signing).

## Key decisions

- **Both project and task are required** before starting timer. Description is optional.
- **Auto-submit is opt-in** (`displayPrefs.autoSubmit`, Settings → Tracking). When on, every AgileDay write is bracketed by timecard status changes — the affected week is set back to SAVED, the normal write runs untouched, then the week is submitted again — so entry consolidation is unchanged and no duplicates appear. Submitted entries stay editable in the app while it is on (`isEntryLocked`); APPROVED always locks. Status changes are best-effort and never fail a time entry write.
- **Entry consolidation on AgileDay** — same description + project + date = one entry. Timer stop checks for existing entry, PATCHes if 1 match, consolidates if multiple matches (create + delete old).
- **Individual sessions in app UI** — each timer stop adds a visible session locally, grouped by description. AgileDay gets the aggregated total.
- **Saving to AgileDay is immediate** — stop timer → POST/PATCH. Failed saves marked `syncStatus: "unsaved"`.
- **Submitted entries are locked** — can't edit in the app, only via AgileDay web. Play button still works (starts new today entry). Auto-submit is the exception: while it is on, SUBMITTED stays editable (APPROVED never does).
- **Projects filtered by allocation** — default shows only projects user is allocated to. Search bar searches all active projects.
- **Continue button always starts as today** — date changes only via AgileDay.
- **Claude assistant only adds** — it appends lines to descriptions (never rewrites), and the user edits/approves every line before it's saved.
- **Window close hides, doesn't quit** — quit only via tray menu. App shows in Dock/Cmd+Tab when window is visible.

## Specs

`specs/agileday-tracker/` contains `plan.md` (implementation plan), `spec.md` (acceptance criteria), and `openapi.yaml` (AgileDay REST API spec). Note: plan.md task checkboxes may be outdated — most Phase 1-4 tasks are complete.

## Detailed Documentation

Comprehensive specs for AI agents and contributors in `.claude/docs/`:

- [Architecture](.claude/docs/architecture.md) — Three-layer design (Tauri shell, React frontend, API abstraction), state management, data flow, timer logic, entry consolidation
- [API & Auth](.claude/docs/api-and-auth.md) — AgileDay REST endpoints, OAuth 2.1 PKCE flow, token management, ApiProvider interface
- [UI Components](.claude/docs/ui-components.md) — All components, layout structure, hooks, styling (Tailwind theme)
- [Conventions](.claude/docs/conventions.md) — TypeScript strict mode, oxfmt/oxlint config, React patterns, naming, file organization
- [Testing](.claude/docs/testing.md) — Vitest setup, 487 tests, test patterns, coverage scope
- [Domain Glossary](.claude/docs/domain.md) — AgileDay concepts, entry status lifecycle, app-specific terms
