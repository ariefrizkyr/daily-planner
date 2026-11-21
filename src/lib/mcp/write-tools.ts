import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import { must, type Row } from "@/lib/data/rows";
import { notesToText } from "@/lib/notes";
import { markdownToNotes } from "@/lib/notes-markdown";
import { dateArg, fail, ok, resolveDateFor, taskIdArg, titleCheckArg, toolError, type McpContext } from "./context";

// Every write goes through one RPC from migration 0008 that checks the title,
// applies the change with the planner's own rules and logs it (with an undo
// snapshot) in the same transaction, using the user's RLS-scoped client.
// None of them deletes anything. Clients ask the user before running a tool
// that isn't read-only, so the arguments are chosen to read well in that prompt.

const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

const CONFIRM =
  "Only after the user confirmed this exact change. Changes are listed in DayDitto (Settings → MCP → Activity), where the user can undo them.";

const subtaskIdArg = z.uuid().describe("Subtask id (from get_task, or a subtask item of list_tasks / search_tasks)");
const notesArg = z
  .string()
  .max(20000)
  .describe("Markdown: paragraphs, **bold**, _italic_, <u>underline</u>, ~~strike~~, [links](https://…), - bullet and 1. numbered lists (indent to nest)");

/** Tiptap JSON plus the plain text the app derives from it. */
function notesFrom(markdown: string) {
  const doc = markdownToNotes(markdown);
  return { notes: doc, notes_text: notesToText(doc) };
}

async function write(ctx: McpContext, rpc: string, params: Record<string, unknown>, action: string): Promise<CallToolResult> {
  try {
    const data = must(await ctx.supabase.rpc(rpc, { p_client: await ctx.clientName(), ...params })) as Row;
    const summary = String(data.summary ?? "Done");
    return data.changed === false
      ? ok(`Nothing changed: ${summary}.`, data)
      : ok(`${summary}. The user can undo this in DayDitto → Settings → MCP.`, data);
  } catch (err) {
    return toolError(err, action);
  }
}

