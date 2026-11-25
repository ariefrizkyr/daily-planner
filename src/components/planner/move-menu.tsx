"use client";

import { CalendarDays, ChevronLeft, CornerDownRight, MoreHorizontal, Sun, Sunrise, Tag, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type Ref } from "react";
import { LabelPicker } from "@/components/labels/label-picker";
import { useTaskLabelEditing } from "@/components/labels/labels-field";
import { DeleteSection } from "@/components/task/delete-section";
import { DatePicker } from "@/components/ui/date-picker";
import { IconButton } from "@/components/ui/icon-button";
import { menuDangerItem, menuDivider, menuHeading, menuItem, menuItemMuted } from "@/components/ui/menu-items";
import { Popover } from "@/components/ui/popover";
import type { DeleteScope } from "@/hooks/planner/actions";
import { usePlanner, usePlannerState, useWeekStart } from "@/hooks/planner/provider";
import { addDays } from "@/lib/dates";
import type { ContainerTarget } from "@/lib/rules";
import type { Task } from "@/lib/types";
import { ListLabel } from "./list-label";
import { NestPicker } from "./nest-picker";
import { useArmed, useCardMenu, type CardMenuHandle } from "./use-card-menu";

interface MoveMenuProps {
  task: Task;
  ref?: Ref<CardMenuHandle>;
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
  const [view, setView] = useState<"menu" | "date" | "nest" | "labels" | "deleteScope">("menu");
  const labelEditing = useTaskLabelEditing(task);
  const [armed, setArmed] = useArmed();
  const { open, point, openAt, close } = useCardMenu(ref, onOpenChange, () => {
    setView("menu");
    setArmed(false);
  });
  const recurring = Boolean(task.recurrence_id);

  useEffect(() => {
    if (view === "deleteScope") scopeRef.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
  }, [view]);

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
            <button type="button" className={menuItemMuted} onClick={() => setView("menu")}>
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
        ) : view === "labels" ? (
          <div className="flex flex-col gap-1">
            <button type="button" className={menuItemMuted} onClick={() => setView("menu")}>
              <ChevronLeft size={16} aria-hidden /> Back
            </button>
            <LabelPicker
              selected={task.label_ids}
              onToggle={labelEditing.toggle}
              onCreate={(name) => void labelEditing.create(name)}
              label={`Labels of “${task.title}”`}
            />
          </div>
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
            <p className={menuHeading}>Move to</p>
            {today && (
              <>
                <button type="button" className={menuItem} onClick={() => go({ kind: "day", date: today })}>
                  <Sun size={16} className="text-ink-muted" aria-hidden /> Today
                </button>
                <button type="button" className={menuItem} onClick={() => go({ kind: "day", date: addDays(today, 1) })}>
                  <Sunrise size={16} className="text-ink-muted" aria-hidden /> Tomorrow
                </button>
              </>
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
            <div className={menuDivider} />
            <button type="button" className={menuItemMuted} onClick={() => setView("labels")}>
              <Tag size={16} aria-hidden /> Labels…
              {task.label_ids.length > 0 && (
                <span className="ml-auto text-xs tabular-nums text-ink-faint">{task.label_ids.length}</span>
              )}
            </button>
            {!recurring && (
              <button type="button" className={menuItemMuted} onClick={() => setView("nest")}>
                <CornerDownRight size={16} aria-hidden /> Make subtask of…
              </button>
            )}
            <button
              type="button"
              className={menuItemMuted}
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
              className={menuDangerItem(armed)}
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
