"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  addDays,
  addMonths,
  DEFAULT_WEEK_START,
  endOfWeek,
  formatDay,
  monthGrid,
  startOfMonth,
  startOfWeek,
  WEEKDAY_LONG,
  weekdayOrder,
} from "@/lib/dates";
import type { ISODate } from "@/lib/types";

interface DatePickerProps {
  value: ISODate | null;
  today: ISODate;
  onChange: (date: ISODate) => void;
  /** ISO weekday the weeks start on (Monday = 1 … Sunday = 7). */
  weekStart?: number;
  /** Days before this one can't be picked. */
  min?: ISODate;
}

/** Two-letter header labels indexed by ISO weekday − 1. */
const WEEKDAY_ABBR = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

const ROWS = [0, 1, 2, 3, 4, 5];

/**
 * Compact month grid whose first column is `weekStart`. Arrow keys move by a day
 * or a week, Home/End jump to the start/end of the week, PageUp/PageDown change
 * the month (Shift: the year). Only one day is in the tab order (roving tabindex).
 */
export function DatePicker({ value, today, onChange, weekStart = DEFAULT_WEEK_START, min }: DatePickerProps) {
  const [month, setMonth] = useState(startOfMonth(value ?? today));
  const [focused, setFocused] = useState<ISODate | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);

  const monthKey = month.slice(0, 7);
  const days = monthGrid(Number(month.slice(0, 4)), Number(month.slice(5, 7)), weekStart);
  const order = weekdayOrder(weekStart);
  // The tabbable day: the focused one while it is on the grid, else the selected day, today or the 1st.
  const tabDate =
    focused && days.includes(focused)
      ? focused
      : ([value, today].find((d) => d?.slice(0, 7) === monthKey) ?? month);

  // After a keyboard move that changed the displayed month, focus the new day once it is rendered.
  useEffect(() => {
    if (!refocus.current || !focused) return;
    refocus.current = false;
    gridRef.current?.querySelector<HTMLElement>(`[data-date="${focused}"]`)?.focus();
  }, [month, focused]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = (event.target as HTMLElement).closest<HTMLElement>("[data-date]")?.dataset.date;
    if (!current || event.altKey || event.ctrlKey || event.metaKey) return;
    let next: ISODate;
    let paging = false;
    switch (event.key) {
      case "ArrowLeft":
        next = addDays(current, -1);
        break;
      case "ArrowRight":
        next = addDays(current, 1);
        break;
      case "ArrowUp":
        next = addDays(current, -7);
        break;
      case "ArrowDown":
        next = addDays(current, 7);
        break;
      case "Home":
        next = startOfWeek(current, weekStart);
        break;
      case "End":
        next = endOfWeek(current, weekStart);
        break;
      case "PageUp":
        next = addMonths(current, event.shiftKey ? -12 : -1);
        paging = true;
        break;
      case "PageDown":
        next = addMonths(current, event.shiftKey ? 12 : 1);
        paging = true;
        break;
      default:
        return;
    }
    event.preventDefault();
    const cell = paging ? null : gridRef.current?.querySelector<HTMLElement>(`[data-date="${next}"]`);
    if (cell) {
      cell.focus();
      return;
    }
    // Left the displayed grid (or paged): show the month of the new day, then focus it.
    refocus.current = true;
    setFocused(next);
    setMonth(startOfMonth(next));
  };

  return (
    <div className="w-[272px] p-1">
      <div className="mb-2 flex items-center justify-between">
        <button
          type="button"
          aria-label="Previous month"
          onClick={() => setMonth(addMonths(month, -1))}
          className="rounded-lg p-2 text-ink-muted hover:bg-card-hover hover:text-ink"
        >
          <ChevronLeft size={16} aria-hidden />
        </button>
        <span className="text-sm font-medium">{formatDay(month, "MMMM yyyy")}</span>
        <button
          type="button"
          aria-label="Next month"
          onClick={() => setMonth(addMonths(month, 1))}
          className="rounded-lg p-2 text-ink-muted hover:bg-card-hover hover:text-ink"
        >
          <ChevronRight size={16} aria-hidden />
        </button>
      </div>
      <div
        ref={gridRef}
        role="grid"
        aria-label={formatDay(month, "MMMM yyyy")}
        onKeyDown={onKeyDown}
        className="flex flex-col gap-0.5"
      >
        <div role="row" className="grid grid-cols-7 gap-0.5 text-center text-xs text-ink-faint">
          {order.map((weekday) => (
            <span key={weekday} role="columnheader" aria-label={WEEKDAY_LONG[weekday - 1]} className="py-1">
              {WEEKDAY_ABBR[weekday - 1]}
            </span>
          ))}
        </div>
        {ROWS.map((row) => (
          <div key={row} role="row" className="grid grid-cols-7 gap-0.5">
            {days.slice(row * 7, row * 7 + 7).map((day) => {
              const inMonth = day.slice(0, 7) === monthKey;
              const selected = day === value;
              const disabled = min !== undefined && day < min;
              return (
                <div key={day} role="gridcell">
                  <button
                    type="button"
                    data-date={day}
                    tabIndex={day === tabDate ? 0 : -1}
                    aria-label={formatDay(day, "EEEE, MMMM d, yyyy")}
                    aria-pressed={selected}
                    aria-current={day === today ? "date" : undefined}
                    aria-disabled={disabled || undefined}
                    onFocus={() => setFocused(day)}
                    onClick={() => !disabled && onChange(day)}
                    className={`h-9 w-full rounded-lg text-sm transition-colors duration-150 ${
                      disabled ? "cursor-not-allowed opacity-40" : ""
                    } ${
                      selected
                        ? "bg-accent text-accent-ink"
                        : day === today
                          ? "bg-accent-soft text-ink"
                          : inMonth
                            ? `text-ink ${disabled ? "" : "hover:bg-card-hover"}`
                            : `text-ink-faint ${disabled ? "" : "hover:bg-card-hover"}`
                    }`}
                  >
                    {Number(day.slice(8))}
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
