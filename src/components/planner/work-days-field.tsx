"use client";

import { WEEKDAY_NAMES } from "@/lib/recurrence";

const FULL_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** Seven Mon…Sun toggle chips; the last selected day can't be turned off. */
export function WorkDaysField({ value, onChange }: { value: number[]; onChange: (days: number[]) => void }) {
  return (
    <div role="group" aria-label="Work days" className="flex flex-wrap gap-1.5">
      {WEEKDAY_NAMES.map((name, i) => {
        const day = i + 1;
        const on = value.includes(day);
        const locked = on && value.length === 1;
        return (
          <button
            key={day}
            type="button"
            aria-pressed={on}
            aria-disabled={locked || undefined}
            aria-label={FULL_NAMES[i]}
            title={locked ? "At least one work day is needed" : undefined}
            onClick={() => {
              if (locked) return;
              onChange(on ? value.filter((d) => d !== day) : [...value, day].sort((a, b) => a - b));
            }}
            className={`h-9 min-w-12 rounded-full px-3 text-sm transition-colors duration-150 pointer-coarse:h-11 ${
              on ? "bg-accent-soft font-medium text-ink" : "bg-panel text-ink-muted hover:text-ink"
            } ${locked ? "cursor-not-allowed" : ""}`}
          >
            {name}
          </button>
        );
      })}
    </div>
  );
}
