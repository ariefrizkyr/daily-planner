import { addDays } from "./dates";
import { positionAfterLast } from "./position";
import type { ISODate, RolloverResult, Task, TaskPatch, UserSettings } from "./types";

// Planner rules shared by the optimistic UI state and the local (demo) store.
// The Supabase store gets the same behaviour from SQL triggers/RPCs.

export type ContainerId = `day:${string}` | `list:${string}`;

export const dayContainer = (date: ISODate): ContainerId => `day:${date}`;
export const listContainer = (listId: string): ContainerId => `list:${listId}`;

export type ContainerTarget = { kind: "day"; date: ISODate } | { kind: "list"; listId: string };

export function parseContainer(id: string): ContainerTarget | null {
  if (id.startsWith("day:")) return { kind: "day", date: id.slice(4) };
  if (id.startsWith("list:")) return { kind: "list", listId: id.slice(5) };
  return null;
}

export function containerOf(task: Pick<Task, "scheduled_date" | "list_id">): ContainerId {
  return task.scheduled_date ? dayContainer(task.scheduled_date) : listContainer(task.list_id ?? "");
}

/** A task is either scheduled (no list) or filed in a list. Mirrors the SQL check `tasks_list_xor_scheduled`. */
export function hasValidPlacement(task: Pick<Task, "scheduled_date" | "list_id">): boolean {
  return (task.scheduled_date === null) === (task.list_id !== null);
}

function byPosition(a: Task, b: Task): number {
  return a.position - b.position || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);
}

/** Display order: by position; optionally open tasks first. Done tasks never jump otherwise. */
export function sortTasks(tasks: Task[], moveDoneToBottom: boolean): Task[] {
  const sorted = [...tasks].sort(byPosition);
  if (!moveDoneToBottom) return sorted;
  return [...sorted.filter((t) => !t.done), ...sorted.filter((t) => t.done)];
}

/**
 * Checking an unscheduled task completes it and moves it to today (appended at
 * the end), leaving its list. Scheduled tasks just flip their done state.
 */
export function completionPatch(
  task: Task,
  done: boolean,
  today: ISODate,
  todayPositions: number[],
  nowIso = new Date().toISOString(),
): TaskPatch {
  const patch: TaskPatch = { done, done_at: done ? nowIso : null };
  if (done && task.scheduled_date === null) {
    patch.scheduled_date = today;
    patch.list_id = null;
    patch.position = positionAfterLast(todayPositions);
  }
  return patch;
}

/**
 * Day targets schedule the task and take it out of its list; dropping on the
 * list panel unschedules it into the list that panel shows.
 */
export function placementPatch(
  target: ContainerTarget,
  position: number,
): Pick<Task, "scheduled_date" | "list_id" | "position"> {
  return target.kind === "day"
    ? { scheduled_date: target.date, list_id: null, position }
    : { scheduled_date: null, list_id: target.listId, position };
}

export function inContainer(task: Pick<Task, "scheduled_date" | "list_id">, target: ContainerTarget): boolean {
  return target.kind === "day"
    ? task.scheduled_date === target.date
    : task.scheduled_date === null && task.list_id === target.listId;
}

/** Moving a recurring instance off its own date detaches it from the series. */
export function detachesOccurrence(task: Task, patch: TaskPatch): boolean {
  return (
    task.recurrence_id !== null &&
    task.scheduled_date !== null &&
    patch.scheduled_date !== undefined &&
    patch.scheduled_date !== task.scheduled_date &&
    patch.recurrence_id === undefined
  );
}

/** Open recurring instance whose day has already ended. */
export function isMissedOccurrence(task: Task, today: ISODate): boolean {
  return task.recurrence_id !== null && !task.done && task.scheduled_date !== null && task.scheduled_date < today;
}

export interface RolloverPlan {
  result: RolloverResult;
  patches: { id: string; patch: TaskPatch }[];
  today: ISODate;
}

/** Same semantics as the SQL function `rollover_open_tasks`. */
export function planRollover(
  tasks: Task[],
  settings: UserSettings,
  today: ISODate,
  defaultListId: string,
): RolloverPlan {
  const manual = settings.rollover_mode === "manual";
  const cutoff = manual ? today : addDays(today, -1);
  const toBrainDump = settings.rollover_destination === "brain_dump";
  const target = toBrainDump ? null : manual ? addDays(today, 1) : today;
  const alreadyRan = !manual && settings.last_rollover_date === today;

  const candidates = alreadyRan
    ? []
    : tasks.filter(
        (t) => !t.done && t.recurrence_id === null && t.scheduled_date !== null && t.scheduled_date <= cutoff,
      );

  const fromDates = [...new Set(candidates.map((t) => t.scheduled_date as ISODate))].sort();
  return {
    today,
    result: {
      moved: candidates.length,
      destination: settings.rollover_destination,
      to_date: target,
      from_dates: fromDates,
    },
    patches: candidates.map((t) => ({
      id: t.id,
      patch: {
        scheduled_date: target,
        list_id: toBrainDump ? defaultListId : null,
        rolled_over_count: t.rolled_over_count + 1,
      },
    })),
  };
}
