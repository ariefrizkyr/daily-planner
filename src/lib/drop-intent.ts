import type { ContainerId } from "./rules";

// What a drop will do, resolved from the pointer position. Pure helpers: the
// dnd-kit glue lives in components/planner/drop-collision.ts.

/**
 * Insert above / below a card (a task or a scheduled subtask; `targetId` is its
 * column key), nest into a task card, or append to a column. Subtask intents
 * reorder rows inside one task card.
 */
export type DropIntent =
  | { kind: "before" | "after"; targetId: string; containerId: ContainerId }
  | { kind: "nest"; targetId: string; containerId: ContainerId; /** The dragged task is repeating: the drop will be refused. */ blocked: boolean }
  | { kind: "end"; containerId: ContainerId }
  | { kind: "subBefore" | "subAfter"; targetId: string; parentId: string };

/** `data` of the draggables/droppables registered with dnd-kit. */
export type DndData =
  | { type: "task"; containerId: ContainerId; recurring: boolean }
  /** A subtask row inside its parent's card; `scheduled`: it has its own day. */
  | { type: "subtask"; parentId: string; scheduled: boolean }
  /** A scheduled subtask's own card in a day column (its dnd id is its column key). */
  | { type: "subtaskCard"; containerId: ContainerId; subtaskId: string; parentId: string }
  | { type: "column"; containerId: ContainerId };

/** Cards in a column: tasks and scheduled subtasks. */
export type CardData = Extract<DndData, { type: "task" | "subtaskCard" }>;

export const isCardData = (data: DndData): data is CardData => data.type === "task" || data.type === "subtaskCard";

export type DropZone = "before" | "after" | "nest";

/** Cards shorter than this split 30 / 40 / 30; taller ones 25 / 50 / 25 with edges of at least MIN_EDGE px. */
const SHORT_CARD = 44;
const MIN_EDGE = 10;

/**
 * Top edge = insert above, bottom edge = insert below, the middle = nest. A card
 * that can't take a nest (a scheduled subtask's) splits in halves instead.
 */
export function zoneForPointer(top: number, height: number, y: number, nestable = true): DropZone {
  if (!nestable) return y < top + height / 2 ? "before" : "after";
  const edge = height < SHORT_CARD ? height * 0.3 : Math.max(MIN_EDGE, height * 0.25);
  const offset = y - top;
  if (offset < edge) return "before";
  if (offset > height - edge) return "after";
  return "nest";
}

export interface SlotCard {
  id: string;
  top: number;
  height: number;
}

/**
 * Where a pointer in a column's gaps, padding or empty area inserts: above the
 * first card whose centre is below the pointer, else after the last one.
 */
export function slotInColumn(
  cards: SlotCard[],
  y: number,
  containerId: ContainerId,
): Extract<DropIntent, { kind: "before" | "after" | "end" }> {
  const sorted = [...cards].sort((a, b) => a.top - b.top);
  const below = sorted.find((c) => c.top + c.height / 2 > y);
  if (below) return { kind: "before", targetId: below.id, containerId };
  const last = sorted[sorted.length - 1];
  return last ? { kind: "after", targetId: last.id, containerId } : { kind: "end", containerId };
}

/**
 * The final order of a column once `id` is dropped there: `ids` (column keys)
 * without `id`, with `id` inserted above/below the target card (or at the end).
 */
export function orderWithIntent(id: string, intent: DropIntent, ids: string[]): string[] {
  const rest = ids.filter((other) => other !== id);
  if (intent.kind !== "before" && intent.kind !== "after") return [...rest, id];
  const at = rest.indexOf(intent.targetId);
  if (at === -1) return [...rest, id];
  rest.splice(intent.kind === "after" ? at + 1 : at, 0, id);
  return rest;
}
