import type { McpServer } from "@modelcontextprotocol/server";
import type { PostgrestError } from "@supabase/supabase-js";
import * as z from "zod";
import { labelIdsOf, must, toSearchHit, type Row } from "@/lib/data/rows";
import { addDays, eachDay, localDateTime, plannerToday, WEEKDAY_LONG, zonedInstant } from "@/lib/dates";
import { StoreError } from "@/lib/errors";
import { hasLabelFilter, labelsOf, matchesLabelFilter } from "@/lib/labels";
import { notesToMarkdown } from "@/lib/notes-markdown";
import { describeRepeat, parseRule } from "@/lib/recurrence";
import { snippetFor } from "@/lib/search";
import type { ISODate, NotesDoc } from "@/lib/types";
import {
  checkRange,
  clip,
  DATA_NOTICE,
  dateArg,
  fail,
  labelFilterShape,
  loadBasics,
  ok,
  quoted,
  resolveDate,
  resolveLabelFilter,
  shortTitle,
  taskIdArg,
  toolError,
  weekdayOf,
  type Basics,
  type LabelFilter,
  type McpContext,
} from "./context";

const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;

/** PostgREST caps a response at 1000 rows by default; reaching it means there may be more. */
const ROW_CAP = 1000;
const NOTES_MAX = 6000;
const SUBTASK_NOTES_MAX = 1500;

const TASK_FIELDS =
  "id, title, done, done_at, scheduled_date, list_id, position, recurrence_id, rolled_over_count, subtasks(done), task_labels(label_id)";
const SUBTASK_FIELDS =
  "id, title, done, done_at, scheduled_date, day_position, rolled_over_count, task:tasks(id, title, task_labels(label_id))";

const DATA_MODEL_RULES = [
  "A task is either in a list (unscheduled) or on a day (scheduled), never both. Scheduling a task takes it out of its list; unscheduling files it into a list (Brain Dump unless another list is given).",
  "Subtasks belong to one task, one level deep (no subtasks of subtasks). A subtask may have its own day: it then also shows on that day while staying under its parent, which can sit on another day or in a list. Subtasks of repeating tasks can't have their own day.",
  "Completing an unscheduled task also moves it to today. Open items on a closed day roll over to a later day (or Brain Dump); rolled_over_count says how often.",
  "Each occurrence of a repeating task is its own task on its day; moving one to another day detaches it from its series.",
  "Tasks can carry labels (a name and a colour, at most 12 per task); subtasks never do. A repeating task's new occurrences get the series' labels.",
  "Dates are YYYY-MM-DD in the user's time zone. Nothing can be deleted through this connection.",
];

const statusArg = z.enum(["open", "done", "all"]).default("all").describe("open, done or all (default)");
const limitArg = (fallback: number, max: number) =>
  z.number().int().min(1).max(max).default(fallback).describe(`At most this many items (default ${fallback}, max ${max})`);

const filterShape = {
  date: dateArg.optional().describe("One day (YYYY-MM-DD, today or tomorrow)"),
  from: dateArg.optional().describe("Start of a date range (with `to`)"),
  to: dateArg.optional().describe("End of a date range, inclusive (with `from`)"),
  list_id: z.uuid().optional().describe("Only the unscheduled tasks of this list (ids from list_lists)"),
  unscheduled: z.boolean().optional().describe("Only unscheduled tasks, in every list"),
};

type FilterArgs = { date?: string; from?: string; to?: string; list_id?: string; unscheduled?: boolean };
type Filter =
  | { kind: "none" }
  | { kind: "range"; from: ISODate; to: ISODate }
  | { kind: "list"; listId: string }
  | { kind: "unscheduled" };

/** One of: a day (as a one-day range), a range, a list, unscheduled or none; a message when the combination is invalid. */
function resolveFilter(args: FilterArgs, b: Basics): Filter | string {
  const modes = [args.date !== undefined, args.from !== undefined || args.to !== undefined, !!args.list_id, !!args.unscheduled];
  if (modes.filter(Boolean).length > 1) return "Use only one of: date, from + to, list_id, unscheduled";
  if (args.date) {
    const day = resolveDate(args.date, b.today);
    return { kind: "range", from: day, to: day };
  }
  if (args.from || args.to) {
    if (!args.from || !args.to) return "Give both `from` and `to`";
    const from = resolveDate(args.from, b.today);
    const to = resolveDate(args.to, b.today);
    return checkRange(from, to) ?? { kind: "range", from, to };
  }
  if (args.list_id) {
    return b.lists.some((l) => l.id === args.list_id) ? { kind: "list", listId: args.list_id } : "List not found; call list_lists";
  }
  return args.unscheduled ? { kind: "unscheduled" } : { kind: "none" };
}

