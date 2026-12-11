# UI Components

## Layout & Navigation

The app has a fixed-width (432px) panel layout: draggable title bar at top, then content area. Navigation is managed by state in `AuthenticatedApp` (`App.tsx`):

- **Default view**: TabSwitcher + (ProjectCardList | AllocationView) + FAB overlay
- **Settings**: SettingsView (replaces content, has back button)
- **Finalize**: FinalizeView (replaces content, has back button)

Settings and Finalize are triggered by tray menu events or header buttons.

### Title bar

3-column grid (`grid-cols-[1fr_auto_1fr]`, equal side columns so the wordmark stays centered regardless of side content): left (traffic lights space + flex badge), center ("QTE TIME TRACKER" wordmark), right (finalize icon + settings icon).

## Component Inventory

### Core (`src/components/`)

| Component                | File                    | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------ | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **ProjectCard**          | `ProjectCard.tsx`       | Card per project-per-day. Everything is edited **inline** on non-submitted cards: descriptions (contentEditable, save on blur), **time** (click the counter → `H:MM` input; works while running too), **project** + **task** (click the name/tag → inline `chip` pickers), and **delete** (trash icon → confirmation modal with Cancel/Delete; closes on backdrop click or Escape). Past-day cards show a **quick-open** play button that starts the same project+task as a new Today entry (disabled if already tracked today). The delete confirmation is the only modal.        |
| **ProjectCardList**      | `ProjectCardList.tsx`   | Scrollable list of entries grouped by day. Each day has a header (day name + total) then a column of `ProjectCard` components.                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **Fab**                  | `Fab.tsx`               | Floating + button (bottom-right). Opens a centered `Modal` with ProjectPicker + TaskPicker to create a new Today entry and auto-start the timer. The task picker hides tasks already tracked today for the selected project (one entry per project+task+date). Locally-created entries get a `local-` id prefix until first synced.                                                                                                                                                                                                                                                |
| **entry-edit** (helpers) | `entry-edit.ts`         | Pure helpers for card editing: `parseDurationInput`/`formatDurationInput` (duration ⇄ minutes), `computeRunningTimeEdit` (running-time edit math), `isLocalOnlyEntry` (`local-` id prefix check), `usedTaskIds` (task ids already used for a project+date, used to filter the picker). Unit-tested in `entry-edit.test.ts`.                                                                                                                                                                                                                                                        |
| **ProjectPicker**        | `ProjectPicker.tsx`     | Dropdown for selecting a project. Three groups: "My projects" (allocated, non-absence — plus, when `usageDate` is set, any non-absence project already tracked that day, and the currently-selected project), "Other projects" (shown when searching), and "Absence" (always visible, all `projectType: "ABSENCE"` projects regardless of allocation). Search bar searches all active projects; absence matches stay in the Absence group. The optional `usageDate` prop surfaces that day's tracked projects so a card's own (possibly non-allocated) project is always pickable. |
| **TaskPicker**           | `TaskPicker.tsx`        | Dropdown filtered by selected project. Shows billable indicator, and a muted "(global default)" hint on tenant-level tasks. Optional `excludeIds` set hides tasks (used inline to hide tasks already logged for the same project+date, preventing duplicate entries). Renders a disabled "No tasks available" / "Couldn't load tasks" notice instead of vanishing — see below.                                                                                                                                                                                                     |
| **BillableIndicator**    | `BillableIndicator.tsx` | 22px square display-only indicator showing if a task is billable (accent $ when billable, grey when not).                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **Modal**                | `Modal.tsx`             | Generic centered modal dialog over a slightly blurred backdrop (`bg-black/20 backdrop-blur-[2px]`). Closes on backdrop click or Escape via `onClose`. Owns the layout so all modals look alike: `title` (bold), optional `subtitle`, optional custom `children`, and `actions` — full-width buttons with `primary`/`secondary`/`danger` variants, `disabled` and `autoFocus` flags. Used for the delete confirmation in ProjectCard and the new-entry dialog in Fab.                                                                                                               |

#### TaskPicker states

The picker used to `return null` whenever its task list was empty, which made
three different situations look identical: no project selected, a project with no
tasks, and a failed fetch. Combined with the FAB's `disabled={!projectId || !taskId}`
gate, the 75 projects that own no tasks showed no picker and no explanation — the
timer simply could not start and nothing said why.

`describeTaskPickerState` (`src/utils/task-picker.ts`) now decides what to show,
as a pure function so the states are unit-testable without a DOM:

