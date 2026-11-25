import { createClient } from "../supabase/client";
import { completionPatch } from "../rules";
import type { RolloverResult } from "../types";
import {
  LABEL_COLUMNS,
  LIST_COLUMNS,
  must,
  RECURRENCE_COLUMNS,
  SUBTASK_COLUMNS,
  TASK_SELECT,
  toLabel,
  toLabelSnapshot,
  toList,
  toRecurrence,
  toSearchHit,
  toSettings,
  toSubtask,
  toTask,
  type Row,
} from "./rows";
import type { PlannerStore } from "./store";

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

    async listLabels() {
      return must(await sb.from("labels").select(LABEL_COLUMNS).order("position")).map(toLabel);
    },
    async createLabel(input) {
      return toLabel(must(await sb.from("labels").insert(input).select(LABEL_COLUMNS).single()));
    },
    async updateLabel(id, patch) {
      return toLabel(must(await sb.from("labels").update(patch).eq("id", id).select(LABEL_COLUMNS).single()));
    },
    async deleteLabel(id) {
      return toLabelSnapshot(must(await sb.rpc("delete_label", { p_label: id })) as Row);
    },
    async mergeLabels(fromId, intoId) {
      return toLabelSnapshot(must(await sb.rpc("merge_labels", { p_from: fromId, p_into: intoId })) as Row);
    },
    async restoreLabel(snapshot) {
      must(await sb.rpc("restore_label", { p_snapshot: snapshot }));
    },
    async labelUsage() {
      const rows = must(await sb.from("labels").select("id, task_labels(count)")) as Row[];
      return Object.fromEntries(
        rows.map((r) => [r.id as string, Number(((r.task_labels as Row[] | null) ?? [])[0]?.count ?? 0)]),
      );
    },
    async setTaskLabels(taskId, labelIds) {
      return must(await sb.rpc("set_task_labels", { p_task: taskId, p_label_ids: labelIds })) as string[];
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
    async createTask({ label_ids: labelIds = [], ...input }) {
      const task = toTask(must(await sb.from("tasks").insert(input).select(TASK_SELECT).single()));
      return labelIds.length ? { ...task, label_ids: await store.setTaskLabels(task.id, labelIds) } : task;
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
    async updateFutureInstances(recurrenceId, afterDate, { label_ids: labelIds, ...content }) {
      if (Object.keys(content).length) {
        must(
          await sb
            .from("tasks")
            .update(content)
            .eq("recurrence_id", recurrenceId)
            .gt("scheduled_date", afterDate)
            .eq("done", false),
        );
      }
      if (labelIds) {
        must(
          await sb.rpc("set_future_instance_labels", {
            p_recurrence: recurrenceId,
            p_after: afterDate,
            p_label_ids: labelIds,
          }),
        );
      }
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
          p_label_ids: f.labelIds.length ? f.labelIds : null,
          p_label_mode: f.labelMode,
          p_no_label: f.noLabel,
        }),
      ) as Row[];
      return rows.map(toSearchHit);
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
