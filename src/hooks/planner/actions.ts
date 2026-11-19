import type { PlannerStore } from "@/lib/data";
import { addDays, formatDay } from "@/lib/dates";
import { appendNestedNotes, notesToText } from "@/lib/notes";
import { positionAfterLast, positionBetween, spreadPositions } from "@/lib/position";
import { buildRule, type RepeatConfig } from "@/lib/recurrence";
import {
  completionPatch,
  detachesOccurrence,
  inContainer,
  NEST_RECURRING_MESSAGE,
  placementPatch,
  planNest,
  sortTasks,
  type ContainerTarget,
} from "@/lib/rules";
import type {
  ISODate,
  ListColor,
  NotesDoc,
  PlannerList,
  RestoreSnapshot,
  RolloverResult,
  SearchFilters,
  Subtask,
  SubtaskPatch,
  Task,
  TaskPatch,
  UserSettings,
} from "@/lib/types";
import type { Action, PlannerState, Toast } from "./state";
import { createUndoStack } from "./undo";

interface Deps {
  store: PlannerStore;
  dispatch: (action: Action) => void;
  get: () => PlannerState;
}

export type DeleteScope = "this" | "future";
export type ListInput = { name: string; emoji: string | null; color: ListColor | null };

const RANGE_STEP = 14;
const FAR_JUMP = 60;
const QUOTE_MAX = 28;
let tempCounter = 0;
/** Position for a new subtask: just after `afterPosition`, falling back to the end. */
function subtaskPosition(subtasks: Subtask[], afterPosition?: number): number {
  const sorted = subtasks.map((s) => s.position).sort((a, b) => a - b);
  if (afterPosition !== undefined) {
    const between = positionBetween(afterPosition, sorted.find((p) => p > afterPosition));
    if (between !== null) return between;
  }
  return positionAfterLast(sorted);
}

const tempId = () => `tmp-${++tempCounter}`;
export const isTempId = (id: string) => id.startsWith("tmp-");

const byPosition = (a: { position: number }, b: { position: number }) => a.position - b.position;

/** A title for toasts and labels: “quoted” and shortened. */
const quote = (title: string) => `“${title.length > QUOTE_MAX ? `${title.slice(0, QUOTE_MAX - 1)}…` : title}”`;

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? `${fallback}: ${err.message}` : fallback;
}

/**
 * All planner mutations. Optimistic first, then persisted; rolled back on error.
 * Every change that can be reverted also records an undo entry (see `remember`)
 * once it has been saved, built from a snapshot of what it touched.
 */
