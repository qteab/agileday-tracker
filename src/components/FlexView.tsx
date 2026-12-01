import { useState } from "react";

import { useLiveFlex } from "../hooks/useLiveFlex";
import { useVacation } from "../hooks/useVacation";
import { useApp } from "../store/context";
import {
  formatFlexMinutes,
  formatHM,
  RESET_CAP_MINUTES,
  type FlexWeek,
  type MonthSummary,
} from "../utils/flex";
import { formatVacationDays, groupVacationPeriods, type VacationResult } from "../utils/vacation";
import { MonthProgressCard } from "./MonthProgressCard";
import type { SettingsPage } from "./SettingsView";

/** Weekly rows shown before "show all" */
const RECENT_WEEKS = 5;

const CARD_TITLE = "text-sm font-medium text-text";

/** Per-period delta: neutral colour, fixed width so the totals beside it line up. */
const DELTA_COLUMN = "w-[4.5rem] text-right text-sm font-semibold text-text tabular-nums";

/** Colour is kept for balances; a negative one is flagged. */
function deltaColor(minutes: number): string {
  return minutes < 0 ? "text-danger" : "text-text";
}

function dayCount(days: number): string {
  return `${formatVacationDays(days)} ${days === 1 ? "day" : "days"}`;
}

/** First counted day (day after the stored start date), e.g. "Sep 1" */
function flexStartLabel(startDate: string): string {
  const d = new Date(startDate + "T12:00:00");
  d.setDate(d.getDate() + 1);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function shortDate(date: string): string {
  return new Date(date + "T12:00:00").toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

interface FlexViewProps {
  onBack: () => void;
  onOpenSettings: (page: SettingsPage) => void;
}

/** Dedicated flex view: live balance, vacation days, month progress, and weekly breakdown. */
export function FlexView({ onBack, onOpenSettings }: FlexViewProps) {
  const { state } = useApp();
  const { flexConfig, vacationConfig } = state;
  const { flex, month, lastMonth, now } = useLiveFlex();
  const vacation = useVacation();
  const [showAllWeeks, setShowAllWeeks] = useState(false);

  // In a reset month, flex above the cap is paid out at month end
  const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const payoutMinutes =
    flex && flexConfig?.resetMonths?.includes(monthKey)
      ? Math.max(0, flex.totalMinutes - RESET_CAP_MINUTES)
      : 0;

  const vacationSection =
    vacationConfig && vacation ? (
      <VacationCard
        vacation={vacation}
        onConfigure={() => {
          onOpenSettings("vacation");
        }}
      />
    ) : (
      <button
        onClick={() => {
          onOpenSettings("vacation");
        }}
        className="w-full rounded-xl border border-dashed border-border bg-bg-card p-4 text-left transition-colors hover:bg-bg"
      >
        <span className="text-sm font-medium text-text">Track vacation days</span>
        <p className="mt-1 text-xs text-text-muted">
          Enter the balance from your latest payslip and pick the vacation project to count down
          your remaining days.
        </p>
      </button>
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Header with back button */}
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-3">
        <button
          onClick={onBack}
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
        <span className="flex-1 text-sm font-semibold text-text">Flex</span>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {!flexConfig && (
          <div className="space-y-3 py-8 text-center">
            <p className="text-sm text-text-muted">
              Set your paycheck month and initial balance to start tracking flex.
            </p>
            <button
              onClick={() => {
                onOpenSettings("flex");
              }}
              className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-primary/90"
            >
              Open flex settings
            </button>
            <div className="pt-4 text-left">{vacationSection}</div>
          </div>
        )}
        {flexConfig && (
          <>
            {/* Live balance: big number left, today/yesterday detail right */}
            {flex && (
              <div className="rounded-xl border border-border bg-bg-card p-4">
                <div className="flex items-center gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className={CARD_TITLE}>Flex balance</span>
                      <ConfigureButton
                        label="Flex settings"
                        onClick={() => {
                          onOpenSettings("flex");
                        }}
                      />
                    </div>
                    <div
                      className={`mt-1 text-3xl font-bold tabular-nums ${
                        flex.totalMinutes >= 0 ? "text-emerald-600" : "text-danger"
                      }`}
                    >
                      {formatFlexMinutes(flex.totalMinutes)}
                    </div>
                    {flex.countsToday && flex.todayWorkedMinutes < flex.todayExpectedMinutes && (
                      <div className="mt-1 text-[10px] text-text-muted">through yesterday</div>
                    )}
                  </div>
                  <div className="flex-1 space-y-1 border-l border-border pl-4 text-sm">
                    {flex.countsToday ? (
                      <>
                        <div className="flex items-center justify-between">
                          <span className="text-text-muted">Today</span>
                          <span className="font-semibold text-text tabular-nums">
                            {formatHM(flex.todayWorkedMinutes)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-text-muted">Expected</span>
                          <span className="text-text tabular-nums">
                            {formatHM(flex.todayExpectedMinutes)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-text-muted">If you stop now</span>
                          <span className={`tabular-nums ${deltaColor(flex.endOfDayMinutes)}`}>
                            {formatFlexMinutes(flex.endOfDayMinutes)}
                          </span>
                        </div>
                      </>
                    ) : (
                      <p className="text-xs text-text-muted">
                        Counting starts {flexStartLabel(flexConfig.startDate)} — hours until then
                        are covered by your paycheck balance.
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Vacation day balance */}
            {vacationSection}

            {/* This month: worked vs target */}
            <MonthProgressCard month={month} now={now} payoutMinutes={payoutMinutes} />

            {/* Last month: closed summary */}
            {lastMonth && <LastMonthCard summary={lastMonth} />}

            {/* Weekly breakdown, newest first */}
            {flex && flex.weeks.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold tracking-wide text-text-muted uppercase">
                  Weekly breakdown
                </h3>
                {[...flex.weeks]
                  .reverse()
                  .slice(0, showAllWeeks ? undefined : RECENT_WEEKS)
                  .map((week) => (
                    <WeekRow key={week.startDate} week={week} />
                  ))}
                {flex.weeks.length > RECENT_WEEKS && (
                  <button
                    onClick={() => {
                      setShowAllWeeks((all) => !all);
                    }}
                    className="w-full rounded-lg py-1.5 text-xs text-text-muted transition-colors hover:bg-bg-card hover:text-text"
                  >
                    {showAllWeeks ? "Show recent weeks" : `Show all ${flex.weeks.length} weeks`}
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** Text button next to a card title — the one way into that card's settings. */
function ConfigureButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      title={label}
      className="rounded-md border border-border px-1.5 py-0.5 text-[10px] font-medium text-text-muted transition-colors hover:bg-bg hover:text-text"
    >
      Configure
    </button>
  );
}

function VacationCard({
  vacation,
  onConfigure,
}: {
  vacation: VacationResult;
  onConfigure: () => void;
}) {
  const periods = groupVacationPeriods(vacation.plannedEntries);

  return (
    <div className="rounded-xl border border-border bg-bg-card p-4">
      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className={CARD_TITLE}>Vacation</span>
            <ConfigureButton label="Vacation settings" onClick={onConfigure} />
          </div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span
              className={`text-3xl font-bold tabular-nums ${
                vacation.remainingDays >= 0 ? "text-emerald-600" : "text-danger"
              }`}
            >
              {formatVacationDays(vacation.remainingDays)}
            </span>
            <span className="text-xs text-text-muted">
              {vacation.remainingDays === 1 ? "day left" : "days left"}
            </span>
          </div>
        </div>
        <div className="flex-1 space-y-1 border-l border-border pl-4 text-sm">
          <div className="flex items-center justify-between">
            <span className="text-text-muted">Used</span>
            <span className="text-text tabular-nums">{formatVacationDays(vacation.usedDays)}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-text-muted">Planned</span>
            <span className="text-text tabular-nums">
              {formatVacationDays(vacation.plannedDays)}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-text-muted">After planned</span>
            <span
              className={`font-semibold tabular-nums ${
                vacation.remainingAfterPlanned < 0 ? "text-danger" : "text-text"
              }`}
            >
              {formatVacationDays(vacation.remainingAfterPlanned)}
            </span>
          </div>
        </div>
      </div>
      {periods.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-border pt-3">
          <span className={CARD_TITLE}>Upcoming</span>
          {periods.map((p) => (
            <span
              key={p.start}
              className="rounded bg-primary/10 px-1.5 py-0.5 text-xs text-primary tabular-nums"
            >
              {shortDate(p.start)}
              {p.end !== p.start && ` – ${shortDate(p.end)}`}
              {(p.end !== p.start || p.days !== 1) && ` · ${dayCount(p.days)}`}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function LastMonthCard({ summary }: { summary: MonthSummary }) {
  const monthLabel = new Date(summary.monthStart + "T12:00:00").toLocaleDateString("en-US", {
    month: "long",
  });
  // What the month itself added, before any payout
  const monthMinutes = summary.deltaMinutes + summary.resetPayoutMinutes;

  return (
    <div className="rounded-xl border border-border bg-bg-card p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className={CARD_TITLE}>Last month · {monthLabel}</h3>
        <div className="flex items-baseline gap-3">
          <span className="text-xs text-text-muted tabular-nums">
            {formatHM(summary.workedMinutes)} / {formatHM(summary.expectedMinutes)}
          </span>
          <span className={DELTA_COLUMN}>{formatFlexMinutes(monthMinutes)}</span>
        </div>
      </div>
      {summary.resetPayoutMinutes > 0 && (
        <div className="mt-1 text-xs text-amber-500 tabular-nums">
          {formatFlexMinutes(summary.resetPayoutMinutes)} paid out at reset, closing at{" "}
          {formatFlexMinutes(summary.flexOutMinutes)}
        </div>
      )}
    </div>
  );
}

function WeekRow({ week }: { week: FlexWeek }) {
  const badge = week.isOngoing ? "open" : week.isPartial ? "partial" : null;

  return (
    <div className="rounded-xl border border-border bg-bg-card px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-text">{week.weekLabel}</span>
          {badge && (
            <span className="rounded border border-border px-1.5 py-0.5 text-[10px] text-text-muted">
              {badge}
            </span>
          )}
        </div>
        <div className="flex items-baseline gap-3">
          <span className="text-xs text-text-muted tabular-nums">
            {formatHM(week.workedMinutes)} / {formatHM(week.expectedMinutes)}
            {badge && ` · ${dayCount(week.workdays)}`}
          </span>
          <span className={DELTA_COLUMN}>{formatFlexMinutes(week.deltaMinutes)}</span>
        </div>
      </div>
      {week.holidays.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-1">
          {week.holidays.map((h) => (
            <span
              key={h.date}
              className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-700"
            >
              {h.name}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
