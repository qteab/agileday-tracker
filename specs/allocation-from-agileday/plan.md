# Implementation Plan: Allocation hours from AgileDay

## Approach

The Allocation tab works out allocated hours itself. It reads the employee's
openings from `GET /v2/opening`, turns each opening's periods into a
percentage (`src/utils/allocation.ts`), and multiplies that by 8h for every
weekday in range (`getAllocPercentageOnDate` in `AllocationView.tsx`). That
copies AgileDay's calendar rules (working days, holidays, how hours-mode
periods are spread) and drifts when the copy differs. In December 2026 the app
showed DHL 58h16m / KBV 93h44m against AgileDay's 52h / 84h, because the app
counted Dec 24 and Dec 25 as working days.

AgileDay already publishes the per-day result. `GET
/v1/allocation_reporting/employee/id/{id}?startDate=&endDate=` (endDate
exclusive, ≤ 3 months, recalculated nightly) returns one row per day per
opening with `allocatedMinutes`. Tested live on 2026-12-09 with a
`project_admin` token: 37 rows for December, totals DHL 52.01h, KBV 83.99h,
SWE Other absence 24h over 17/17/3 days. That is exactly what AgileDay shows,
with holidays already left out. The newer `/v1/reporting/allocation?employeeId=`
returned the same rows, but its docs say it needs `sales_admin`, so we use the
legacy per-employee path, which has no stated role requirement.

The app stops doing calendar maths and adds up AgileDay's minutes. The
provider gets a new `getAllocationDays(employeeId, startDate, endDateExclusive)`
that maps rows to a small `AllocationDay` type. The view reduces those days
into week bars and per-project rows. If the reporting call fails (for example
a 403 for a plain employee role, or a 5xx), the view falls back to today's
opening-based calculation. That calculation moves into a pure util,
`allocationDaysFromOpenings`, which returns the same `AllocationDay[]` shape
and keeps the holiday exclusion. So the rest of the view has one code path
whatever the source. Row mapping uses an allowlist: we copy only the fields we
need (`date`, `projectId`, `projectName`, `openingId`, `allocatedMinutes`) and drop rows without a valid date, projectId or a finite minute
count. The rest of the payload (financials, emails, rates) is never kept.

## File Changes

### New Files
| File | Purpose |
|------|---------|
| `src/utils/allocation-days.ts` | `allocationDaysFromOpenings` (fallback: openings → per-day minutes, weekdays only, holidays excluded) and `summarizeAllocationDays` helpers (sum by date set / by project) |
| `src/utils/__tests__/allocation-days.test.ts` | Tests for both helpers |
| `src/api/agileday-allocation-report.ts` | Report path and allowlist row mapping (added because main split the AgileDay client into modules) |
| `src/store/__tests__/allocation-reducer.test.ts` | Reducer set/clear tests |

### Modified Files
| File | Changes |
|------|---------|
| `src/api/types.ts` | Add `AllocationDay` type |
| `src/api/provider.ts` | Add `getAllocationDays` to `ApiProvider` |
| `src/api/agileday.ts` | Implement `getAllocationDays` against `/v1/allocation_reporting/employee/id/{id}`; allowlist row mapping |
| `src/api/mock-core.ts` | Implement `getAllocationDays` by expanding `MOCK_ALLOCATIONS` via `allocationDaysFromOpenings` |
| `src/store/reducer.ts` | Replace `allocations`/`allocationsFetchedAt` with `allocationDays`, `allocationRange`, `allocationSource` (`"agileday" \| "estimate"`), `allocationsFetchedAt`; `SET_ALLOCATIONS`/`CLEAR_ALLOCATIONS` updated |
| `src/components/AllocationView.tsx` | Fetch days for the range covering this month and this week; fallback to openings on error; drop `getAllocPercentageOnDate`/`getAllocatedMinutesForDay`; refetch when range changes or TTL passes; small "Estimated" note when the source is the fallback |
| `src/utils/allocation.ts` | Unchanged logic; still used by the fallback |
| `.claude/docs/api-and-auth.md`, `.claude/docs/architecture.md`, `.claude/docs/ui-components.md`, `CLAUDE.md` | Document the new endpoint, the fallback, and the one-day lag |

`getMyProjects` (`/v2/opening`, used by ProjectPicker for "My projects") is
not touched. It only needs which projects you are on, not hours.

## Data Model

```ts
/** One opening's allocated time on one day, as AgileDay calculates it. */
export interface AllocationDay {
  date: string; // YYYY-MM-DD
  projectId: string;
  projectName: string;
  openingId: string | null;
  minutes: number; // may be fractional (e.g. 183.552); round only when displaying
}

// ApiProvider
getAllocationDays(employeeId: string, startDate: string, endDateExclusive: string): Promise<AllocationDay[]>;

// AppState
allocationDays: AllocationDay[];
allocationRange: { start: string; endExclusive: string } | null;
allocationSource: "agileday" | "estimate" | null;
allocationsFetchedAt: number | null;
```

