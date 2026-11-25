import { addDays, DEFAULT_WEEK_START, isoWeekday } from "../dates";
import { notesToText } from "../notes";
import { POSITION_STEP } from "../position";
import {
  DEFAULT_WORK_DAYS,
  type Label,
  type NotesDoc,
  type PlannerList,
  type Recurrence,
  type Subtask,
  type Task,
  type UserSettings,
} from "../types";

export interface LocalData {
  lists: PlannerList[];
  labels: Label[];
  tasks: Task[];
  recurrences: Recurrence[];
  settings: UserSettings;
}

const text = (value: string, marks?: NotesDoc["marks"]): NotesDoc => ({ type: "text", text: value, marks });
const para = (...content: NotesDoc[]): NotesDoc => ({ type: "paragraph", content });
const item = (...content: NotesDoc[]): NotesDoc => ({ type: "listItem", content });
const bullets = (...items: NotesDoc[]): NotesDoc => ({ type: "bulletList", content: items });
const ordered = (...items: NotesDoc[]): NotesDoc => ({ type: "orderedList", attrs: { start: 1 }, content: items });

const WEEKDAY_CODES = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];

/** Demo content relative to `today`, so the board always looks lived-in. */
export function createSeed(today: string): LocalData {
  const now = new Date().toISOString();
  const ids = {
    brainDump: "list-brain-dump",
    work: "list-work",
    personal: "list-personal",
    reading: "list-reading",
  };
  const lists: PlannerList[] = [
    { id: ids.brainDump, name: "Brain Dump", emoji: "🧠", color: null, is_default: true, position: 0 },
    { id: ids.work, name: "Work", emoji: "💼", color: "sky", is_default: false, position: 1 },
    { id: ids.personal, name: "Personal", emoji: "🌿", color: "sage", is_default: false, position: 2 },
    { id: ids.reading, name: "Reading", emoji: "📚", color: "lavender", is_default: false, position: 3 },
  ];
  const labelIds = { deepWork: "label-deep-work", errands: "label-errands", waiting: "label-waiting" };
  const labels: Label[] = [
    { id: labelIds.deepWork, name: "Deep work", color: "sky", position: POSITION_STEP },
    { id: labelIds.errands, name: "Errands", color: "clay", position: 2 * POSITION_STEP },
    { id: labelIds.waiting, name: "Waiting", color: "lavender", position: 3 * POSITION_STEP },
  ];

  let counter = 0;
  // Pass `list_id` for unscheduled tasks, `scheduled_date` for scheduled ones.
  const task = (partial: Partial<Task> & Pick<Task, "title">): Task => {
    counter += 1;
    const id = partial.id ?? `task-${counter}`;
    const notes = partial.notes ?? null;
    return {
      id,
      notes,
      list_id: null,
      notes_text: notesToText(notes),
      scheduled_date: null,
      position: counter * POSITION_STEP,
      done: false,
      done_at: null,
      rolled_over_count: 0,
      recurrence_id: null,
      created_at: now,
      label_ids: [],
      ...partial,
      subtasks: (partial.subtasks ?? []).map((s, i) => ({ ...s, task_id: id, position: (i + 1) * POSITION_STEP })),
    };
  };
  const sub = (id: string, title: string, done = false, extra: Partial<Subtask> = {}): Subtask => {
    const notes = extra.notes ?? null;
    return {
      id,
      task_id: "",
      title,
      done,
      position: 0,
      notes,
      notes_text: notesToText(notes),
      scheduled_date: null,
      day_position: 0,
      rolled_over_count: 0,
      ...extra,
    };
  };

  const planNotes: NotesDoc = {
    type: "doc",
    content: [
      para(text("Agenda for the "), text("quarterly", [{ type: "bold" }]), text(" planning session:")),
      ordered(
        item(para(text("Review last quarter")), bullets(item(para(text("Wins"))), item(para(text("Misses"))))),
        item(para(text("Draft goals"))),
      ),
      para(
        text("Template: "),
        text("planning doc", [
          { type: "link", attrs: { href: "https://example.com/planning", target: "_blank", rel: "noopener noreferrer nofollow" } },
        ]),
      ),
    ],
  };

  const tasks: Task[] = [
    task({
      title: "Plan the garden beds",
      list_id: ids.brainDump,
      subtasks: [
        sub("sub-6", "Measure the beds", false, {
          scheduled_date: addDays(today, -1),
          day_position: 0.5 * POSITION_STEP,
          rolled_over_count: 1,
        }),
        sub("sub-7", "Order seeds", false, {
          notes: { type: "doc", content: [para(text("Tomatoes, basil, sweet peas."))] },
          scheduled_date: today,
          day_position: 100 * POSITION_STEP,
        }),
      ],
    }),
    task({ title: "Look into a standing desk", list_id: ids.brainDump, notes: { type: "doc", content: [para(text("Budget around 400, needs a cable tray."))] } }),
    task({ title: "Call the dentist", list_id: ids.personal, label_ids: [labelIds.errands] }),
    task({ title: "Read “The Overstory”", list_id: ids.reading }),
    task({ title: "Draft the team offsite agenda", list_id: ids.work, label_ids: [labelIds.deepWork] }),
    task({
      title: "Quarterly planning prep",
      scheduled_date: today,
      notes: planNotes,
      label_ids: [labelIds.deepWork],
      subtasks: [
        sub("sub-1", "Collect metrics", true),
        sub("sub-2", "Book a room", false, {
          notes: { type: "doc", content: [para(text("Big room on the 3rd floor, needs a projector."))] },
          scheduled_date: addDays(today, 1),
          day_position: 0.5 * POSITION_STEP,
        }),
        sub("sub-3", "Send invite"),
      ],
    }),
    task({
      title: "Reply to Sam about the offsite",
      scheduled_date: today,
      done: true,
      done_at: now,
      label_ids: [labelIds.waiting],
    }),
    task({ title: "Pick up dry cleaning", scheduled_date: today, label_ids: [labelIds.errands] }),
    task({ title: "Update the onboarding checklist", scheduled_date: addDays(today, -1), rolled_over_count: 3 }),
    task({ title: "Water the herbs", scheduled_date: addDays(today, -1), done: true, done_at: now }),
    task({
      title: "Write the release notes",
      scheduled_date: addDays(today, 1),
      subtasks: [sub("sub-4", "Collect merged PRs"), sub("sub-5", "Screenshots")],
    }),
    task({ title: "Book train tickets", scheduled_date: addDays(today, 2) }),
  ];

  const recurrences: Recurrence[] = [
    {
      id: "rec-stretch",
      list_id: ids.personal,
      rrule: "FREQ=DAILY;INTERVAL=1",
      dtstart: addDays(today, -7),
      until: null,
      exdates: [],
      title: "Morning stretch",
      notes: null,
      notes_text: "",
      label_ids: [],
    },
    {
      id: "rec-review",
      list_id: ids.work,
      rrule: `FREQ=WEEKLY;INTERVAL=1;BYDAY=${WEEKDAY_CODES[isoWeekday(addDays(today, 3)) - 1]}`,
      dtstart: addDays(today, 3),
      until: null,
      exdates: [],
      title: "Weekly review",
      notes: { type: "doc", content: [bullets(item(para(text("Inbox zero"))), item(para(text("Plan next week"))))] },
      notes_text: "Inbox zero\nPlan next week",
      label_ids: [labelIds.deepWork],
    },
  ];

  const settings: UserSettings = {
    auto_rollover: false,
    rollover_destination: "next_day",
    rollover_time: "00:00",
    timezone: null,
    move_done_to_bottom: false,
    work_days: [...DEFAULT_WORK_DAYS],
    week_start: DEFAULT_WEEK_START,
    work_days_only: false,
    auto_complete_parent: true,
    require_subtasks_done: false,
    last_rollover_date: null,
    last_closed_date: null,
  };

  return { lists, labels, tasks, recurrences, settings };
}
