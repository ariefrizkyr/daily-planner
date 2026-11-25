import { subtaskIdOf } from "@/lib/column-items";
import { addDays, formatDay } from "@/lib/dates";
import { SUBTASKS_OPEN_MESSAGE } from "@/lib/errors";
import { orderLabelIds } from "@/lib/labels";
import { notesToText } from "@/lib/notes";
import { positionAfterLast } from "@/lib/position";
import { buildRule, type RepeatConfig } from "@/lib/recurrence";
import {
  completionBlocked,
  completionPatch,
  dayPositions,
  detachesOccurrence,
  inContainer,
  NEST_RECURRING_MESSAGE,
  placementPatch,
  planNest,
  rolloverCountLabel,
  type ContainerTarget,
} from "@/lib/rules";
import type {
  ISODate,
  ListColor,
  NotesDoc,
  ParentState,
  PlannerList,
  RestoreSnapshot,
  RolloverResult,
  SearchFilters,
  Subtask,
  Task,
  TaskPatch,
  UserSettings,
} from "@/lib/types";
import { createCore, errorMessage, isTempId, PARENT_KEYS, pick, quote, tempId, type Deps } from "./core";
import { createLabelActions } from "./label-actions";
import { createSubtaskActions } from "./subtask-actions";

export type DeleteScope = "this" | "future";
export type ListInput = { name: string; emoji: string | null; color: ListColor | null };

const RANGE_STEP = 14;
const FAR_JUMP = 60;

/**
 * All planner mutations. Optimistic first, then persisted; rolled back on error.
 * Every change that can be reverted also records an undo entry (see `remember`)
 * once it has been saved, built from a snapshot of what it touched.
 */
