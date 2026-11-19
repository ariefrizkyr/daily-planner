"use client";

import { CalendarDays, ListTodo } from "lucide-react";
import { usePlannerState, useShownWeekdays } from "@/hooks/planner/provider";
import { addShownDays, formatDay, shownOnOrAfter } from "@/lib/dates";
import { useView, type MobileTab } from "./view-context";

/** Strip of seven days around the current one above the single-column mobile day view (hidden days are skipped). */
export function DateStrip() {
  const { today } = usePlannerState();
  const { visibleDate, scrollToDate } = useView();
  const shown = useShownWeekdays();
  const base = visibleDate ?? today;
  if (!base) return null;
  const current = shownOnOrAfter(base, shown);
  const days = Array.from({ length: 7 }, (_, i) => addShownDays(current, i - 3, shown));

  return (
    <nav aria-label="Choose day" className="grid shrink-0 grid-cols-7 gap-1 border-b border-line px-2 py-1.5">
      {days.map((day) => {
        const selected = day === current;
        return (
          <button
            key={day}
            type="button"
            aria-current={selected ? "date" : undefined}
            aria-label={formatDay(day, "EEEE, MMMM d")}
            onClick={() => scrollToDate(day)}
            className={`flex min-h-11 flex-col items-center justify-center rounded-xl text-xs transition-colors duration-150 ${
              selected ? "bg-accent text-accent-ink" : day === today ? "bg-accent-soft text-ink" : "text-ink-muted"
            }`}
          >
            <span>{formatDay(day, "EEEEE")}</span>
            <span className="text-sm font-medium">{formatDay(day, "d")}</span>
          </button>
        );
      })}
    </nav>
  );
}

const TABS: { value: MobileTab; label: string; Icon: typeof ListTodo }[] = [
  { value: "lists", label: "Lists", Icon: ListTodo },
  { value: "days", label: "Days", Icon: CalendarDays },
];

export function MobileTabBar() {
  const { today } = usePlannerState();
  const { mobileTab, setMobileTab, visibleDate, scrollToDate } = useView();
  const select = (tab: MobileTab) => {
    setMobileTab(tab);
    // The board was hidden; put it back on the day the user last looked at.
    const date = visibleDate ?? today;
    if (tab === "days" && mobileTab !== "days" && date) scrollToDate(date, false);
  };
  return (
    <nav
      aria-label="Views"
      className="grid shrink-0 grid-cols-2 border-t border-line bg-bg pb-[env(safe-area-inset-bottom)]"
    >
      {TABS.map(({ value, label, Icon }) => (
        <button
          key={value}
          type="button"
          aria-pressed={mobileTab === value}
          onClick={() => select(value)}
          className={`flex h-14 flex-col items-center justify-center gap-0.5 text-xs ${
            mobileTab === value ? "text-ink" : "text-ink-faint"
          }`}
        >
          <Icon size={20} aria-hidden />
          {label}
        </button>
      ))}
    </nav>
  );
}