async function countOf(query: PromiseLike<{ count: number | null; error: PostgrestError | null }>): Promise<number> {
  const res = await query;
  if (res.error) throw new StoreError(res.error.message, res.error.code);
  return res.count ?? 0;
}

const ilikePattern = (q: string) => `%${q.replace(/[\\%_]/g, "\\$&")}%`;

const localTime = (iso: string | null, b: Basics) => (iso ? localDateTime(new Date(iso), b.timezone) : null);
const completedDay = (iso: string, b: Basics) => plannerToday(b.timezone, b.settings.rollover_time, new Date(iso));

/** Open unscheduled tasks per list. */
async function listsWithCounts(ctx: McpContext, b: Basics) {
  const counts = await Promise.all(
    b.lists.map((l) =>
      countOf(ctx.supabase.from("tasks").select("id", { count: "exact", head: true }).eq("list_id", l.id).eq("done", false)),
    ),
  );
  return b.lists.map((l, i) => ({
    id: l.id,
    name: l.name,
    emoji: l.emoji,
    is_default: l.is_default,
    open_unscheduled: counts[i],
  }));
}

interface Item {
  kind: "task" | "subtask";
  id: string;
  title: string;
  status: "open" | "done";
  scheduled_date: ISODate | null;
  /** Sort key: the day (or list order) first, then the position inside it. */
  sort: [string, number];
  [key: string]: unknown;
}

function taskItem(row: Row, b: Basics): Item {
  const subtasks = (row.subtasks as Row[] | undefined) ?? [];
  const listId = (row.list_id as string | null) ?? null;
  const listOrder = b.lists.findIndex((l) => l.id === listId);
  return {
    kind: "task",
    id: row.id as string,
    title: shortTitle(row.title as string),
    status: row.done ? "done" : "open",
    scheduled_date: (row.scheduled_date as string | null) ?? null,
    list: b.listName(listId),
    list_id: listId,
    labels: b.labelNames(labelIdsOf(row)),
    subtasks: subtasks.length ? `${subtasks.filter((s) => s.done).length}/${subtasks.length} done` : null,
    recurring: Boolean(row.recurrence_id),
    rolled_over_count: Number(row.rolled_over_count ?? 0),
    done_at: localTime((row.done_at as string | null) ?? null, b),
    sort: [(row.scheduled_date as string | null) ?? `list:${String(listOrder).padStart(4, "0")}`, Number(row.position)],
  };
}

function subtaskItem(row: Row, b: Basics): Item {
  const parent = (row.task as Row | null) ?? null;
  return {
    kind: "subtask",
    id: row.id as string,
    title: shortTitle(row.title as string),
    status: row.done ? "done" : "open",
    scheduled_date: (row.scheduled_date as string | null) ?? null,
    parent: parent ? { id: parent.id as string, title: shortTitle(parent.title as string) } : null,
    rolled_over_count: Number(row.rolled_over_count ?? 0),
    done_at: localTime((row.done_at as string | null) ?? null, b),
    sort: [(row.scheduled_date as string | null) ?? "", Number(row.day_position ?? 0)],
  };
}

/** Sorted by day / list and position, with `order` (1-based) inside each day or list. */
function ordered(items: Item[]) {
  const sorted = [...items].sort((a, b) => (a.sort[0] < b.sort[0] ? -1 : a.sort[0] > b.sort[0] ? 1 : a.sort[1] - b.sort[1]));
  const seen = new Map<string, number>();
  return sorted.map(({ sort, ...item }) => {
    const order = (seen.get(sort[0]) ?? 0) + 1;
    seen.set(sort[0], order);
    return { ...item, order };
  });
}

const describeItem = (item: { kind: string; title: string; status: string; scheduled_date: string | null; labels?: unknown }) =>
  `${item.status === "done" ? "✓" : "○"} ${quoted(item.title)}${item.kind === "subtask" ? " (subtask)" : ""}${
    item.scheduled_date ? ` · ${item.scheduled_date}` : ""
  }${Array.isArray(item.labels) && item.labels.length ? ` · labels: ${item.labels.join(", ")}` : ""}`;

