import type { PlannerStore } from "@/lib/data";
import { addDays, formatDay } from "@/lib/dates";
import { notesToText } from "@/lib/notes";
import { positionAfterLast, positionBetween, spreadPositions } from "@/lib/position";
import { buildRule, type RepeatConfig } from "@/lib/recurrence";
import {
  completionPatch,
  detachesOccurrence,
  inContainer,
  placementPatch,
  sortTasks,
  type ContainerTarget,
} from "@/lib/rules";
import type {
  ISODate,
  ListColor,
  NotesDoc,
  PlannerList,
  RolloverResult,
  SearchFilters,
  Subtask,
  SubtaskPatch,
  Task,
  TaskPatch,
  UserSettings,
} from "@/lib/types";
import type { Action, PlannerState } from "./state";

interface Deps {
  store: PlannerStore;
  dispatch: (action: Action) => void;
  get: () => PlannerState;
}

export type DeleteScope = "this" | "future";
export type ListInput = { name: string; emoji: string | null; color: ListColor | null };

const RANGE_STEP = 14;
const FAR_JUMP = 60;
let tempCounter = 0;
const tempId = () => `tmp-${++tempCounter}`;
export const isTempId = (id: string) => id.startsWith("tmp-");

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? `${fallback}: ${err.message}` : fallback;
}

