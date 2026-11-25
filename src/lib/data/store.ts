import type {
  ISODate,
  Label,
  LabelSnapshot,
  NestResult,
  PlannerList,
  Recurrence,
  RestoreSnapshot,
  RolloverResult,
  RolloverSnapshot,
  SearchFilters,
  SearchHit,
  Subtask,
  SubtaskPatch,
  Task,
  TaskPatch,
  UserSettings,
} from "../types";

export interface TaskQuery {
  /** Scheduled tasks with from <= scheduled_date <= to. */
  from: ISODate;
  to: ISODate;
  /** Also return every unscheduled task (all lists). */
  includeUnscheduled: boolean;
}

/** `list_id` is null exactly when `scheduled_date` is set. */
export interface NewTask {
  list_id: string | null;
  title: string;
  scheduled_date: ISODate | null;
  position: number;
  notes?: Task["notes"];
  notes_text?: string;
  recurrence_id?: string | null;
  /** Existing labels to attach. */
  label_ids?: string[];
}

export type NewList = Pick<PlannerList, "name" | "emoji" | "color" | "position">;
export type ListPatch = Partial<Pick<PlannerList, "name" | "emoji" | "color" | "position">>;
export type NewLabel = Omit<Label, "id">;
export type LabelPatch = Partial<NewLabel>;
export type NewRecurrence = Omit<Recurrence, "id" | "exdates">;
export type RecurrencePatch = Partial<Omit<Recurrence, "id">>;
/** Content copied between a series and its instances (instances have no list). */
export type TemplatePatch = Partial<Pick<Task, "title" | "notes" | "notes_text" | "label_ids">>;

/**
 * Everything the planner reads or writes goes through this interface.
 * Implemented by `supabaseStore` (production) and `localStore` (demo mode).
 */
export interface PlannerStore {
  getSettings(): Promise<UserSettings>;
  updateSettings(patch: Partial<UserSettings>): Promise<UserSettings>;

  listLists(): Promise<PlannerList[]>;
  createList(input: NewList): Promise<PlannerList>;
  updateList(id: string, patch: ListPatch): Promise<PlannerList>;
  /** Deletes the list's (unscheduled) tasks; its repeat rules move to the default list. */
  deleteList(id: string): Promise<void>;

  listLabels(): Promise<Label[]>;
  /** Rejects a name already in use (case-insensitive). */
  createLabel(input: NewLabel): Promise<Label>;
  updateLabel(id: string, patch: LabelPatch): Promise<Label>;
  /** Deletes the label: tasks and repeat rules lose it. Returns what `restoreLabel` needs. */
  deleteLabel(id: string): Promise<LabelSnapshot>;
  /** Moves every task and repeat rule of `fromId` to `intoId`, then deletes `fromId`. Returns what `restoreLabel` needs. */
  mergeLabels(fromId: string, intoId: string): Promise<LabelSnapshot>;
  /** Puts a deleted or merged label back under its id with its links (undo). */
  restoreLabel(snapshot: LabelSnapshot): Promise<void>;
  /** How many tasks carry each label (all tasks, not just the loaded ones). */
  labelUsage(): Promise<Record<string, number>>;
  /** Replaces a task's labels (at most 12); resolves to them in display order. */
  setTaskLabels(taskId: string, labelIds: string[]): Promise<string[]>;

  /** Also returns the parents of subtasks scheduled inside the window, wherever those parents are. */
  listTasks(query: TaskQuery): Promise<Task[]>;
  getTask(id: string): Promise<Task>;
  createTask(input: NewTask): Promise<Task>;
  /** Highest position among the list's (unscheduled) tasks, or null for an empty list. */
  lastListPosition(listId: string): Promise<number | null>;
  updateTask(id: string, patch: TaskPatch): Promise<Task>;
  /** Changes day/list/position. Moving a recurring instance off its date detaches it. */
  moveTask(id: string, target: Pick<Task, "scheduled_date" | "list_id" | "position">): Promise<Task>;
  /**
   * Completing an unscheduled task also schedules it for `today` (and takes it out of its list).
   * Rejects completing a task with open subtasks while `require_subtasks_done` is on.
   */
  setTaskDone(id: string, done: boolean, today: ISODate): Promise<Task>;
  /** Batch position update, used to rebalance a column (a subtask's `day_position` for subtask items). */
  reorder(updates: { kind: "task" | "subtask"; id: string; position: number }[]): Promise<void>;
  deleteTask(id: string): Promise<void>;
  /**
   * Atomically turns a task into a subtask of `parentId` (title, done, notes,
   * rollover count and its date unless the parent repeats), flattens the task's
   * own subtasks after it, and deletes the task (its labels go with it: subtasks
   * carry none; `restoreTask` brings them back). Rejects repeating tasks and
   * nesting into itself. The auto-complete rule then runs once for the parent.
   */
  nestTask(taskId: string, parentId: string): Promise<NestResult>;
  /** Re-inserts a deleted or nested task under its original id with its subtasks and labels (undo). */
  restoreTask(snapshot: RestoreSnapshot): Promise<Task>;

  // Subtask changes run the auto-complete rule for the parent (when the
  // setting is on); the restore helpers don't.
  createSubtask(input: Pick<Subtask, "task_id" | "title" | "position">): Promise<Subtask>;
  /** A date is rejected under a repeating instance. */
  updateSubtask(id: string, patch: SubtaskPatch): Promise<Subtask>;
  deleteSubtask(id: string): Promise<void>;
  /**
   * Turns a subtask into a standalone task (title, done state, notes, rollover
   * count) on a day or in a list, and deletes the subtask. `target` follows the
   * placement rule: a date means no list.
   */
  promoteSubtask(
    subtaskId: string,
    target: Pick<Task, "scheduled_date" | "list_id">,
    position: number,
  ): Promise<Task>;
  /** Moves a subtask to another task (or reorders it within its own); its date is dropped under a repeating instance. */
  moveSubtask(subtaskId: string, parentId: string, position: number): Promise<void>;
  /** Re-inserts a subtask under its original id, optionally deleting the task it was promoted to (undo). */
  restoreSubtask(subtask: Subtask, removeTaskId: string | null): Promise<void>;

  listRecurrences(): Promise<Recurrence[]>;
  createRecurrence(input: NewRecurrence): Promise<Recurrence>;
  updateRecurrence(id: string, patch: RecurrencePatch): Promise<Recurrence>;
  /** Copies template fields (labels included) onto open instances scheduled after `afterDate`. */
  updateFutureInstances(recurrenceId: string, afterDate: ISODate, patch: TemplatePatch): Promise<void>;
  /** Deletes open instances scheduled on or after `fromDate`. */
  deleteOpenInstances(recurrenceId: string, fromDate: ISODate): Promise<void>;
  /** Creates missing recurring instances inside the window; returns how many. */
  materialize(from: ISODate, to: ISODate): Promise<number>;

  /**
   * `manual`: "Close day" (closes today, records `last_closed_date`); otherwise
   * the automatic rollover, a no-op unless `auto_rollover` is on.
   * `dryRun` computes the result without changing anything.
   */
  rollover(options: { manual: boolean; dryRun: boolean }): Promise<RolloverResult>;
  /** Puts the moved tasks, subtasks and the rollover bookkeeping back (undo of a rollover). */
  restoreRollover(snapshot: RolloverSnapshot): Promise<void>;
  search(query: string, filters: SearchFilters): Promise<SearchHit[]>;

  /** Before reloading what another window may have changed: picks up its writes (nothing to do when every read hits the server). */
  refresh(): Promise<void>;
  signOut(): Promise<void>;
}
