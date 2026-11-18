"use client";

import { CalendarDays, ChevronLeft, CornerDownRight, MoreHorizontal, Sun, Sunrise, Trash2 } from "lucide-react";
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { DeleteSection } from "@/components/task/delete-section";
import { DatePicker } from "@/components/ui/date-picker";
import { IconButton } from "@/components/ui/icon-button";
import { Popover } from "@/components/ui/popover";
import type { DeleteScope } from "@/hooks/planner/actions";
import { usePlanner, usePlannerState, useWeekStart } from "@/hooks/planner/provider";
import { addDays } from "@/lib/dates";
import type { ContainerTarget } from "@/lib/rules";
import type { Task } from "@/lib/types";
import { ListLabel } from "./list-label";
import { NestPicker } from "./nest-picker";

const itemBase =
  "flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[15px] transition-colors duration-150 pointer-coarse:min-h-11";
const item = `${itemBase} text-ink hover:bg-card-hover`;
const mutedItem = `${itemBase} text-ink-muted hover:bg-card-hover`;
const ARM_MS = 3000;

export interface MoveMenuHandle {
  /** Open at a viewport point (right-click), or under the "⋯" button when null (keyboard). */
  openAt: (point: { x: number; y: number } | null) => void;
}

interface MoveMenuProps {
  task: Task;
  ref?: Ref<MoveMenuHandle>;
  /** Lets the card show it is the menu's subject while it is open. */
  onOpenChange?: (open: boolean) => void;
}

/** "⋯" menu: the non-drag way to schedule, file or nest a task, plus a quick two-step delete. Also the card's context menu. */
export function MoveMenu({ task, ref, onOpenChange }: MoveMenuProps) {
  const { moveTo, openTask, deleteTask, nestTask } = usePlanner();
  const { lists, today } = usePlannerState();
  const weekStart = useWeekStart();
  const anchorRef = useRef<HTMLButtonElement>(null);
  const scopeRef = useRef<HTMLDivElement>(null);
  const [open, setOpenState] = useState(false);
  const [point, setPoint] = useState<{ x: number; y: number } | null>(null);
  const setOpen = (value: boolean) => {
    setOpenState(value);
    onOpenChange?.(value);
  };
  const [view, setView] = useState<"menu" | "date" | "nest" | "deleteScope">("menu");
  const [armed, setArmed] = useState(false);
  const recurring = Boolean(task.recurrence_id);

  // An armed delete quietly reverts if the second tap doesn't come.
  useEffect(() => {
    if (!armed) return;
    const timer = window.setTimeout(() => setArmed(false), ARM_MS);
    return () => window.clearTimeout(timer);
  }, [armed]);

  useEffect(() => {
    if (view === "deleteScope") scopeRef.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
  }, [view]);

  const close = () => {
    setOpen(false);
    setView("menu");
    setArmed(false);
  };
  const openAt = (at: { x: number; y: number } | null) => {
    setView("menu");
    setArmed(false);
    setPoint(at);
    setOpen(true);
  };
  useImperativeHandle(ref, () => ({ openAt }));
  const go = (target: ContainerTarget) => {
    close();
    void moveTo(task.id, target);
  };
  const remove = (scope: DeleteScope) => {
    close();
    void deleteTask(task.id, scope);
  };

  return (
    <>
      <IconButton
        ref={anchorRef}
        size="sm"
        label={`Actions for “${task.title}”`}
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
      <Popover anchorRef={anchorRef} open={open} onClose={close} label="Task actions" align="end" point={point} className="w-64">
        {view === "date" && today ? (
          <div>
            <button type="button" className={mutedItem} onClick={() => setView("menu")}>
              <ChevronLeft size={16} aria-hidden /> Back
            </button>
            <DatePicker
              value={task.scheduled_date}
              today={today}
              weekStart={weekStart}
              onChange={(date) => go({ kind: "day", date })}
            />
          </div>
        ) : view === "nest" ? (
          <NestPicker
            task={task}
            onBack={() => setView("menu")}
            onPick={(parent) => {
              close();
              void nestTask(task.id, parent.id);
            }}
          />
        ) : view === "deleteScope" ? (
          <div ref={scopeRef}>
            <DeleteSection
              recurring
              confirming
              setConfirming={(value) => {
                if (value) return;
                close();
                anchorRef.current?.focus();
              }}
              onDelete={remove}
            />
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
            <button type="button" className={item} onClick={() => setView("date")}>
              <CalendarDays size={16} className="text-ink-muted" aria-hidden /> Pick a date…
            </button>
            <div className="my-1 h-px bg-line" />
            {lists.map((list) => (
              <button key={list.id} type="button" className={item} onClick={() => go({ kind: "list", listId: list.id })}>
                <ListLabel list={list} />
              </button>
            ))}
            <div className="my-1 h-px bg-line" />
            {!recurring && (
              <button type="button" className={mutedItem} onClick={() => setView("nest")}>
                <CornerDownRight size={16} aria-hidden /> Make subtask of…
              </button>
            )}
            <button
              type="button"
              className={mutedItem}
              onClick={() => {
                close();
                openTask(task.id);
              }}
            >
              Open details
            </button>
            <button
              type="button"
              aria-live="polite"
              className={`${itemBase} text-danger-ink hover:bg-danger-soft ${armed ? "bg-danger-soft font-medium" : ""}`}
              onClick={() => {
                if (!armed) return setArmed(true);
                setArmed(false);
                if (recurring) setView("deleteScope");
                else remove("this");
              }}
            >
              <Trash2 size={16} aria-hidden /> {armed ? "Tap again to delete" : "Delete"}
            </button>
          </div>
        )}
      </Popover>
    </>
  );
}
