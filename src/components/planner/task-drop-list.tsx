"use client";

import { useDroppable } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import type { ReactNode } from "react";
import type { ContainerId } from "@/lib/rules";
import type { Task } from "@/lib/types";
import { SortableTaskCard } from "./task-card";

interface TaskDropListProps {
  containerId: ContainerId;
  tasks: Task[];
  label: string;
  showList?: boolean;
  empty?: ReactNode;
}

/** A droppable, sortable column of task cards (a day or a list). */
export function TaskDropList({ containerId, tasks, label, showList, empty }: TaskDropListProps) {
  const { setNodeRef, isOver } = useDroppable({ id: containerId, data: { containerId } });

  return (
    <SortableContext id={containerId} items={tasks.map((t) => t.id)} strategy={verticalListSortingStrategy}>
      <ul
        ref={setNodeRef}
        aria-label={label}
        className={`flex min-h-24 flex-1 flex-col gap-2 rounded-2xl pb-24 transition-colors duration-150 ${
          isOver ? "bg-accent-soft/50" : ""
        }`}
      >
        {tasks.map((task) => (
          <SortableTaskCard key={task.id} task={task} containerId={containerId} showList={showList} />
        ))}
        {tasks.length === 0 && empty}
      </ul>
    </SortableContext>
  );
}
