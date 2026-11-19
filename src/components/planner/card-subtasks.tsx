"use client";

import { SortableContext, useSortable } from "@dnd-kit/sortable";
import { GripVertical } from "lucide-react";
import { SubtaskChips } from "@/components/task/item-chips";
import { CheckButton } from "@/components/ui/check-button";
import { isTempId } from "@/hooks/planner/core";
import { usePlanner } from "@/hooks/planner/provider";
import type { DndData } from "@/lib/drop-intent";
import type { Subtask, Task } from "@/lib/types";
import { noShift } from "./drop-collision";
import { useDropMark } from "./drop-indicator";

/**
 * The subtask rows of a task card (shown when expanded). Drag a row out onto a
 * day or the list panel to promote it, or, when it has its own day, to
 * reschedule / unschedule it; onto a card's middle to move it there.
 */
export function CardSubtasks({ task, id }: { task: Task; id: string }) {
  return (
    <SortableContext id={`subtasks:${task.id}`} items={task.subtasks.map((s) => s.id)} strategy={noShift}>
      <ul id={id} data-native-menu aria-label={`Subtasks of ${task.title}`} className="mt-1.5 flex flex-col pl-8">
        {task.subtasks.map((subtask) => (
          <CardSubtaskRow key={subtask.id} parentId={task.id} subtask={subtask} />
        ))}
      </ul>
    </SortableContext>
  );
}

function CardSubtaskRow({ parentId, subtask }: { parentId: string; subtask: Subtask }) {
  const { toggleSubtask, openTask } = usePlanner();
  const pending = isTempId(subtask.id);
  const mark = useDropMark(subtask.id);
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, isDragging } = useSortable({
    id: subtask.id,
    data: { type: "subtask", parentId, scheduled: subtask.scheduled_date !== null } satisfies DndData,
    disabled: pending,
  });

  return (
    <li
      ref={setNodeRef}
      className={`group/sub relative flex touch-manipulation list-none items-center gap-2.5 rounded-lg py-1 ${
        isDragging ? "opacity-40" : ""
      } ${pending ? "opacity-70" : ""}`}
      {...listeners}
    >
      {(mark === "before" || mark === "after") && (
        <span
          aria-hidden
          className={`pointer-events-none absolute inset-x-0 z-10 h-0.5 rounded-full bg-accent ${
            mark === "before" ? "-top-px" : "-bottom-px"
          }`}
        />
      )}
      <CheckButton
        size="sm"
        checked={subtask.done}
        label={subtask.done ? `Mark “${subtask.title}” as not done` : `Complete “${subtask.title}”`}
        onToggle={() => !pending && void toggleSubtask(parentId, subtask.id)}
      />
      <button
        type="button"
        onClick={() => !pending && openTask(parentId, subtask.id)}
        className={`min-w-0 flex-1 break-words text-left text-[13px] leading-snug ${
          subtask.done ? "text-done-ink" : "text-ink-muted hover:text-ink"
        }`}
      >
        {subtask.title}
      </button>
      <SubtaskChips subtask={subtask} />
      <button
        ref={setActivatorNodeRef}
        type="button"
        aria-label={`Drag subtask “${subtask.title}”`}
        className="-my-1 inline-flex h-7 w-6 shrink-0 cursor-grab items-center justify-center rounded-lg text-ink-faint opacity-0 hover:text-ink-muted focus-visible:opacity-100 group-hover/sub:opacity-100 pointer-coarse:h-9 pointer-coarse:opacity-100"
        {...attributes}
      >
        <GripVertical size={14} aria-hidden />
      </button>
    </li>
  );
}

/** What follows the pointer while a subtask row is dragged. */
export function SubtaskPreview({ subtask }: { subtask: Subtask }) {
  return (
    <div className="flex max-w-xs rotate-1 items-center gap-2.5 rounded-xl border border-line bg-card px-3 py-2 text-[13px] text-ink shadow-lift">
      <span
        aria-hidden
        className={`inline-flex h-[18px] w-[18px] shrink-0 rounded-full border ${
          subtask.done ? "border-done bg-done" : "border-ink-faint"
        }`}
      />
      <span className="break-words">{subtask.title}</span>
    </div>
  );
}