export function registerWriteTools(server: McpServer, ctx: McpContext) {
  server.registerTool(
    "create_task",
    {
      title: "Create a task",
      description: `Creates a task at the end of a day (date) or, unscheduled, at the end of a list (list_id, default Brain Dump); never both. Optional notes and subtasks. ${CONFIRM}`,
      inputSchema: z.object({
        title: z.string().trim().min(1).max(500).describe("The task's title"),
        date: dateArg.optional().describe("Schedule it on this day (YYYY-MM-DD, today or tomorrow)"),
        list_id: z.uuid().optional().describe("Or file it unscheduled in this list (from list_lists); Brain Dump when neither is given"),
        notes_markdown: notesArg.optional(),
        subtasks: z.array(z.string().trim().min(1).max(500)).max(50).optional().describe("Subtask titles, in order"),
      }),
      annotations: { ...WRITE, idempotentHint: false, title: "Create a task" },
    },
    async (args) => {
      if (args.date && args.list_id) return fail("Pass either date or list_id, not both");
      const notes = args.notes_markdown ? notesFrom(args.notes_markdown) : { notes: null, notes_text: "" };
      return write(
        ctx,
        "mcp_create_task",
        {
          p_title: args.title,
          p_date: await resolveDateFor(ctx, args.date),
          p_list: args.list_id ?? null,
          p_notes: notes.notes,
          p_notes_text: notes.notes_text,
          p_subtasks: args.subtasks ?? [],
        },
        "create the task",
      );
    },
  );

  server.registerTool(
    "add_subtask",
    {
      title: "Add a subtask",
      description: `Adds a subtask at the end of a task's subtasks, optionally on its own day (not for repeating tasks) and with notes. With "complete parent when all subtasks are done" on, adding an open subtask reopens a done task. ${CONFIRM}`,
      inputSchema: z.object({
        task_id: taskIdArg,
        task_title: titleCheckArg("task"),
        title: z.string().trim().min(1).max(500).describe("The new subtask's title"),
        date: dateArg.optional().describe("Give the subtask its own day"),
        notes_markdown: notesArg.optional(),
      }),
      annotations: { ...WRITE, idempotentHint: false, title: "Add a subtask" },
    },
    async (args) => {
      const notes = args.notes_markdown ? notesFrom(args.notes_markdown) : { notes: null, notes_text: "" };
      return write(
        ctx,
        "mcp_add_subtask",
        {
          p_task: args.task_id,
          p_task_title: args.task_title,
          p_title: args.title,
          p_date: await resolveDateFor(ctx, args.date),
          p_notes: notes.notes,
          p_notes_text: notes.notes_text,
        },
        "add the subtask",
      );
    },
  );

  server.registerTool(
    "schedule_task",
    {
      title: "Schedule or unschedule a task",
      description: `Moves a task to the end of a day, or with date null unschedules it into a list: list_id if given, else the list it's in, else Brain Dump. A scheduled task has no list. Moving one occurrence of a repeating task detaches it from its series. ${CONFIRM}`,
      inputSchema: z.object({
        task_id: taskIdArg,
        task_title: titleCheckArg("task"),
        date: dateArg.nullable().describe("The new day, or null to unschedule"),
        list_id: z.uuid().optional().describe("With date null: the list to file it in"),
      }),
      annotations: { ...WRITE, idempotentHint: true, title: "Schedule or unschedule a task" },
    },
    async (args) => {
      if (args.date !== null && args.list_id) return fail("list_id only goes with date null (unscheduling)");
      return write(
        ctx,
        "mcp_place_task",
        {
          p_tool: "schedule_task",
          p_task: args.task_id,
          p_task_title: args.task_title,
          p_date: await resolveDateFor(ctx, args.date),
          p_list: args.list_id ?? null,
        },
        "schedule the task",
      );
    },
  );

  server.registerTool(
    "schedule_subtask",
    {
      title: "Schedule or unschedule a subtask",
      description: `Gives a subtask its own day (at the end of that day) or, with date null, removes it; the subtask stays under its task either way. Subtasks of repeating tasks can't have their own day. ${CONFIRM}`,
      inputSchema: z.object({
        subtask_id: subtaskIdArg,
        subtask_title: titleCheckArg("subtask"),
        date: dateArg.nullable().describe("The subtask's day, or null to unschedule it"),
      }),
      annotations: { ...WRITE, idempotentHint: true, title: "Schedule or unschedule a subtask" },
    },
    async (args) =>
      write(
        ctx,
        "mcp_schedule_subtask",
        {
          p_subtask: args.subtask_id,
          p_subtask_title: args.subtask_title,
          p_date: await resolveDateFor(ctx, args.date),
        },
        "schedule the subtask",
      ),
  );

  server.registerTool(
    "move_task_to_list",
    {
      title: "Move a task to a list",
      description: `Files a task unscheduled at the end of a list (it leaves its day if it had one). ${CONFIRM}`,
      inputSchema: z.object({
        task_id: taskIdArg,
        task_title: titleCheckArg("task"),
        list_id: z.uuid().describe("The target list (from list_lists)"),
      }),
      annotations: { ...WRITE, idempotentHint: true, title: "Move a task to a list" },
    },
    async (args) =>
      write(
        ctx,
        "mcp_place_task",
        { p_tool: "move_task_to_list", p_task: args.task_id, p_task_title: args.task_title, p_date: null, p_list: args.list_id },
        "move the task",
      ),
  );

  server.registerTool(
    "complete_task",
    {
      title: "Complete or reopen a task",
      description: `Checks (done true, the default) or unchecks a task, like in the app: completing an unscheduled task also moves it to today. When the user's settings require finishing subtasks first, a task with open subtasks is refused ("Finish the subtasks first"). ${CONFIRM}`,
      inputSchema: z.object({
        task_id: taskIdArg,
        task_title: titleCheckArg("task"),
        done: z.boolean().default(true).describe("true completes, false reopens"),
      }),
      annotations: { ...WRITE, idempotentHint: true, title: "Complete or reopen a task" },
    },
    async (args) =>
      write(
        ctx,
        "mcp_complete_task",
        { p_task: args.task_id, p_task_title: args.task_title, p_done: args.done },
        "complete the task",
      ),
  );

  server.registerTool(
    "complete_subtask",
    {
      title: "Complete or reopen a subtask",
      description: `Checks (done true, the default) or unchecks a subtask. With "complete parent when all subtasks are done" on, the last open subtask completes its task and unchecking one reopens a done task; the result says so. ${CONFIRM}`,
      inputSchema: z.object({
        subtask_id: subtaskIdArg,
        subtask_title: titleCheckArg("subtask"),
        done: z.boolean().default(true).describe("true completes, false reopens"),
      }),
      annotations: { ...WRITE, idempotentHint: true, title: "Complete or reopen a subtask" },
    },
    async (args) =>
      write(
        ctx,
        "mcp_complete_subtask",
        { p_subtask: args.subtask_id, p_subtask_title: args.subtask_title, p_done: args.done },
        "complete the subtask",
      ),
  );

  server.registerTool(
    "update_task",
    {
      title: "Rename a task or edit its notes",
      description: `Changes a task's title and/or notes: notes_markdown replaces the notes, append_notes_markdown adds to the end (use one of them). For a repeating task this changes only this occurrence. ${CONFIRM}`,
      inputSchema: z.object({
        task_id: taskIdArg,
        task_title: titleCheckArg("task"),
        title: z.string().trim().min(1).max(500).optional().describe("The new title"),
        notes_markdown: notesArg.optional().describe("Replaces the notes (an empty string clears them). Markdown as in create_task"),
        append_notes_markdown: notesArg.optional().describe("Added after the existing notes. Markdown as in create_task"),
      }),
      annotations: { ...WRITE, idempotentHint: false, title: "Rename a task or edit its notes" },
    },
    async (args) => {
      if (args.notes_markdown !== undefined && args.append_notes_markdown !== undefined) {
        return fail("Use either notes_markdown or append_notes_markdown, not both");
      }
      if (args.title === undefined && args.notes_markdown === undefined && args.append_notes_markdown === undefined) {
        return fail("Nothing to change: give title, notes_markdown or append_notes_markdown");
      }
      const markdown = args.notes_markdown ?? args.append_notes_markdown;
      const notes = markdown === undefined ? { notes: null, notes_text: "" } : notesFrom(markdown);
      return write(
        ctx,
        "mcp_update_task",
        {
          p_task: args.task_id,
          p_task_title: args.task_title,
          p_title: args.title ?? null,
          p_notes: notes.notes,
          p_notes_text: notes.notes_text,
          p_notes_mode: args.notes_markdown !== undefined ? "replace" : args.append_notes_markdown !== undefined ? "append" : null,
        },
        "update the task",
      );
    },
  );

  server.registerTool(
    "save_summary_template",
    {
      title: "Save a summary format",
      description: `Saves how the user wants a summary written (sections, tone, length, emoji…) under a name, replacing the format with the same name. Use it when the user asks to remember a format; list_summary_templates reads them back. ${CONFIRM}`,
      inputSchema: z.object({
        name: z.string().trim().min(1).max(80).describe("A short name, e.g. Daily standup"),
        instructions: z.string().trim().min(1).max(4000).describe("The format, in the user's words or a clear template"),
      }),
      annotations: { ...WRITE, idempotentHint: true, title: "Save a summary format" },
    },
    async (args) =>
      write(ctx, "mcp_save_summary_template", { p_name: args.name, p_instructions: args.instructions }, "save the summary format"),
  );
}
