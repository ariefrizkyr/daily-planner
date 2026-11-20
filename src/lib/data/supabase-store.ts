import type { PostgrestError } from "@supabase/supabase-js";
import { toWeekStart } from "../dates";
import { StoreError } from "../errors";
import { createClient } from "../supabase/client";
import { completionPatch } from "../rules";
import {
  DEFAULT_WORK_DAYS,
  type ListColor,
  type PlannerList,
  type Recurrence,
  type RolloverResult,
  type SearchHit,
  type Subtask,
  type Task,
  type UserSettings,
} from "../types";
import type { PlannerStore } from "./store";

type Row = Record<string, unknown>;

function must<T>(res: { data: T; error: PostgrestError | null }): NonNullable<T> {
  if (res.error) throw new StoreError(res.error.message, res.error.code);
  return res.data as NonNullable<T>;
}

const TASK_SELECT = "*, subtasks(*)";
const LIST_COLUMNS = "id, name, emoji, color, is_default, position";
const SUBTASK_COLUMNS =
  "id, task_id, title, done, position, notes, notes_text, scheduled_date, day_position, rolled_over_count";
const RECURRENCE_COLUMNS = "id, list_id, rrule, dtstart, until, exdates, title, notes, notes_text";

function toList(row: Row): PlannerList {
  return {
    id: row.id as string,
    name: row.name as string,
    emoji: (row.emoji as string | null) ?? null,
    color: (row.color as ListColor | null) ?? null,
    is_default: Boolean(row.is_default),
    position: Number(row.position),
  };
}

function toSubtask(row: Row): Subtask {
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

function toTask(row: Row): Task {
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
  };
}

function toRecurrence(row: Row): Recurrence {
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
  };
}