export function createActions({ store, dispatch, get }: Deps) {
  const latestMutation = new Map<string, number>();
  const undoStack = createUndoStack();
  let undoQueue: Promise<unknown> = Promise.resolve();
  let toastId = 0;
  let extending: Promise<void> = Promise.resolve();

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

  const today = (): ISODate => {
    const value = get().today;
    if (!value) throw new Error("Planner day not ready");
    return value;
  };
  const task = (id: string): Task | undefined => get().tasks[id];
  const subtaskOwner = (subtaskId: string): Task | undefined =>
    Object.values(get().tasks).find((t) => t.subtasks.some((s) => s.id === subtaskId));
  const defaultListId = () => get().lists.find((l) => l.is_default)?.id ?? get().lists[0]?.id;
  const tasksIn = (target: ContainerTarget, exceptId?: string) =>
    sortTasks(
      Object.values(get().tasks).filter((t) => t.id !== exceptId && inContainer(t, target)),
      get().settings?.move_done_to_bottom ?? false,
    );
  /** "Today", "Tomorrow", "Wed 19 Nov", or a list's name. */
  const placeName = (target: ContainerTarget): string => {
    if (target.kind === "list") return get().lists.find((l) => l.id === target.listId)?.name ?? "the list";
    const now = get().today;
    if (target.date === now) return "Today";
    if (now && target.date === addDays(now, 1)) return "Tomorrow";
    return formatDay(target.date, "EEE d MMM");
  };

  function pick(source: Task, keys: (keyof Task)[]): Partial<Task> {
    return Object.fromEntries(keys.map((k) => [k, source[k]]));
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

  async function reloadTasks() {
    const range = get().range;
    if (!range) return;
    const tasks = await store.listTasks({ ...range, includeUnscheduled: true });
    dispatch({ type: "tasksReplaced", tasks });
  }

  /** Recurring instances are only created lazily for today and later. */
  async function materialize(from: ISODate, to: ISODate): Promise<number> {
    const start = from > today() ? from : today();
    return start > to ? 0 : store.materialize(start, to);
  }

  /** Grows the loaded window to cover [from, to]; calls run one after another. */
  function ensureRange(from: ISODate, to: ISODate): Promise<void> {
    extending = extending.then(() => loadRange(from, to));
    return extending;
  }

  async function loadRange(from: ISODate, to: ISODate) {
    const current = get().range;
    if (!current || (from >= current.from && to <= current.to)) return;
    try {
      const next = { from: from < current.from ? from : current.from, to: to > current.to ? to : current.to };
      dispatch({ type: "rangeSet", range: next });
      const gaps: [ISODate, ISODate][] = [];
      if (next.from < current.from) gaps.push([next.from, addDays(current.from, -1)]);
      if (next.to > current.to) gaps.push([addDays(current.to, 1), next.to]);
      for (const [gapFrom, gapTo] of gaps) {
        await materialize(gapFrom, gapTo);
        const tasks = await store.listTasks({ from: gapFrom, to: gapTo, includeUnscheduled: false });
        dispatch({ type: "tasksUpserted", tasks });
      }
    } catch (err) {
      notify(errorMessage(err, "Couldn't load more days"));
    }
  }

  /** Far jumps (e.g. a search hit months away) start a fresh window instead of growing one. */
  function reanchor(date: ISODate): Promise<void> {
    extending = extending.then(async () => {
      const range = { from: addDays(date, -RANGE_STEP), to: addDays(date, RANGE_STEP) };
      try {
        dispatch({ type: "rangeSet", range });
        await materialize(range.from, range.to);
        dispatch({ type: "tasksReplaced", tasks: await store.listTasks({ ...range, includeUnscheduled: true }) });
      } catch (err) {
        notify(errorMessage(err, "Couldn't load that day"));
      }
    });
    return extending;
  }

  function patchSubtasks(taskId: string, update: (subtasks: Subtask[]) => Subtask[]) {
    const current = task(taskId);
    if (current) dispatch({ type: "taskPatched", id: taskId, patch: { subtasks: update(current.subtasks) } });
  }

  /** Resolves to whether the change was saved. */
  async function updateSubtask(taskId: string, subtaskId: string, patch: SubtaskPatch): Promise<boolean> {
    const before = task(taskId)?.subtasks.find((s) => s.id === subtaskId);
    if (!before || isTempId(subtaskId)) return false;
    if (patch.title !== undefined && !patch.title.trim()) return false;
    const apply = (value: Subtask) => (subs: Subtask[]) =>
      subs.map((s) => (s.id === subtaskId ? value : s)).sort(byPosition);
    patchSubtasks(taskId, apply({ ...before, ...patch }));
    try {
      await store.updateSubtask(subtaskId, patch);
      return true;
    } catch (err) {
      patchSubtasks(taskId, apply(before));
      notify(errorMessage(err, "Couldn't save the subtask"));
      return false;
    }
  }

  /** Moves a subtask to another task (or a new position in its own) optimistically; resolves to whether it was saved. */
  async function relocateSubtask(subtaskId: string, fromId: string, toId: string, position: number): Promise<boolean> {
    const sub = task(fromId)?.subtasks.find((s) => s.id === subtaskId);
    if (!sub || !task(toId) || isTempId(subtaskId)) return false;
    const moved: Subtask = { ...sub, task_id: toId, position };
    patchSubtasks(fromId, (subs) => subs.filter((s) => s.id !== subtaskId));
    patchSubtasks(toId, (subs) => [...subs.filter((s) => s.id !== subtaskId), moved].sort(byPosition));
    try {
      await store.moveSubtask(subtaskId, toId, position);
      return true;
    } catch (err) {
      patchSubtasks(toId, (subs) => subs.filter((s) => s.id !== subtaskId));
      patchSubtasks(fromId, (subs) => [...subs.filter((s) => s.id !== subtaskId), sub].sort(byPosition));
      notify(errorMessage(err, "Couldn't move the subtask"));
      return false;
    }
  }

  /** Mirrors a settings change the server already made (rollover bookkeeping). */
  function patchSettingsLocally(patch: Partial<UserSettings>) {
    const settings = get().settings;
    if (settings) dispatch({ type: "settingsSet", settings: { ...settings, ...patch } });
  }

  async function syncRecurrences() {
    const recurrences = await store.listRecurrences();
    recurrences.forEach((recurrence) => dispatch({ type: "recurrenceUpserted", recurrence }));
  }

  /**
   * Position for `id` at its slot in `orderedIds` (the final order of its
   * container, `id` included): the midpoint of its neighbours. When their gap
   * has run out the container is re-spread first.
   */
  function slotPosition(id: string, orderedIds: string[]): number {
    const index = orderedIds.indexOf(id);
    const before = orderedIds[index - 1] ? task(orderedIds[index - 1]) : undefined;
    const after = orderedIds[index + 1] ? task(orderedIds[index + 1]) : undefined;
    const position = positionBetween(before?.position, after?.position);
    if (position !== null) return position;

    const spread = spreadPositions(orderedIds);
    const others = spread.filter((s) => s.id !== id);
    dispatch({
      type: "tasksUpserted",
      tasks: others.flatMap(({ id: otherId, position: p }) => (task(otherId) ? [{ ...task(otherId)!, position: p }] : [])),
    });
    store.reorder(others).catch((err) => notify(errorMessage(err, "Couldn't save the order")));
    return spread[index].position;
  }

  /**
   * Undo of a move: puts the earlier day/list/position back. A move that
   * detached a repeating instance also drops its exception from the series and
   * re-attaches the task.
   */
  async function undoMove(before: Task, detached: boolean) {
    const keys: (keyof Task)[] = ["scheduled_date", "list_id", "position"];
    if (detached && before.recurrence_id && before.scheduled_date) {
      await syncRecurrences();
      const recurrence = get().recurrences[before.recurrence_id];
      if (recurrence) {
        const updated = await store.updateRecurrence(recurrence.id, {
          exdates: recurrence.exdates.filter((d) => d !== before.scheduled_date),
        });
        dispatch({ type: "recurrenceUpserted", recurrence: updated });
      }
      keys.push("recurrence_id");
    }
    await revertTask(before, keys);
  }

  /** After a saved move: records it for undo; `message` (moves to another day/list) also gets an Undo toast. */
  async function rememberMove(before: Task, detached: boolean, message?: string) {
    if (detached) await syncRecurrences().catch(() => undefined);
    remember(`Moved ${quote(before.title)}`, () => undoMove(before, detached), message);
  }

  /** Records a rollover (Close day or automatic) so undo puts the tasks and the bookkeeping date back. */
  function rememberRollover(result: RolloverResult, message: string) {
    const snapshot = { tasks: result.moved_tasks, settings: result.previous_settings };
    const complete = result.moved_tasks.length === result.moved; // empty with an older RPC: can't be undone
    if (!complete || (result.moved === 0 && Object.keys(result.previous_settings).length === 0)) {
      notify(message);
      return;
    }
    remember(
      result.moved > 0 ? `Moved ${result.moved} open ${result.moved === 1 ? "task" : "tasks"}` : "Closed the day",
      async () => {
        const restored = new Map(snapshot.tasks.map((p) => [p.id, p]));
        dispatch({
          type: "tasksUpserted",
          tasks: Object.values(get().tasks).flatMap((t) => {
            const previous = restored.get(t.id);
            return previous ? [{ ...t, ...previous }] : [];
          }),
        });
        patchSettingsLocally(snapshot.settings);
        try {
          await store.restoreRollover(snapshot);
          await reloadTasks();
        } catch (err) {
          await reloadTasks().catch(() => undefined);
          const settings = await store.getSettings().catch(() => null);
          if (settings) dispatch({ type: "settingsSet", settings });
          throw err;
        }
      },
      message,
    );
  }

  return {
    notify,
    /** A toast with one button (e.g. "Show all days"). */
    notifyAction,
    dismissToast: (id: number) => dispatch({ type: "toastDismissed", id }),
    /** Ctrl/Cmd+Z: reverts the newest change; resolves to false when there is nothing to undo. */
    undo: () => runUndo(undefined, true),
    /** The "Undo" button of a toast: reverts that toast's change. */
    undoEntry: (id: number) => runUndo(id, false),
    hasUndo: () => undoStack.size > 0,
    openTask: (id: string | null) => dispatch({ type: "taskOpened", id }),
    setActiveList: (id: string) => dispatch({ type: "activeListSet", id }),
    setToday: (value: ISODate) => dispatch({ type: "todaySet", today: value }),

    extendRange(direction: "past" | "future") {
      const range = get().range;
      if (!range) return;
      return direction === "past"
        ? ensureRange(addDays(range.from, -RANGE_STEP), range.to)
        : ensureRange(range.from, addDays(range.to, RANGE_STEP));
    },
    revealDate(date: ISODate) {
      const range = get().range;
      const far = range && (date < addDays(range.from, -FAR_JUMP) || date > addDays(range.to, FAR_JUMP));
      return far ? reanchor(date) : ensureRange(addDays(date, -3), addDays(date, 3));
    },
    async refreshForNewDay() {
      const range = get().range;
      if (!range) return;
      await materialize(range.from, range.to);
      await reloadTasks();
    },

    /** Appends a task to a day or list; resolves to the saved task, or null on failure. */
    async createTask(target: ContainerTarget, title: string): Promise<Task | null> {
      const trimmed = title.trim();
      if (!trimmed) return null;
      const input = {
        list_id: target.kind === "list" ? target.listId : null,
        title: trimmed,
        scheduled_date: target.kind === "day" ? target.date : null,
        position: positionAfterLast(tasksIn(target).map((t) => t.position)),
      };
      const optimistic: Task = {
        ...input,
        id: tempId(),
        notes: null,
        notes_text: "",
        done: false,
        done_at: null,
        rolled_over_count: 0,
        recurrence_id: null,
        created_at: new Date().toISOString(),
        subtasks: [],
      };
      dispatch({ type: "tasksUpserted", tasks: [optimistic] });
      try {
        const saved = await store.createTask(input);
        dispatch({ type: "taskReplaced", tempId: optimistic.id, task: saved });
        return saved;
      } catch (err) {
        dispatch({ type: "tasksRemoved", ids: [optimistic.id] });
        notify(errorMessage(err, "Couldn't add the task"));
        return null;
      }
    },

    updateTask(id: string, patch: TaskPatch) {
      if (patch.title !== undefined && !patch.title.trim()) return Promise.resolve();
      return mutateTask(id, patch, () => store.updateTask(id, patch));
    },

    updateNotes(id: string, notes: NotesDoc) {
      const patch = { notes, notes_text: notesToText(notes) };
      return mutateTask(id, patch, () => store.updateTask(id, patch));
    },

    /** Checks or unchecks a task. Completing an unscheduled one moves it to today (and says so, with Undo). */
    async toggleDone(id: string) {
      const current = task(id);
      if (!current) return;
      const day = today();
      const done = !current.done;
      const todayPositions = Object.values(get().tasks)
        .filter((t) => t.scheduled_date === day)
        .map((t) => t.position);
      const patch = completionPatch(current, done, day, todayPositions);
      if (!(await mutateTask(id, patch, () => store.setTaskDone(id, done, day)))) return;
      remember(
        `${done ? "Completed" : "Reopened"} ${quote(current.title)}`,
        () => revertTask(current, ["done", "done_at", "scheduled_date", "list_id", "position"]),
        patch.scheduled_date ? `Completed ${quote(current.title)} and moved it to Today` : undefined,
      );
    },

    /** Non-drag move (menu): appends to the end of the target day or list. */
    async moveTo(id: string, target: ContainerTarget) {
      const current = task(id);
      if (!current || inContainer(current, target)) return;
      const patch = placementPatch(target, positionAfterLast(tasksIn(target, id).map((t) => t.position)));
      const detached = detachesOccurrence(current, patch);
      const optimistic = detached ? { ...patch, recurrence_id: null } : patch;
      if (await mutateTask(id, optimistic, () => store.moveTask(id, patch))) {
        await rememberMove(current, detached, `Moved to ${placeName(target)}`);
      }
    },

    getTask: task,
    /** The task a subtask belongs to, found by the subtask's id. */
    getSubtask: (subtaskId: string) => {
      const owner = subtaskOwner(subtaskId);
      const subtask = owner?.subtasks.find((s) => s.id === subtaskId);
      return owner && subtask ? { task: owner, subtask } : undefined;
    },
    orderedIds: (target: ContainerTarget) => tasksIn(target).map((t) => t.id),
    placeName,

    /** Persists a drop. `orderedIds` is the final order of the target container, the task included. */
    async commitPlacement(id: string, target: ContainerTarget, orderedIds: string[]) {
      const before = task(id);
      if (!before) return;
      const patch = placementPatch(target, slotPosition(id, orderedIds));
      const detached = detachesOccurrence(before, patch);
      const optimistic = detached ? { ...patch, recurrence_id: null } : patch;
      if (!(await mutateTask(id, optimistic, () => store.moveTask(id, patch), before))) return;
      // Reordering inside a column stays quiet (still on the Ctrl+Z stack).
      await rememberMove(before, detached, inContainer(before, target) ? undefined : `Moved to ${placeName(target)}`);
    },

    /**
     * Turns a task into a subtask of another (drag onto its middle, or the menu).
     * The task's notes are appended to the parent's, its subtasks flattened in,
     * and the task itself goes away; undo brings it all back.
     */
    async nestTask(taskId: string, parentId: string) {
      const child = task(taskId);
      const parent = task(parentId);
      if (!child || !parent || taskId === parentId || isTempId(taskId) || isTempId(parentId)) return;
      if (child.recurrence_id) {
        notify(NEST_RECURRING_MESSAGE);
        return;
      }
      const merged = appendNestedNotes(parent.notes, child.title, child.notes);
      const drafts = planNest(parent, child, tempId);
      dispatch({
        type: "taskPatched",
        id: parentId,
        patch: { subtasks: [...parent.subtasks, ...drafts], ...(merged ?? {}) },
      });
      dispatch({ type: "tasksRemoved", ids: [taskId] });

      let created: Subtask[];
      try {
        created = (await store.nestTask(taskId, parentId, merged?.notes ?? null, merged?.notes_text ?? null)).subtasks;
      } catch (err) {
        dispatch({ type: "tasksUpserted", tasks: [child] });
        dispatch({
          type: "taskPatched",
          id: parentId,
          patch: { subtasks: parent.subtasks, notes: parent.notes, notes_text: parent.notes_text },
        });
        notify(errorMessage(err, "Couldn't make it a subtask"));
        return;
      }
      patchSubtasks(parentId, (subs) => subs.map((s) => created[drafts.findIndex((d) => d.id === s.id)] ?? s));

      const createdIds = created.map((s) => s.id);
      const notesBack = merged ? { notes: parent.notes, notes_text: parent.notes_text } : {};
      remember(
        `Made ${quote(child.title)} a subtask`,
        async () => {
          const now = task(parentId);
          const snapshot: RestoreSnapshot = {
            task: child,
            parent: { id: parentId, remove_subtask_ids: createdIds, ...notesBack },
          };
          dispatch({ type: "tasksUpserted", tasks: [child] });
          if (now) {
            dispatch({
              type: "taskPatched",
              id: parentId,
              patch: { subtasks: now.subtasks.filter((s) => !createdIds.includes(s.id)), ...notesBack },
            });
          }
          try {
            dispatch({ type: "tasksUpserted", tasks: [await store.restoreTask(snapshot)] });
          } catch (err) {
            dispatch({ type: "tasksRemoved", ids: [child.id] });
            if (now) {
              dispatch({
                type: "taskPatched",
                id: parentId,
                patch: { subtasks: now.subtasks, notes: now.notes, notes_text: now.notes_text },
              });
            }
            throw err;
          }
        },
        `Added ${quote(child.title)} as a subtask of ${quote(parent.title)}`,
      );
    },

    /**
     * Removes the task (and, for "future", the open later repeats) right away;
     * restores them on error. Undo re-inserts the saved snapshots (with their
     * subtasks) and puts the repeat rule back.
     */
    async deleteTask(id: string, scope: DeleteScope) {
      const current = task(id);
      if (!current || isTempId(id)) return;
      const recurrence = current.recurrence_id ? get().recurrences[current.recurrence_id] : undefined;
      const date = current.scheduled_date;
      const future = Boolean(recurrence && date && scope === "future");
      const removed = Object.values(get().tasks).filter(
        (t) =>
          t.id === id ||
          (future && t.recurrence_id === recurrence?.id && !t.done && (t.scheduled_date ?? "") >= (date ?? "")),
      );
      dispatch({ type: "tasksRemoved", ids: removed.map((t) => t.id) });
      try {
        if (recurrence && date && future) {
          const updated = await store.updateRecurrence(recurrence.id, { until: addDays(date, -1) });
          dispatch({ type: "recurrenceUpserted", recurrence: updated });
          await store.deleteOpenInstances(recurrence.id, date);
          if (current.done) await store.deleteTask(id);
        } else {
          if (recurrence && date && !recurrence.exdates.includes(date)) {
            const updated = await store.updateRecurrence(recurrence.id, { exdates: [...recurrence.exdates, date] });
            dispatch({ type: "recurrenceUpserted", recurrence: updated });
          }
          await store.deleteTask(id);
        }
      } catch (err) {
        dispatch({ type: "tasksUpserted", tasks: removed });
        if (recurrence) await syncRecurrences().catch(() => undefined);
        notify(errorMessage(err, "Couldn't delete the task"));
        return;
      }

      remember(
        `Deleted ${quote(current.title)}`,
        async () => {
          dispatch({ type: "tasksUpserted", tasks: removed });
          const restored = new Set<string>();
          try {
            for (const t of removed) {
              dispatch({ type: "tasksUpserted", tasks: [await store.restoreTask({ task: t })] });
              restored.add(t.id);
            }
          } catch (err) {
            dispatch({ type: "tasksRemoved", ids: removed.filter((t) => !restored.has(t.id)).map((t) => t.id) });
            throw err;
          }
          if (recurrence && date) {
            await syncRecurrences();
            const live = get().recurrences[recurrence.id] ?? recurrence;
            const patch = future ? { until: recurrence.until } : { exdates: live.exdates.filter((d) => d !== date) };
            dispatch({ type: "recurrenceUpserted", recurrence: await store.updateRecurrence(recurrence.id, patch) });
          }
        },
        removed.length > 1 ? `${removed.length} repeating tasks deleted` : "Task deleted",
      );
    },

    /** Adds a subtask at the end, or right after `afterPosition` when given. Returns the position it got. */
    async addSubtask(taskId: string, title: string, afterPosition?: number): Promise<number | undefined> {
      const current = task(taskId);
      const trimmed = title.trim();
      if (!current || !trimmed || isTempId(taskId)) return undefined;
      const draft: Subtask = {
        id: tempId(),
        task_id: taskId,
        title: trimmed,
        done: false,
        position: subtaskPosition(current.subtasks, afterPosition),
      };
      patchSubtasks(taskId, (subs) => [...subs, draft].sort((a, b) => a.position - b.position));
      try {
        const saved = await store.createSubtask({ task_id: taskId, title: trimmed, position: draft.position });
        patchSubtasks(taskId, (subs) => subs.map((s) => (s.id === draft.id ? saved : s)));
        return draft.position;
      } catch (err) {
        patchSubtasks(taskId, (subs) => subs.filter((s) => s.id !== draft.id));
        notify(errorMessage(err, "Couldn't add the subtask"));
        return undefined;
      }
    },

    async updateSubtask(taskId: string, subtaskId: string, patch: SubtaskPatch) {
      await updateSubtask(taskId, subtaskId, patch);
    },

    /** Checks or unchecks a subtask (quiet; Ctrl+Z reverts it). */
    async toggleSubtask(taskId: string, subtaskId: string) {
      const before = task(taskId)?.subtasks.find((s) => s.id === subtaskId);
      if (!before || !(await updateSubtask(taskId, subtaskId, { done: !before.done }))) return;
      remember(`${before.done ? "Reopened" : "Completed"} ${quote(before.title)}`, async () => {
        const owner = subtaskOwner(subtaskId);
        if (owner) await updateSubtask(owner.id, subtaskId, { done: before.done });
      });
    },

    async deleteSubtask(taskId: string, subtaskId: string) {
      const before = task(taskId)?.subtasks;
      const removed = before?.find((s) => s.id === subtaskId);
      if (!before || !removed || isTempId(subtaskId)) return;
      patchSubtasks(taskId, (subs) => subs.filter((s) => s.id !== subtaskId));
      try {
        await store.deleteSubtask(subtaskId);
      } catch (err) {
        patchSubtasks(taskId, () => before);
        notify(errorMessage(err, "Couldn't delete the subtask"));
        return;
      }
      remember(
        `Deleted ${quote(removed.title)}`,
        async () => {
          patchSubtasks(taskId, (subs) => [...subs, removed].sort(byPosition));
          try {
            await store.restoreSubtask(removed, null);
          } catch (err) {
            patchSubtasks(taskId, (subs) => subs.filter((s) => s.id !== removed.id));
            throw err;
          }
        },
        "Subtask deleted",
      );
    },

    /** Reorders a subtask to `toIndex` within its task. */
    async moveSubtask(taskId: string, subtaskId: string, toIndex: number) {
      const current = task(taskId)?.subtasks;
      const before = current?.find((s) => s.id === subtaskId);
      const subs = current?.filter((s) => s.id !== subtaskId);
      if (!subs || !before) return;
      const position =
        positionBetween(subs[toIndex - 1]?.position, subs[toIndex]?.position) ??
        ((subs[toIndex - 1]?.position ?? 0) + (subs[toIndex]?.position ?? 0)) / 2;
      if (!(await updateSubtask(taskId, subtaskId, { position }))) return;
      remember(`Reordered ${quote(before.title)}`, async () => {
        const owner = subtaskOwner(subtaskId);
        if (owner) await updateSubtask(owner.id, subtaskId, { position: before.position });
      });
    },

    /**
     * Turns a subtask into a standalone task on a day or in a list. It lands at
     * its slot in `orderedIds` (the target's final order, the subtask's id
     * standing in for the new task), or at the end when that is omitted.
     */
    async promoteSubtask(taskId: string, subtaskId: string, target: ContainerTarget, orderedIds?: string[]) {
      const sub = task(taskId)?.subtasks.find((s) => s.id === subtaskId);
      if (!sub || isTempId(subtaskId) || isTempId(taskId)) return;
      const slot = orderedIds ?? [...tasksIn(target).map((t) => t.id), subtaskId];
      const placement = placementPatch(target, slotPosition(subtaskId, slot));
      const draft: Task = {
        ...placement,
        id: tempId(),
        title: sub.title,
        notes: null,
        notes_text: "",
        done: sub.done,
        done_at: sub.done ? new Date().toISOString() : null,
        rolled_over_count: 0,
        recurrence_id: null,
        created_at: new Date().toISOString(),
        subtasks: [],
      };
      patchSubtasks(taskId, (subs) => subs.filter((s) => s.id !== subtaskId));
      dispatch({ type: "tasksUpserted", tasks: [draft] });

      let saved: Task;
      try {
        saved = await store.promoteSubtask(subtaskId, placement, placement.position);
      } catch (err) {
        dispatch({ type: "tasksRemoved", ids: [draft.id] });
        patchSubtasks(taskId, (subs) => [...subs, sub].sort(byPosition));
        notify(errorMessage(err, "Couldn't promote the subtask"));
        return;
      }
      dispatch({ type: "taskReplaced", tempId: draft.id, task: saved });

      remember(
        `Promoted ${quote(sub.title)}`,
        async () => {
          const promoted = task(saved.id) ?? saved;
          dispatch({ type: "tasksRemoved", ids: [saved.id] });
          patchSubtasks(taskId, (subs) => [...subs.filter((s) => s.id !== subtaskId), sub].sort(byPosition));
          try {
            await store.restoreSubtask(sub, saved.id);
          } catch (err) {
            dispatch({ type: "tasksUpserted", tasks: [promoted] });
            patchSubtasks(taskId, (subs) => subs.filter((s) => s.id !== subtaskId));
            throw err;
          }
        },
        `Promoted to ${placeName(target)}`,
      );
    },

    /** Moves a subtask to the end of another task's subtasks. */
    async reparentSubtask(subtaskId: string, fromId: string, toId: string) {
      const sub = task(fromId)?.subtasks.find((s) => s.id === subtaskId);
      const to = task(toId);
      if (!sub || !to || fromId === toId || isTempId(toId)) return;
      const position = positionAfterLast(to.subtasks.map((s) => s.position));
      if (!(await relocateSubtask(subtaskId, fromId, toId, position))) return;
      remember(
        `Moved ${quote(sub.title)} to ${quote(to.title)}`,
        async () => {
          const owner = subtaskOwner(subtaskId);
          if (owner) await relocateSubtask(subtaskId, owner.id, fromId, sub.position);
        },
        `Moved subtask to ${quote(to.title)}`,
      );
    },

    async createList(input: ListInput): Promise<PlannerList | null> {
      try {
        const list = await store.createList({
          ...input,
          name: input.name.trim(),
          position: positionAfterLast(get().lists.map((l) => l.position)),
        });
        dispatch({ type: "listUpserted", list });
        dispatch({ type: "activeListSet", id: list.id });
        return list;
      } catch (err) {
        notify(errorMessage(err, "Couldn't create the list"));
        return null;
      }
    },

    async updateList(id: string, patch: Partial<ListInput>) {
      const before = get().lists.find((l) => l.id === id);
      if (!before) return;
      dispatch({ type: "listUpserted", list: { ...before, ...patch } });
      try {
        dispatch({ type: "listUpserted", list: await store.updateList(id, patch) });
      } catch (err) {
        dispatch({ type: "listUpserted", list: before });
        notify(errorMessage(err, "Couldn't update the list"));
      }
    },

    async deleteList(id: string) {
      try {
        await store.deleteList(id);
        dispatch({ type: "listRemoved", id });
        await syncRecurrences();
      } catch (err) {
        notify(errorMessage(err, "Couldn't delete the list"));
      }
    },

    async updateSettings(patch: Partial<UserSettings>) {
      const before = get().settings;
      if (!before) return;
      dispatch({ type: "settingsSet", settings: { ...before, ...patch } });
      try {
        dispatch({ type: "settingsSet", settings: await store.updateSettings(patch) });
      } catch (err) {
        dispatch({ type: "settingsSet", settings: before });
        notify(errorMessage(err, "Couldn't save settings"));
      }
    },

    /** Dry run of "Close day": what would move, and where. */
    previewCloseDay(): Promise<RolloverResult> {
      return store.rollover({ manual: true, dryRun: true });
    },

    /** "Close day": moves today's (and earlier) open tasks and marks today as closed. */
    async closeDay(): Promise<RolloverResult | null> {
      try {
        const closed = today();
        const result = await store.rollover({ manual: true, dryRun: false });
        patchSettingsLocally({ last_closed_date: closed });
        if (result.moved > 0) {
          await reloadTasks();
          const where = result.to_date ? formatDay(result.to_date, "EEE d MMM") : "Brain Dump";
          rememberRollover(result, `Moved ${result.moved} open ${result.moved === 1 ? "task" : "tasks"} to ${where}`);
        } else {
          rememberRollover(result, "Day closed");
        }
        return result;
      } catch (err) {
        notify(errorMessage(err, "Couldn't close the day"));
        return null;
      }
    },

    /** Sets, changes or stops the repeat rule of a task (this and future occurrences). */
    async setRepeat(taskId: string, config: RepeatConfig) {
      const current = task(taskId);
      if (!current || isTempId(taskId)) return;
      try {
        const recurrence = current.recurrence_id ? get().recurrences[current.recurrence_id] : undefined;
        if (!recurrence) {
          if (config.kind === "none") return;
          const dtstart = current.scheduled_date ?? today();
          const templateList = current.list_id ?? defaultListId();
          if (!templateList) return;
          const created = await store.createRecurrence({
            list_id: templateList,
            rrule: buildRule(config, dtstart)!,
            dtstart,
            until: config.until,
            title: current.title,
            notes: current.notes,
            notes_text: current.notes_text,
          });
          dispatch({ type: "recurrenceUpserted", recurrence: created });
          const patch: TaskPatch = { recurrence_id: created.id, scheduled_date: dtstart, list_id: null };
          if (!current.scheduled_date) {
            patch.position = positionAfterLast(tasksIn({ kind: "day", date: dtstart }).map((t) => t.position));
          }
          await store.updateTask(taskId, patch);
        } else {
          const date = current.scheduled_date ?? today();
          await store.deleteOpenInstances(recurrence.id, addDays(date, 1));
          if (config.kind === "none") {
            await store.updateTask(taskId, { recurrence_id: null });
            dispatch({
              type: "recurrenceUpserted",
              recurrence: await store.updateRecurrence(recurrence.id, { until: addDays(date, -1) }),
            });
          } else {
            dispatch({
              type: "recurrenceUpserted",
              recurrence: await store.updateRecurrence(recurrence.id, {
                rrule: buildRule(config, date)!,
                dtstart: date,
                until: config.until,
              }),
            });
          }
        }
        const range = get().range;
        if (range) await materialize(range.from, range.to);
        await reloadTasks();
      } catch (err) {
        notify(errorMessage(err, "Couldn't update the repeat rule"));
        await reloadTasks().catch(() => undefined);
      }
    },

    /** "This and future": copies this instance's content onto the series template. */
    async applyToFuture(taskId: string) {
      const current = task(taskId);
      const recurrenceId = current?.recurrence_id;
      if (!current || !recurrenceId || !current.scheduled_date) return;
      const template = { title: current.title, notes: current.notes, notes_text: current.notes_text };
      try {
        dispatch({ type: "recurrenceUpserted", recurrence: await store.updateRecurrence(recurrenceId, template) });
        await store.updateFutureInstances(recurrenceId, current.scheduled_date, template);
        const date = current.scheduled_date;
        dispatch({
          type: "tasksUpserted",
          tasks: Object.values(get().tasks)
            .filter((t) => t.recurrence_id === recurrenceId && !t.done && (t.scheduled_date ?? "") > date)
            .map((t) => ({ ...t, ...template })),
        });
      } catch (err) {
        notify(errorMessage(err, "Couldn't update future occurrences"));
      }
    },

    search(query: string, filters: SearchFilters) {
      return store.search(query, filters);
    },

    signOut() {
      return store.signOut();
    },

    /** Closes ended days on load/focus when auto rollover is on; at most once per planner day. */
    async autoRollover() {
      const settings = get().settings;
      const day = get().today;
      if (!settings?.auto_rollover || !day || (settings.last_rollover_date ?? "") >= day) return;
      try {
        const result = await store.rollover({ manual: false, dryRun: false });
        patchSettingsLocally({ last_rollover_date: day });
        if (result.moved > 0) {
          await reloadTasks();
          rememberRollover(result, `Rolled over ${result.moved} open ${result.moved === 1 ? "task" : "tasks"}`);
        }
      } catch (err) {
        notify(errorMessage(err, "Couldn't roll over tasks"));
      }
    },
  };
}

export type PlannerActions = ReturnType<typeof createActions>;
