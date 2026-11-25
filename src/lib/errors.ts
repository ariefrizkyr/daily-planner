/** SQLSTATE of the `tasks_guard_open_subtasks` trigger ("Don't allow completing a parent until its subtasks are done"). */
export const SUBTASKS_OPEN_CODE = "SUBOP";
export const SUBTASKS_OPEN_MESSAGE = "Finish the subtasks first";

/** A store failure that keeps the database's error code (PostgREST `code`) next to its message. */
export class StoreError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = "StoreError";
  }
}

export function isSubtasksOpenError(err: unknown): boolean {
  return err instanceof StoreError && err.code === SUBTASKS_OPEN_CODE;
}

/** SQLSTATE of the `task_labels_guard` trigger and `set_task_labels` (more than 12 labels on a task). */
export const LABELS_MAX_CODE = "LBLMX";
export const LABELS_MAX_MESSAGE = "A task can have up to 12 labels";
/** Postgres unique_violation: for labels, a name already in use. */
export const UNIQUE_VIOLATION_CODE = "23505";

/** Messages written for people, shown as they are instead of "Couldn't …: <message>". */
export function friendlyStoreMessage(err: unknown): string | null {
  if (isSubtasksOpenError(err)) return SUBTASKS_OPEN_MESSAGE;
  if (err instanceof StoreError && err.code === LABELS_MAX_CODE) return LABELS_MAX_MESSAGE;
  return null;
}
