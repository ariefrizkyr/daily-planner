"use client";

import { CalendarDays, ChevronLeft, MoreHorizontal, Sun, Sunrise } from "lucide-react";
import { useRef, useState } from "react";
import { DatePicker } from "@/components/ui/date-picker";
import { IconButton } from "@/components/ui/icon-button";
import { Popover } from "@/components/ui/popover";
import { usePlanner, usePlannerState } from "@/hooks/planner/provider";
import { addDays } from "@/lib/dates";
import type { ContainerTarget } from "@/lib/rules";
import type { Task } from "@/lib/types";
import { ListLabel } from "./list-label";

const item =
  "flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[15px] text-ink transition-colors duration-150 hover:bg-card-hover pointer-coarse:min-h-11";

/** "⋯ Move to…" menu: the non-drag way to schedule or file a task. */
export function MoveMenu({ task }: { task: Task }) {
  const { moveTo, openTask } = usePlanner();
  const { lists, today } = usePlannerState();
  const anchorRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);

  const close = () => {
    setOpen(false);
    setPicking(false);
  };
  const go = (target: ContainerTarget) => {
    close();
    void moveTo(task.id, target);
  };

  return (
    <>
      <IconButton
        ref={anchorRef}
        size="sm"
        label={`Move “${task.title}” to…`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className="opacity-70 group-hover:opacity-100 focus-visible:opacity-100 md:opacity-0"
      >
        <MoreHorizontal size={16} aria-hidden />
      </IconButton>
      <Popover anchorRef={anchorRef} open={open} onClose={close} label="Move task" align="end" className="w-64">
        {picking && today ? (
          <div>
            <button type="button" className={`${item} text-ink-muted`} onClick={() => setPicking(false)}>
              <ChevronLeft size={16} aria-hidden /> Back
            </button>
            <DatePicker value={task.scheduled_date} today={today} onChange={(date) => go({ kind: "day", date })} />
          </div>
        ) : (
          <div className="flex flex-col">
            <p className="px-3 pb-1 pt-1.5 text-xs font-medium uppercase tracking-wide text-ink-faint">Move to</p>
            {today && (
              <>
                <button type="button" className={item} onClick={() => go({ kind: "day", date: today })}>
                  <Sun size={16} className="text-ink-muted" aria-hidden /> Today
                </button>
                <button type="button" className={item} onClick={() => go({ kind: "day", date: addDays(today, 1) })}>
                  <Sunrise size={16} className="text-ink-muted" aria-hidden /> Tomorrow
                </button>
              </>
            )}
            <button type="button" className={item} onClick={() => setPicking(true)}>
              <CalendarDays size={16} className="text-ink-muted" aria-hidden /> Pick a date…
            </button>
            <div className="my-1 h-px bg-line" />
            {lists.map((list) => (
              <button key={list.id} type="button" className={item} onClick={() => go({ kind: "list", listId: list.id })}>
                <ListLabel list={list} />
              </button>
            ))}
            <div className="my-1 h-px bg-line" />
            <button
              type="button"
              className={`${item} text-ink-muted`}
              onClick={() => {
                close();
                openTask(task.id);
              }}
            >
              Open details
            </button>
          </div>
        )}
      </Popover>
    </>
  );
}
