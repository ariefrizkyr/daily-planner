"use client";

import { memo } from "react";
import { useColumnItems, useDayItemCounts } from "@/hooks/planner/provider";
import { formatDay } from "@/lib/dates";
import { dayContainer } from "@/lib/rules";
import type { ISODate } from "@/lib/types";
import { CloseDayButton } from "./close-day-button";
import { QuickAdd } from "./quick-add";
import { TaskDropList } from "./task-drop-list";

interface DayColumnProps {
  date: ISODate;
  isToday: boolean;
  isPast: boolean;
  /** Not one of the user's work days: the header is slightly muted. */
  isOffDay: boolean;
  /** Hidden days ("Show work days only") that follow this column up to the next one; keep the array stable. */
  hiddenAfter: ISODate[];
}

/** What the header chip says about the tasks on the hidden days after a column; null when there are none. */
function hiddenSummary(dates: ISODate[], counts: number[]) {
  const total = counts.reduce((sum, n) => sum + n, 0);
  if (total === 0) return null;
  const busy = dates.filter((_, i) => counts[i] > 0);
  // A run where every day has tasks reads as a range: "Sat–Sun".
  const short =
    busy.length === dates.length && dates.length > 1
      ? `${formatDay(dates[0], "EEE")}–${formatDay(dates[dates.length - 1], "EEE")}`
      : busy.map((d) => formatDay(d, "EEE")).join(", ");
  const long = busy.map((d) => formatDay(d, "EEEE")).join(", ");
  const title = `${total} ${total === 1 ? "task" : "tasks"} on ${long} ${total === 1 ? "is" : "are"} hidden (Show work days only is on)`;
  return { total, short, title };
}

export const DayColumn = memo(function DayColumn({ date, isToday, isPast, isOffDay, hiddenAfter }: DayColumnProps) {
  const containerId = dayContainer(date);
  // Tasks and the subtasks scheduled on this day, counted alike.
  const items = useColumnItems(containerId);
  const hidden = hiddenSummary(hiddenAfter, useDayItemCounts(hiddenAfter));
  const done = items.filter((i) => i.done).length;
  const label = formatDay(date, "EEEE, MMMM d");

  return (
    <section
      data-date={date}
      aria-label={`${isToday ? "Today, " : ""}${label}${isOffDay ? " (day off)" : ""}`}
      className={`flex h-full w-full shrink-0 snap-start flex-col border-r border-line/70 px-3 md:w-80 md:px-4 ${
        isToday ? "bg-today" : ""
      }`}
    >
      <header className="flex min-h-16 flex-wrap items-center gap-x-2 gap-y-1 py-3">
        <h2 className={`whitespace-nowrap text-lg tracking-tight ${isPast ? "text-ink-muted" : "text-ink"} ${isOffDay ? "opacity-60" : ""}`}>
          <span className="font-semibold">{formatDay(date, "EEE")}</span>{" "}
          <span className="text-ink-muted">{formatDay(date, "MMM d")}</span>
        </h2>
        {isToday && (
          <span className="rounded-full bg-accent-soft px-2 py-0.5 text-xs font-medium text-ink">Today</span>
        )}
        {hidden && (
          <span
            role="note"
            title={hidden.title}
            aria-label={hidden.title}
            className="max-w-full truncate rounded-full bg-panel px-2 py-0.5 text-xs text-ink-faint"
          >
            +{hidden.total} on {hidden.short}
          </span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-2">
          {items.length > 0 && (
            <span className="text-xs tabular-nums text-ink-faint" aria-label={`${done} of ${items.length} done`}>
              {done}/{items.length}
            </span>
          )}
          {isToday && <CloseDayButton />}
        </span>
      </header>
      <div className="mb-3">
        <QuickAdd target={{ kind: "day", date }} label={`Add a task for ${label}`} />
      </div>
      <div className="-mx-1 flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-y-contain px-1">
        <TaskDropList containerId={containerId} items={items} label={`Tasks for ${label}`} />
      </div>
    </section>
  );
});
