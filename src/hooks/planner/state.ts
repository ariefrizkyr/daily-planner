import { byLabelOrder } from "@/lib/labels";
import type { ISODate, Label, PlannerList, Recurrence, Task, UserSettings } from "@/lib/types";
import { isTempId } from "./core";

export interface DateRange {
  from: ISODate;
  to: ISODate;
}

export interface Toast {
  id: number;
  message: string;
  /** Undo stack entry this toast's "Undo" button reverts. */
  undoId?: number;
  /** A button next to the message; pressing it dismisses the toast and runs `run`. */
  action?: { label: string; run: () => void };
}

/** At most two toasts; a new undoable toast replaces the previous one (its change stays on the Ctrl+Z stack). */
const MAX_TOASTS = 2;

export interface PlannerState {
  status: "loading" | "ready" | "error";
  loadError: string | null;
  lists: PlannerList[];
  /** The user's labels in display order. */
  labels: Label[];
  tasks: Record<string, Task>;
  recurrences: Record<string, Recurrence>;
  settings: UserSettings | null;
  range: DateRange | null;
  /** Current planner day in the user's timezone; null until computed on mount. */
  today: ISODate | null;
  activeListId: string | null;
  openTaskId: string | null;
  /** The subtask the details open on (expanded and focused), e.g. from a subtask card or a search hit. */
  openSubtaskId: string | null;
  toasts: Toast[];
}

export const initialState: PlannerState = {
  status: "loading",
  loadError: null,
  lists: [],
  labels: [],
  tasks: {},
  recurrences: {},
  settings: null,
  range: null,
  today: null,
  activeListId: null,
  openTaskId: null,
  openSubtaskId: null,
  toasts: [],
};

export type Action =
  | {
      type: "loaded";
      lists: PlannerList[];
      labels: Label[];
      tasks: Task[];
      recurrences: Recurrence[];
      settings: UserSettings;
      range: DateRange;
    }
  | { type: "loadFailed"; error: string }
  | { type: "tasksUpserted"; tasks: Task[] }
  | { type: "tasksReplaced"; tasks: Task[] }
  /** A reload of the loaded window that started when the tasks were `before` (see `refreshed`). */
  | { type: "tasksRefreshed"; tasks: Task[]; before: Record<string, Task> }
  /** A reload of the lists that started when they were `before` (see `refreshed`). */
  | { type: "listsRefreshed"; lists: PlannerList[]; before: PlannerList[] }
  /** A reload of the labels that started when they were `before` (see `refreshed`). */
  | { type: "labelsRefreshed"; labels: Label[]; before: Label[] }
  | { type: "taskPatched"; id: string; patch: Partial<Task> }
  /** Server copy of a task; keeps local subtasks and labels (they sync separately). */
  | { type: "taskSynced"; task: Task }
  | { type: "taskReplaced"; tempId: string; task: Task }
  | { type: "tasksRemoved"; ids: string[] }
  | { type: "listUpserted"; list: PlannerList }
  | { type: "listRemoved"; id: string }
  | { type: "labelUpserted"; label: Label }
  /** The label is gone: the loaded tasks lose it too. */
  | { type: "labelRemoved"; id: string }
  | { type: "recurrenceUpserted"; recurrence: Recurrence }
  | { type: "settingsSet"; settings: UserSettings }
  | { type: "rangeSet"; range: DateRange }
  | { type: "todaySet"; today: ISODate }
  | { type: "activeListSet"; id: string }
  | { type: "taskOpened"; id: string | null; subtaskId: string | null }
  | { type: "toastAdded"; toast: Toast }
  | { type: "toastDismissed"; id: number };

const byId = <T extends { id: string }>(items: T[]) => Object.fromEntries(items.map((i) => [i.id, i]));

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const hasTempSubtask = (task: Task) => task.subtasks.some((s) => isTempId(s.id));

/**
 * Merges a reload into what is shown: the server's copy, except items that
 * changed, appeared or were deleted here while it loaded (kept as they are
 * now), items still being saved (`pending`) and items equal to the server's
 * (same object, so nothing re-renders). Null when nothing changed.
 */
function refreshed<T extends { id: string }>(
  current: Record<string, T>,
  before: Record<string, T>,
  fresh: T[],
  pending: (item: T) => boolean,
): Record<string, T> | null {
  const next: Record<string, T> = {};
  for (const item of fresh) {
    const local = current[item.id];
    if (!local) {
      if (!before[item.id]) next[item.id] = item;
      continue;
    }
    next[item.id] = local !== before[item.id] || pending(local) || same(local, item) ? local : item;
  }
  for (const [id, local] of Object.entries(current)) {
    if (!next[id] && (local !== before[id] || pending(local))) next[id] = local;
  }
  const ids = Object.keys(next);
  const unchanged = ids.length === Object.keys(current).length && ids.every((id) => next[id] === current[id]);
  return unchanged ? null : next;
}

