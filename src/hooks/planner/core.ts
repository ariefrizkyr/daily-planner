import type { PlannerStore } from "@/lib/data";
import { groupItems, subtaskIdOf, type ColumnItem } from "@/lib/column-items";
import { shortDayLabel } from "@/lib/dates";
import { friendlyStoreMessage } from "@/lib/errors";
import { positionBetween, spreadPositions } from "@/lib/position";
import {
  dayPositions,
  listContainer,
  dayContainer,
  parentEffect,
  parentEffectPatch,
  type ContainerTarget,
} from "@/lib/rules";
import type { Subtask, SubtaskPatch, Task, TaskPatch, UserSettings } from "@/lib/types";
import type { Action, PlannerState, Toast } from "./state";
import { createUndoStack } from "./undo";

export interface Deps {
  store: PlannerStore;
  dispatch: (action: Action) => void;
  get: () => PlannerState;
}

const QUOTE_MAX = 28;
let tempCounter = 0;

export const tempId = () => `tmp-${++tempCounter}`;
export const isTempId = (id: string) => id.startsWith("tmp-");

export const byPosition = (a: { position: number }, b: { position: number }) => a.position - b.position;

/** A title for toasts and labels: “quoted” and shortened. */
export const quote = (title: string) => `“${title.length > QUOTE_MAX ? `${title.slice(0, QUOTE_MAX - 1)}…` : title}”`;

/** Toast text for a failure; the database's guards ("finish the subtasks first", the label limit) get their friendly message as is. */
export function errorMessage(err: unknown, fallback: string): string {
  const friendly = friendlyStoreMessage(err);
  if (friendly) return friendly;
  return err instanceof Error && err.message ? `${fallback}: ${err.message}` : fallback;
}

/** What the auto-complete rule changes on a parent, and what undoing that puts back. */
export const PARENT_KEYS: (keyof Task)[] = ["done", "done_at", "scheduled_date", "list_id", "position"];

export function pick<T extends object>(source: T, keys: (keyof T)[]): Partial<T> {
  return Object.fromEntries(keys.map((k) => [k, source[k]])) as Partial<T>;
}

/**
 * Helpers shared by the task and subtask actions: toasts and the undo stack,
 * optimistic task/subtask patches with rollback, column ordering, and the
 * client mirror of the database's auto-complete rule.
 */
