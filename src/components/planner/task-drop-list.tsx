"use client";

import { useDroppable } from "@dnd-kit/core";
import { SortableContext } from "@dnd-kit/sortable";
import type { ReactNode } from "react";
import type { ColumnItem } from "@/lib/column-items";
import type { DndData } from "@/lib/drop-intent";
import type { ContainerId } from "@/lib/rules";
import { noShift } from "./drop-collision";
import { useDropColumn } from "./drop-indicator";
import { SortableSubtaskCard } from "./subtask-card";
import { SortableTaskCard } from "./task-card";

interface TaskDropListProps {
  containerId: ContainerId;
  /** Tasks, and on a day the scheduled subtasks, in display order. */
  items: ColumnItem[];
  label: string;
  empty?: ReactNode;
}

/**
 * A droppable, sortable column of cards (a day or a list): one sortable list
 * of task cards and, on days, scheduled subtask cards. Drops show as lines and
 * rings, cards don't shuffle.
 */
export function TaskDropList({ containerId, items, label, empty }: TaskDropListProps) {
  const { setNodeRef } = useDroppable({ id: containerId, data: { type: "column", containerId } satisfies DndData });
  const appending = useDropColumn(containerId);

  return (
    <SortableContext id={containerId} items={items.map((i) => i.key)} strategy={noShift}>
      <ul
        ref={setNodeRef}
        aria-label={label}
        className={`flex min-h-24 flex-1 flex-col gap-2 rounded-2xl pb-24 pt-1.5 transition-colors duration-150 ${
          appending ? "bg-accent-soft/50" : ""
        }`}
      >
        {items.map((item) =>
          item.kind === "task" ? (
            <SortableTaskCard key={item.key} task={item.task} containerId={containerId} />
          ) : (
            <SortableSubtaskCard key={item.key} subtask={item.subtask} parent={item.parent} containerId={containerId} />
          ),
        )}
        {items.length === 0 && empty}
      </ul>
    </SortableContext>
  );
}
