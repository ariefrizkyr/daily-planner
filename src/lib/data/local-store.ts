import { browserTimeZone, plannerToday } from "../dates";
import {
  LABELS_MAX_CODE,
  LABELS_MAX_MESSAGE,
  StoreError,
  SUBTASKS_OPEN_CODE,
  SUBTASKS_OPEN_MESSAGE,
  UNIQUE_VIOLATION_CODE,
} from "../errors";
import { cleanLabelName, findLabelByName, orderLabelIds } from "../labels";
import { occurrencesBetween } from "../recurrence";
import {
  completionPatch,
  dayPositions,
  detachesOccurrence,
  hasValidPlacement,
  NEST_RECURRING_MESSAGE,
  normalizeWeekStart,
  normalizeWorkDays,
  parentEffect,
  parentEffectPatch,
  planNest,
  planRollover,
  REPEATING_SUBTASK_DATE_MESSAGE,
} from "../rules";
import { searchHit } from "../search";
import {
  LABELS_PER_TASK_MAX,
  type ISODate,
  type Label,
  type LabelSnapshot,
  type Recurrence,
  type SearchHit,
  type Subtask,
  type Task,
  type TaskPatch,
} from "../types";
import { createSeed, type LocalData } from "./seed";
import type { PlannerStore } from "./store";

// Demo-mode store: in-memory, persisted to localStorage, seeded with sample
// data. Applies the same rules as the SQL triggers, constraints and RPCs.

// v8: labels (v7: subtask notes, dates and the completion settings, v6: work days only,
// v5: week start, v4: nesting, promoting and undo). Older demo data is reseeded.
const STORAGE_KEY = "daily-planner:demo:v8";

/** Mirrors the per-task limit of `task_labels_guard`. */
function assertLabelCount(ids: string[]) {
  if (ids.length > LABELS_PER_TASK_MAX) throw new StoreError(LABELS_MAX_MESSAGE, LABELS_MAX_CODE);
}

function assertPlacement(task: Pick<Task, "scheduled_date" | "list_id">) {
  if (!hasValidPlacement(task)) throw new Error("A task is either scheduled or in a list");
}

/** Mirrors `subtasks_check_schedule`. */
function assertSubtaskDate(parent: Task, date: ISODate | null) {
  if (date && parent.recurrence_id) throw new Error(REPEATING_SUBTASK_DATE_MESSAGE);
}

/** The saved demo data, or null when there is none (or it can't be read). */
function read(): LocalData | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw) as LocalData;
  } catch {
    // Corrupt or unavailable storage.
  }
  return null;
}

/** The saved demo data, else a fresh seed. */
function load(): LocalData {
  return read() ?? createSeed(plannerToday(browserTimeZone(), "00:00"));
}

const clone = <T>(value: T): T => structuredClone(value);
const newId = () => crypto.randomUUID();

