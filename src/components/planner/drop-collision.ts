import { closestCorners, type ClientRect, type Collision, type CollisionDetection } from "@dnd-kit/core";
import type { SortingStrategy } from "@dnd-kit/sortable";
import { isCardData, slotInColumn, zoneForPointer, type CardData, type DndData, type DropIntent } from "@/lib/drop-intent";
import type { ContainerId } from "@/lib/rules";

/** Cards stay where they are while dragging: the drop indicator shows the target instead of shuffling the list. */
export const noShift: SortingStrategy = () => null;

interface Entry {
  id: string;
  data: DndData;
  rect: ClientRect;
}

type CardEntry = Entry & { data: CardData };

const contains = (rect: ClientRect, p: { x: number; y: number }) =>
  p.x >= rect.left && p.x <= rect.right && p.y >= rect.top && p.y <= rect.bottom;

const resolved = (id: string, intent: DropIntent): Collision[] => [{ id, data: { intent } }];

/** The intent a collision carries (set by `collisionDetection`). */
export function intentOf(collisions: Collision[] | null): DropIntent | null {
  return (collisions?.[0]?.data?.intent as DropIntent | undefined) ?? null;
}

/**
 * Resolves what a drop would do and returns it as the single collision's
 * `data.intent`; no collision means "nothing" (the drop is cancelled).
 *
 * With a pointer, the card under it is split into zones: a task card into top
 * = before, bottom = after, middle = nest; a scheduled subtask's card into
 * halves (it never takes a nest). Between cards the column's slot is used.
 * Keyboard drags have no pointer: they only ever reorder (nesting has the ⋯
 * menu), by the position of the dragged card, like a plain sortable list.
 */
export const collisionDetection: CollisionDetection = (args) => {
  const { active, collisionRect, droppableContainers, droppableRects, pointerCoordinates: pointer } = args;
  const dragged = active.data.current as DndData | undefined;
  if (!dragged || dragged.type === "column") return [];
  const activeId = String(active.id);
  const draggedParent = dragged.type === "subtask" || dragged.type === "subtaskCard" ? dragged.parentId : null;

  const entries: Entry[] = [];
  for (const container of droppableContainers) {
    const data = container.data.current as DndData | undefined;
    const rect = droppableRects.get(container.id);
    if (data && rect && rect.width > 0) entries.push({ id: String(container.id), data, rect });
  }
  const cards = entries.filter((e): e is CardEntry => isCardData(e.data));
  const cardsOf = (containerId: string) => cards.filter((c) => c.data.containerId === containerId);

  const slotIntent = (containerId: ContainerId, y: number): Collision[] => {
    const slot = slotInColumn(
      cardsOf(containerId).map((c) => ({ id: c.id, top: c.rect.top, height: c.rect.height })),
      y,
      containerId,
    );
    if (slot.kind !== "end" && slot.targetId === activeId) return [];
    return resolved(slot.kind === "end" ? containerId : slot.targetId, slot);
  };

  const cardIntent = (card: CardEntry, y: number): Collision[] => {
    if (card.id === activeId) return [];
    const zone = zoneForPointer(card.rect.top, card.rect.height, y, card.data.type === "task");
    if (zone !== "nest") return resolved(card.id, { kind: zone, targetId: card.id, containerId: card.data.containerId });
    // A subtask dropped on its own parent is already there.
    if (card.id === draggedParent) return [];
    return resolved(card.id, {
      kind: "nest",
      targetId: card.id,
      containerId: card.data.containerId,
      blocked: dragged.type === "task" && dragged.recurring,
    });
  };

  if (pointer) {
    if (dragged.type === "subtask") {
      const row = entries.find(
        (e) => e.data.type === "subtask" && e.data.parentId === dragged.parentId && contains(e.rect, pointer),
      );
      if (row) {
        if (row.id === activeId) return [];
        const after = pointer.y > row.rect.top + row.rect.height / 2;
        return resolved(row.id, {
          kind: after ? "subAfter" : "subBefore",
          targetId: row.id,
          parentId: dragged.parentId,
        });
      }
    }
    const card = cards.find((c) => contains(c.rect, pointer));
    if (card) return cardIntent(card, pointer.y);
    const column = entries.find((e) => e.data.type === "column" && contains(e.rect, pointer));
    if (column && column.data.type === "column") return slotIntent(column.data.containerId, pointer.y);
  }

  // No pointer (keyboard) or the pointer is outside every list: the nearest target, never a nest.
  const candidates = droppableContainers.filter((c) => {
    const data = c.data.current as DndData | undefined;
    return data && (data.type !== "subtask" || (dragged.type === "subtask" && data.parentId === dragged.parentId));
  });
  const nearest = closestCorners({ ...args, droppableContainers: candidates })[0];
  const target = nearest && entries.find((e) => e.id === String(nearest.id));
  if (!target || target.id === activeId) return [];
  const centre = collisionRect.top + collisionRect.height / 2;

  if (target.data.type === "column") return slotIntent(target.data.containerId, centre);

  const activeRect = entries.find((e) => e.id === activeId)?.rect;
  const sameList =
    target.data.type === "subtask" ||
    (isCardData(dragged) && isCardData(target.data) && target.data.containerId === dragged.containerId);
  // Within one list the dragged item takes the slot of the one it is over (moving down lands after it).
  const after = sameList && activeRect ? activeRect.top < target.rect.top : centre > target.rect.top + target.rect.height / 2;

  if (target.data.type === "subtask" && dragged.type === "subtask") {
    return resolved(target.id, { kind: after ? "subAfter" : "subBefore", targetId: target.id, parentId: dragged.parentId });
  }
  if (!isCardData(target.data)) return [];
  return resolved(target.id, {
    kind: after ? "after" : "before",
    targetId: target.id,
    containerId: target.data.containerId,
  });
};
