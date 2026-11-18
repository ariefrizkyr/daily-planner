"use client";

import { memo } from "react";
import { useContainerTasks } from "@/hooks/planner/provider";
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
}

export const DayColumn = memo(function DayColumn({ date, isToday, isPast, isOffDay }: DayColumnProps) {
  const containerId = dayContainer(date);
  const tasks = useContainerTasks(containerId);
  const done = tasks.filter((t) => t.done).length;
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
        <span className="ml-auto flex shrink-0 items-center gap-2">
          {tasks.length > 0 && (
            <span className="text-xs tabular-nums text-ink-faint" aria-label={`${done} of ${tasks.length} done`}>
              {done}/{tasks.length}
            </span>
          )}
          {isToday && <CloseDayButton />}
        </span>
      </header>
      <div className="mb-3">
        <QuickAdd target={{ kind: "day", date }} label={`Add a task for ${label}`} />
      </div>
      <div className="-mx-1 flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-y-contain px-1">
        <TaskDropList containerId={containerId} tasks={tasks} label={`Tasks for ${label}`} />
      </div>
    </section>
  );
});
