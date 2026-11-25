import type { JSONContent } from "@tiptap/react";

/** Calendar date in the user's timezone, `YYYY-MM-DD`. Never a timestamp. */
export type ISODate = string;

export type NotesDoc = JSONContent;

export const LIST_COLORS = ["sage", "sky", "lavender", "rose", "sand", "clay"] as const;
export type ListColor = (typeof LIST_COLORS)[number];

export interface PlannerList {
  id: string;
  name: string;
  emoji: string | null;
  color: ListColor | null;
  is_default: boolean;
  position: number;
}

/** Label palette keys; mirrors the `labels_color_check` constraint (0010_labels.sql). */
export const LABEL_COLORS = ["sage", "teal", "sky", "lavender", "plum", "rose", "clay", "sand", "butter", "slate"] as const;
export type LabelColor = (typeof LABEL_COLORS)[number];

/** Mirrors `labels_name_check` and the per-task limit of `task_labels_guard`. */
export const LABEL_NAME_MAX = 40;
export const LABELS_PER_TASK_MAX = 12;

export interface Label {
  id: string;
  /** Trimmed, unique per user (case-insensitive). */
  name: string;
  color: LabelColor;
  position: number;
}

/**
 * What `restoreLabel` puts back after a delete or a merge: the label under its
 * original id with its links. `merged_into` lists the links a merge added to
 * the target label, which the undo removes again.
 */
export interface LabelSnapshot {
  label: Label;
  task_ids: string[];
  recurrence_ids: string[];
  merged_into?: { id: string; task_ids: string[]; recurrence_ids: string[] };
}

export interface Subtask {
  id: string;
  task_id: string;
  title: string;
  done: boolean;
  /** Order inside its parent. */
  position: number;
  notes: NotesDoc | null;
  notes_text: string;
  /** Its own day, independent of the parent's placement; never set under a repeating instance. */
  scheduled_date: ISODate | null;
  /** Order inside its day column, in the same float space as `Task.position`. */
  day_position: number;
  rolled_over_count: number;
}

export interface Task {
  id: string;
  /** Only unscheduled tasks belong to a list: null exactly when `scheduled_date` is set. */
  list_id: string | null;
  title: string;
  notes: NotesDoc | null;
  notes_text: string;
  scheduled_date: ISODate | null;
  position: number;
  done: boolean;
  done_at: string | null;
  rolled_over_count: number;
  recurrence_id: string | null;
  created_at: string;
  subtasks: Subtask[];
  /** Its labels in display order (subtasks never carry labels). */
  label_ids: string[];
}

export type TaskPatch = Partial<
  Pick<
    Task,
    | "title"
    | "notes"
    | "notes_text"
    | "list_id"
    | "scheduled_date"
    | "position"
    | "done"
    | "done_at"
    | "recurrence_id"
    | "rolled_over_count"
  >
>;

export type SubtaskPatch = Partial<
  Pick<
    Subtask,
    "title" | "done" | "position" | "notes" | "notes_text" | "scheduled_date" | "day_position" | "rolled_over_count"
  >
>;

export interface Recurrence {
  id: string;
  /** Template default only; instances are scheduled and have no list. */
  list_id: string;
  /** Rule body without DTSTART/UNTIL, e.g. `FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,WE`. */
  rrule: string;
  dtstart: ISODate;
  until: ISODate | null;
  exdates: ISODate[];
  title: string;
  notes: NotesDoc | null;
  notes_text: string;
  /** Template labels, copied onto every new instance. */
  label_ids: string[];
}

export type RolloverDestination = "next_day" | "next_working_day" | "brain_dump";

/** ISO weekdays, Monday = 1 … Sunday = 7. */
export const DEFAULT_WORK_DAYS = [1, 2, 3, 4, 5];

