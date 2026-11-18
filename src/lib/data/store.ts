import type {
  ISODate,
  PlannerList,
  Recurrence,
  RolloverResult,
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
}

export type NewList = Pick<PlannerList, "name" | "emoji" | "color" | "position">;
export type ListPatch = Partial<Pick<PlannerList, "name" | "emoji" | "color" | "position">>;
export type NewRecurrence = Omit<Recurrence, "id" | "exdates">;
export type RecurrencePatch = Partial<Omit<Recurrence, "id">>;
/** Content copied between a series and its instances (instances have no list). */
export type TemplatePatch = Partial<Pick<Task, "title" | "notes" | "notes_text">>;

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

  listTasks(query: TaskQuery): Promise<Task[]>;
  createTask(input: NewTask): Promise<Task>;
  updateTask(id: string, patch: TaskPatch): Promise<Task>;
  /** Changes day/list/position. Moving a recurring instance off its date detaches it. */
  moveTask(id: string, target: Pick<Task, "scheduled_date" | "list_id" | "position">): Promise<Task>;
  /** Completing an unscheduled task also schedules it for `today` (and takes it out of its list). */
  setTaskDone(id: string, done: boolean, today: ISODate): Promise<Task>;
  /** Batch position update, used to rebalance a container. */
  reorder(updates: { id: string; position: number }[]): Promise<void>;
  deleteTask(id: string): Promise<void>;

  createSubtask(input: Pick<Subtask, "task_id" | "title" | "position">): Promise<Subtask>;
  updateSubtask(id: string, patch: SubtaskPatch): Promise<Subtask>;
  deleteSubtask(id: string): Promise<void>;

  listRecurrences(): Promise<Recurrence[]>;
  createRecurrence(input: NewRecurrence): Promise<Recurrence>;
  updateRecurrence(id: string, patch: RecurrencePatch): Promise<Recurrence>;
  /** Copies template fields onto open instances scheduled after `afterDate`. */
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
  search(query: string, filters: SearchFilters): Promise<SearchHit[]>;

  signOut(): Promise<void>;
}
