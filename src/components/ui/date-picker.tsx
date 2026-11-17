"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { addDays, formatDay, isoWeekday } from "@/lib/dates";
import type { ISODate } from "@/lib/types";

interface DatePickerProps {
  value: ISODate | null;
  today: ISODate;
  onChange: (date: ISODate) => void;
}

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

function monthStart(date: ISODate): ISODate {
  return `${date.slice(0, 7)}-01`;
}

function shiftMonth(start: ISODate, delta: number): ISODate {
  const [y, m] = start.split("-").map(Number);
  const index = y * 12 + (m - 1) + delta;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}-01`;
}

/** Compact month grid (Monday first). */
export function DatePicker({ value, today, onChange }: DatePickerProps) {
  const [month, setMonth] = useState(monthStart(value ?? today));
  const gridStart = addDays(month, -(isoWeekday(month) - 1));
  const days = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));

  return (
    <div className="w-[272px] p-1">
      <div className="mb-2 flex items-center justify-between">
        <button
          type="button"
          aria-label="Previous month"
          onClick={() => setMonth(shiftMonth(month, -1))}
          className="rounded-lg p-2 text-ink-muted hover:bg-card-hover hover:text-ink"
        >
          <ChevronLeft size={16} aria-hidden />
        </button>
        <span className="text-sm font-medium">{formatDay(month, "MMMM yyyy")}</span>
        <button
          type="button"
          aria-label="Next month"
          onClick={() => setMonth(shiftMonth(month, 1))}
          className="rounded-lg p-2 text-ink-muted hover:bg-card-hover hover:text-ink"
        >
          <ChevronRight size={16} aria-hidden />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-0.5 text-center text-xs text-ink-faint" aria-hidden>
        {WEEKDAYS.map((d) => (
          <span key={d} className="py-1">
            {d}
          </span>
        ))}
      </div>
      <div role="grid" aria-label={formatDay(month, "MMMM yyyy")} className="grid grid-cols-7 gap-0.5">
        {days.map((day) => {
          const inMonth = day.slice(0, 7) === month.slice(0, 7);
          const selected = day === value;
          return (
            <button
              key={day}
              type="button"
              aria-label={formatDay(day, "EEEE, MMMM d, yyyy")}
              aria-pressed={selected}
              onClick={() => onChange(day)}
              className={`h-9 rounded-lg text-sm transition-colors duration-150 ${
                selected
                  ? "bg-accent text-accent-ink"
                  : day === today
                    ? "bg-accent-soft text-ink"
                    : inMonth
                      ? "text-ink hover:bg-card-hover"
                      : "text-ink-faint hover:bg-card-hover"
              }`}
            >
              {Number(day.slice(8))}
            </button>
          );
        })}
      </div>
    </div>
  );
}