export function reducer(state: PlannerState, action: Action): PlannerState {
  switch (action.type) {
    case "loaded": {
      const fallback = action.lists.find((l) => l.is_default) ?? action.lists[0];
      return {
        ...state,
        status: "ready",
        lists: action.lists,
        labels: [...action.labels].sort(byLabelOrder),
        tasks: byId(action.tasks),
        recurrences: byId(action.recurrences),
        settings: action.settings,
        range: action.range,
        activeListId: fallback?.id ?? null,
      };
    }
    case "loadFailed":
      return { ...state, status: "error", loadError: action.error };
    case "tasksUpserted":
      return { ...state, tasks: { ...state.tasks, ...byId(action.tasks) } };
    case "tasksReplaced":
      return { ...state, tasks: byId(action.tasks) };
    case "tasksRefreshed": {
      const pending = (t: Task) => isTempId(t.id) || hasTempSubtask(t);
      const tasks = refreshed(state.tasks, action.before, action.tasks, pending);
      if (!tasks) return state;
      const closed = state.openTaskId && !tasks[state.openTaskId];
      return { ...state, tasks, openTaskId: closed ? null : state.openTaskId };
    }
    case "listsRefreshed": {
      const merged = refreshed(byId(state.lists), byId(action.before), action.lists, () => false);
      if (!merged) return state;
      const lists = Object.values(merged).sort((a, b) => a.position - b.position);
      const kept = lists.some((l) => l.id === state.activeListId);
      const fallback = lists.find((l) => l.is_default) ?? lists[0];
      return { ...state, lists, activeListId: kept ? state.activeListId : (fallback?.id ?? null) };
    }
    case "labelsRefreshed": {
      const merged = refreshed(byId(state.labels), byId(action.before), action.labels, () => false);
      return merged ? { ...state, labels: Object.values(merged).sort(byLabelOrder) } : state;
    }
    case "taskPatched": {
      const current = state.tasks[action.id];
      if (!current) return state;
      return { ...state, tasks: { ...state.tasks, [action.id]: { ...current, ...action.patch } } };
    }
    case "taskSynced": {
      const current = state.tasks[action.task.id];
      if (!current) return state;
      return {
        ...state,
        tasks: {
          ...state.tasks,
          [action.task.id]: { ...action.task, subtasks: current.subtasks, label_ids: current.label_ids },
        },
      };
    }
    case "taskReplaced": {
      const tasks = { ...state.tasks };
      delete tasks[action.tempId];
      tasks[action.task.id] = action.task;
      return {
        ...state,
        tasks,
        openTaskId: state.openTaskId === action.tempId ? action.task.id : state.openTaskId,
      };
    }
    case "tasksRemoved": {
      const tasks = { ...state.tasks };
      action.ids.forEach((id) => delete tasks[id]);
      const closed = state.openTaskId && action.ids.includes(state.openTaskId);
      return { ...state, tasks, openTaskId: closed ? null : state.openTaskId };
    }
    case "listUpserted": {
      const exists = state.lists.some((l) => l.id === action.list.id);
      const lists = exists
        ? state.lists.map((l) => (l.id === action.list.id ? action.list : l))
        : [...state.lists, action.list];
      return { ...state, lists: lists.sort((a, b) => a.position - b.position) };
    }
    case "listRemoved": {
      // The list's tasks go with it; scheduled tasks have no list.
      const fallback = state.lists.find((l) => l.is_default);
      const removed = Object.values(state.tasks).filter((t) => t.list_id === action.id);
      const tasks = { ...state.tasks };
      removed.forEach((t) => delete tasks[t.id]);
      const closed = removed.some((t) => t.id === state.openTaskId);
      return {
        ...state,
        lists: state.lists.filter((l) => l.id !== action.id),
        tasks,
        activeListId: state.activeListId === action.id ? (fallback?.id ?? null) : state.activeListId,
        openTaskId: closed ? null : state.openTaskId,
      };
    }
    case "labelUpserted": {
      const labels = [...state.labels.filter((l) => l.id !== action.label.id), action.label];
      return { ...state, labels: labels.sort(byLabelOrder) };
    }
    case "labelRemoved": {
      const tasks = Object.fromEntries(
        Object.entries(state.tasks).map(([id, t]) =>
          t.label_ids.includes(action.id) ? [id, { ...t, label_ids: t.label_ids.filter((l) => l !== action.id) }] : [id, t],
        ),
      );
      return { ...state, labels: state.labels.filter((l) => l.id !== action.id), tasks };
    }
    case "recurrenceUpserted":
      return { ...state, recurrences: { ...state.recurrences, [action.recurrence.id]: action.recurrence } };
    case "settingsSet":
      return { ...state, settings: action.settings };
    case "rangeSet":
      return { ...state, range: action.range };
    case "todaySet":
      return state.today === action.today ? state : { ...state, today: action.today };
    case "activeListSet":
      return { ...state, activeListId: action.id };
    case "taskOpened":
      return { ...state, openTaskId: action.id, openSubtaskId: action.id ? action.subtaskId : null };
    case "toastAdded": {
      const kept = action.toast.undoId === undefined ? state.toasts : state.toasts.filter((t) => t.undoId === undefined);
      return { ...state, toasts: [...kept.slice(-(MAX_TOASTS - 1)), action.toast] };
    }
    case "toastDismissed":
      return { ...state, toasts: state.toasts.filter((t) => t.id !== action.id) };
  }
}