function toSettings(row: Row): UserSettings {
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

export function createSupabaseStore(): PlannerStore {
  const sb = createClient();

  const store: PlannerStore = {
    async getSettings() {
      return toSettings(must(await sb.from("user_settings").select("*").single()));
    },
    async updateSettings(patch) {
      const { data: auth } = await sb.auth.getUser();
      const row = must(
        await sb.from("user_settings").update(patch).eq("user_id", auth.user?.id ?? "").select("*").single(),
      );
      return toSettings(row);
    },

    async listLists() {
      const rows = must(await sb.from("lists").select(LIST_COLUMNS).order("position"));
      return rows.map(toList);
    },
    async createList(input) {
      return toList(must(await sb.from("lists").insert(input).select(LIST_COLUMNS).single()));
    },
    async updateList(id, patch) {
      return toList(must(await sb.from("lists").update(patch).eq("id", id).select(LIST_COLUMNS).single()));
    },
    async deleteList(id) {
      must(await sb.from("lists").delete().eq("id", id));
    },

    async listTasks({ from, to, includeUnscheduled }) {
      const [scheduled, unscheduled, dated] = await Promise.all([
        sb.from("tasks").select(TASK_SELECT).gte("scheduled_date", from).lte("scheduled_date", to),
        includeUnscheduled
          ? sb.from("tasks").select(TASK_SELECT).is("scheduled_date", null)
          : Promise.resolve({ data: [] as Row[], error: null }),
        sb.from("subtasks").select("task_id").gte("scheduled_date", from).lte("scheduled_date", to),
      ]);
      const rows = [...must(scheduled), ...must(unscheduled)];
      // Scheduled subtasks show on their day even when the parent sits elsewhere: load those parents too.
      const loaded = new Set(rows.map((r) => r.id as string));
      const missing = [...new Set(must(dated).map((r) => r.task_id as string))].filter((id) => !loaded.has(id));
      if (missing.length) rows.push(...must(await sb.from("tasks").select(TASK_SELECT).in("id", missing)));
      return rows.map(toTask);
    },
    async getTask(id) {
      return toTask(must(await sb.from("tasks").select(TASK_SELECT).eq("id", id).single()));
    },
    async createTask(input) {
      return toTask(must(await sb.from("tasks").insert(input).select(TASK_SELECT).single()));
    },
    async lastListPosition(listId) {
      const rows = must(
        await sb.from("tasks").select("position").eq("list_id", listId).order("position", { ascending: false }).limit(1),
      );
      return rows.length ? Number(rows[0].position) : null;
    },
    async updateTask(id, patch) {
      return toTask(must(await sb.from("tasks").update(patch).eq("id", id).select(TASK_SELECT).single()));
    },
    async moveTask(id, target) {
      // The tasks_detach_moved_occurrence trigger handles recurring instances.
      return store.updateTask(id, target);
    },
    async setTaskDone(id, done, today) {
      const task = await store.getTask(id);
      let todayPositions: number[] = [];
      if (done && task.scheduled_date === null) {
        const [tasks, subtasks] = await Promise.all([
          sb.from("tasks").select("position").eq("scheduled_date", today),
          sb.from("subtasks").select("day_position").eq("scheduled_date", today),
        ]);
        todayPositions = [
          ...must(tasks).map((r) => Number(r.position)),
          ...must(subtasks).map((r) => Number(r.day_position)),
        ];
      }
      return store.updateTask(id, completionPatch(task, done, today, todayPositions));
    },
    async reorder(updates) {
      const results = await Promise.all(
        updates.map(({ kind, id, position }) =>
          kind === "task"
            ? sb.from("tasks").update({ position }).eq("id", id)
            : sb.from("subtasks").update({ day_position: position }).eq("id", id),
        ),
      );
      results.forEach((res) => must(res));
    },
    async deleteTask(id) {
      must(await sb.from("tasks").delete().eq("id", id));
    },
    async nestTask(taskId, parentId) {
      const data = must(await sb.rpc("nest_task", { p_task: taskId, p_parent: parentId })) as Row;
      return { subtasks: ((data.subtasks as Row[] | null) ?? []).map(toSubtask) };
    },
    async restoreTask(snapshot) {
      const id = must(await sb.rpc("restore_task", { p_snapshot: snapshot })) as string;
      return store.getTask(id);
    },

    async createSubtask(input) {
      return toSubtask(must(await sb.from("subtasks").insert(input).select(SUBTASK_COLUMNS).single()));
    },
    async updateSubtask(id, patch) {
      return toSubtask(
        must(await sb.from("subtasks").update(patch).eq("id", id).select(SUBTASK_COLUMNS).single()),
      );
    },
    async deleteSubtask(id) {
      must(await sb.from("subtasks").delete().eq("id", id));
    },
    async promoteSubtask(subtaskId, target, position) {
      const id = must(
        await sb.rpc("promote_subtask", {
          p_subtask: subtaskId,
          p_scheduled_date: target.scheduled_date,
          p_list_id: target.list_id,
          p_position: position,
        }),
      ) as string;
      return store.getTask(id);
    },
    async moveSubtask(subtaskId, parentId, position) {
      must(await sb.rpc("move_subtask", { p_subtask: subtaskId, p_parent: parentId, p_position: position }));
    },
    async restoreSubtask(subtask, removeTaskId) {
      must(await sb.rpc("restore_subtask", { p_subtask: subtask, p_remove_task: removeTaskId }));
    },

    async listRecurrences() {
      return must(await sb.from("recurrences").select(RECURRENCE_COLUMNS)).map(toRecurrence);
    },
    async createRecurrence(input) {
      return toRecurrence(must(await sb.from("recurrences").insert(input).select(RECURRENCE_COLUMNS).single()));
    },
    async updateRecurrence(id, patch) {
      return toRecurrence(
        must(await sb.from("recurrences").update(patch).eq("id", id).select(RECURRENCE_COLUMNS).single()),
      );
    },
    async updateFutureInstances(recurrenceId, afterDate, patch) {
      must(
        await sb
          .from("tasks")
          .update(patch)
          .eq("recurrence_id", recurrenceId)
          .gt("scheduled_date", afterDate)
          .eq("done", false),
      );
    },
    async deleteOpenInstances(recurrenceId, fromDate) {
      must(
        await sb
          .from("tasks")
          .delete()
          .eq("recurrence_id", recurrenceId)
          .gte("scheduled_date", fromDate)
          .eq("done", false),
      );
    },
    async materialize(from, to) {
      return Number(must(await sb.rpc("materialize_recurrences", { p_from: from, p_to: to })) ?? 0);
    },

    async rollover({ manual, dryRun }) {
      const data = must(await sb.rpc("rollover_open_tasks", { p_dry_run: dryRun, p_manual: manual })) as Row;
      return {
        moved: Number(data.moved ?? 0),
        destination: data.destination as RolloverResult["destination"],
        to_date: (data.to_date as string | null) ?? null,
        from_dates: (data.from_dates as string[] | null) ?? [],
        // Absent until migrations 0004 / 0007 are applied: the rollover then just can't be undone.
        moved_tasks: ((data.moved_tasks as Row[] | null) ?? []).map((r) => ({
          id: r.id as string,
          scheduled_date: (r.scheduled_date as string | null) ?? null,
          list_id: (r.list_id as string | null) ?? null,
          position: Number(r.position),
          rolled_over_count: Number(r.rolled_over_count ?? 0),
        })),
        moved_subtasks: ((data.moved_subtasks as Row[] | null) ?? []).map((r) => ({
          id: r.id as string,
          scheduled_date: (r.scheduled_date as string | null) ?? null,
          day_position: Number(r.day_position ?? 0),
          rolled_over_count: Number(r.rolled_over_count ?? 0),
        })),
        previous_settings: (data.previous_settings as RolloverResult["previous_settings"] | null) ?? {},
      };
    },
    async restoreRollover(snapshot) {
      must(await sb.rpc("restore_rollover", { p_snapshot: snapshot }));
    },
    async search(query, f) {
      const rows = must(
        await sb.rpc("search_tasks", {
          q: query,
          p_status: f.status,
          p_list_ids: f.listIds.length ? f.listIds : null,
          p_has_subtasks: f.hasSubtasks,
          p_recurring_only: f.recurringOnly,
          p_from: f.from,
          p_to: f.to,
          p_unscheduled: f.unscheduled,
        }),
      ) as Row[];
      return rows.map(
        (r): SearchHit => ({
          id: r.id as string,
          title: r.title as string,
          notes_text: (r.notes_text as string) ?? "",
          list_id: (r.list_id as string | null) ?? null,
          scheduled_date: (r.scheduled_date as string | null) ?? null,
          done: Boolean(r.done),
          recurrence_id: (r.recurrence_id as string | null) ?? null,
          subtask: r.match_subtask_id
            ? {
                id: r.match_subtask_id as string,
                title: r.match_subtask_title as string,
                notes_text: (r.match_subtask_notes_text as string | null) ?? "",
                scheduled_date: (r.match_subtask_date as string | null) ?? null,
              }
            : null,
        }),
      );
    },

    async refresh() {
      // Nothing is cached: every read already sees other windows' writes.
    },
    async signOut() {
      await sb.auth.signOut();
    },
  };
  return store;
}