| State    | When                                                                           | Renders                                                                               |
| -------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| `hidden` | no project selected, or the fetch is still in flight                           | nothing (loading stays hidden to avoid flashing an empty state)                       |
| `notice` | task list empty → "No tasks available"; fetch rejected → "Couldn't load tasks" | a disabled, non-interactive control carrying the label                                |
| `ready`  | at least one active task                                                       | the dropdown; rows whose task is a global default get a muted "(global default)" hint |

The error check comes _before_ the task list, so a stale list left over from the
previously selected project cannot mask a failed fetch.

### Views

| Component          | File                 | Purpose                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------ | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **AllocationView** | `AllocationView.tsx` | Week/month allocation vs actual hours comparison. Shows per-project breakdowns. Allocated hours come from AgileDay's allocation report; if it can't be read, they're estimated from openings and the header shows "Estimated". See architecture → Allocated Hours.                                                                                                                                                  |
| **FinalizeView**   | `FinalizeView.tsx`   | Timesheet submission UI: week summaries, per-day detail, rounding confirmation (15-min increments).                                                                                                                                                                                                                                                                                                                 |
| **FlexView**       | `FlexView.tsx`       | Flex time balance display: hourly delta per week from configured start date.                                                                                                                                                                                                                                                                                                                                        |
| **SettingsView**   | `SettingsView.tsx`   | Settings menu in three sections. Single-control settings are edited inline in the menu (`InlineRow`); the rest are `PageRow`s that drill into a sub page and show its current value. Tracking (inactivity warning + auto-submit inline, ClickUp), Balances (Flex, Vacation days), Display (theme inline, Entry list, Menu bar), Account (name, email, sign out). Flex and Vacation days rows show the live balance. |
| **LoginScreen**    | `LoginScreen.tsx`    | OAuth "Sign in with AgileDay" button. Shown when not authenticated.                                                                                                                                                                                                                                                                                                                                                 |

### Alerts & Indicators

| Component            | File                   | Purpose                                                                                                                                                                                                                                                                                                                                 |
| -------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **SubmissionAlert**  | `SubmissionAlert.tsx`  | Banner showing submission deadline for the current week. Dismissable per-week.                                                                                                                                                                                                                                                          |
| **FlexSetupAlert**   | `FlexSetupAlert.tsx`   | Banner prompting flex configuration if not set up.                                                                                                                                                                                                                                                                                      |
| **FlexBadge**        | `FlexBadge.tsx`        | Small badge in header showing current flex balance. Clickable → opens flex settings.                                                                                                                                                                                                                                                    |
| **UpdateChecker**    | `UpdateChecker.tsx`    | App update notification banner (Tauri updater plugin).                                                                                                                                                                                                                                                                                  |
| **TabSwitcher**      | `TabSwitcher.tsx`      | List/Allocation segmented control. Styled with sandbox background, pill-shaped track, bold tabs.                                                                                                                                                                                                                                        |
| **InactivityBanner** | `InactivityBanner.tsx` | Rendered on the List tab, above `ProjectCardList`. Amber "Inactive for Hh Mm" while away; on return a persistent "You were away … — Discard/Keep" prompt. Discard rewinds the timer's `startTime`; Keep dismisses. Reads the `inactivity` reducer slice; light-amber (matches the empty-description warning, stays light in dark mode). |

## Hooks

### `useTimer` (`src/hooks/useTimer.ts`)

Card-level timer hook. Returns:

```typescript
{
  (isRunning,
    projectId,
    taskId,
    elapsed, // state
    startForCard,
    stop); // actions
}
```

Key behaviors:

- Timer state is `(projectId, taskId, startTime, isRunning)` — no description (descriptions live on entries)
- `startForCard(projectId, taskId)` stops any running timer first (single-timer invariant)
- Elapsed calculated as `now() - startTime` (timestamp-based, no drift)
- Stop: resets timer immediately, adds minutes to matching entry, then async saves to API
- Listens for tray events: `tray-stop-timer`, `tray-continue-last`

### ProjectCard description helpers

- `splitDescriptions(desc)` — splits AgileDay bullet format (`- line1\n- line2`) into string array
- `joinDescriptions(lines)` — joins string array back into AgileDay bullet format
- Inline editing: contentEditable spans, commit on blur, sync via `api.updateTimeEntry()`

## Styling

