"use client";

import { WEEKDAY_LONG, weekdayOrder } from "@/lib/dates";
import { WEEKDAY_NAMES } from "@/lib/recurrence";

interface WorkDaysFieldProps {
  value: number[];
  onChange: (days: number[]) => void;
  /** ISO weekday the chips start on; the values stay ISO weekdays. */
  weekStart: number;
}

/** Seven weekday toggle chips in week order; the last selected day can't be turned off. */
export function WorkDaysField({ value, onChange, weekStart }: WorkDaysFieldProps) {
  return (
    <div role="group" aria-label="Work days" className="flex flex-wrap gap-1.5">
      {weekdayOrder(weekStart).map((day) => {
        const on = value.includes(day);
        const locked = on && value.length === 1;
        return (
          <button
            key={day}
            type="button"
            aria-pressed={on}
            aria-disabled={locked || undefined}
            aria-label={WEEKDAY_LONG[day - 1]}
            title={locked ? "At least one work day is needed" : undefined}
            onClick={() => {
              if (locked) return;
              onChange(on ? value.filter((d) => d !== day) : [...value, day].sort((a, b) => a - b));
            }}
            className={`h-9 min-w-12 rounded-full px-3 text-sm transition-colors duration-150 pointer-coarse:h-11 ${
              on ? "bg-accent-soft font-medium text-ink" : "bg-panel text-ink-muted hover:text-ink"
            } ${locked ? "cursor-not-allowed" : ""}`}
          >
            {WEEKDAY_NAMES[day - 1]}
          </button>
        );
      })}
    </div>
  );
}
