"use client";

import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type DragMoveEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { usePlanner } from "@/hooks/planner/provider";
import { subtaskKey } from "@/lib/column-items";
import { orderWithIntent, type DndData, type DropIntent } from "@/lib/drop-intent";
import { inContainer, NEST_RECURRING_MESSAGE, parseContainer } from "@/lib/rules";
import type { Subtask, Task } from "@/lib/types";
import { SubtaskPreview } from "./card-subtasks";
import { collisionDetection, intentOf } from "./drop-collision";
import { setDropIntent } from "./drop-indicator";
import { SubtaskCardView } from "./subtask-card";
import { TaskCardView } from "./task-card";
import { useView } from "./view-context";

/** Mouse/pen drags start after a short move; touch is left to the long-press TouchSensor. */
class MouseOrPenSensor extends PointerSensor {
  static activators = [
    {
      eventName: "onPointerDown" as const,
      handler: ({ nativeEvent }: ReactPointerEvent) =>
        nativeEvent.pointerType !== "touch" && nativeEvent.isPrimary && nativeEvent.button === 0,
    },
  ];
}

type Dragged =
  | { type: "task"; task: Task }
  | { type: "subtask"; subtask: Subtask; parent: Task }
  | { type: "subtaskCard"; subtask: Subtask; parent: Task };

/**
 * One drag-and-drop context for every task list (day columns, list panel,
 * focus column). What a drop does is decided by `collisionDetection` from the
 * pointer position and arrives as an explicit intent (before / after / nest a
 * task, or append to a column); the same intent is drawn while dragging and
 * executed on drop.
 *
 * Subtasks: a row dragged out of its card is promoted to a task where it lands,
 * unless it has its own day; then, like a scheduled subtask's card in a day
 * column, it is rescheduled on a day or unscheduled on the list panel (staying
 * under its parent). Onto the middle of another task card, either moves it there.
 */
export function PlannerDnd({ children }: { children: ReactNode }) {
  const actions = usePlanner();
  const { setDragging } = useView();
  const [dragged, setDragged] = useState<Dragged | null>(null);
  // Kept after the drop so the "dropped" announcement can still describe it.
  const lastIntent = useRef<DropIntent | null>(null);

  const sensors = useSensors(
    useSensor(MouseOrPenSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const labelOf = (id: string | number) => actions.labelOf(String(id)) ?? "item";
  const describe = (intent: DropIntent | null): string => {
    if (!intent) return "no drop target";
    switch (intent.kind) {
      case "before":
      case "subBefore":
        return `above ${labelOf(intent.targetId)}`;
      case "after":
      case "subAfter":
        return `below ${labelOf(intent.targetId)}`;
      case "nest":
        return intent.blocked ? NEST_RECURRING_MESSAGE : `as a subtask of ${labelOf(intent.targetId)}`;
      case "end": {
        const target = parseContainer(intent.containerId);
        return target ? `at the end of ${actions.placeName(target)}` : "at the end";
      }
    }
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${labelOf(active.id)}.`,
    onDragOver: ({ active }) => `${labelOf(active.id)}: ${describe(lastIntent.current)}.`,
    onDragEnd: ({ active }) => `${labelOf(active.id)} dropped ${describe(lastIntent.current)}.`,
    onDragCancel: ({ active }) => `Moving ${labelOf(active.id)} was cancelled.`,
  };

  const preview = ({ collisions }: DragMoveEvent | DragOverEvent) => {
    lastIntent.current = intentOf(collisions);
    setDropIntent(lastIntent.current);
  };

  const onDragStart = ({ active }: DragStartEvent) => {
    lastIntent.current = null;
    const data = active.data.current as DndData | undefined;
    if (data?.type === "subtask" || data?.type === "subtaskCard") {
      const found = actions.getSubtask(data.type === "subtask" ? String(active.id) : data.subtaskId);
      if (!found) return;
      setDragged({ type: data.type, subtask: found.subtask, parent: found.task });
    } else {
      const task = actions.getTask(String(active.id));
      if (!task) return;
      setDragged({ type: "task", task });
    }
    setDragging(true);
  };

  const finish = () => {
    setDragged(null);
    setDragging(false);
    setDropIntent(null);
  };

  const dropTask = (id: string, intent: DropIntent) => {
    if (intent.kind === "nest") {
      if (intent.blocked) actions.notify(NEST_RECURRING_MESSAGE);
      else void actions.nestTask(id, intent.targetId);
      return;
    }
    if (intent.kind !== "before" && intent.kind !== "after" && intent.kind !== "end") return;
    const target = parseContainer(intent.containerId);
    const task = actions.getTask(id);
    if (!target || !task) return;
    const current = actions.orderedIds(target);
    const order = orderWithIntent(id, intent, current);
    if (inContainer(task, target) && order.join() === current.join()) return;
    void actions.commitPlacement(id, target, order);
  };

  /** A row from a card (`scheduled`: it has its own day) or a scheduled subtask's card. */
  const dropSubtask = (id: string, parentId: string, scheduled: boolean, intent: DropIntent) => {
    switch (intent.kind) {
      case "subBefore":
      case "subAfter": {
        const siblings = actions.getTask(parentId)?.subtasks ?? [];
        const rest = siblings.filter((s) => s.id !== id);
        const at = rest.findIndex((s) => s.id === intent.targetId);
        if (at === -1) return;
        const toIndex = intent.kind === "subAfter" ? at + 1 : at;
        if (toIndex !== siblings.findIndex((s) => s.id === id)) void actions.moveSubtask(parentId, id, toIndex);
        return;
      }
      case "nest":
        void actions.reparentSubtask(id, parentId, intent.targetId);
        return;
      default: {
        const target = parseContainer(intent.containerId);
        if (!target) return;
        const key = subtaskKey(id);
        const current = actions.orderedIds(target);
        const order = orderWithIntent(key, intent, current);
        if (!scheduled) {
          void actions.promoteSubtask(parentId, id, target, order);
        } else if (target.kind === "list") {
          void actions.scheduleSubtask(parentId, id, null);
        } else if (!current.includes(key) || order.join() !== current.join()) {
          void actions.scheduleSubtask(parentId, id, target.date, order);
        }
      }
    }
  };

  const onDragEnd = ({ active, collisions }: DragEndEvent) => {
    const intent = intentOf(collisions);
    finish();
    const data = active.data.current as DndData | undefined;
    if (!intent || !data) return;
    if (data.type === "subtask") dropSubtask(String(active.id), data.parentId, data.scheduled, intent);
    else if (data.type === "subtaskCard") dropSubtask(data.subtaskId, data.parentId, true, intent);
    else dropTask(String(active.id), intent);
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      autoScroll={{ threshold: { x: 0.12, y: 0.15 }, acceleration: 14 }}
      accessibility={{ announcements }}
      onDragStart={onDragStart}
      onDragMove={preview}
      onDragOver={preview}
      onDragEnd={onDragEnd}
      onDragCancel={finish}
    >
      {children}
      <DragOverlay>
        {dragged?.type === "task" ? (
          <TaskCardView task={dragged.task} overlay />
        ) : dragged?.type === "subtaskCard" ? (
          <SubtaskCardView subtask={dragged.subtask} parent={dragged.parent} overlay />
        ) : dragged ? (
          <SubtaskPreview subtask={dragged.subtask} />
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