export function createLocalStore(): PlannerStore {
  const data = load();

  const save = () => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      // Quota or privacy mode: keep working in memory.
    }
  };

  const findTask = (id: string): Task => {
    const task = data.tasks.find((t) => t.id === id);
    if (!task) throw new Error("Task not found");
    return task;
  };
  const findRecurrence = (id: string): Recurrence => {
    const rec = data.recurrences.find((r) => r.id === id);
    if (!rec) throw new Error("Repeat rule not found");
    return rec;
  };
  const defaultList = () => {
    const list = data.lists.find((l) => l.is_default);
    if (!list) throw new Error("Brain Dump list missing");
    return list;
  };
  const today = () => plannerToday(data.settings.timezone, data.settings.rollover_time);
  /** Mirrors `tasks_normalize_placement`: a date means no list; otherwise a known list, else Brain Dump. */
  const listFor = (date: ISODate | null, listId: string | null): string | null =>
    date ? null : listId && data.lists.some((l) => l.id === listId) ? listId : defaultList().id;

  /** Mirrors `apply_subtask_rule` (the auto-complete / reopen rule) for one parent. */
  const applyRule = (parent: Task, opened: boolean) => {
    const effect = parentEffect(parent, data.settings.auto_complete_parent, opened);
    if (effect) Object.assign(parent, parentEffectPatch(parent, effect, today(), dayPositions(data.tasks, today())));
  };

  const applyTaskPatch = (task: Task, patch: TaskPatch): Task => {
    if (patch.title !== undefined && !patch.title.trim()) throw new Error("Title cannot be empty");
    assertPlacement({ ...task, ...patch });
    // Mirrors `tasks_guard_open_subtasks`.
    if (patch.done && !task.done && data.settings.require_subtasks_done && task.subtasks.some((s) => !s.done)) {
      throw new StoreError(SUBTASKS_OPEN_MESSAGE, SUBTASKS_OPEN_CODE);
    }
    const previousRecurrence = task.recurrence_id;
    if (detachesOccurrence(task, patch)) {
      const rec = data.recurrences.find((r) => r.id === task.recurrence_id);
      if (rec && !rec.exdates.includes(task.scheduled_date as string)) rec.exdates.push(task.scheduled_date as string);
      task.recurrence_id = null;
    }
    Object.assign(task, patch);
    // Mirrors `tasks_unschedule_repeating_subtasks`.
    if (task.recurrence_id && task.recurrence_id !== previousRecurrence) {
      task.subtasks.forEach((s) => (s.scheduled_date = null));
    }
    return task;
  };

  const findSubtask = (id: string): { task: Task; subtask: Subtask } => {
    for (const task of data.tasks) {
      const subtask = task.subtasks.find((s) => s.id === id);
      if (subtask) return { task, subtask };
    }
    throw new Error("Subtask not found");
  };

  const findLabel = (id: string): Label => {
    const label = data.labels.find((l) => l.id === id);
    if (!label) throw new Error("Label not found");
    return label;
  };
  /** Mirrors `labels_name_check` and the unique (user, lower(name)) index. */
  const checkLabelName = (name: string, exceptId?: string): string => {
    const clean = cleanLabelName(name);
    if (!clean || clean !== name) throw new Error("Give the label a name of up to 40 characters");
    const taken = findLabelByName(data.labels, clean);
    if (taken && taken.id !== exceptId) throw new StoreError("A label with that name already exists", UNIQUE_VIOLATION_CODE);
    return clean;
  };
  /** The existing labels among `ids` in display order (`restore_task` / `materialize_recurrences` drop the rest). */
  const knownLabels = (ids: string[]) => orderLabelIds(ids, data.labels);
  const snapshotOf = (label: Label): LabelSnapshot => ({
    label: clone(label),
    task_ids: data.tasks.filter((t) => t.label_ids.includes(label.id)).map((t) => t.id),
    recurrence_ids: data.recurrences.filter((r) => r.label_ids.includes(label.id)).map((r) => r.id),
  });
  /** Takes the label off every task and repeat rule, then deletes it. */
  const dropLabel = (id: string) => {
    data.tasks.forEach((t) => (t.label_ids = t.label_ids.filter((l) => l !== id)));
    data.recurrences.forEach((r) => (r.label_ids = r.label_ids.filter((l) => l !== id)));
    data.labels = data.labels.filter((l) => l.id !== id);
  };

  const store: PlannerStore = {
    async getSettings() {
      return clone(data.settings);
    },
    async updateSettings(patch) {
      const work = patch.work_days ? { work_days: normalizeWorkDays(patch.work_days) } : {};
      const week = patch.week_start !== undefined ? { week_start: normalizeWeekStart(patch.week_start) } : {};
      Object.assign(data.settings, patch, work, week);
      save();
      return clone(data.settings);
    },

    async listLists() {
      return clone([...data.lists].sort((a, b) => a.position - b.position));
    },
    async createList(input) {
      const list = { ...input, id: newId(), is_default: false };
      data.lists.push(list);
      save();
      return clone(list);
    },
    async updateList(id, patch) {
      const list = data.lists.find((l) => l.id === id);
      if (!list) throw new Error("List not found");
      if (list.is_default && patch.name !== undefined && patch.name !== list.name) {
        throw new Error("The default list cannot be renamed");
      }
      Object.assign(list, patch);
      save();
      return clone(list);
    },
    async deleteList(id) {
      const list = data.lists.find((l) => l.id === id);
      if (!list) return;
      if (list.is_default) throw new Error("The default list cannot be deleted");
      const fallback = defaultList().id;
      data.tasks = data.tasks.filter((t) => t.list_id !== id);
      data.recurrences.forEach((r) => r.list_id === id && (r.list_id = fallback));
      data.lists = data.lists.filter((l) => l.id !== id);
      save();
    },

    async listLabels() {
      return clone([...data.labels].sort((a, b) => a.position - b.position));
    },
    async createLabel(input) {
      const label: Label = { ...input, id: newId(), name: checkLabelName(input.name) };
      data.labels.push(label);
      save();
      return clone(label);
    },
    async updateLabel(id, patch) {
      const label = findLabel(id);
      if (patch.name !== undefined) checkLabelName(patch.name, id);
      Object.assign(label, patch);
      save();
      return clone(label);
    },
    async deleteLabel(id) {
      const snapshot = snapshotOf(findLabel(id));
      dropLabel(id);
      save();
      return snapshot;
    },
    async mergeLabels(fromId, intoId) {
      if (fromId === intoId) throw new Error("Pick two different labels");
      findLabel(intoId);
      const snapshot = snapshotOf(findLabel(fromId));
      const addedTasks = data.tasks.filter((t) => t.label_ids.includes(fromId) && !t.label_ids.includes(intoId));
      const addedRecurrences = data.recurrences.filter((r) => r.label_ids.includes(fromId) && !r.label_ids.includes(intoId));
      addedTasks.forEach((t) => t.label_ids.push(intoId));
      addedRecurrences.forEach((r) => r.label_ids.push(intoId));
      dropLabel(fromId);
      save();
      return {
        ...snapshot,
        merged_into: { id: intoId, task_ids: addedTasks.map((t) => t.id), recurrence_ids: addedRecurrences.map((r) => r.id) },
      };
    },
    async restoreLabel({ label, task_ids, recurrence_ids, merged_into }) {
      if (data.labels.some((l) => l.id === label.id)) throw new Error("Label already exists");
      if (merged_into) {
        const unlink = (owner: { id: string; label_ids: string[] }, ids: string[]) => {
          if (ids.includes(owner.id)) owner.label_ids = owner.label_ids.filter((l) => l !== merged_into.id);
        };
        data.tasks.forEach((t) => unlink(t, merged_into.task_ids));
        data.recurrences.forEach((r) => unlink(r, merged_into.recurrence_ids));
      }
      data.labels.push({ ...clone(label), name: checkLabelName(label.name) });
      // Like `restore_label`: owners that are gone or already at the limit are skipped.
      const relink = (owner: { id: string; label_ids: string[] }, ids: string[]) => {
        if (ids.includes(owner.id) && owner.label_ids.length < LABELS_PER_TASK_MAX) {
          owner.label_ids = knownLabels([...owner.label_ids, label.id]);
        }
      };
      data.tasks.forEach((t) => relink(t, task_ids));
      data.recurrences.forEach((r) => relink(r, recurrence_ids));
      save();
    },
    async labelUsage() {
      return Object.fromEntries(
        data.labels.map((l) => [l.id, data.tasks.filter((t) => t.label_ids.includes(l.id)).length]),
      );
    },
    async setTaskLabels(taskId, labelIds) {
      const task = findTask(taskId);
      const next = [...new Set(labelIds)];
      assertLabelCount(next);
      if (next.some((id) => !data.labels.some((l) => l.id === id))) throw new Error("Label not found");
      task.label_ids = knownLabels(next);
      save();
      return [...task.label_ids];
    },

    async listTasks({ from, to, includeUnscheduled }) {
      const inWindow = (date: ISODate | null) => date !== null && date >= from && date <= to;
      return clone(
        data.tasks
          .filter(
            (t) =>
              (t.scheduled_date === null ? includeUnscheduled : inWindow(t.scheduled_date)) ||
              t.subtasks.some((s) => inWindow(s.scheduled_date)),
          )
          .map((t) => ({ ...t, subtasks: [...t.subtasks].sort((a, b) => a.position - b.position) })),
      );
    },
    async getTask(id) {
      return clone(findTask(id));
    },
    async createTask(input) {
      if (!input.title.trim()) throw new Error("Title cannot be empty");
      assertPlacement(input);
      const labelIds = [...new Set(input.label_ids ?? [])];
      assertLabelCount(labelIds);
      const task: Task = {
        id: newId(),
        list_id: input.list_id,
        title: input.title.trim(),
        notes: input.notes ?? null,
        notes_text: input.notes_text ?? "",
        scheduled_date: input.scheduled_date,
        position: input.position,
        done: false,
        done_at: null,
        rolled_over_count: 0,
        recurrence_id: input.recurrence_id ?? null,
        created_at: new Date().toISOString(),
        subtasks: [],
        label_ids: knownLabels(labelIds),
      };
      data.tasks.push(task);
      save();
      return clone(task);
    },
    async lastListPosition(listId) {
      const positions = data.tasks.filter((t) => t.list_id === listId).map((t) => t.position);
      return positions.length ? Math.max(...positions) : null;
    },
    async updateTask(id, patch) {
      const task = applyTaskPatch(findTask(id), patch);
      save();
      return clone(task);
    },
    async moveTask(id, target) {
      return store.updateTask(id, target);
    },
    async setTaskDone(id, done, day) {
      const task = findTask(id);
      return store.updateTask(id, completionPatch(task, done, day, dayPositions(data.tasks, day)));
    },
    async reorder(updates) {
      updates.forEach(({ kind, id, position }) => {
        if (kind === "task") findTask(id).position = position;
        else findSubtask(id).subtask.day_position = position;
      });
      save();
    },
    async deleteTask(id) {
      data.tasks = data.tasks.filter((t) => t.id !== id);
      save();
    },
    async nestTask(taskId, parentId) {
      if (taskId === parentId) throw new Error("A task can't become its own subtask");
      const child = findTask(taskId);
      const parent = findTask(parentId);
      if (child.recurrence_id) throw new Error(NEST_RECURRING_MESSAGE);
      const created = planNest(parent, child, newId);
      parent.subtasks.push(...created);
      data.tasks = data.tasks.filter((t) => t.id !== taskId);
      applyRule(parent, created.some((s) => !s.done));
      save();
      return { subtasks: clone(created) };
    },
    async restoreTask({ task, parent }) {
      if (data.tasks.some((t) => t.id === task.id)) throw new Error("Task already exists");
      const duplicate = data.tasks.some(
        (t) => task.recurrence_id && t.recurrence_id === task.recurrence_id && t.scheduled_date === task.scheduled_date,
      );
      if (duplicate) throw new Error("That occurrence already exists");
      const restored = clone(task);
      restored.list_id = listFor(restored.scheduled_date, restored.list_id);
      restored.label_ids = knownLabels(restored.label_ids ?? []).slice(0, LABELS_PER_TASK_MAX);
      if (restored.recurrence_id && !data.recurrences.some((r) => r.id === restored.recurrence_id)) {
        restored.recurrence_id = null;
      }
      restored.subtasks = restored.subtasks.map((s) => ({
        ...s,
        task_id: restored.id,
        scheduled_date: restored.recurrence_id ? null : s.scheduled_date,
      }));
      data.tasks.push(restored);
      const target = parent && data.tasks.find((t) => t.id === parent.id);
      if (parent && target) {
        target.subtasks = target.subtasks.filter((s) => !parent.remove_subtask_ids.includes(s.id));
        if (parent.state) {
          Object.assign(target, parent.state, {
            list_id: listFor(parent.state.scheduled_date, parent.state.list_id),
          });
        }
      }
      save();
      return clone(restored);
    },

    async createSubtask(input) {
      if (!input.title.trim()) throw new Error("Subtask title cannot be empty");
      const parent = findTask(input.task_id);
      const subtask: Subtask = {
        ...input,
        title: input.title.trim(),
        id: newId(),
        done: false,
        notes: null,
        notes_text: "",
        scheduled_date: null,
        day_position: 0,
        rolled_over_count: 0,
      };
      parent.subtasks.push(subtask);
      applyRule(parent, true);
      save();
      return clone(subtask);
    },
    async updateSubtask(id, patch) {
      const { task, subtask } = findSubtask(id);
      if (patch.title !== undefined && !patch.title.trim()) throw new Error("Subtask title cannot be empty");
      if (patch.scheduled_date !== undefined) assertSubtaskDate(task, patch.scheduled_date);
      const toggled = patch.done !== undefined && patch.done !== subtask.done;
      Object.assign(subtask, patch);
      if (toggled) applyRule(task, !subtask.done);
      save();
      return clone(subtask);
    },
    async deleteSubtask(id) {
      const { task } = findSubtask(id);
      task.subtasks = task.subtasks.filter((s) => s.id !== id);
      applyRule(task, false);
      save();
    },
    async promoteSubtask(subtaskId, target, position) {
      const { task: parent, subtask } = findSubtask(subtaskId);
      if (!target.scheduled_date && target.list_id && !data.lists.some((l) => l.id === target.list_id)) {
        throw new Error("List not found");
      }
      // Neither a date nor a list: the subtask's own day, as `promote_subtask` does.
      const date = target.scheduled_date ?? (target.list_id ? null : subtask.scheduled_date);
      const task: Task = {
        id: newId(),
        list_id: listFor(date, target.list_id),
        title: subtask.title,
        notes: clone(subtask.notes),
        notes_text: subtask.notes_text,
        scheduled_date: date,
        position,
        done: subtask.done,
        done_at: subtask.done ? new Date().toISOString() : null,
        rolled_over_count: subtask.rolled_over_count,
        recurrence_id: null,
        created_at: new Date().toISOString(),
        subtasks: [],
        label_ids: [],
      };
      assertPlacement(task);
      data.tasks.push(task);
      parent.subtasks = parent.subtasks.filter((s) => s.id !== subtaskId);
      applyRule(parent, false);
      save();
      return clone(task);
    },
    async moveSubtask(subtaskId, parentId, position) {
      const { task: from, subtask } = findSubtask(subtaskId);
      const to = findTask(parentId);
      subtask.position = position;
      if (to.recurrence_id) subtask.scheduled_date = null;
      if (to !== from) {
        from.subtasks = from.subtasks.filter((s) => s.id !== subtaskId);
        subtask.task_id = parentId;
        to.subtasks.push(subtask);
        applyRule(from, false);
        applyRule(to, !subtask.done);
      }
      save();
    },
    async restoreSubtask(subtask, removeTaskId) {
      const parent = findTask(subtask.task_id);
      if (parent.subtasks.some((s) => s.id === subtask.id)) throw new Error("Subtask already exists");
      parent.subtasks.push({ ...clone(subtask), scheduled_date: parent.recurrence_id ? null : subtask.scheduled_date });
      if (removeTaskId) data.tasks = data.tasks.filter((t) => t.id !== removeTaskId);
      save();
    },

    async listRecurrences() {
      return clone(data.recurrences);
    },
    async createRecurrence(input) {
      const rec: Recurrence = { ...input, id: newId(), exdates: [] };
      data.recurrences.push(rec);
      save();
      return clone(rec);
    },
    async updateRecurrence(id, patch) {
      const rec = Object.assign(findRecurrence(id), patch);
      save();
      return clone(rec);
    },
    async updateFutureInstances(recurrenceId, afterDate, patch) {
      const labels = patch.label_ids && { label_ids: knownLabels(patch.label_ids) };
      data.tasks
        .filter((t) => t.recurrence_id === recurrenceId && !t.done && (t.scheduled_date ?? "") > afterDate)
        .forEach((t) => Object.assign(t, patch, labels));
      save();
    },
    async deleteOpenInstances(recurrenceId, fromDate) {
      data.tasks = data.tasks.filter(
        (t) => !(t.recurrence_id === recurrenceId && !t.done && (t.scheduled_date ?? "") >= fromDate),
      );
      save();
    },
    async materialize(from, to) {
      let created = 0;
      for (const rec of data.recurrences) {
        for (const day of occurrencesBetween(rec, from, to)) {
          if (data.tasks.some((t) => t.recurrence_id === rec.id && t.scheduled_date === day)) continue;
          const positions = data.tasks.filter((t) => t.scheduled_date === day).map((t) => t.position);
          data.tasks.push({
            id: newId(),
            list_id: null,
            title: rec.title,
            notes: clone(rec.notes),
            notes_text: rec.notes_text,
            scheduled_date: day,
            position: (positions.length ? Math.min(...positions) : 1024) - 1,
            done: false,
            done_at: null,
            rolled_over_count: 0,
            recurrence_id: rec.id,
            created_at: new Date().toISOString(),
            subtasks: [],
            label_ids: knownLabels(rec.label_ids),
          });
          created += 1;
        }
      }
      if (created) save();
      return created;
    },

    async rollover({ manual, dryRun }) {
      const plan = planRollover(data.tasks, data.settings, today(), defaultList().id, manual);
      if (!dryRun) {
        plan.patches.forEach(({ id, patch }) => applyTaskPatch(findTask(id), patch));
        plan.subtaskPatches.forEach(({ id, patch }) => Object.assign(findSubtask(id).subtask, patch));
        Object.assign(data.settings, plan.settingsPatch);
        save();
      }
      return plan.result;
    },
    async restoreRollover({ tasks, subtasks, settings }) {
      for (const previous of tasks) {
        const task = data.tasks.find((t) => t.id === previous.id);
        if (!task) continue;
        task.scheduled_date = previous.scheduled_date;
        task.list_id = listFor(previous.scheduled_date, previous.list_id);
        task.position = previous.position;
        task.rolled_over_count = previous.rolled_over_count;
      }
      for (const previous of subtasks) {
        const owner = data.tasks.find((t) => t.subtasks.some((s) => s.id === previous.id));
        const subtask = owner?.subtasks.find((s) => s.id === previous.id);
        if (!owner || !subtask) continue;
        subtask.scheduled_date = owner.recurrence_id ? null : previous.scheduled_date;
        subtask.day_position = previous.day_position;
        subtask.rolled_over_count = previous.rolled_over_count;
      }
      Object.assign(data.settings, settings);
      save();
    },
    async search(query, filters) {
      const q = query.trim().toLowerCase();
      return data.tasks
        .map((t) => searchHit(t, query, filters, data.labels))
        .filter((hit): hit is SearchHit => hit !== null)
        .sort((a, b) => {
          const titleRank = Number(b.title.toLowerCase().includes(q)) - Number(a.title.toLowerCase().includes(q));
          if (q && titleRank) return titleRank;
          if (a.scheduled_date === b.scheduled_date) return 0;
          if (a.scheduled_date === null) return -1;
          if (b.scheduled_date === null) return 1;
          return b.scheduled_date.localeCompare(a.scheduled_date);
        })
        .slice(0, 50);
    },

    async refresh() {
      // Every change here is saved right away, so this only picks up another window's writes.
      const stored = read();
      if (stored) Object.assign(data, stored);
    },
    async signOut() {
      window.localStorage.removeItem(STORAGE_KEY);
    },
  };
  return store;
}
