"use client";

import { useDroppable } from "@dnd-kit/core";
import { SortableContext } from "@dnd-kit/sortable";
import type { ReactNode } from "react";
import type { DndData } from "@/lib/drop-intent";
import type { ContainerId } from "@/lib/rules";
import type { Task } from "@/lib/types";
import { noShift } from "./drop-collision";
import { useDropColumn } from "./drop-indicator";
import { SortableTaskCard } from "./task-card";

interface TaskDropListProps {
  containerId: ContainerId;
  tasks: Task[];
  label: string;
  empty?: ReactNode;
}

/** A droppable, sortable column of task cards (a day or a list). Drops show as lines and rings, cards don't shuffle. */
export function TaskDropList({ containerId, tasks, label, empty }: TaskDropListProps) {
  const { setNodeRef } = useDroppable({ id: containerId, data: { type: "column", containerId } satisfies DndData });
  const appending = useDropColumn(containerId);

  return (
    <SortableContext id={containerId} items={tasks.map((t) => t.id)} strategy={noShift}>
      <ul
        ref={setNodeRef}
        aria-label={label}
        className={`flex min-h-24 flex-1 flex-col gap-2 rounded-2xl pb-24 pt-1.5 transition-colors duration-150 ${
          appending ? "bg-accent-soft/50" : ""
        }`}
      >
        {tasks.map((task) => (
          <SortableTaskCard key={task.id} task={task} containerId={containerId} />
        ))}
        {tasks.length === 0 && empty}
      </ul>
    </SortableContext>
  );
}