export interface UserSettings {
  /** Close ended days automatically on load/focus. "Close day" works either way. */
  auto_rollover: boolean;
  rollover_destination: RolloverDestination;
  /** Local `HH:MM` at which a planner day ends. */
  rollover_time: string;
  /** IANA zone; null until the browser reports one. */
  timezone: string | null;
  move_done_to_bottom: boolean;
  /** ISO weekdays (Monday = 1), sorted, at least one. */
  work_days: number[];
  /** ISO weekday the calendar weeks start on (Monday = 1 … Sunday = 7). */
  week_start: number;
  /** Show only the work days on the day board; the other days' tasks stay (a note on the previous column). */
  work_days_only: boolean;
  /** Completing the last open subtask completes the parent; an open subtask reopens a done parent. */
  auto_complete_parent: boolean;
  /** A task with open subtasks can't be completed. */
  require_subtasks_done: boolean;
  /** Planner day of the last automatic rollover. */
  last_rollover_date: ISODate | null;
  /** Last day closed with "Close day"; automatic rollover leaves it and earlier days alone. */
  last_closed_date: ISODate | null;
}

/** Rollover bookkeeping columns of `UserSettings`. */
export type RolloverBookkeeping = Pick<UserSettings, "last_closed_date" | "last_rollover_date">;

/** Where a task sat before a rollover moved it (what undo puts back). */
export interface PreviousPlacement {
  id: string;
  scheduled_date: ISODate | null;
  list_id: string | null;
  position: number;
  rolled_over_count: number;
}

/** Where a scheduled subtask sat before a rollover moved it. */
export interface PreviousSubtaskPlacement {
  id: string;
  scheduled_date: ISODate | null;
  day_position: number;
  rolled_over_count: number;
}

export interface RolloverResult {
  /** Tasks and subtasks moved. */
  moved: number;
  destination: RolloverDestination;
  /** New date of the moved tasks, or null when they went to Brain Dump. */
  to_date: ISODate | null;
  from_dates: ISODate[];
  /** The moved tasks as they were before the rollover. */
  moved_tasks: PreviousPlacement[];
  /** The moved scheduled subtasks as they were before the rollover. */
  moved_subtasks: PreviousSubtaskPlacement[];
  /** The bookkeeping column the rollover changed, with its previous value (empty if nothing ran). */
  previous_settings: Partial<RolloverBookkeeping>;
}

/** Everything `restoreRollover` needs to undo a rollover. */
export interface RolloverSnapshot {
  tasks: PreviousPlacement[];
  subtasks: PreviousSubtaskPlacement[];
  settings: Partial<RolloverBookkeeping>;
}

/** A task's completion and placement: what the auto-complete rule can change on a parent. */
export type ParentState = Pick<Task, "done" | "done_at" | "scheduled_date" | "list_id" | "position">;

/**
 * A task to re-insert under its original id (undo of delete / nest), with its
 * subtasks. `parent` additionally reverts a nest: the subtasks it created are
 * removed and, when present, the parent's completion and placement are put back.
 */
export interface RestoreSnapshot {
  task: Task;
  parent?: {
    id: string;
    remove_subtask_ids: string[];
    state?: ParentState;
  };
}

/** The subtasks a nest created under the target: the nested task first, then its flattened subtasks. */
export interface NestResult {
  subtasks: Subtask[];
}

export type StatusFilter = "all" | "open" | "done";
export type LabelMode = "any" | "all";

export interface SearchFilters {
  status: StatusFilter;
  listIds: string[];
  hasSubtasks: boolean;
  recurringOnly: boolean;
  unscheduled: boolean;
  from: ISODate | null;
  to: ISODate | null;
  /** Tasks with any (or all, see `labelMode`) of these labels. */
  labelIds: string[];
  labelMode: LabelMode;
  /** Tasks without labels (on top of `labelIds`, either passes). */
  noLabel: boolean;
}

export interface SearchHit {
  id: string;
  title: string;
  notes_text: string;
  list_id: string | null;
  scheduled_date: ISODate | null;
  done: boolean;
  recurrence_id: string | null;
  /** The first subtask whose title or notes match (without a query: one scheduled inside the date filter). */
  subtask: Pick<Subtask, "id" | "title" | "notes_text" | "scheduled_date"> | null;
  label_ids: string[];
}

export interface PlannerUser {
  id: string;
  email: string | null;
  name: string;
  avatarUrl: string | null;
}
