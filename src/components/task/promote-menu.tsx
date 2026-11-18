"use client";

import { ArrowUpRight, CalendarDays, ChevronLeft, Sun } from "lucide-react";
import { useRef, useState } from "react";
import { DatePicker } from "@/components/ui/date-picker";
import { IconButton } from "@/components/ui/icon-button";
import { Popover } from "@/components/ui/popover";
import { ListLabel } from "@/components/planner/list-label";
import { usePlanner, usePlannerState, useWeekStart } from "@/hooks/planner/provider";
import type { ContainerTarget } from "@/lib/rules";
import type { Subtask } from "@/lib/types";

const itemBase =
  "flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[15px] transition-colors duration-150 pointer-coarse:min-h-11";
const item = `${itemBase} text-ink hover:bg-card-hover`;

/** "Promote to task" on a subtask row: a tiny choice of Today, a date, or a list. */
export function PromoteMenu({ taskId, subtask }: { taskId: string; subtask: Subtask }) {
  const { promoteSubtask } = usePlanner();
  const { lists, today } = usePlannerState();
  const weekStart = useWeekStart();
  const anchorRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"menu" | "date">("menu");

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
      <IconButton
        ref={anchorRef}
        size="sm"
        label={`Promote “${subtask.title}” to a task`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
        className="opacity-60 group-hover:opacity-100 focus-visible:opacity-100"
      >
        <ArrowUpRight size={14} aria-hidden />
      </IconButton>
      <Popover anchorRef={anchorRef} open={open} onClose={close} label="Promote to task" align="end" className="w-64">
        {view === "date" && today ? (
          <div>
            <button type="button" className={`${itemBase} text-ink-muted hover:bg-card-hover`} onClick={() => setView("menu")}>
              <ChevronLeft size={16} aria-hidden /> Back
            </button>
            <DatePicker value={null} today={today} weekStart={weekStart} onChange={(date) => go({ kind: "day", date })} />
          </div>
        ) : (
          <div className="flex flex-col">
            <p className="px-3 pb-1 pt-1.5 text-xs font-medium uppercase tracking-wide text-ink-faint">Promote to task</p>
            {today && (
              <button type="button" className={item} onClick={() => go({ kind: "day", date: today })}>
                <Sun size={16} className="text-ink-muted" aria-hidden /> Today
              </button>
            )}
            <button type="button" className={item} onClick={() => setView("date")}>
              <CalendarDays size={16} className="text-ink-muted" aria-hidden /> Pick a date…
            </button>
            <div className="my-1 h-px bg-line" />
            {lists.map((list) => (
              <button key={list.id} type="button" className={item} onClick={() => go({ kind: "list", listId: list.id })}>
                <ListLabel list={list} />
              </button>
            ))}
          </div>
        )}
      </Popover>
    </>
  );
}
