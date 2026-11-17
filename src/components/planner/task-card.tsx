"use client";

import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { AlignLeft, GripVertical, Repeat } from "lucide-react";
import type { HTMLAttributes } from "react";
import { CheckButton } from "@/components/ui/check-button";
import { isTempId } from "@/hooks/planner/actions";
import { usePlanner, usePlannerState } from "@/hooks/planner/provider";
import { isMissedOccurrence, type ContainerId } from "@/lib/rules";
import type { Task } from "@/lib/types";
import { ListChip } from "./list-label";
import { MoveMenu } from "./move-menu";

interface TaskCardViewProps {
  task: Task;
  showList?: boolean;
  /** Rendered inside the drag overlay: no interactive children. */
  overlay?: boolean;
  handleRef?: (el: HTMLElement | null) => void;
  handleProps?: HTMLAttributes<HTMLElement>;
}

export function TaskCardView({ task, showList = false, overlay = false, handleRef, handleProps }: TaskCardViewProps) {
  const { toggleDone, openTask } = usePlanner();
  const { lists, today } = usePlannerState();
  const list = showList ? lists.find((l) => l.id === task.list_id) : undefined;
  const subtasksDone = task.subtasks.filter((s) => s.done).length;
  const missed = today ? isMissedOccurrence(task, today) : false;
  const pending = isTempId(task.id);
  const hasMeta =
    task.notes_text || task.subtasks.length || task.recurrence_id || missed || task.rolled_over_count > 0 || list;

  return (
    <div
      className={`group relative rounded-[14px] border px-3 py-2.5 transition-colors duration-150 ${
        task.done
          ? "border-transparent bg-done-bg"
          : "border-line bg-card shadow-soft hover:bg-card-hover"
      } ${overlay ? "rotate-1 shadow-lift" : ""} ${pending ? "opacity-70" : ""}`}
    >
      <div className="flex items-start gap-3">
        <div className="pt-0.5">
          <CheckButton
            checked={task.done}
            onToggle={() => !overlay && toggleDone(task.id)}
            label={task.done ? `Mark “${task.title}” as not done` : `Complete “${task.title}”`}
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
            {!pending && <MoveMenu task={task} />}
          </div>
        )}
      </div>
      {hasMeta ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 pl-8 text-xs text-ink-muted">
          {task.notes_text && <AlignLeft size={13} aria-label="Has notes" />}
          {task.subtasks.length > 0 && (
            <span className={subtasksDone === task.subtasks.length ? "text-done-ink" : ""}>
              {subtasksDone}/{task.subtasks.length}
            </span>
          )}
          {task.recurrence_id && <Repeat size={13} aria-label="Repeats" />}
          {missed && <span className="italic text-ink-faint">missed</span>}
          {task.rolled_over_count > 0 && (
            <span
              title={`Rolled over ${task.rolled_over_count}×`}
              className={task.rolled_over_count >= 3 ? "rounded-full bg-warn-soft px-1.5 text-warn-ink" : ""}
            >
              ↻ {task.rolled_over_count}
            </span>
          )}
          {list && <ListChip list={list} />}
        </div>
      ) : null}
    </div>
  );
}

interface SortableTaskCardProps {
  task: Task;
  containerId: ContainerId;
  showList?: boolean;
}

export function SortableTaskCard({ task, containerId, showList }: SortableTaskCardProps) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
    data: { containerId },
    disabled: isTempId(task.id),
  });

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`touch-manipulation list-none ${isDragging ? "opacity-40" : ""}`}
      {...listeners}
    >
      <TaskCardView task={task} showList={showList} handleRef={setActivatorNodeRef} handleProps={attributes} />
    </li>
  );
}