export function createCore({ store, dispatch, get }: Deps) {
  const latestMutation = new Map<string, number>();
  const undoStack = createUndoStack();
  let undoQueue: Promise<unknown> = Promise.resolve();
  let toastId = 0;

  /** Toasts dismiss themselves (the Toaster pauses the timer on hover and focus). */
  const notify = (message: string, undoId?: number) => {
    dispatch({ type: "toastAdded", toast: { id: ++toastId, message, undoId } });
  };
  const notifyAction = (message: string, action: NonNullable<Toast["action"]>) => {
    dispatch({ type: "toastAdded", toast: { id: ++toastId, message, action } });
  };
  /** Puts a saved change on the Ctrl+Z stack; with `message` it also offers "Undo" in a toast. */
  const remember = (label: string, undo: () => Promise<void>, message?: string) => {
    const id = undoStack.push(label, undo);
    if (message) notify(message, id);
  };
  /** Reverts the newest change (Ctrl+Z, announced) or a given one (its toast). Runs one at a time, in order. */
  function runUndo(id: number | undefined, announce: boolean): Promise<boolean> {
    const run = undoQueue.then(async () => {
      const entry = undoStack.take(id);
      if (!entry) return false;
      get()
        .toasts.filter((t) => t.undoId === entry.id)
        .forEach((t) => dispatch({ type: "toastDismissed", id: t.id }));
      try {
        await entry.undo();
        if (announce) notify(`Undid: ${entry.label}`);
        return true;
      } catch (err) {
        notify(errorMessage(err, "Couldn't undo"));
        return false;
      }
    });
    undoQueue = run;
    return run;
  }

  const today = () => {
    const value = get().today;
    if (!value) throw new Error("Planner day not ready");
    return value;
  };
  const task = (id: string): Task | undefined => get().tasks[id];
  const subtaskOwner = (subtaskId: string): Task | undefined =>
    Object.values(get().tasks).find((t) => t.subtasks.some((s) => s.id === subtaskId));
  const findSubtask = (subtaskId: string): { task: Task; subtask: Subtask } | undefined => {
    const owner = subtaskOwner(subtaskId);
    const subtask = owner?.subtasks.find((s) => s.id === subtaskId);
    return owner && subtask ? { task: owner, subtask } : undefined;
  };

  /** A column's items in display order, optionally without one (the item being placed). */
  const itemsIn = (target: ContainerTarget, exceptKey?: string): ColumnItem[] => {
    const id = target.kind === "day" ? dayContainer(target.date) : listContainer(target.listId);
    const items = groupItems(Object.values(get().tasks), get().settings?.move_done_to_bottom ?? false).get(id) ?? [];
    return exceptKey ? items.filter((i) => i.key !== exceptKey) : items;
  };
  /** "Today", "Tomorrow", "Wed 19 Nov", or a list's name. */
  const placeName = (target: ContainerTarget): string =>
    target.kind === "list"
      ? (get().lists.find((l) => l.id === target.listId)?.name ?? "the list")
      : shortDayLabel(target.date, get().today);

  function patchSubtasks(taskId: string, update: (subtasks: Subtask[]) => Subtask[]) {
    const current = task(taskId);
    if (current) dispatch({ type: "taskPatched", id: taskId, patch: { subtasks: update(current.subtasks) } });
  }
  function patchSubtask(subtaskId: string, patch: SubtaskPatch) {
    const owner = subtaskOwner(subtaskId);
    if (owner) patchSubtasks(owner.id, (subs) => subs.map((s) => (s.id === subtaskId ? { ...s, ...patch } : s)));
  }

  /** Resolves to whether the change was saved (a failure is rolled back and reported). */
  async function mutateTask(
    id: string,
    optimistic: Partial<Task>,
    persist: () => Promise<Task>,
    rollbackTo?: Task,
  ): Promise<boolean> {
    const before = task(id);
    if (!before || isTempId(id)) return false;
    const seq = (latestMutation.get(id) ?? 0) + 1;
    latestMutation.set(id, seq);
    dispatch({ type: "taskPatched", id, patch: optimistic });
    try {
      const saved = await persist();
      if (latestMutation.get(id) === seq) dispatch({ type: "taskSynced", task: saved });
      return true;
    } catch (err) {
      const revert = rollbackTo ?? { ...task(id)!, ...pick(before, Object.keys(optimistic) as (keyof Task)[]) };
      dispatch({ type: "tasksUpserted", tasks: [revert] });
      notify(errorMessage(err, "Couldn't save the task"));
      return false;
    }
  }

  /** Writes `keys` of a task's earlier state back (undo of a check or a move). */
  async function revertTask(before: Task, keys: (keyof Task)[]) {
    if (!task(before.id)) throw new Error("The task is gone");
    const patch = pick(before, keys) as TaskPatch;
    await mutateTask(before.id, patch, () => store.updateTask(before.id, patch));
  }

  /** Reloads the loaded window; tasks still being saved and changes made here meanwhile stay. */
  async function reloadTasks() {
    const range = get().range;
    if (!range) return;
    const before = get().tasks;
    const tasks = await store.listTasks({ ...range, includeUnscheduled: true });
    // Re-anchored meanwhile (a far jump): that load is the fresher one.
    const now = get().range;
    if (!now || now.from > range.from || now.to < range.to) return;
    dispatch({ type: "tasksRefreshed", tasks, before });
  }

  async function syncRecurrences() {
    const recurrences = await store.listRecurrences();
    recurrences.forEach((recurrence) => dispatch({ type: "recurrenceUpserted", recurrence }));
  }

  /** Mirrors a settings change the server already made (rollover bookkeeping). */
  function patchSettingsLocally(patch: Partial<UserSettings>) {
    const settings = get().settings;
    if (settings) dispatch({ type: "settingsSet", settings: { ...settings, ...patch } });
  }

  /** Position of a column item by key: a task's `position`, a scheduled subtask's `day_position`. */
  const positionOf = (key: string | undefined): number | undefined => {
    if (key === undefined) return undefined;
    const subtaskId = subtaskIdOf(key);
    return subtaskId ? findSubtask(subtaskId)?.subtask.day_position : task(key)?.position;
  };

  /**
   * Position for `key` at its slot in `orderedKeys` (the final order of its
   * column, `key` included): the midpoint of its neighbours, tasks and
   * scheduled subtasks alike. When their gap has run out the column is
   * re-spread first.
   */
  function slotPosition(key: string, orderedKeys: string[]): number {
    const index = orderedKeys.indexOf(key);
    const position = positionBetween(positionOf(orderedKeys[index - 1]), positionOf(orderedKeys[index + 1]));
    if (position !== null) return position;

    const spread = spreadPositions(orderedKeys);
    const updates = spread
      .filter((s) => s.id !== key)
      .map(({ id, position: p }) => {
        const subtaskId = subtaskIdOf(id);
        return subtaskId
          ? { kind: "subtask" as const, id: subtaskId, position: p }
          : { kind: "task" as const, id, position: p };
      });
    updates.forEach(({ kind, id, position: p }) => {
      if (kind === "subtask") patchSubtask(id, { day_position: p });
      else if (task(id)) dispatch({ type: "taskPatched", id, patch: { position: p } });
    });
    store.reorder(updates).catch((err) => notify(errorMessage(err, "Couldn't save the order")));
    return spread[index].position;
  }

  /**
   * The database applies "Complete parent when all subtasks are done" after
   * every subtask change; this mirrors it optimistically once the change is in
   * the state: completes (an unscheduled parent moves to today) or reopens the
   * parent. `opened`: an open subtask was just added or unchecked. Returns the
   * patch it applied, or null.
   */
  function applyParentRule(parentId: string, opened: boolean): TaskPatch | null {
    const parent = task(parentId);
    const day = get().today;
    if (!parent || !day) return null;
    const effect = parentEffect(parent, get().settings?.auto_complete_parent ?? false, opened);
    if (!effect) return null;
    const patch = parentEffectPatch(parent, effect, day, dayPositions(Object.values(get().tasks), day));
    dispatch({ type: "taskPatched", id: parentId, patch });
    return patch;
  }

  /** Takes back what `applyParentRule` did when the subtask change failed. */
  function rollbackParent(before: Task, applied: TaskPatch | null) {
    if (applied && task(before.id)) {
      dispatch({ type: "taskPatched", id: before.id, patch: pick(before, Object.keys(applied) as (keyof Task)[]) });
    }
  }

  /**
   * After a saved subtask change: the database ran the same rule, so take its
   * copy of the parent (exact position and done_at; also catches a prediction
   * that missed). Resolves to whether the parent was completed or reopened.
   */
  async function syncParent(before: Task, applied: TaskPatch | null): Promise<boolean> {
    let done = applied?.done ?? before.done;
    if (get().settings?.auto_complete_parent) {
      const saved = await store.getTask(before.id).catch(() => null);
      if (saved && task(before.id)) {
        dispatch({ type: "taskSynced", task: saved });
        done = saved.done;
      }
    }
    return done !== before.done;
  }

  /**
   * `syncParent`, and when the parent was completed or reopened, its own entry
   * on the undo stack with a toast. Undo reverts only the parent (completion and
   * placement, e.g. back into its list); the subtask change that caused it
   * stays, so a checked subtask remains checked.
   */
  async function settleParent(before: Task, applied: TaskPatch | null) {
    if (!(await syncParent(before, applied))) return;
    const label = `${before.done ? "Reopened" : "Completed"} ${quote(before.title)}`;
    remember(label, () => revertTask(before, PARENT_KEYS), label);
  }

  return {
    store,
    dispatch,
    get,
    notify,
    notifyAction,
    remember,
    runUndo,
    hasUndo: () => undoStack.size > 0,
    today,
    task,
    subtaskOwner,
    findSubtask,
    itemsIn,
    placeName,
    patchSubtasks,
    mutateTask,
    revertTask,
    reloadTasks,
    syncRecurrences,
    patchSettingsLocally,
    slotPosition,
    applyParentRule,
    rollbackParent,
    syncParent,
    settleParent,
  };
}

export type Core = ReturnType<typeof createCore>;
