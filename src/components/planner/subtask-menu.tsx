"use client";

import {
  ArrowUpRight,
  CalendarDays,
  CalendarX2,
  ChevronLeft,
  CornerLeftUp,
  MoreHorizontal,
  Sun,
  Sunrise,
  Trash2,
} from "lucide-react";
import { useRef, useState, type Ref } from "react";
import { DatePicker } from "@/components/ui/date-picker";
import { IconButton } from "@/components/ui/icon-button";
import { menuDangerItem, menuDivider, menuHeading, menuItem, menuItemMuted } from "@/components/ui/menu-items";
import { Popover } from "@/components/ui/popover";
import { usePlanner, usePlannerState, useWeekStart } from "@/hooks/planner/provider";
import { addDays } from "@/lib/dates";
import type { ISODate, Subtask, Task } from "@/lib/types";
import { useArmed, useCardMenu, type CardMenuHandle } from "./use-card-menu";

interface SubtaskMenuProps {
  parent: Task;
  subtask: Subtask;
  ref?: Ref<CardMenuHandle>;
  onOpenChange?: (open: boolean) => void;
}

/**
 * "⋯" menu of a scheduled subtask's card (also its context menu): move it to
 * another day or unschedule it (it stays under its parent), open the parent,
 * promote it to a task in place, or delete it in two steps. The keyboard path
 * for everything a drag does.
 */
export function SubtaskMenu({ parent, subtask, ref, onOpenChange }: SubtaskMenuProps) {
  const { scheduleSubtask, openTask, promoteSubtask, deleteSubtask } = usePlanner();
  const { today } = usePlannerState();
  const weekStart = useWeekStart();
  const anchorRef = useRef<HTMLButtonElement>(null);
  const [view, setView] = useState<"menu" | "date">("menu");
  const [armed, setArmed] = useArmed();
  const { open, point, openAt, close } = useCardMenu(ref, onOpenChange, () => {
    setView("menu");
    setArmed(false);
  });

  const run = (action: () => Promise<unknown> | void) => {
    close();
    void action();
  };
  const moveTo = (date: ISODate | null) => run(() => scheduleSubtask(parent.id, subtask.id, date));

  return (
    <>
      <IconButton
        ref={anchorRef}
        size="sm"
        label={`Actions for subtask “${subtask.title}”`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          if (open) close();
          else openAt(null);
        }}
        className="opacity-70 group-hover:opacity-100 focus-visible:opacity-100 md:opacity-0"
      >
        <MoreHorizontal size={16} aria-hidden />
      </IconButton>
      <Popover anchorRef={anchorRef} open={open} onClose={close} label="Subtask actions" align="end" point={point} className="w-64">
        {view === "date" && today ? (
          <div>
            <button type="button" className={menuItemMuted} onClick={() => setView("menu")}>
              <ChevronLeft size={16} aria-hidden /> Back
            </button>
            <DatePicker value={subtask.scheduled_date} today={today} weekStart={weekStart} onChange={moveTo} />
          </div>
        ) : (
          <div className="flex flex-col">
            <p className={menuHeading}>Move to</p>
            {today && (
              <>
                <button type="button" className={menuItem} onClick={() => moveTo(today)}>
                  <Sun size={16} className="text-ink-muted" aria-hidden /> Today
                </button>
                <button type="button" className={menuItem} onClick={() => moveTo(addDays(today, 1))}>
                  <Sunrise size={16} className="text-ink-muted" aria-hidden /> Tomorrow
                </button>
              </>
            )}
            <button type="button" className={menuItem} onClick={() => setView("date")}>
              <CalendarDays size={16} className="text-ink-muted" aria-hidden /> Pick a date…
            </button>
            <button type="button" className={menuItem} onClick={() => moveTo(null)}>
              <CalendarX2 size={16} className="text-ink-muted" aria-hidden /> Unschedule
            </button>
            <div className={menuDivider} />
            <button type="button" className={menuItemMuted} onClick={() => run(() => openTask(parent.id, subtask.id))}>
              <CornerLeftUp size={16} aria-hidden /> Open parent
            </button>
            <button
              type="button"
              className={menuItemMuted}
              onClick={() =>
                run(() =>
                  subtask.scheduled_date
                    ? promoteSubtask(parent.id, subtask.id, { kind: "day", date: subtask.scheduled_date })
                    : undefined,
                )
              }
            >
              <ArrowUpRight size={16} aria-hidden /> Promote to task
            </button>
            <button
              type="button"
              aria-live="polite"
              className={menuDangerItem(armed)}
              onClick={() => {
                if (!armed) return setArmed(true);
                run(() => deleteSubtask(parent.id, subtask.id));
              }}
            >
              <Trash2 size={16} aria-hidden /> {armed ? "Tap again to delete" : "Delete subtask"}
            </button>
          </div>
        )}
      </Popover>
    </>
  );
}