Fetch range = `min(weekStart, monthStart)` up to `max(weekEnd, monthEnd) + 1
day`, which is at most about 6 weeks and stays inside the 3-month limit.

## Failure Modes

| # | Unit | Category | Case | Expected behaviour | Task # |
|---|------|----------|------|--------------------|--------|
| FM-1 | `getAllocationDays` mapping | Third-party responses | `allocatedMinutes` null, but `allocatedHours` set | Use `allocatedHours × 60`; if both are missing or not finite, drop the row | 1 |
| FM-2 | `getAllocationDays` mapping | Unusual input | Row with no `projectId` or an invalid `date` | Row dropped, others kept | 1 |
| FM-3 | `getAllocationDays` mapping | Third-party responses | Empty array (no allocations in range) | Returns `[]`; view shows "No allocations this month" and does **not** fall back | 1, 7 |
| FM-4 | AllocationView fetch | Third-party responses | 403 for a non-admin role | Fall back to the openings calculation, `allocationSource = "estimate"`, note shown | 7 |
| FM-5 | AllocationView fetch | Third-party responses | 5xx or network error on reporting | Same fallback as FM-4; if openings also fail, keep the earlier cache (as today) | 7 |
| FM-6 | AllocationView fetch | Third-party responses | 429 | Treated like any other error → fallback; no retry loop | 7 |
| FM-7 | Range | Time | Week crosses a month (e.g. Mon Nov 30 – Sun Dec 6) | Fetch range covers both, so the week view and the month view are both complete | 5 |
| FM-8 | Range | Time | App open across midnight on the last day of the month | `now` change → new range → refetch, even inside the TTL | 7 |
| FM-9 | Fallback | Time | Holiday on a weekday in fallback mode | 0 minutes, matching AgileDay | 3 |
| FM-10 | Aggregation | Unusual input | Two openings on one project on the same day (e.g. Jan 2027 KBV, contracted + tentative) | Summed into one project row. Decided 2026-12-09: keep today's behaviour, so confirmed and tentative openings both count | 5 |
| FM-11 | Aggregation | Unusual input | Fractional minutes summed over a month | Sum unrounded, round once when displaying (no 23 × 0.5 min drift) | 5 |
| FM-12 | Data freshness | Third-party responses | Allocation changed in AgileDay today | Shows tomorrow (nightly job). Risk accepted: AgileDay documents the lag, and the 24h TTL matches it. Manual refresh still re-reads the report | — |
| FM-13 | Fetch | Overlap | Refresh tapped twice / tab switched mid-fetch | Existing `inflightRef` guard kept; one request at a time | 7 |
| FM-14 | Fetch | No deadline | Reporting request hangs | Same as every other AgileDay call today (no timeout in `apiFetch`); the refresh spinner stays and the earlier cache is shown. Risk accepted, not new | — |
| FM-16 | AllocationView fetch | Third-party responses | Expired session: AgileDay answers **403** (not 401) on every endpoint (seen 2026-12-10) | Report fails → fallback fails the same way → earlier cache kept, as before. Risk accepted: `getValidToken` renews the session before each call, so the app shouldn't send an expired one | — |
| FM-15 | Sign-out | Partial failure | Sign out then sign in as someone else | `CLEAR_ALLOCATIONS` resets days, range and source | 6 |

## Tasks

- [x] 1. Test: `getAllocationDays` calls `/v1/allocation_reporting/employee/id/{id}?startDate=&endDate=`, maps rows by allowlist, covers FM-1, FM-2 and FM-3, and does not keep extra fields
  - Files: `src/api/__tests__/allocation-reporting.test.ts`
- [x] 2. Implement `AllocationDay`, the `ApiProvider.getAllocationDays` signature, the AgileDay implementation and the mock implementation
  - Files: `src/api/types.ts`, `src/api/provider.ts`, `src/api/agileday.ts`, `src/api/mock-core.ts`
  - Depends on: 1
- [x] 3. [P] Test: `allocationDaysFromOpenings` gives the same results as today's view logic (weekdays only, inside opening dates, last period wins, percentage × 480) and excludes holidays (FM-9)
  - Files: `src/utils/__tests__/allocation-days.test.ts`
- [x] 4. [P] Implement `allocationDaysFromOpenings`, moved out of `AllocationView.tsx`
  - Files: `src/utils/allocation-days.ts`
  - Depends on: 3
- [x] 5. Test and implement the `summarizeAllocationDays` helpers: minutes for a set of dates, rows per project, FM-10, FM-11; plus `allocationFetchRange(now)` for FM-7
  - Files: `src/utils/allocation-days.ts`, `src/utils/__tests__/allocation-days.test.ts`
- [x] 6. Test and implement the reducer state change (`SET_ALLOCATIONS` payload, `CLEAR_ALLOCATIONS` reset for FM-15)
  - Files: `src/store/reducer.ts`, `src/store/__tests__/` (existing reducer suite)
