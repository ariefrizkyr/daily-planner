"use client";

import {
  closestCenter,
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  TouchSensor,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { arrayMove, sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { usePlanner } from "@/hooks/planner/provider";
import { containerOf, parseContainer, type ContainerId } from "@/lib/rules";
import type { Task } from "@/lib/types";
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

const isContainerId = (id: string | number) => String(id).includes(":");

/**
 * Prefer the card under the pointer; between cards, the closest card of the
 * column under the pointer; keyboard drags fall back to closest corners.
 */
const collisionDetection: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  if (hits.length) {
    const cards = hits.filter((h) => !isContainerId(h.id));
    if (cards.length) return cards;
    const column = hits[0].id;
    const columnCards = args.droppableContainers.filter(
      (c) => c.data.current?.containerId === column && !isContainerId(c.id),
    );
    if (columnCards.length) {
      const closest = closestCenter({ ...args, droppableContainers: columnCards });
      if (closest.length) return closest;
    }
    return [hits[0]];
  }
  return closestCorners(args);
};

function overContainerId(over: DragOverEvent["over"]): ContainerId | null {
  if (!over) return null;
  return (over.data.current?.containerId as ContainerId | undefined) ?? (isContainerId(over.id) ? (over.id as ContainerId) : null);
}

export function PlannerDnd({ children }: { children: ReactNode }) {
  const actions = usePlanner();
  const { setDragging } = useView();
  const [activeTask, setActiveTask] = useState<Task | null>(null);
  const snapshot = useRef<{ task: Task; order: string[] } | null>(null);

  const sensors = useSensors(
    useSensor(MouseOrPenSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const titleOf = (id: string | number) => actions.getTask(String(id))?.title ?? "task";
  const placeName = (id: ContainerId | null) => {
    const target = id ? parseContainer(id) : null;
    if (!target) return "nowhere";
    return target.kind === "day" ? target.date : "the list";
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${titleOf(active.id)}.`,
    onDragOver: ({ active, over }) => `${titleOf(active.id)} is over ${placeName(overContainerId(over))}.`,
    onDragEnd: ({ active, over }) => `${titleOf(active.id)} dropped on ${placeName(overContainerId(over))}.`,
    onDragCancel: ({ active }) => `Moving ${titleOf(active.id)} was cancelled.`,
  };

  const onDragStart = ({ active }: DragStartEvent) => {
    const task = actions.getTask(String(active.id));
    if (!task) return;
    const container = parseContainer(containerOf(task));
    snapshot.current = { task, order: container ? actions.orderedIds(container) : [] };
    setActiveTask(task);
    setDragging(true);
  };

  const onDragOver = ({ active, over }: DragOverEvent) => {
    const id = String(active.id);
    const task = actions.getTask(id);
    const overContainer = overContainerId(over);
    if (!task || !over || !overContainer || containerOf(task) === overContainer) return;
    const target = parseContainer(overContainer);
    if (!target) return;
    const overId = isContainerId(over.id) ? null : String(over.id);
    const activeRect = active.rect.current.translated;
    const placeAfter = Boolean(activeRect && activeRect.top + activeRect.height / 2 > over.rect.top + over.rect.height / 2);
    actions.previewPlacement(id, target, overId, placeAfter);
  };

  const finish = () => {
    const saved = snapshot.current;
    snapshot.current = null;
    setActiveTask(null);
    setDragging(false);
    return saved;
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const saved = finish();
    if (!saved) return;
    const id = String(active.id);
    const overContainer = overContainerId(over);
    const target = overContainer ? parseContainer(overContainer) : null;
    const current = actions.getTask(id);
    if (!over || !target || !current) {
      actions.cancelPlacement(saved.task);
      return;
    }
    let order = actions.orderedIds(target);
    if (!order.includes(id)) order = [...order, id];
    if (!isContainerId(over.id) && over.id !== id) {
      const from = order.indexOf(id);
      const to = order.indexOf(String(over.id));
      if (to !== -1) order = arrayMove(order, from, to);
    }
    const unchanged =
      containerOf(saved.task) === overContainer && order.join() === saved.order.join();
    if (unchanged) actions.cancelPlacement(saved.task);
    else void actions.commitPlacement(saved.task, target, order);
  };

  const onDragCancel = () => {
    const saved = finish();
    if (saved) actions.cancelPlacement(saved.task);
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      autoScroll={{ threshold: { x: 0.12, y: 0.15 }, acceleration: 14 }}
      accessibility={{ announcements }}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={onDragCancel}
    >
      {children}
      <DragOverlay>{activeTask ? <TaskCardView task={activeTask} overlay /> : null}</DragOverlay>
    </DndContext>
  );
}
