"use client";

import { ArrowUpRight, CalendarCheck, CalendarDays, ChevronLeft, Sun } from "lucide-react";
import { useRef, useState } from "react";
import { ListLabel } from "@/components/planner/list-label";
import { DatePicker } from "@/components/ui/date-picker";
import { menuDivider, menuHeading, menuItem, menuItemMuted } from "@/components/ui/menu-items";
import { Popover } from "@/components/ui/popover";
import { usePlanner, usePlannerState, useWeekStart } from "@/hooks/planner/provider";
import { shortDayLabel } from "@/lib/dates";
import type { ContainerTarget } from "@/lib/rules";
import type { Subtask } from "@/lib/types";

/**
 * "Promote to task" in an expanded subtask row: its own day (when it has one,
 * keeping its spot there), Today, a date, or a list. The new task keeps the
 * subtask's notes.
 */
export function PromoteMenu({ taskId, subtask }: { taskId: string; subtask: Subtask }) {
  const { promoteSubtask } = usePlanner();
  const { lists, today } = usePlannerState();
  const weekStart = useWeekStart();
  const anchorRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"menu" | "date">("menu");
  const ownDay = subtask.scheduled_date;

  const close = () => {
    setOpen(false);
    setView("menu");
  };
  const go = (target: ContainerTarget) => {
    close();
    void promoteSubtask(taskId, subtask.id, target);
  };

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-xl px-2.5 py-2 text-sm text-ink-muted hover:bg-card-hover hover:text-ink pointer-coarse:min-h-11"
      >
        <ArrowUpRight size={15} aria-hidden /> Promote to task
      </button>
      <Popover anchorRef={anchorRef} open={open} onClose={close} label="Promote to task" align="end" className="w-64">
        {view === "date" && today ? (
          <div>
            <button type="button" className={menuItemMuted} onClick={() => setView("menu")}>
              <ChevronLeft size={16} aria-hidden /> Back
            </button>
            <DatePicker value={null} today={today} weekStart={weekStart} onChange={(date) => go({ kind: "day", date })} />
          </div>
        ) : (
          <div className="flex flex-col">
            <p className={menuHeading}>Promote to task</p>
            {ownDay && (
              <button type="button" className={menuItem} onClick={() => go({ kind: "day", date: ownDay })}>
                <CalendarCheck size={16} className="text-ink-muted" aria-hidden /> Keep on {shortDayLabel(ownDay, today)}
              </button>
            )}
            {today && ownDay !== today && (
              <button type="button" className={menuItem} onClick={() => go({ kind: "day", date: today })}>
                <Sun size={16} className="text-ink-muted" aria-hidden /> Today
              </button>
            )}
            <button type="button" className={menuItem} onClick={() => setView("date")}>
              <CalendarDays size={16} className="text-ink-muted" aria-hidden /> Pick a date…
            </button>
            <div className={menuDivider} />
            {lists.map((list) => (
              <button key={list.id} type="button" className={menuItem} onClick={() => go({ kind: "list", listId: list.id })}>
                <ListLabel list={list} />
              </button>
            ))}
          </div>
        )}
      </Popover>
    </>
  );
}