- [x] 7. Wire up `AllocationView`: fetch range, reporting first, fallback to `getAllocations` + `allocationDaysFromOpenings` on error (FM-4, FM-5, FM-6), refetch on range change (FM-8), keep the inflight guard (FM-13), "Estimated" note when the source is `estimate`, and remove the in-view percentage maths
  - Files: `src/components/AllocationView.tsx`
  - Depends on: 2, 4, 5, 6
- [x] 8. Update the docs and the CLAUDE.md endpoint list and test count
  - Files: `.claude/docs/api-and-auth.md`, `.claude/docs/architecture.md`, `.claude/docs/ui-components.md`, `CLAUDE.md`
- [x] 9. `npm run check`, then run the app signed in and confirm December shows DHL ≈ 52h, KBV ≈ 84h, absence 24h; force the fallback (temporarily make the reporting path fail) and confirm the "Estimated" note shows
  - Verified 2026-12-10 in a dev build signed in as the user: month view DHL 52h, KBV 84h, absence 24h (exact); week view DHL 15h 18m, KBV 24h 42m. Forced fallback showed "Estimated", DHL 52h 8m, KBV 83h 52m, absence 24h, 160h total.

## Test Plan

| Scenario | Type | File | Task # |
|----------|------|------|--------|
| Correct URL, exclusive end date | unit | `src/api/__tests__/agileday-provider.test.ts` (reuses its fetch/auth harness instead of a new file) | 1 |
| Allowlist mapping, bad rows dropped, hours fallback | unit | same | 1 |
| Fallback matches the old calculation; holidays are 0 | unit | `src/utils/__tests__/allocation-days.test.ts` | 3 |
| Sum by week and by project; fractional minutes | unit | same | 5 |
| Fetch range across a month boundary | unit | same | 5 |
| Reducer set/clear | unit | `src/store/__tests__/` | 6 |
| December totals match AgileDay; fallback note | manual (real app) | — | 9 |

## Decisions

- **Tentative openings count** (2026-12-09, Axel): keep today's behaviour. Every
  opening the employee is on adds to allocated hours, confirmed or not. No
  `entryType` filtering, and the field is not mapped.
- **Access scope** (2026-12-09, Axel): the app only ever reads the signed-in
  employee's own report, so own-data access is all it needs. The call always
  uses `state.employee.id`, never another ID.

## Risks

- **Own-data access for the basic employee role is unverified.** The app needs
  only the employee's own report, but AgileDay's spec doesn't say which role
  may read it, and it's tested only with `project_admin`. If AgileDay refuses
  it, the fallback keeps the tab working with estimates. To confirm, someone
  with the basic employee role should open the tab once after release and
  check that the "Estimated" note isn't shown.
- **Legacy endpoint.** AgileDay marks `/v1/allocation_reporting` as legacy in
  favour of `/v1/reporting/allocation`. It isn't deprecated, but it could be.
  The fallback covers removal.
- **Nightly lag** (FM-12): same-day allocation edits appear the next day.
- **Branching:** the current branch `feat/posthog-telemetry` holds unrelated
  work (uncommitted `release.yml`, staged ClickUp plan). Build this on a new
  `fix/allocation-from-agileday` branch from `main`: stash or commit the
  unrelated work first, then bring this plan and the holiday patch to the new
  branch. The holiday patch already in `AllocationView.tsx` becomes part of
  `allocationDaysFromOpenings`.

## Acceptance Verification

| # | Criterion | Task | Verification |
|---|-----------|------|-------------|
| AC-1 | Month view per-project allocated hours equal AgileDay's for the same month | 7, 9 | Manual: December 2026 → DHL 52h, KBV 84h |
| AC-2 | Holidays never add allocated hours, whatever the source | 3, 9 | Unit test + manual |
| AC-3 | If the reporting endpoint fails, the tab still shows allocations, marked as estimated | 7, 9 | Manual with the reporting path forced to fail |
| AC-4 | No financial or personal fields from the report are kept in state | 1 | Unit test on the mapping |
| AC-5 | Docs describe the endpoint, the fallback and the lag | 8 | Review |

## Review follow-up (2026-12-10)

An independent review of PR #99 found no bugs on the main path. Fixed in a follow-up commit:

- The fallback fetches holidays for its own range (`loadAllocationDays` in `src/utils/load-allocation-days.ts`) instead of using `state.holidays`, which only flex users have and only up to the current year. This also removes the stale-estimate cache when holidays load late.
- Fetches are keyed by employee + range; only the latest fetch's answer is stored. A week/month change during a fetch now refetches, and a late answer after logout or unmount is dropped.
- A report body that isn't a list throws, so it falls back instead of showing zero. Rows with zero or negative minutes are dropped.
- The header total is summed over the period's dates and rounded once.
- Tests for the loader, cache check, request key and date list; doc and CLAUDE.md test counts brought up to date.