- **Tailwind CSS 4** via `@tailwindcss/vite` plugin
- **QTE Design System tokens** in `src/styles/index.css` using `@theme` directive:
  - `--color-primary: #5519d5` (QTE accent purple)
  - `--color-primary-dark: #4512b0` (hover)
  - `--color-primary-light: #896cfc` (intense purple)
  - `--color-bg: #f3e8e8` (sandbox)
  - `--color-bg-card: #ffffff`
  - `--color-text: #0b0415` (black orchid)
  - `--color-text-muted: #4a4353`
  - `--color-text-subtle: #7c7585`
  - `--color-border: #e5dcdc`
  - `--color-danger: #f0454b` (stop button red)
  - `--color-accent-green: #1f8a5b` (running total)
  - `--color-billable-off: #c9bfbf`
  - `--color-tab-track: #e6dada`
  - `--color-bg-edit: #faf6ff` (inline description editor focus background; dark: `#322a44`)
- **Font**: Source Sans 3 (Google Fonts), weights 400/600/700
- Custom scrollbar styling (thin, primary-light color)
- `user-select: none` on body (text selection only in inputs)

### Dark mode

Theme is a user preference (`DisplayPrefs.theme`: `"system" | "light" | "dark"`, default `"system"`), persisted in `display.json`. The control lives in **Settings → Display → Theme**.

How it works:

- `src/utils/theme.ts` resolves the preference (`"system"` → `prefers-color-scheme`) and toggles a `dark` class on `<html>` plus `style.colorScheme`.
- `index.css` defines `:root.dark { … }` overriding the same `@theme` variable _values_. Because components reference semantic vars (`bg-bg`, `text-text`, `bg-bg-card`, `border-border`, …), the whole UI flips with no `dark:` utilities.
- `useThemeSync` (in `context.tsx`) applies the theme on pref change and, while `"system"`, listens for live OS appearance changes. `main.tsx` calls `applyTheme("system")` before first paint to avoid a flash.

### Brand themes

`DisplayPrefs.brand` (`"qte" | "qvik"`, default `"qte"`) picks the palette and typeface; **Settings → Display → Theme**. The light/dark preference above is the **Appearance** row and applies to either brand.

- `applyTheme(mode, brand)` sets `data-brand` on `<html>`; `index.css` overrides the same variables in `:root[data-brand="qvik"]` and `:root[data-brand="qvik"].dark`.
- Qvik (brand 2026 guidelines): Light `#EFEFE5` / White surfaces, Black text, Blue `#311FFF` for primary fills only, Orange `#ED7B35` accent. Dark mode is Black with White text and the same Blue; Maroon `#2A031B` is only the editor-focus accent. Font is Manrope (the brand's fallback for OT Rima), bundled via `@fontsource-variable/manrope`.
- `--text-color-primary` is what `text-primary` renders as. Qvik maps it to the text colour because the brand never uses Blue text.
- Qvik type rules (also in `index.css`, scoped to `[data-brand="qvik"]`): `font-medium`/`semibold`/`bold` all render at 500, `text-3xl` is Light (300), `uppercase` gets 5% letter spacing, and links (`a`, `.hover:underline`) are always underlined.
- Adding a brand: one more `:root[data-brand="…"]` block (+ `.dark`), a `Brand` union member, and a `BRAND_OPTIONS` entry.

## Patterns

- Components use Tailwind utility classes exclusively (no CSS modules, no styled-components)
- SVG icons are inline (Lucide-style, no icon library)
- Modals are rendered in-place (no portal)
- Forms use controlled components with React state
- All components are function components with hooks
- Card layout maps 1:1 to AgileDay entries (one card per project+task+date)
- Today's cards have start/stop timer controls. Past-day cards show a "quick-open" play button (outlined) that creates a new Today entry with the same project + task and starts its timer; it's disabled when that project + task is already tracked today (one entry per project+task+date)
- All editing is inline on unsubmitted cards (description, time, project, task); delete asks via a confirmation modal; submitted cards are fully read-only
- Time edits persist via `createTimeEntry` (POST-or-PATCH); project/task edits persist via `updateTimeEntry` (PATCH by id, including `openingId`). Local-only entries (`local-` id) skip the API and persist on the next save
- Project/task can be changed even while that card's timer runs; the timer state is re-pointed to the new project/task (via `SET_TIMER`) so it keeps counting on the re-categorized entry and `stop()` still finds it
- The inline project/task pickers take an `onClose` callback; clicking outside dismisses the dropdown and exits edit mode. If a project change was started but no task was committed, the pre-change project/task (and the running timer's pointer) is restored — so cancelling never leaves a task-less entry
- Confirmations are rendered in-DOM (inline row), never native `confirm()`/`alert()` — those freeze the Tauri WebView
