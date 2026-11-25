import type { PostgrestError } from "@supabase/supabase-js";
import { toWeekStart } from "../dates";
import { StoreError } from "../errors";
import {
  DEFAULT_WORK_DAYS,
  type Label,
  type LabelColor,
  type LabelSnapshot,
  type ListColor,
  type PlannerList,
  type Recurrence,
  type SearchHit,
  type Subtask,
  type Task,
  type UserSettings,
} from "../types";

// PostgREST rows → planner types. Shared by the browser store and the MCP server.

export type Row = Record<string, unknown>;

export function must<T>(res: { data: T; error: PostgrestError | null }): NonNullable<T> {
  if (res.error) throw new StoreError(res.error.message, res.error.code);
  return res.data as NonNullable<T>;
}

export const TASK_SELECT = "*, subtasks(*), task_labels(label_id)";
export const LIST_COLUMNS = "id, name, emoji, color, is_default, position";
export const LABEL_COLUMNS = "id, name, color, position";
export const SUBTASK_COLUMNS =
  "id, task_id, title, done, position, notes, notes_text, scheduled_date, day_position, rolled_over_count";
export const RECURRENCE_COLUMNS = "id, list_id, rrule, dtstart, until, exdates, title, notes, notes_text, label_ids";

/** Label ids of an embedded `task_labels(label_id)`. */
export const labelIdsOf = (row: Row): string[] =>
  ((row.task_labels as Row[] | undefined) ?? []).map((l) => l.label_id as string);

export function toList(row: Row): PlannerList {
  return {
    id: row.id as string,
    name: row.name as string,
    emoji: (row.emoji as string | null) ?? null,
    color: (row.color as ListColor | null) ?? null,
    is_default: Boolean(row.is_default),
    position: Number(row.position),
  };
}

export function toLabel(row: Row): Label {
  return {
    id: row.id as string,
    name: row.name as string,
    color: row.color as LabelColor,
    position: Number(row.position),
  };
}

/** The jsonb snapshot of `delete_label` / `merge_labels`. */
export function toLabelSnapshot(row: Row): LabelSnapshot {
  const merged = (row.merged_into as Row | null) ?? null;
  return {
    label: toLabel(row.label as Row),
    task_ids: (row.task_ids as string[] | null) ?? [],
    recurrence_ids: (row.recurrence_ids as string[] | null) ?? [],
    ...(merged
      ? {
          merged_into: {
            id: merged.id as string,
            task_ids: (merged.task_ids as string[] | null) ?? [],
            recurrence_ids: (merged.recurrence_ids as string[] | null) ?? [],
          },
        }
      : {}),
  };
}

/** A `search_tasks` result row. */
export function toSearchHit(row: Row): SearchHit {
  return {
    id: row.id as string,
    title: row.title as string,
    notes_text: (row.notes_text as string) ?? "",
    list_id: (row.list_id as string | null) ?? null,
    scheduled_date: (row.scheduled_date as string | null) ?? null,
    done: Boolean(row.done),
    recurrence_id: (row.recurrence_id as string | null) ?? null,
    subtask: row.match_subtask_id
      ? {
          id: row.match_subtask_id as string,
          title: row.match_subtask_title as string,
          notes_text: (row.match_subtask_notes_text as string | null) ?? "",
          scheduled_date: (row.match_subtask_date as string | null) ?? null,
        }
      : null,
    label_ids: (row.label_ids as string[] | null) ?? [],
  };
}

export function toSubtask(row: Row): Subtask {
  return {
    id: row.id as string,
    task_id: row.task_id as string,
    title: row.title as string,
    done: Boolean(row.done),
    position: Number(row.position),
    notes: (row.notes as Subtask["notes"]) ?? null,
    notes_text: (row.notes_text as string) ?? "",
    scheduled_date: (row.scheduled_date as string | null) ?? null,
    day_position: Number(row.day_position ?? 0),
    rolled_over_count: Number(row.rolled_over_count ?? 0),
  };
}

export function toTask(row: Row): Task {
  const subtasks = ((row.subtasks as Row[] | undefined) ?? []).map(toSubtask);
  return {
    id: row.id as string,
    list_id: (row.list_id as string | null) ?? null,
    title: row.title as string,
    notes: (row.notes as Task["notes"]) ?? null,
    notes_text: (row.notes_text as string) ?? "",
    scheduled_date: (row.scheduled_date as string | null) ?? null,
    position: Number(row.position),
    done: Boolean(row.done),
    done_at: (row.done_at as string | null) ?? null,
    rolled_over_count: Number(row.rolled_over_count ?? 0),
    recurrence_id: (row.recurrence_id as string | null) ?? null,
    created_at: row.created_at as string,
    subtasks: subtasks.sort((a, b) => a.position - b.position),
    label_ids: labelIdsOf(row),
  };
}

export function toRecurrence(row: Row): Recurrence {
  return {
    id: row.id as string,
    list_id: row.list_id as string,
    rrule: row.rrule as string,
    dtstart: row.dtstart as string,
    until: (row.until as string | null) ?? null,
    exdates: (row.exdates as string[] | null) ?? [],
    title: row.title as string,
    notes: (row.notes as Recurrence["notes"]) ?? null,
    notes_text: (row.notes_text as string) ?? "",
    label_ids: (row.label_ids as string[] | null) ?? [],
  };
}

export function toSettings(row: Row): UserSettings {
  return {
    auto_rollover: Boolean(row.auto_rollover),
    rollover_destination: row.rollover_destination as UserSettings["rollover_destination"],
    rollover_time: String(row.rollover_time ?? "00:00").slice(0, 5),
    timezone: (row.timezone as string | null) ?? null,
    move_done_to_bottom: Boolean(row.move_done_to_bottom),
    work_days: ((row.work_days as number[] | null) ?? DEFAULT_WORK_DAYS).map(Number),
    week_start: toWeekStart(row.week_start),
    work_days_only: Boolean(row.work_days_only),
    auto_complete_parent: Boolean(row.auto_complete_parent),
    require_subtasks_done: Boolean(row.require_subtasks_done),
    last_rollover_date: (row.last_rollover_date as string | null) ?? null,
    last_closed_date: (row.last_closed_date as string | null) ?? null,
  };
}
