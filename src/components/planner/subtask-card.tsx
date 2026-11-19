"use client";

import { useSortable } from "@dnd-kit/sortable";
import { AlignLeft, GripVertical } from "lucide-react";
import { useState, type HTMLAttributes } from "react";
import { RolloverBadge } from "@/components/task/item-chips";
import { CheckButton } from "@/components/ui/check-button";
import { isTempId } from "@/hooks/planner/core";
import { usePlanner } from "@/hooks/planner/provider";
import { subtaskKey } from "@/lib/column-items";
import type { DndData } from "@/lib/drop-intent";
import type { ContainerId } from "@/lib/rules";
import type { Subtask, Task } from "@/lib/types";
import { useDropMark } from "./drop-indicator";
import { SubtaskMenu } from "./subtask-menu";
import { useCardContextMenu } from "./use-card-menu";

interface SubtaskCardViewProps {
  subtask: Subtask;
  parent: Task;
  /** Rendered inside the drag overlay: no interactive children. */
  overlay?: boolean;
  handleRef?: (el: HTMLElement | null) => void;
  handleProps?: HTMLAttributes<HTMLElement>;
}

/**
 * A scheduled subtask on its day: a lighter, compact card (check, title, its
 * parent's title, notes and rollover marks). It stays a subtask: clicking opens
 * the parent's details on it. It takes drops above or below, never a nest.
 */
export function SubtaskCardView({ subtask, parent, overlay = false, handleRef, handleProps }: SubtaskCardViewProps) {
  const { toggleSubtask, openTask } = usePlanner();
  const mark = useDropMark(subtaskKey(subtask.id), !overlay);
  const { menuRef, onContextMenu, onKeyDown } = useCardContextMenu();
  const [menuOpen, setMenuOpen] = useState(false);
  const pending = isTempId(subtask.id) || isTempId(parent.id);
  const surface = subtask.done
    ? `border-transparent bg-done-bg/70 ${menuOpen ? "ring-2 ring-accent/30" : ""}`
    : `border-line/70 ${menuOpen ? "bg-card ring-2 ring-accent/30" : "bg-card/50 hover:bg-card"}`;

  return (
    <div
      onContextMenu={onContextMenu}
      onKeyDown={onKeyDown}
      className={`group relative rounded-2xl border px-3 py-2 transition-colors duration-150 ${surface} ${
        overlay ? "rotate-1 bg-card shadow-lift" : ""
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
      <div className="flex items-start gap-2.5">
        <div className="pt-px">
          <CheckButton
            size="sm"
            checked={subtask.done}
            onToggle={() => !overlay && !pending && void toggleSubtask(parent.id, subtask.id)}
            label={subtask.done ? `Mark “${subtask.title}” as not done` : `Complete “${subtask.title}”`}
          />
        </div>
        <button
          type="button"
          aria-label={`${subtask.title}, subtask of ${parent.title}`}
          onClick={() => !pending && openTask(parent.id, subtask.id)}
          className="min-w-0 flex-1 text-left"
        >
          <span className={`block break-words text-[14px] leading-snug ${subtask.done ? "text-done-ink" : "text-ink"}`}>
            {subtask.title}
          </span>
          <span className="mt-0.5 flex items-center gap-2 text-xs text-ink-faint">
            <span className="min-w-0 truncate">↳ {parent.title}</span>
            {subtask.notes_text && <AlignLeft size={12} className="shrink-0" aria-hidden />}
            <RolloverBadge count={subtask.rolled_over_count} />
          </span>
        </button>
        {!overlay && (
          <div className="-my-1 -mr-1 flex items-center">
            <button
              ref={handleRef}
              type="button"
              aria-label={`Drag subtask “${subtask.title}”`}
              className="hidden h-8 w-6 cursor-grab items-center justify-center rounded-lg text-ink-faint opacity-0 hover:text-ink-muted focus-visible:opacity-100 group-hover:opacity-100 md:inline-flex"
              {...handleProps}
            >
              <GripVertical size={15} aria-hidden />
            </button>
            {!pending && <SubtaskMenu ref={menuRef} parent={parent} subtask={subtask} onOpenChange={setMenuOpen} />}
          </div>
        )}
      </div>
    </div>
  );
}

interface SortableSubtaskCardProps {
  subtask: Subtask;
  parent: Task;
  containerId: ContainerId;
}

export function SortableSubtaskCard({ subtask, parent, containerId }: SortableSubtaskCardProps) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, isDragging } = useSortable({
    id: subtaskKey(subtask.id),
    data: { type: "subtaskCard", containerId, subtaskId: subtask.id, parentId: parent.id } satisfies DndData,
    disabled: isTempId(subtask.id) || isTempId(parent.id),
  });

  return (
    <li
      ref={setNodeRef}
      className={`touch-manipulation list-none ${isDragging ? "opacity-40" : ""}`}
      {...listeners}
    >
      <SubtaskCardView subtask={subtask} parent={parent} handleRef={setActivatorNodeRef} handleProps={attributes} />
    </li>
  );
}
