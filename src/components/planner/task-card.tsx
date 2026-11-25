"use client";

import { useSortable } from "@dnd-kit/sortable";
import { AlignLeft, ChevronRight, GripVertical, Repeat } from "lucide-react";
import { useId, useState, type HTMLAttributes } from "react";
import { LabelChips } from "@/components/labels/label-chip";
import { RolloverBadge } from "@/components/task/item-chips";
import { CheckButton } from "@/components/ui/check-button";
import { isTempId } from "@/hooks/planner/core";
import { usePlanner, usePlannerState } from "@/hooks/planner/provider";
import { useSubtasksExpanded } from "@/hooks/use-subtasks-expanded";
import type { DndData } from "@/lib/drop-intent";
import { SUBTASKS_OPEN_MESSAGE } from "@/lib/errors";
import { completionBlocked, isMissedOccurrence, type ContainerId } from "@/lib/rules";
import type { Task } from "@/lib/types";
import { CardSubtasks } from "./card-subtasks";
import { useDropMark } from "./drop-indicator";
import { MoveMenu } from "./move-menu";
import { useCardContextMenu } from "./use-card-menu";

interface TaskCardViewProps {
  task: Task;
  /** Rendered inside the drag overlay: no interactive children. */
  overlay?: boolean;
  handleRef?: (el: HTMLElement | null) => void;
  handleProps?: HTMLAttributes<HTMLElement>;
}

export function TaskCardView({ task, overlay = false, handleRef, handleProps }: TaskCardViewProps) {
  const { toggleDone, openTask } = usePlanner();
  const { today, settings } = usePlannerState();
  const [expanded, toggleExpanded] = useSubtasksExpanded(task.id);
  const subtasksId = useId();
  const mark = useDropMark(task.id, !overlay);
  const { menuRef, onContextMenu, onKeyDown } = useCardContextMenu();
  const [menuOpen, setMenuOpen] = useState(false);
  const subtasksDone = task.subtasks.filter((s) => s.done).length;
  const missed = today ? isMissedOccurrence(task, today) : false;
  const pending = isTempId(task.id);
  const blocked = completionBlocked(task, settings);
  const hasMeta = task.notes_text || task.subtasks.length || task.recurrence_id || missed || task.rolled_over_count > 0;
  const progress = (
    <span className={`tabular-nums ${subtasksDone === task.subtasks.length ? "text-done-ink" : ""}`}>
      {subtasksDone}/{task.subtasks.length}
    </span>
  );

  // A drop in the middle of the card nests into it: a soft ring (muted when the dragged task can't nest).
  // The same ring tint marks the card whose menu is open.
  const menuRing = menuOpen ? "ring-2 ring-accent/30" : "";
  const surface =
    mark === "nest"
      ? "border-transparent bg-accent-soft ring-2 ring-accent/70"
      : mark === "blocked"
        ? "border-transparent bg-warn-soft ring-2 ring-warn-ink/40"
        : task.done
          ? `border-transparent bg-done-bg ${menuRing}`
          : `border-line shadow-soft ${menuOpen ? `bg-card-hover ${menuRing}` : "bg-card hover:bg-card-hover"}`;

  return (
    <div
      onContextMenu={onContextMenu}
      onKeyDown={onKeyDown}
      className={`group relative rounded-2xl border px-3 py-2.5 transition-colors duration-150 ${surface} ${
        overlay ? "rotate-1 shadow-lift" : ""
      } ${pending ? "opacity-70" : ""}`}
    >
      {(mark === "before" || mark === "after") && (
        <span
          aria-hidden
          className={`pointer-events-none absolute inset-x-1 z-10 h-0.5 rounded-full bg-accent ${
            mark === "before" ? "-top-[5px]" : "-bottom-[5px]"
          }`}
        />
      )}
      {(mark === "nest" || mark === "blocked") && (
        <span
          aria-hidden
          className={`pointer-events-none absolute -bottom-2.5 right-3 z-10 rounded-full px-2 py-0.5 text-[11px] font-medium leading-4 shadow-soft ${
            mark === "nest" ? "bg-accent text-accent-ink" : "bg-warn-ink text-accent-ink"
          }`}
        >
          {mark === "nest" ? "Add as subtask" : "Repeating tasks can’t be subtasks"}
        </span>
      )}
      <div className="flex items-start gap-3">
        <div className="pt-0.5">
          <CheckButton
            checked={task.done}
            onToggle={() => !overlay && toggleDone(task.id)}
            label={task.done ? `Mark “${task.title}” as not done` : `Complete “${task.title}”`}
            blocked={blocked ? SUBTASKS_OPEN_MESSAGE : undefined}
          />
        </div>
        <button
          type="button"
          onClick={() => !pending && openTask(task.id)}
          className={`min-w-0 flex-1 break-words text-left leading-snug ${
            task.done ? "text-done-ink" : "text-ink"
          }`}
        >
          {task.title}
        </button>
        {!overlay && (
          <div className="-my-1 -mr-1 flex items-center">
            <button
              ref={handleRef}
              type="button"
              aria-label={`Drag “${task.title}”`}
              className="hidden h-8 w-6 cursor-grab items-center justify-center rounded-lg text-ink-faint opacity-0 hover:text-ink-muted focus-visible:opacity-100 group-hover:opacity-100 md:inline-flex"
              {...handleProps}
            >
              <GripVertical size={15} aria-hidden />
            </button>
            {!pending && <MoveMenu ref={menuRef} task={task} onOpenChange={setMenuOpen} />}
          </div>
        )}
      </div>
      <LabelChips ids={task.label_ids} className="mt-1.5 pl-8" />
      {hasMeta ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 pl-8 text-xs text-ink-muted">
          {task.notes_text && <AlignLeft size={13} aria-label="Has notes" />}
          {task.subtasks.length > 0 &&
            (overlay ? (
              progress
            ) : (
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={subtasksId}
                aria-label={`${expanded ? "Hide" : "Show"} subtasks of “${task.title}”, ${subtasksDone} of ${task.subtasks.length} done`}
                onClick={toggleExpanded}
                className="-mx-1 -my-1 inline-flex items-center gap-0.5 rounded-md px-1 py-1 hover:text-ink pointer-coarse:-my-3 pointer-coarse:py-3"
              >
                <ChevronRight
                  size={13}
                  aria-hidden
                  className={`transition-transform duration-150 ${expanded ? "rotate-90" : ""}`}
                />
                {progress}
              </button>
            ))}
          {task.recurrence_id && <Repeat size={13} aria-label="Repeats" />}
          {missed && <span className="italic text-ink-faint">missed</span>}
          <RolloverBadge count={task.rolled_over_count} />
        </div>
      ) : null}
      {!overlay && expanded && task.subtasks.length > 0 && <CardSubtasks task={task} id={subtasksId} />}
    </div>
  );
}

interface SortableTaskCardProps {
  task: Task;
  containerId: ContainerId;
}

export function SortableTaskCard({ task, containerId }: SortableTaskCardProps) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, isDragging } = useSortable({
    id: task.id,
    data: { type: "task", containerId, recurring: task.recurrence_id !== null } satisfies DndData,
    disabled: isTempId(task.id),
  });

  return (
    <li
      ref={setNodeRef}
      className={`touch-manipulation list-none ${isDragging ? "opacity-40" : ""}`}
      {...listeners}
    >
      <TaskCardView task={task} handleRef={setActivatorNodeRef} handleProps={attributes} />
    </li>
  );
}