/** All planner mutations. Optimistic first, then persisted; rolled back on error. */
export function createActions({ store, dispatch, get }: Deps) {
  const latestMutation = new Map<string, number>();
  let toastId = 0;
  let extending: Promise<void> = Promise.resolve();

  const notify = (message: string) => {
    const id = ++toastId;
    dispatch({ type: "toastAdded", toast: { id, message } });
    window.setTimeout(() => dispatch({ type: "toastDismissed", id }), 5000);
  };
  const today = (): ISODate => {
    const value = get().today;
    if (!value) throw new Error("Planner day not ready");
    return value;
  };
  const task = (id: string): Task | undefined => get().tasks[id];
  const defaultListId = () => get().lists.find((l) => l.is_default)?.id ?? get().lists[0]?.id;
  const tasksIn = (target: ContainerTarget, exceptId?: string) =>
    sortTasks(
      Object.values(get().tasks).filter((t) => t.id !== exceptId && inContainer(t, target)),
      get().settings?.move_done_to_bottom ?? false,
    );

  async function mutateTask(id: string, optimistic: Partial<Task>, persist: () => Promise<Task>, rollbackTo?: Task) {
    const before = task(id);
    if (!before || isTempId(id)) return;
    const seq = (latestMutation.get(id) ?? 0) + 1;
    latestMutation.set(id, seq);
    dispatch({ type: "taskPatched", id, patch: optimistic });
    try {
      const saved = await persist();
      if (latestMutation.get(id) === seq) dispatch({ type: "taskSynced", task: saved });
    } catch (err) {
      const revert = rollbackTo ?? { ...task(id)!, ...pick(before, Object.keys(optimistic) as (keyof Task)[]) };
      dispatch({ type: "tasksUpserted", tasks: [revert] });
      notify(errorMessage(err, "Couldn't save the task"));
    }
  }

  function pick(source: Task, keys: (keyof Task)[]): Partial<Task> {
    return Object.fromEntries(keys.map((k) => [k, source[k]]));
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

  async function updateSubtask(taskId: string, subtaskId: string, patch: SubtaskPatch) {
    const before = task(taskId)?.subtasks.find((s) => s.id === subtaskId);
    if (!before || isTempId(subtaskId)) return;
    if (patch.title !== undefined && !patch.title.trim()) return;
    const apply = (value: Subtask) => (subs: Subtask[]) =>
      subs.map((s) => (s.id === subtaskId ? value : s)).sort((a, b) => a.position - b.position);
    patchSubtasks(taskId, apply({ ...before, ...patch }));
    try {
      await store.updateSubtask(subtaskId, patch);
    } catch (err) {
      patchSubtasks(taskId, apply(before));
      notify(errorMessage(err, "Couldn't save the subtask"));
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

  return {
    notify,
    dismissToast: (id: number) => dispatch({ type: "toastDismissed", id }),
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

    toggleDone(id: string) {
      const current = task(id);
      if (!current) return;
      const day = today();
      const done = !current.done;
      const todayPositions = Object.values(get().tasks)
        .filter((t) => t.scheduled_date === day)
        .map((t) => t.position);
      return mutateTask(id, completionPatch(current, done, day, todayPositions), () =>
        store.setTaskDone(id, done, day),
      );
    },

    /** Non-drag move (menu): appends to the end of the target day or list. */
    moveTo(id: string, target: ContainerTarget) {
      const current = task(id);
      if (!current || inContainer(current, target)) return;
      const patch = placementPatch(target, positionAfterLast(tasksIn(target, id).map((t) => t.position)));
      const optimistic = detachesOccurrence(current, patch) ? { ...patch, recurrence_id: null } : patch;
      return mutateTask(id, optimistic, () => store.moveTask(id, patch));
    },

    getTask: task,
    orderedIds: (target: ContainerTarget) => tasksIn(target).map((t) => t.id),

    /** Live preview while dragging across containers (next to `overId`); not persisted. */
    previewPlacement(id: string, target: ContainerTarget, overId: string | null, placeAfter: boolean) {
      const current = task(id);
      if (!current) return;
      const others = tasksIn(target, id);
      const overIndex = overId ? others.findIndex((t) => t.id === overId) : -1;
      const index = overIndex === -1 ? others.length : overIndex + (placeAfter ? 1 : 0);
      const position =
        positionBetween(others[index - 1]?.position, others[index]?.position) ?? others[index]?.position ?? 0;
      dispatch({ type: "taskPatched", id, patch: placementPatch(target, position) });
    },

    cancelPlacement(snapshot: Task) {
      dispatch({ type: "tasksUpserted", tasks: [snapshot] });
    },

    /** Persists a drop. `orderedIds` is the final order of the target container. */
    async commitPlacement(snapshot: Task, target: ContainerTarget, orderedIds: string[]) {
      const index = orderedIds.indexOf(snapshot.id);
      const before = orderedIds[index - 1] ? task(orderedIds[index - 1]) : undefined;
      const after = orderedIds[index + 1] ? task(orderedIds[index + 1]) : undefined;
      let position = positionBetween(before?.position, after?.position);

      if (position === null) {
        const spread = spreadPositions(orderedIds);
        const others = spread.filter((s) => s.id !== snapshot.id);
        dispatch({
          type: "tasksUpserted",
          tasks: others.flatMap(({ id, position: p }) => (task(id) ? [{ ...task(id)!, position: p }] : [])),
        });
        position = spread[index].position;
        store.reorder(others).catch((err) => notify(errorMessage(err, "Couldn't save the order")));
      }

      const patch = placementPatch(target, position);
      const optimistic = detachesOccurrence(snapshot, patch) ? { ...patch, recurrence_id: null } : patch;
      return mutateTask(snapshot.id, optimistic, () => store.moveTask(snapshot.id, patch), snapshot);
    },

    /** Removes the task (and, for "future", the open later repeats) right away; restores them on error. */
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
          return;
        }
        if (recurrence && date && !recurrence.exdates.includes(date)) {
          const updated = await store.updateRecurrence(recurrence.id, { exdates: [...recurrence.exdates, date] });
          dispatch({ type: "recurrenceUpserted", recurrence: updated });
        }
        await store.deleteTask(id);
      } catch (err) {
        dispatch({ type: "tasksUpserted", tasks: removed });
        if (recurrence) await syncRecurrences().catch(() => undefined);
        notify(errorMessage(err, "Couldn't delete the task"));
      }
    },

    async addSubtask(taskId: string, title: string) {
      const current = task(taskId);
      const trimmed = title.trim();
      if (!current || !trimmed || isTempId(taskId)) return;
      const draft: Subtask = {
        id: tempId(),
        task_id: taskId,
        title: trimmed,
        done: false,
        position: positionAfterLast(current.subtasks.map((s) => s.position)),
      };
      patchSubtasks(taskId, (subs) => [...subs, draft]);
      try {
        const saved = await store.createSubtask({ task_id: taskId, title: trimmed, position: draft.position });
        patchSubtasks(taskId, (subs) => subs.map((s) => (s.id === draft.id ? saved : s)));
      } catch (err) {
        patchSubtasks(taskId, (subs) => subs.filter((s) => s.id !== draft.id));
        notify(errorMessage(err, "Couldn't add the subtask"));
      }
    },

    updateSubtask,

    async deleteSubtask(taskId: string, subtaskId: string) {
      const before = task(taskId)?.subtasks;
      if (!before || isTempId(subtaskId)) return;
      patchSubtasks(taskId, (subs) => subs.filter((s) => s.id !== subtaskId));
      try {
        await store.deleteSubtask(subtaskId);
      } catch (err) {
        patchSubtasks(taskId, () => before);
        notify(errorMessage(err, "Couldn't delete the subtask"));
      }
    },

    /** Reorders a subtask to `toIndex` within its task. */
    moveSubtask(taskId: string, subtaskId: string, toIndex: number) {
      const subs = task(taskId)?.subtasks.filter((s) => s.id !== subtaskId);
      if (!subs) return;
      const position =
        positionBetween(subs[toIndex - 1]?.position, subs[toIndex]?.position) ??
        ((subs[toIndex - 1]?.position ?? 0) + (subs[toIndex]?.position ?? 0)) / 2;
      return updateSubtask(taskId, subtaskId, { position });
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
        if (result.moved > 0) {
          await reloadTasks();
          const where = result.to_date ? formatDay(result.to_date, "EEE d MMM") : "Brain Dump";
          notify(`Moved ${result.moved} open ${result.moved === 1 ? "task" : "tasks"} to ${where}`);
        } else {
          notify("Day closed");
        }
        patchSettingsLocally({ last_closed_date: closed });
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
          notify(`Rolled over ${result.moved} open ${result.moved === 1 ? "task" : "tasks"}`);
        }
      } catch (err) {
        notify(errorMessage(err, "Couldn't roll over tasks"));
      }
    },
  };
}

export type PlannerActions = ReturnType<typeof createActions>;
