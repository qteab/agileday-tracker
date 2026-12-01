import { formatFlexMinutes, formatHM, type MonthStats } from "../utils/flex";

/** Worked, booked and remaining hours for the current month, with a circular progress diagram. */
export function MonthProgressCard({
  month,
  now,
  payoutMinutes,
}: {
  month: MonthStats;
  now: Date;
  /** Flex above the reset cap right now, in a reset month (0 otherwise) */
  payoutMinutes: number;
}) {
  const monthLabel = now.toLocaleDateString("en-US", { month: "long" });
  const share = (minutes: number) =>
    month.expectedMinutes > 0 ? (minutes / month.expectedMinutes) * 100 : 0;
  const paceDelta = month.workedMinutes - month.expectedToDateMinutes;
  const leftMinutes = Math.max(
    0,
    month.expectedMinutes - month.workedMinutes - month.bookedMinutes
  );

  return (
    <div className="rounded-xl border border-border bg-bg-card p-4">
      <h3 className="mb-3 text-sm font-medium text-text">This month · {monthLabel}</h3>
      <div className="flex items-center gap-4">
        <MonthDonut
          percent={share(month.workedMinutes)}
          bookedPercent={share(month.workedMinutes + month.bookedMinutes)}
        />
        <div className="flex-1 space-y-1 text-sm">
          <div className="flex items-center justify-between">
            <span className="text-text-muted">Worked</span>
            <span className="font-semibold text-text tabular-nums">
              {formatHM(month.workedMinutes)}
            </span>
          </div>
          {month.bookedMinutes > 0 && (
            <div className="flex items-center justify-between">
              <span className="text-text-muted">Booked ahead</span>
              <span className="text-text tabular-nums">{formatHM(month.bookedMinutes)}</span>
            </div>
          )}
          <div className="flex items-center justify-between">
            <span className="text-text-muted">Left to work</span>
            <span className="text-text tabular-nums">
              {formatHM(leftMinutes)}
              <span className="text-text-muted"> of {formatHM(month.expectedMinutes)}</span>
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-text-muted">Pace</span>
            <span
              className={`font-semibold tabular-nums ${paceDelta < 0 ? "text-danger" : "text-text"}`}
            >
              {paceDelta === 0 ? "On pace" : formatFlexMinutes(paceDelta)}
            </span>
          </div>
          {payoutMinutes > 0 && (
            <div className="flex items-center justify-between">
              <span className="text-text-muted">Payout at month end</span>
              <span className="font-semibold text-amber-500 tabular-nums">
                ≈ {formatFlexMinutes(payoutMinutes)}
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Circular progress: worked vs full-month target, with time booked on later
 * dates as a fainter arc; overtime laps the ring in green
 */
function MonthDonut({ percent, bookedPercent }: { percent: number; bookedPercent: number }) {
  const r = 42;
  const circumference = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(percent, 100));
  const booked = Math.max(0, Math.min(bookedPercent, 100));
  const overtime = Math.max(0, Math.min(percent - 100, 100));

  return (
    <div className="relative h-24 w-24 shrink-0">
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
        <circle cx="50" cy="50" r={r} fill="none" strokeWidth="9" className="stroke-border" />
        {booked > clamped && (
          <circle
            cx="50"
            cy="50"
            r={r}
            fill="none"
            strokeWidth="9"
            strokeLinecap="round"
            strokeDasharray={`${(circumference * booked) / 100} ${circumference}`}
            className="stroke-primary/30"
          />
        )}
        <circle
          cx="50"
          cy="50"
          r={r}
          fill="none"
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={`${(circumference * clamped) / 100} ${circumference}`}
          className="stroke-primary transition-[stroke-dasharray] duration-500"
        />
        {overtime > 0 && (
          <circle
            cx="50"
            cy="50"
            r={r}
            fill="none"
            strokeWidth="9"
            strokeLinecap="round"
            strokeDasharray={`${(circumference * overtime) / 100} ${circumference}`}
            className="stroke-emerald-500 transition-[stroke-dasharray] duration-500"
          />
        )}
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">
        <span className="text-base font-bold text-text tabular-nums">{Math.round(percent)}%</span>
      </div>
    </div>
  );
}
