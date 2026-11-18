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

export interface Subtask {
  id: string;
  task_id: string;
  title: string;
  done: boolean;
  position: number;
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

export type SubtaskPatch = Partial<Pick<Subtask, "title" | "done" | "position">>;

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
  /** Planner day of the last automatic rollover. */
  last_rollover_date: ISODate | null;
  /** Last day closed with "Close day"; automatic rollover leaves it and earlier days alone. */
  last_closed_date: ISODate | null;
}

export interface RolloverResult {
  moved: number;
  destination: RolloverDestination;
  /** New date of the moved tasks, or null when they went to Brain Dump. */
  to_date: ISODate | null;
  from_dates: ISODate[];
}

export type StatusFilter = "all" | "open" | "done";

export interface SearchFilters {
  status: StatusFilter;
  listIds: string[];
  hasSubtasks: boolean;
  recurringOnly: boolean;
  unscheduled: boolean;
  from: ISODate | null;
  to: ISODate | null;
}

export interface SearchHit {
  id: string;
  title: string;
  notes_text: string;
  list_id: string | null;
  scheduled_date: ISODate | null;
  done: boolean;
  recurrence_id: string | null;
  subtask_titles: string[];
}

export interface PlannerUser {
  id: string;
  email: string | null;
  name: string;
  avatarUrl: string | null;
}
