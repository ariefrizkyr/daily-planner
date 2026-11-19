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