/** " with label(s) A, B" / " without labels" for result sentences; empty without a label filter. */
function labelFilterText(f: LabelFilter, b: Basics): string {
  if (!hasLabelFilter(f)) return "";
  const names = b.labelNames(f.labelIds).map((n) => quoted(n));
  const picked = names.length ? `labels ${names.join(f.labelMode === "all" ? " and " : " or ")}` : "";
  return ` with ${[picked, f.noLabel ? "no label" : ""].filter(Boolean).join(" or ")}`;
}

/** Open and total task counts per label. */
async function labelsWithCounts(ctx: McpContext, b: Basics) {
  const totals = must(await ctx.supabase.from("labels").select("id, task_labels(count)")) as Row[];
  const total = new Map(totals.map((r) => [r.id as string, Number(((r.task_labels as Row[] | null) ?? [])[0]?.count ?? 0)]));
  const open = await Promise.all(
    b.labels.map((l) =>
      countOf(
        ctx.supabase
          .from("task_labels")
          .select("task_id, tasks!inner(done)", { count: "exact", head: true })
          .eq("label_id", l.id)
          .eq("tasks.done", false),
      ),
    ),
  );
  return b.labels.map((l, i) => ({ id: l.id, name: l.name, color: l.color, open_tasks: open[i], tasks: total.get(l.id) ?? 0 }));
}