export function createActions(deps: Deps) {
  const core = createCore(deps);
  const { store, dispatch, get, notify, remember, today, task, itemsIn, placeName, mutateTask, revertTask } = core;
  let extending: Promise<void> = Promise.resolve();
  let refreshing: Promise<void> | null = null;
  let refreshAgain = false;

  /** Positions on a day or in a list (tasks and scheduled subtasks), optionally without one item. */
  const positionsIn = (target: ContainerTarget, exceptKey?: string) => itemsIn(target, exceptKey).map((i) => i.position);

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

  /**
   * Undo of a move: puts the earlier day/list/position back. A move that
   * detached a repeating instance also drops its exception from the series and
   * re-attaches the task.
   */
  async function undoMove(before: Task, detached: boolean) {
    const keys: (keyof Task)[] = ["scheduled_date", "list_id", "position"];
    if (detached && before.recurrence_id && before.scheduled_date) {
      await core.syncRecurrences();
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
    if (detached) await core.syncRecurrences().catch(() => undefined);
    remember(`Moved ${quote(before.title)}`, () => undoMove(before, detached), message);
  }

  /** Records a rollover (Close day or automatic) so undo puts the tasks, subtasks and the bookkeeping date back. */
  function rememberRollover(result: RolloverResult, message: string) {
    const snapshot = { tasks: result.moved_tasks, subtasks: result.moved_subtasks, settings: result.previous_settings };
    // Without migrations 0004 / 0007 the lists are missing or short: such a rollover can't be undone.
    const complete = result.moved_tasks.length + result.moved_subtasks.length === result.moved;
    if (!complete || (result.moved === 0 && Object.keys(result.previous_settings).length === 0)) {
      notify(message);
      return;
    }
    remember(
      result.moved > 0 ? `Moved ${rolloverCountLabel(result)}` : "Closed the day",
      async () => {
        const tasks = new Map(snapshot.tasks.map((p) => [p.id, p]));
        const subtasks = new Map(snapshot.subtasks.map((p) => [p.id, p]));
        dispatch({
          type: "tasksUpserted",
          tasks: Object.values(get().tasks).flatMap((t) => {
            const previous = tasks.get(t.id);
            if (!previous && !t.subtasks.some((s) => subtasks.has(s.id))) return [];
            return [{ ...t, ...previous, subtasks: t.subtasks.map((s) => ({ ...s, ...subtasks.get(s.id) })) }];
          }),
        });
        core.patchSettingsLocally(snapshot.settings);
        try {
          await store.restoreRollover(snapshot);
          await core.reloadTasks();
        } catch (err) {
          await core.reloadTasks().catch(() => undefined);
          const settings = await store.getSettings().catch(() => null);
          if (settings) dispatch({ type: "settingsSet", settings });
          throw err;
        }
      },
      message,
    );
  }

  return {
    ...createSubtaskActions(core),
    ...createLabelActions(core),
    notify,
    /** A toast with one button (e.g. "Show all days"). */
    notifyAction: core.notifyAction,
    dismissToast: (id: number) => dispatch({ type: "toastDismissed", id }),
    /** Ctrl/Cmd+Z: reverts the newest change; resolves to false when there is nothing to undo. */
    undo: () => core.runUndo(undefined, true),
    /** The "Undo" button of a toast: reverts that toast's change. */
    undoEntry: (id: number) => core.runUndo(id, false),
    hasUndo: core.hasUndo,
    /** Opens a task's details; `subtaskId` expands and focuses that subtask. */
    openTask: (id: string | null, subtaskId: string | null = null) => dispatch({ type: "taskOpened", id, subtaskId }),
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
      await core.reloadTasks();
    },
    /**
     * Reloads the lists and the loaded window's tasks in place, for changes made
     * elsewhere (the Mac app's quick capture, another device). No loading state;
     * tasks still being saved and changes made meanwhile stay. A call while one
     * runs shares it, plus one more pass for what changed since it started.
     * Never rejects: a failed refresh waits for the next one.
     */
    refreshTasks(): Promise<void> {
      if (refreshing) {
        refreshAgain = true;
        return refreshing;
      }
      refreshing = (async () => {
        try {
          do {
            refreshAgain = false;
            await store.refresh();
            const before = get().lists;
            const labelsBefore = get().labels;
            const [lists, labels] = await Promise.all([store.listLists(), store.listLabels(), core.reloadTasks()]);
            dispatch({ type: "listsRefreshed", lists, before });
            dispatch({ type: "labelsRefreshed", labels, before: labelsBefore });
          } while (refreshAgain);
        } catch {
          // Background work: no toast.
        } finally {
          refreshing = null;
        }
      })();
      return refreshing;
    },

    /** Appends a task (with existing labels) to a day or list; resolves to the saved task, or null on failure. */
    async createTask(target: ContainerTarget, title: string, labelIds: string[] = []): Promise<Task | null> {
      const trimmed = title.trim();
      if (!trimmed) return null;
      const input = {
        list_id: target.kind === "list" ? target.listId : null,
        title: trimmed,
        scheduled_date: target.kind === "day" ? target.date : null,
        position: positionAfterLast(positionsIn(target)),
        label_ids: orderLabelIds(labelIds, get().labels),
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

    /**
     * Checks or unchecks a task. Completing an unscheduled one moves it to today
     * (and says so, with Undo). With "Don't allow completing a parent until its
     * subtasks are done" a task with open subtasks stays open and says why.
     */
    async toggleDone(id: string) {
      const current = task(id);
      if (!current) return;
      if (completionBlocked(current, get().settings)) {
        notify(SUBTASKS_OPEN_MESSAGE);
        return;
      }
      const day = today();
      const done = !current.done;
      const patch = completionPatch(current, done, day, dayPositions(Object.values(get().tasks), day));
      if (!(await mutateTask(id, patch, () => store.setTaskDone(id, done, day)))) return;
      remember(
        `${done ? "Completed" : "Reopened"} ${quote(current.title)}`,
        () => revertTask(current, PARENT_KEYS),
        patch.scheduled_date ? `Completed ${quote(current.title)} and moved it to Today` : undefined,
      );
    },

    /** Non-drag move (menu): appends to the end of the target day or list. */
    async moveTo(id: string, target: ContainerTarget) {
      const current = task(id);
      if (!current || inContainer(current, target)) return;
      const patch = placementPatch(target, positionAfterLast(positionsIn(target, id)));
      const detached = detachesOccurrence(current, patch);
      const optimistic = detached ? { ...patch, recurrence_id: null } : patch;
      if (await mutateTask(id, optimistic, () => store.moveTask(id, patch))) {
        await rememberMove(current, detached, `Moved to ${placeName(target)}`);
      }
    },

    getTask: task,
    /** Title of a column item (task or scheduled subtask) or a subtask row, for announcements. */
    labelOf(key: string): string | undefined {
      const subtaskId = subtaskIdOf(key) ?? key;
      return task(key)?.title ?? core.findSubtask(subtaskId)?.subtask.title;
    },
    /** Item keys of a day or list in display order (tasks and scheduled subtasks). */
    orderedIds: (target: ContainerTarget) => itemsIn(target).map((i) => i.key),
    placeName,

    /** Persists a task drop. `orderedKeys` is the final order of the target column, the task included. */
    async commitPlacement(id: string, target: ContainerTarget, orderedKeys: string[]) {
      const before = task(id);
      if (!before) return;
      const patch = placementPatch(target, core.slotPosition(id, orderedKeys));
      const detached = detachesOccurrence(before, patch);
      const optimistic = detached ? { ...patch, recurrence_id: null } : patch;
      if (!(await mutateTask(id, optimistic, () => store.moveTask(id, patch), before))) return;
      // Reordering inside a column stays quiet (still on the Ctrl+Z stack).
      await rememberMove(before, detached, inContainer(before, target) ? undefined : `Moved to ${placeName(target)}`);
    },

    /**
     * Turns a task into a subtask of another (drag onto its middle, or the menu).
     * The new subtask keeps the task's notes and (unless the parent repeats) its
     * day, its subtasks are flattened in, and the task itself goes away. The
     * auto-complete rule may then complete or reopen the parent; undo brings it
     * all back, the parent's earlier state included.
     */
    async nestTask(taskId: string, parentId: string) {
      const child = task(taskId);
      const parent = task(parentId);
      if (!child || !parent || taskId === parentId || isTempId(taskId) || isTempId(parentId)) return;
      if (child.recurrence_id) {
        notify(NEST_RECURRING_MESSAGE);
        return;
      }
      const drafts = planNest(parent, child, tempId);
      dispatch({ type: "taskPatched", id: parentId, patch: { subtasks: [...parent.subtasks, ...drafts] } });
      dispatch({ type: "tasksRemoved", ids: [taskId] });
      const ruled = core.applyParentRule(parentId, drafts.some((d) => !d.done));

      let created: Subtask[];
      try {
        created = (await store.nestTask(taskId, parentId)).subtasks;
      } catch (err) {
        dispatch({ type: "tasksUpserted", tasks: [child] });
        dispatch({ type: "taskPatched", id: parentId, patch: { subtasks: parent.subtasks } });
        core.rollbackParent(parent, ruled);
        notify(errorMessage(err, "Couldn't make it a subtask"));
        return;
      }
      core.patchSubtasks(parentId, (subs) => subs.map((s) => created[drafts.findIndex((d) => d.id === s.id)] ?? s));
      const parentChanged = await core.syncParent(parent, ruled);

      const createdIds = created.map((s) => s.id);
      const state = parentChanged ? (pick(parent, PARENT_KEYS) as ParentState) : undefined;
      remember(
        `Made ${quote(child.title)} a subtask`,
        async () => {
          const now = task(parentId);
          const snapshot: RestoreSnapshot = {
            task: child,
            parent: { id: parentId, remove_subtask_ids: createdIds, state },
          };
          dispatch({ type: "tasksUpserted", tasks: [child] });
          if (now) {
            dispatch({
              type: "taskPatched",
              id: parentId,
              patch: { subtasks: now.subtasks.filter((s) => !createdIds.includes(s.id)), ...state },
            });
          }
          try {
            dispatch({ type: "tasksUpserted", tasks: [await store.restoreTask(snapshot)] });
          } catch (err) {
            dispatch({ type: "tasksRemoved", ids: [child.id] });
            if (now) dispatch({ type: "tasksUpserted", tasks: [now] });
            throw err;
          }
        },
        `Added ${quote(child.title)} as a subtask of ${quote(parent.title)}`,
      );
    },

    /**
     * Removes the task (and, for "future", the open later repeats) right away;
     * restores them on error. Undo re-inserts the saved snapshots (with their
     * subtasks, notes and dates included) and puts the repeat rule back.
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
        if (recurrence) await core.syncRecurrences().catch(() => undefined);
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
            await core.syncRecurrences();
            const live = get().recurrences[recurrence.id] ?? recurrence;
            const patch = future ? { until: recurrence.until } : { exdates: live.exdates.filter((d) => d !== date) };
            dispatch({ type: "recurrenceUpserted", recurrence: await store.updateRecurrence(recurrence.id, patch) });
          }
        },
        removed.length > 1 ? `${removed.length} repeating tasks deleted` : "Task deleted",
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
        await core.syncRecurrences();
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

    /** "Close day": moves today's (and earlier) open tasks and scheduled subtasks and marks today as closed. */
    async closeDay(): Promise<RolloverResult | null> {
      try {
        const closed = today();
        const result = await store.rollover({ manual: true, dryRun: false });
        core.patchSettingsLocally({ last_closed_date: closed });
        if (result.moved > 0) {
          await core.reloadTasks();
          const where = result.to_date ? formatDay(result.to_date, "EEE d MMM") : "Brain Dump";
          rememberRollover(result, `Moved ${rolloverCountLabel(result)} to ${where}`);
        } else {
          rememberRollover(result, "Day closed");
        }
        return result;
      } catch (err) {
        notify(errorMessage(err, "Couldn't close the day"));
        return null;
      }
    },

    /**
     * Sets, changes or stops the repeat rule of a task (this and future
     * occurrences). Its subtasks lose their own dates once it repeats.
     */
    async setRepeat(taskId: string, config: RepeatConfig) {
      const current = task(taskId);
      if (!current || isTempId(taskId)) return;
      try {
        const recurrence = current.recurrence_id ? get().recurrences[current.recurrence_id] : undefined;
        if (!recurrence) {
          if (config.kind === "none") return;
          const dtstart = current.scheduled_date ?? today();
          const templateList = current.list_id ?? get().lists.find((l) => l.is_default)?.id ?? get().lists[0]?.id;
          if (!templateList) return;
          const created = await store.createRecurrence({
            list_id: templateList,
            rrule: buildRule(config, dtstart)!,
            dtstart,
            until: config.until,
            title: current.title,
            notes: current.notes,
            notes_text: current.notes_text,
            label_ids: current.label_ids,
          });
          dispatch({ type: "recurrenceUpserted", recurrence: created });
          const patch: TaskPatch = { recurrence_id: created.id, scheduled_date: dtstart, list_id: null };
          if (!current.scheduled_date) {
            patch.position = positionAfterLast(positionsIn({ kind: "day", date: dtstart }));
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
        await core.reloadTasks();
      } catch (err) {
        notify(errorMessage(err, "Couldn't update the repeat rule"));
        await core.reloadTasks().catch(() => undefined);
      }
    },

    /** "This and future": copies this instance's content and labels onto the series template and its open later instances. */
    async applyToFuture(taskId: string) {
      const current = task(taskId);
      const recurrenceId = current?.recurrence_id;
      if (!current || !recurrenceId || !current.scheduled_date) return;
      const template = {
        title: current.title,
        notes: current.notes,
        notes_text: current.notes_text,
        label_ids: current.label_ids,
      };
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
        core.patchSettingsLocally({ last_rollover_date: day });
        if (result.moved > 0) {
          await core.reloadTasks();
          rememberRollover(result, `Rolled over ${rolloverCountLabel(result)}`);
        }
      } catch (err) {
        notify(errorMessage(err, "Couldn't roll over tasks"));
      }
    },
  };
}

export type PlannerActions = ReturnType<typeof createActions>;
