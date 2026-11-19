import { containerOf, dayContainer, type ContainerId } from "./rules";
import type { Subtask, Task } from "./types";

// What a column shows: tasks, and on day columns also the scheduled subtasks of
// any task, interleaved by one shared order (Task.position / Subtask.day_position).

export type ColumnItem =
  | { kind: "task"; key: string; position: number; done: boolean; task: Task }
  | { kind: "subtask"; key: string; position: number; done: boolean; subtask: Subtask; parent: Task };

const SUBTASK_KEY = "sub:";

/** Column key of a scheduled subtask (task keys are their ids), also its dnd id in a day column. */
export const subtaskKey = (subtaskId: string) => `${SUBTASK_KEY}${subtaskId}`;

/** The subtask id behind a column key, or null for a task key. */
export const subtaskIdOf = (key: string): string | null =>
  key.startsWith(SUBTASK_KEY) ? key.slice(SUBTASK_KEY.length) : null;

const taskItem = (task: Task): ColumnItem => ({
  kind: "task",
  key: task.id,
  position: task.position,
  done: task.done,
  task,
});

const subtaskItem = (subtask: Subtask, parent: Task): ColumnItem => ({
  kind: "subtask",
  key: subtaskKey(subtask.id),
  position: subtask.day_position,
  done: subtask.done,
  subtask,
  parent,
});

function byPosition(a: ColumnItem, b: ColumnItem): number {
  return (
    a.position - b.position ||
    (a.kind === b.kind ? 0 : a.kind === "task" ? -1 : 1) ||
    (a.kind === "task" && b.kind === "task" ? a.task.created_at.localeCompare(b.task.created_at) : 0) ||
    a.key.localeCompare(b.key)
  );
}

/** Display order: by position; optionally open items first. Done items never jump otherwise. */
function sortItems(items: ColumnItem[], moveDoneToBottom: boolean): ColumnItem[] {
  const sorted = [...items].sort(byPosition);
  if (!moveDoneToBottom) return sorted;
  return [...sorted.filter((i) => !i.done), ...sorted.filter((i) => i.done)];
}

/** Every column's items in display order: tasks by placement, scheduled subtasks on their own day. */
export function groupItems(tasks: Task[], moveDoneToBottom: boolean): Map<ContainerId, ColumnItem[]> {
  const groups = new Map<ContainerId, ColumnItem[]>();
  const add = (key: ContainerId, item: ColumnItem) => {
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  };
  for (const task of tasks) {
    add(containerOf(task), taskItem(task));
    for (const subtask of task.subtasks) {
      if (subtask.scheduled_date) add(dayContainer(subtask.scheduled_date), subtaskItem(subtask, task));
    }
  }
  for (const [key, items] of groups) groups.set(key, sortItems(items, moveDoneToBottom));
  return groups;
}