export function registerReadTools(server: McpServer, ctx: McpContext) {
  const { supabase } = ctx;

  server.registerTool(
    "get_overview",
    {
      title: "Planner overview",
      description:
        "Call this first. Today's date and weekday in the user's time zone (resolve relative dates like 'tomorrow' or 'next Friday' from it), their settings (week start, work days, rollover, subtask rules), their lists with open counts, their labels, today's and overdue counts, and how the planner works.",
      annotations: { ...READ_ONLY, title: "Planner overview" },
    },
    async () => {
      try {
        const b = await loadBasics(ctx);
        const tasks = () => supabase.from("tasks").select("id", { count: "exact", head: true });
        const subtasks = () => supabase.from("subtasks").select("id", { count: "exact", head: true });
        const [lists, todayOpen, todayDone, todaySubOpen, todaySubDone, overdue, overdueSub] = await Promise.all([
          listsWithCounts(ctx, b),
          countOf(tasks().eq("scheduled_date", b.today).eq("done", false)),
          countOf(tasks().eq("scheduled_date", b.today).eq("done", true)),
          countOf(subtasks().eq("scheduled_date", b.today).eq("done", false)),
          countOf(subtasks().eq("scheduled_date", b.today).eq("done", true)),
          countOf(tasks().lt("scheduled_date", b.today).eq("done", false).is("recurrence_id", null)),
          countOf(subtasks().lt("scheduled_date", b.today).eq("done", false)),
        ]);
        const s = b.settings;
        const destination = { next_day: "the next day", next_working_day: "the next work day", brain_dump: "Brain Dump" }[
          s.rollover_destination
        ];
        const counts = { today_open: todayOpen + todaySubOpen, today_done: todayDone + todaySubDone, overdue_open: overdue + overdueSub };
        return ok(
          `Today is ${weekdayOf(b.today)} ${b.today} (${b.timezone}). Today: ${counts.today_open} open, ${counts.today_done} done; ${counts.overdue_open} overdue. Lists: ${lists
            .map((l) => `${l.name} (${l.open_unscheduled})`)
            .join(", ")}. Labels: ${b.labels.length ? b.labels.map((l) => l.name).join(", ") : "none yet"}.`,
          {
            today: b.today,
            weekday: weekdayOf(b.today),
            timezone: b.timezone,
            day_ends_at: s.rollover_time,
            week_starts_on: WEEKDAY_LONG[s.week_start - 1],
            work_days: s.work_days.map((d) => WEEKDAY_LONG[d - 1]),
            rollover: { automatic: s.auto_rollover, open_items_move_to: destination },
            subtask_rules: {
              complete_parent_when_all_subtasks_done: s.auto_complete_parent,
              require_subtasks_done_before_completing: s.require_subtasks_done,
            },
            lists,
            labels: b.labels.map((l) => ({ id: l.id, name: l.name, color: l.color })),
            counts,
            rules: DATA_MODEL_RULES,
          },
        );
      } catch (err) {
        return toolError(err, "load the overview");
      }
    },
  );

  server.registerTool(
    "list_lists",
    {
      title: "List lists",
      description: "The user's lists (id, name, emoji, whether it's the default Brain Dump) with their open unscheduled task counts.",
      annotations: { ...READ_ONLY, title: "List lists" },
    },
    async () => {
      try {
        const lists = await listsWithCounts(ctx, await loadBasics(ctx));
        return ok(`${lists.length} lists: ${lists.map((l) => `${l.name} (${l.open_unscheduled} open)`).join(", ")}.`, { lists });
      } catch (err) {
        return toolError(err, "load the lists");
      }
    },
  );

  server.registerTool(
    "list_labels",
    {
      title: "List labels",
      description:
        "The user's labels (id, name, colour) in their order, with how many tasks carry each (tasks) and how many of those are open (open_tasks). Use the ids or exact names with set_task_labels, create_task, list_tasks and search_tasks.",
      annotations: { ...READ_ONLY, title: "List labels" },
    },
    async () => {
      try {
        const labels = await labelsWithCounts(ctx, await loadBasics(ctx));
        return ok(
          labels.length
            ? `${labels.length} labels: ${labels.map((l) => `${l.name} (${l.open_tasks} open of ${l.tasks})`).join(", ")}.`
            : "No labels yet. create_label makes one.",
          { labels },
        );
      } catch (err) {
        return toolError(err, "load the labels");
      }
    },
  );

  server.registerTool(
    "list_tasks",
    {
      title: "List tasks",
      description: `Tasks of one day (date), a date range (from + to, at most 92 days), one list (list_id: its unscheduled tasks) or every list (unscheduled: true); today when no filter is given. Optionally only tasks with labels (label_ids / label_names, label_mode any or all) or without (no_label). Items come in the planner's order (order = position inside its day or list), with their labels. Subtasks scheduled on those days are included as kind "subtask" with their parent (with a label filter: when the parent passes it). done_at is local time. ${DATA_NOTICE}`,
      inputSchema: z.object({ ...filterShape, ...labelFilterShape, status: statusArg, limit: limitArg(100, 200) }),
      annotations: { ...READ_ONLY, title: "List tasks" },
    },
    async (args) => {
      try {
        const b = await loadBasics(ctx);
        const resolved = resolveFilter(args, b);
        if (typeof resolved === "string") return fail(resolved);
        const labelFilter = resolveLabelFilter(args, b);
        if (typeof labelFilter === "string") return fail(labelFilter);
        // A label filter applies after loading: load up to the row cap, then filter and cut.
        const byLabel = hasLabelFilter(labelFilter);
        const fetchLimit = byLabel ? ROW_CAP : args.limit + 1;
        const passes = (labelIds: string[]) => !byLabel || matchesLabelFilter(labelIds, labelFilter);
        const filter: Exclude<Filter, { kind: "none" }> =
          resolved.kind === "none" ? { kind: "range", from: b.today, to: b.today } : resolved;
        const done = args.status === "all" ? null : args.status === "done";

        let tasks = supabase.from("tasks").select(TASK_FIELDS);
        if (filter.kind === "range") tasks = tasks.gte("scheduled_date", filter.from).lte("scheduled_date", filter.to);
        else if (filter.kind === "list") tasks = tasks.eq("list_id", filter.listId);
        else tasks = tasks.is("scheduled_date", null);
        if (done !== null) tasks = tasks.eq("done", done);
        let subtasks = supabase.from("subtasks").select(SUBTASK_FIELDS);
        if (filter.kind === "range") subtasks = subtasks.gte("scheduled_date", filter.from).lte("scheduled_date", filter.to);
        if (done !== null) subtasks = subtasks.eq("done", done);
        const [taskRes, subtaskRes] = await Promise.all([
          tasks.order("scheduled_date").order("position").limit(fetchLimit),
          filter.kind === "range"
            ? subtasks.order("scheduled_date").order("day_position").limit(fetchLimit)
            : Promise.resolve({ data: [] as Row[], error: null }),
        ]);
        const taskRows = must(taskRes) as Row[];
        const subtaskRows = must(subtaskRes) as Row[];
        const capped = byLabel && (taskRows.length >= ROW_CAP || subtaskRows.length >= ROW_CAP);
        const all = ordered([
          ...taskRows.filter((r) => passes(labelIdsOf(r))).map((r) => taskItem(r, b)),
          ...subtaskRows.filter((r) => passes(labelIdsOf((r.task as Row | null) ?? {}))).map((r) => subtaskItem(r, b)),
        ]);
        const items = all.slice(0, args.limit);
        const truncated = all.length > args.limit || capped;
        const where =
          filter.kind === "range"
            ? filter.from === filter.to
              ? `${weekdayOf(filter.from)} ${filter.from}`
              : `${filter.from} – ${filter.to}`
            : filter.kind === "list"
              ? (b.listName(filter.listId) ?? "the list")
              : "all lists (unscheduled)";
        const withLabels = labelFilterText(labelFilter, b);
        return ok(
          items.length
            ? `${items.length}${truncated ? "+" : ""} items for ${where}${withLabels}:\n${items.map(describeItem).join("\n")}`
            : `Nothing for ${where}${withLabels}.`,
          {
            today: b.today,
            filter: byLabel ? { ...filter, labels: { ...labelFilter, names: b.labelNames(labelFilter.labelIds) } } : filter,
            status: args.status,
            items,
            truncated,
          },
        );
      } catch (err) {
        return toolError(err, "list the tasks");
      }
    },
  );

  server.registerTool(
    "search_tasks",
    {
      title: "Search tasks",
      description: `Finds tasks whose title, notes or label names, or one of whose subtasks' titles or notes, contain the query (case-insensitive), optionally narrowed by the same filters as list_tasks (labels included). A hit found through a subtask reports that subtask. Use it to find the task the user means; when several match, ask which one. ${DATA_NOTICE}`,
      inputSchema: z.object({
        query: z.string().trim().min(1).max(200).describe("Words to look for"),
        ...filterShape,
        ...labelFilterShape,
        status: statusArg,
        limit: limitArg(20, 50),
      }),
      annotations: { ...READ_ONLY, title: "Search tasks" },
    },
    async (args) => {
      try {
        const b = await loadBasics(ctx);
        const filter = resolveFilter(args, b);
        if (typeof filter === "string") return fail(filter);
        const labelFilter = resolveLabelFilter(args, b);
        if (typeof labelFilter === "string") return fail(labelFilter);
        const rows = must(
          await supabase.rpc("search_tasks", {
            q: args.query,
            p_status: args.status,
            p_list_ids: filter.kind === "list" ? [filter.listId] : null,
            p_has_subtasks: false,
            p_recurring_only: false,
            p_from: filter.kind === "range" ? filter.from : null,
            p_to: filter.kind === "range" ? filter.to : null,
            p_unscheduled: filter.kind === "unscheduled",
            p_limit: args.limit + 1,
            p_label_ids: labelFilter.labelIds.length ? labelFilter.labelIds : null,
            p_label_mode: labelFilter.labelMode,
            p_no_label: labelFilter.noLabel,
          }),
        ) as Row[];
        const hits = rows.slice(0, args.limit).map((r) => {
          const hit = toSearchHit(r);
          const snippet = snippetFor(hit, args.query);
          return {
            kind: "task" as const,
            id: hit.id,
            title: shortTitle(hit.title),
            status: hit.done ? ("done" as const) : ("open" as const),
            scheduled_date: hit.scheduled_date,
            list: b.listName(hit.list_id),
            labels: b.labelNames(hit.label_ids),
            recurring: Boolean(hit.recurrence_id),
            matched_subtask: hit.subtask
              ? { id: hit.subtask.id, title: shortTitle(hit.subtask.title), scheduled_date: hit.subtask.scheduled_date }
              : null,
            match: snippet ? { in: snippet.source, text: `${snippet.before}${snippet.match}${snippet.after}` } : null,
          };
        });
        return ok(
          hits.length
            ? `${hits.length}${rows.length > args.limit ? "+" : ""} matches for “${args.query}”:\n${hits
                .map((h) => `${describeItem(h)}${h.matched_subtask ? ` ↳ ${quoted(h.matched_subtask.title)}` : ""}`)
                .join("\n")}`
            : `No tasks${labelFilterText(labelFilter, b)} match “${args.query}”.`,
          { query: args.query, hits, truncated: rows.length > args.limit },
        );
      } catch (err) {
        return toolError(err, "search");
      }
    },
  );

  server.registerTool(
    "get_task",
    {
      title: "Get task details",
      description: `Everything about one task: title, labels, notes as markdown, its subtasks (with their notes, days and done state), list or day, repeat rule, rollover count, and created / updated / completed times (local time). Long notes are cut (notes_truncated). ${DATA_NOTICE}`,
      inputSchema: z.object({ task_id: taskIdArg }),
      annotations: { ...READ_ONLY, title: "Get task details" },
    },
    async ({ task_id }) => {
      try {
        const [b, res] = await Promise.all([
          loadBasics(ctx),
          supabase
            .from("tasks")
            .select("*, subtasks(*), task_labels(label_id), recurrence:recurrences(rrule, dtstart, until)")
            .eq("id", task_id)
            .maybeSingle(),
        ]);
        const row = must(res) as Row | null;
        if (!row) return fail("Task not found; search again");
        const notes = clip(notesToMarkdown(row.notes as NotesDoc | null), NOTES_MAX);
        const recurrence = row.recurrence as { rrule: string; dtstart: string; until: string | null } | null;
        const subtasks = ((row.subtasks as Row[] | undefined) ?? [])
          .sort((x, y) => Number(x.position) - Number(y.position))
          .map((s) => {
            const subNotes = clip(notesToMarkdown(s.notes as NotesDoc | null), SUBTASK_NOTES_MAX);
            return {
              id: s.id as string,
              title: shortTitle(s.title as string),
              status: s.done ? "done" : "open",
              scheduled_date: (s.scheduled_date as string | null) ?? null,
              rolled_over_count: Number(s.rolled_over_count ?? 0),
              done_at: localTime((s.done_at as string | null) ?? null, b),
              notes_markdown: subNotes.text || null,
              notes_truncated: subNotes.truncated,
            };
          });
        const task = {
          id: row.id as string,
          title: shortTitle(row.title as string),
          status: row.done ? "done" : "open",
          scheduled_date: (row.scheduled_date as string | null) ?? null,
          list: b.listName((row.list_id as string | null) ?? null),
          list_id: (row.list_id as string | null) ?? null,
          labels: labelsOf(labelIdsOf(row), b.labels).map((l) => ({ id: l.id, name: l.name, color: l.color })),
          repeats: recurrence
            ? { rule: describeRepeat(parseRule(recurrence, b.settings.work_days)), until: recurrence.until }
            : null,
          rolled_over_count: Number(row.rolled_over_count ?? 0),
          created_at: localTime(row.created_at as string, b),
          updated_at: localTime(row.updated_at as string, b),
          done_at: localTime((row.done_at as string | null) ?? null, b),
          notes_markdown: notes.text || null,
          notes_truncated: notes.truncated,
          subtasks,
        };
        const done = subtasks.filter((s) => s.status === "done").length;
        return ok(
          `${describeItem({ ...task, kind: "task", labels: task.labels.map((l) => l.name) })}${task.list ? ` · in ${task.list}` : ""}${
            subtasks.length ? ` · ${done}/${subtasks.length} subtasks done` : ""
          }${task.repeats ? ` · repeats: ${task.repeats.rule}` : ""}`,
          { task },
        );
      } catch (err) {
        return toolError(err, "load the task");
      }
    },
  );

  server.registerTool(
    "get_completion_history",
    {
      title: "Completion history",
      description: `Tasks and subtasks completed between from and to (the user's days, at most 366), newest first, optionally for one task (task_id: it and its subtasks) or titles containing query. Answers "when did I finish X" and "what did I finish last week". completed_at is local time; scheduled_date and rolled_over_count show where it was planned and how often it rolled over. Only the latest completion time of each item is stored, there is no full event history: an item reopened and completed again shows only its last completion, and one reopened since isn't listed. Each occurrence of a repeating task is its own item. ${DATA_NOTICE}`,
      inputSchema: z.object({
        from: dateArg,
        to: dateArg,
        task_id: z.uuid().optional().describe("Only this task and its subtasks"),
        query: z.string().trim().min(1).max(200).optional().describe("Only titles containing this"),
        limit: limitArg(100, 200),
      }),
      annotations: { ...READ_ONLY, title: "Completion history" },
    },
    async (args) => {
      try {
        const b = await loadBasics(ctx);
        const from = resolveDate(args.from, b.today);
        const to = resolveDate(args.to, b.today);
        const invalid = checkRange(from, to, 366);
        if (invalid) return fail(invalid);
        const start = zonedInstant(from, b.settings.rollover_time, b.timezone).toISOString();
        const end = zonedInstant(addDays(to, 1), b.settings.rollover_time, b.timezone).toISOString();

        let tasks = supabase
          .from("tasks")
          .select("id, title, done_at, scheduled_date, rolled_over_count, recurrence_id")
          .eq("done", true)
          .gte("done_at", start)
          .lt("done_at", end);
        let subtasks = supabase.from("subtasks").select(SUBTASK_FIELDS).eq("done", true).gte("done_at", start).lt("done_at", end);
        if (args.task_id) {
          tasks = tasks.eq("id", args.task_id);
          subtasks = subtasks.eq("task_id", args.task_id);
        }
        if (args.query) {
          tasks = tasks.ilike("title", ilikePattern(args.query));
          subtasks = subtasks.ilike("title", ilikePattern(args.query));
        }
        const [taskRows, subtaskRows] = await Promise.all([
          tasks.order("done_at", { ascending: false }).limit(args.limit + 1),
          subtasks.order("done_at", { ascending: false }).limit(args.limit + 1),
        ]);
        const entry = (row: Row, kind: "task" | "subtask") => {
          const doneAt = row.done_at as string;
          const parent = kind === "subtask" ? ((row.task as Row | null) ?? null) : null;
          const day = completedDay(doneAt, b);
          return {
            kind,
            id: row.id as string,
            title: shortTitle(row.title as string),
            ...(parent ? { parent: { id: parent.id as string, title: shortTitle(parent.title as string) } } : {}),
            completed_at: localTime(doneAt, b),
            completed_day: day,
            weekday: weekdayOf(day),
            scheduled_date: (row.scheduled_date as string | null) ?? null,
            rolled_over_count: Number(row.rolled_over_count ?? 0),
            ...(kind === "task" ? { recurring: Boolean(row.recurrence_id) } : {}),
          };
        };
        const newestFirst = (x: Row, y: Row) => Date.parse(y.done_at as string) - Date.parse(x.done_at as string);
        const all = [
          ...must(taskRows).map((r) => ({ row: r, kind: "task" as const })),
          ...must(subtaskRows).map((r) => ({ row: r, kind: "subtask" as const })),
        ].sort((x, y) => newestFirst(x.row, y.row));
        const items = all.slice(0, args.limit).map(({ row, kind }) => entry(row, kind));
        return ok(
          items.length
            ? `${items.length}${all.length > args.limit ? "+" : ""} completed between ${from} and ${to}:\n${items
                .map((i) => `✓ ${quoted(i.title)}${i.kind === "subtask" ? " (subtask)" : ""} · ${i.completed_at}`)
                .join("\n")}`
            : `Nothing completed between ${from} and ${to}.`,
          {
            from,
            to,
            items,
            truncated: all.length > args.limit,
            note: "Only the latest completion time of each item is stored.",
          },
        );
      } catch (err) {
        return toolError(err, "load the completion history");
      }
    },
  );

  server.registerTool(
    "get_summary_data",
    {
      title: "Summary data",
      description: `Compact data for writing a summary of from..to (at most 92 days): per day, what was completed that day, what is planned there and still open, and what rolled over (rolled_over_count ≥ 1); per list, the open unscheduled tasks; plus totals. Subtasks read "Title (↳ Parent)". Write the summary from this; with a saved format, call list_summary_templates and follow it. ${DATA_NOTICE}`,
      inputSchema: z.object({ from: dateArg, to: dateArg }),
      annotations: { ...READ_ONLY, title: "Summary data" },
    },
    async (args) => {
      try {
        const b = await loadBasics(ctx);
        const from = resolveDate(args.from, b.today);
        const to = resolveDate(args.to, b.today);
        const invalid = checkRange(from, to);
        if (invalid) return fail(invalid);
        const start = zonedInstant(from, b.settings.rollover_time, b.timezone).toISOString();
        const end = zonedInstant(addDays(to, 1), b.settings.rollover_time, b.timezone).toISOString();
        const TASK = "id, title, done, done_at, scheduled_date, rolled_over_count";
        const [scheduled, completed, subScheduled, subCompleted, backlog] = await Promise.all([
          supabase.from("tasks").select(TASK).gte("scheduled_date", from).lte("scheduled_date", to).limit(ROW_CAP),
          supabase.from("tasks").select(TASK).eq("done", true).gte("done_at", start).lt("done_at", end).limit(ROW_CAP),
          supabase.from("subtasks").select(SUBTASK_FIELDS).gte("scheduled_date", from).lte("scheduled_date", to).limit(ROW_CAP),
          supabase.from("subtasks").select(SUBTASK_FIELDS).eq("done", true).gte("done_at", start).lt("done_at", end).limit(ROW_CAP),
          supabase.from("tasks").select("title, list_id").is("scheduled_date", null).eq("done", false).order("position").limit(ROW_CAP),
        ]);
        const results = [scheduled, completed, subScheduled, subCompleted, backlog].map(
          (res: { data: unknown; error: PostgrestError | null }) => must(res) as Row[],
        );
        const truncated = results.some((rows) => rows.length >= ROW_CAP);
        const label = (row: Row) => {
          const parent = (row.task as Row | null) ?? null;
          const title = clip(row.title as string, 120).text;
          return parent ? `${title} (↳ ${clip(parent.title as string, 60).text})` : title;
        };
        const unique = (rows: Row[]) => [...new Map(rows.map((r) => [r.id as string, r])).values()];
        const items = [...unique([...results[0], ...results[1]]), ...unique([...results[2], ...results[3]])];

        const PER_DAY = 40;
        const capped = (titles: string[]) =>
          titles.length > PER_DAY ? [...titles.slice(0, PER_DAY), `…and ${titles.length - PER_DAY} more`] : titles;
        const days = eachDay(from, to).map((date) => {
          const completedThatDay = items.filter((r) => r.done && r.done_at && completedDay(r.done_at as string, b) === date);
          const planned = items.filter((r) => r.scheduled_date === date);
          const open = planned.filter((r) => !r.done);
          const rolled = planned.filter((r) => Number(r.rolled_over_count) >= 1);
          return {
            date,
            weekday: weekdayOf(date),
            ...(completedThatDay.length ? { completed: capped(completedThatDay.map(label)) } : {}),
            ...(open.length ? { open: capped(open.map(label)) } : {}),
            ...(rolled.length
              ? { rolled_over: rolled.slice(0, PER_DAY).map((r) => ({ title: label(r), times: Number(r.rolled_over_count) })) }
              : {}),
          };
        });
        const lists = b.lists
          .map((l) => {
            const titles = results[4].filter((r) => r.list_id === l.id).map((r) => clip(r.title as string, 120).text);
            return { name: l.name, open_unscheduled: titles.length, sample: titles.slice(0, 10) };
          })
          .filter((l) => l.open_unscheduled > 0);
        const within = (date: unknown) => typeof date === "string" && date >= from && date <= to;
        const inRange = (r: Row) => within(r.scheduled_date);
        const totals = {
          completed: items.filter((r) => r.done && r.done_at && within(completedDay(r.done_at as string, b))).length,
          open_planned: items.filter((r) => !r.done && inRange(r)).length,
          rolled_over: items.filter((r) => inRange(r) && Number(r.rolled_over_count) >= 1).length,
          open_unscheduled: results[4].length,
        };
        return ok(
          `${from === to ? `${weekdayOf(from)} ${from}` : `${from} – ${to}`}: ${totals.completed} completed, ${totals.open_planned} planned and still open, ${totals.rolled_over} rolled over, ${totals.open_unscheduled} open in lists.`,
          { from, to, today: b.today, timezone: b.timezone, days, lists, totals, truncated },
        );
      } catch (err) {
        return toolError(err, "load the summary data");
      }
    },
  );

  server.registerTool(
    "list_summary_templates",
    {
      title: "List summary formats",
      description: `The user's saved summary formats (name and instructions: how they want a summary written). Follow the named one exactly when writing a summary. ${DATA_NOTICE}`,
      annotations: { ...READ_ONLY, title: "List summary formats" },
    },
    async () => {
      try {
        const rows = must(await supabase.from("summary_templates").select("id, name, instructions, updated_at").order("name")) as Row[];
        const templates = rows.map((r) => ({ id: r.id as string, name: r.name as string, instructions: r.instructions as string }));
        return ok(
          templates.length
            ? `${templates.length} saved formats: ${templates.map((t) => quoted(t.name)).join(", ")}.`
            : "No saved summary formats yet. save_summary_template creates one.",
          { templates },
        );
      } catch (err) {
        return toolError(err, "load the summary formats");
      }
    },
  );
}
