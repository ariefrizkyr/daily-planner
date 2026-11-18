import { addDays, nextWorkingDay } from "./dates";
import { positionAfterLast, POSITION_STEP } from "./position";
import type { ISODate, RolloverResult, Subtask, Task, TaskPatch, UserSettings } from "./types";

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

/** Repeating instances can't become subtasks (their series would lose an occurrence). */
export const NEST_RECURRING_MESSAGE = "Repeating tasks can't become subtasks";

/**
 * Subtasks created by nesting `child` under `parent`: the child itself (title
 * and done state), then the child's own subtasks flattened in order, all
 * appended after the parent's existing ones. Mirrors the SQL `nest_task`.
 */
export function planNest(parent: Task, child: Task, newId: () => string): Subtask[] {
  let position = positionAfterLast(parent.subtasks.map((s) => s.position));
  const own = [...child.subtasks].sort((a, b) => a.position - b.position);
  return [{ title: child.title, done: child.done }, ...own].map(({ title, done }) => {
    const subtask: Subtask = { id: newId(), task_id: parent.id, title, done, position };
    position += POSITION_STEP;
    return subtask;
  });
}

/** Sorted, unique ISO weekdays; mirrors the `work_days` trigger and check constraint. */
export function normalizeWorkDays(days: number[]): number[] {
  const unique = [...new Set(days)].sort((a, b) => a - b);
  if (!unique.length || unique.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) {
    throw new Error("Pick at least one work day");
  }
  return unique;
}

/** An ISO weekday 1..7; mirrors the `week_start` check constraint. */
export function normalizeWeekStart(day: number): number {
  if (!Number.isInteger(day) || day < 1 || day > 7) throw new Error("Pick a day from Monday to Sunday");
  return day;
}

/** Where open tasks of `closingDay` go; null means Brain Dump. */
export function rolloverTarget(
  settings: Pick<UserSettings, "rollover_destination" | "work_days">,
  closingDay: ISODate,
): ISODate | null {
  switch (settings.rollover_destination) {
    case "brain_dump":
      return null;
    case "next_working_day":
      return nextWorkingDay(closingDay, settings.work_days);
    case "next_day":
      return addDays(closingDay, 1);
  }
}

export interface RolloverPlan {
  result: RolloverResult;
  patches: { id: string; patch: TaskPatch }[];
  settingsPatch: Partial<UserSettings>;
}

/**
 * Same semantics as the SQL function `rollover_open_tasks`. Manual ("Close
 * day") closes today; automatic closes the ended days not closed by hand, at
 * most once per planner day and only when `auto_rollover` is on.
 */
export function planRollover(
  tasks: Task[],
  settings: UserSettings,
  today: ISODate,
  defaultListId: string,
  manual: boolean,
): RolloverPlan {
  const closing = manual ? today : addDays(today, -1);
  const closedUntil = manual ? null : settings.last_closed_date;
  const target = rolloverTarget(settings, closing);
  const runs =
    manual ||
    (settings.auto_rollover && (settings.last_rollover_date === null || settings.last_rollover_date < today));

  const candidates = runs
    ? tasks.filter(
        (t) =>
          !t.done &&
          t.recurrence_id === null &&
          t.scheduled_date !== null &&
          t.scheduled_date <= closing &&
          (closedUntil === null || t.scheduled_date > closedUntil),
      )
    : [];

  const fromDates = [...new Set(candidates.map((t) => t.scheduled_date as ISODate))].sort();
  return {
    result: {
      moved: candidates.length,
      destination: settings.rollover_destination,
      to_date: target,
      from_dates: fromDates,
      moved_tasks: candidates.map((t) => ({
        id: t.id,
        scheduled_date: t.scheduled_date,
        list_id: t.list_id,
        position: t.position,
        rolled_over_count: t.rolled_over_count,
      })),
      previous_settings: !runs
        ? {}
        : manual
          ? { last_closed_date: settings.last_closed_date }
          : { last_rollover_date: settings.last_rollover_date },
    },
    patches: candidates.map((t) => ({
      id: t.id,
      patch: {
        scheduled_date: target,
        list_id: target === null ? defaultListId : null,
        rolled_over_count: t.rolled_over_count + 1,
      },
    })),
    settingsPatch: !runs ? {} : manual ? { last_closed_date: today } : { last_rollover_date: today },
  };
}
