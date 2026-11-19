"use client";

import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type Modifier,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ChevronRight, GripVertical, Plus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { CheckButton } from "@/components/ui/check-button";
import { isTempId } from "@/hooks/planner/core";
import { usePlanner } from "@/hooks/planner/provider";
import type { Subtask, Task } from "@/lib/types";
import { SubtaskChips } from "./item-chips";
import { SubtaskPanel } from "./subtask-panel";

const restrictToVerticalAxis: Modifier = ({ transform }) => ({ ...transform, x: 0 });

interface SubtaskRowProps {
  task: Task;
  subtask: Subtask;
  /** Opened from this subtask (its card, a search hit): start expanded with its title focused. */
  focused: boolean;
}

/**
 * A checklist row that expands in place to the subtask's notes, day and
 * "Promote to task". Collapsed, a plain subtask is just its check and title;
 * notes, a day or rollovers show as small marks.
 */
function SubtaskRow({ task, subtask, focused }: SubtaskRowProps) {
  const { updateSubtask, toggleSubtask, deleteSubtask, addSubtask } = usePlanner();
  const taskId = task.id;
  // Enter opens a draft row below; `cursor` is the position the next one goes after.
  const [cursor, setCursor] = useState<number | null>(null);
  const [next, setNext] = useState("");
  const [draft, setDraft] = useState(subtask.title);
  const [synced, setSynced] = useState(subtask.title);
  const [editing, setEditing] = useState(false);
  const [expanded, setExpanded] = useState(focused);
  const inputRef = useRef<HTMLInputElement>(null);
  const pending = isTempId(subtask.id);
  const panelId = `subtask-panel-${subtask.id}`;
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: subtask.id,
  });

  if (subtask.title !== synced && !editing) {
    setSynced(subtask.title);
    setDraft(subtask.title);
  }

  // After the dialog has taken focus (its effect runs after this one), move it to this row.
  useEffect(() => {
    if (!focused) return;
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [focused]);

  const commit = () => {
    const title = draft.trim();
    if (!title) setDraft(subtask.title);
    else if (title !== subtask.title) void updateSubtask(taskId, subtask.id, { title });
  };

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`group flex flex-wrap items-center gap-2 rounded-2xl px-1 py-1 ${isDragging ? "bg-card-hover shadow-soft" : ""}`}
    >
      <button
        ref={setActivatorNodeRef}
        type="button"
        aria-label={`Reorder “${subtask.title}”`}
        className="flex h-8 w-6 shrink-0 cursor-grab touch-none items-center justify-center text-ink-faint hover:text-ink-muted pointer-coarse:h-11"
        {...attributes}
        {...listeners}
      >
        <GripVertical size={14} aria-hidden />
      </button>
      <CheckButton
        size="sm"
        checked={subtask.done}
        label={subtask.done ? `Mark “${subtask.title}” as not done` : `Complete “${subtask.title}”`}
        onToggle={() => void toggleSubtask(taskId, subtask.id)}
      />
      <label className="sr-only" htmlFor={`subtask-${subtask.id}`}>
        Subtask title
      </label>
      <input
        ref={inputRef}
        id={`subtask-${subtask.id}`}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={() => setEditing(true)}
        onBlur={() => {
          setEditing(false);
          commit();
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
          e.preventDefault();
          commit();
          setCursor(subtask.position);
        }}
        aria-invalid={!draft.trim()}
        className={`field-ring field-ring-quiet h-9 min-w-0 flex-1 bg-transparent px-2 text-base md:text-[15px] ${
          subtask.done ? "text-done-ink" : "text-ink"
        }`}
      />
      {!expanded && (
        <span className="flex shrink-0 items-center gap-1.5">
          <SubtaskChips subtask={subtask} />
        </span>
      )}
      {!pending && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={expanded ? panelId : undefined}
          aria-label={`${expanded ? "Hide" : "Show"} notes and date of “${subtask.title}”`}
          title={expanded ? "Hide details" : "Notes, date, promote"}
          onClick={() => setExpanded((v) => !v)}
          className="rounded-lg p-2 text-ink-faint opacity-60 hover:text-ink group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 pointer-coarse:opacity-100"
        >
          <ChevronRight
            size={14}
            aria-hidden
            className={`transition-transform duration-150 ${expanded ? "rotate-90" : ""}`}
          />
        </button>
      )}
      <button
        type="button"
        aria-label={`Delete “${subtask.title}”`}
        onClick={() => void deleteSubtask(taskId, subtask.id)}
        className="rounded-lg p-2 text-ink-faint opacity-60 hover:text-ink group-hover:opacity-100 focus-visible:opacity-100"
      >
        <X size={14} aria-hidden />
      </button>
      {expanded && !pending && <SubtaskPanel id={panelId} task={task} subtask={subtask} />}
      {cursor !== null && (
        <div className="basis-full pl-8">
          <label className="sr-only" htmlFor={`after-${subtask.id}`}>
            New subtask below “{subtask.title}”
          </label>
          <input
            id={`after-${subtask.id}`}
            autoFocus
            value={next}
            onChange={(e) => setNext(e.target.value)}
            placeholder="New subtask"
            enterKeyHint="next"
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                setCursor(null);
                setNext("");
              } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                const title = next.trim();
                if (!title) return setCursor(null);
                setNext("");
                void addSubtask(taskId, title, cursor).then((position) => setCursor(position ?? null));
              }
            }}
            onBlur={() => {
              setCursor(null);
              setNext("");
            }}
            className="field-ring field-ring-quiet h-9 w-full bg-transparent px-2 text-base md:text-[15px]"
          />
        </div>
      )}
    </li>
  );
}

/** The details' subtasks. `focusId`: the subtask the dialog was opened on (expanded and focused). */
export function SubtaskList({ task, focusId }: { task: Task; focusId: string | null }) {
  const { addSubtask, moveSubtask } = usePlanner();
  const [title, setTitle] = useState("");
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const done = task.subtasks.filter((s) => s.done).length;

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const to = task.subtasks.findIndex((s) => s.id === over.id);
    if (to !== -1) void moveSubtask(task.id, String(active.id), to);
  };

  return (
    <section aria-labelledby="subtasks-heading" className="flex flex-col gap-1">
      <h3 id="subtasks-heading" className="flex items-center gap-2 text-sm font-medium text-ink-muted">
        Subtasks
        {task.subtasks.length > 0 && (
          <span className="tabular-nums text-ink-faint">
            {done}/{task.subtasks.length}
          </span>
        )}
      </h3>
      <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[restrictToVerticalAxis]} onDragEnd={onDragEnd}>
        <SortableContext items={task.subtasks.map((s) => s.id)} strategy={verticalListSortingStrategy}>
          <ul className="flex flex-col">
            {task.subtasks.map((subtask) => (
              <SubtaskRow key={subtask.id} task={task} subtask={subtask} focused={subtask.id === focusId} />
            ))}
          </ul>
        </SortableContext>
      </DndContext>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) return;
          void addSubtask(task.id, title);
          setTitle("");
        }}
        className="field-ring field-ring-quiet flex h-10 items-center gap-2 px-1 pointer-coarse:h-11"
      >
        <Plus size={15} className="mx-1.5 shrink-0 text-ink-faint" aria-hidden />
        <label htmlFor="new-subtask" className="sr-only">
          Add a subtask
        </label>
        <input
          id="new-subtask"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Add a subtask"
          enterKeyHint="done"
          className="field-input"
        />
      </form>
    </section>
  );
}
