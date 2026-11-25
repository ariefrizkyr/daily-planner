import { hasLabelFilter, matchesLabelFilter } from "./labels";
import type { ISODate, Label, SearchFilters, SearchHit, Task } from "./types";

export const EMPTY_FILTERS: SearchFilters = {
  status: "all",
  listIds: [],
  hasSubtasks: false,
  recurringOnly: false,
  unscheduled: false,
  from: null,
  to: null,
  labelIds: [],
  labelMode: "any",
  noLabel: false,
};

/** How many filters are set (a date range and the label choice count once each): the filter button's badge. */
export function activeFilterCount(f: SearchFilters): number {
  return [
    f.status !== "all",
    f.listIds.length > 0,
    f.hasSubtasks,
    f.recurringOnly,
    f.unscheduled,
    f.from !== null || f.to !== null,
    hasLabelFilter(f),
  ].filter(Boolean).length;
}

export const hasActiveFilters = (f: SearchFilters): boolean => activeFilterCount(f) > 0;

const inRange = (date: ISODate | null, f: SearchFilters): boolean =>
  date !== null && (!f.from || date >= f.from) && (!f.to || date <= f.to);

/**
 * In-memory equivalent of the `search_tasks` RPC (used by the demo store): the
 * hit for `task`, or null when it doesn't match. The query also looks at
 * subtask titles and notes and at the task's label names (`labels`: all of
 * the user's); the first matching subtask (preferring one scheduled inside the
 * date filter) is reported, and a scheduled subtask inside the date filter
 * lets its parent through.
 */
export function searchHit(task: Task, query: string, f: SearchFilters, labels: Label[]): SearchHit | null {
  const q = query.trim().toLowerCase();
  const labelQuery = q.replace(/^#/, "");
  const labelMatch =
    q !== "" && labels.some((l) => task.label_ids.includes(l.id) && l.name.toLowerCase().includes(labelQuery));
  const dated = f.from !== null || f.to !== null;
  const ordered = [...task.subtasks].sort((a, b) => a.position - b.position);
  const candidates = ordered.filter((s) =>
    q
      ? s.title.toLowerCase().includes(q) || s.notes_text.toLowerCase().includes(q)
      : dated && inRange(s.scheduled_date, f),
  );
  const match = candidates.find((s) => inRange(s.scheduled_date, f)) ?? candidates[0] ?? null;

  if (q && !match && !labelMatch && ![task.title, task.notes_text].some((h) => h.toLowerCase().includes(q))) return null;
  if (!matchesLabelFilter(task.label_ids, f)) return null;
  if (f.status === "open" && task.done) return null;
  if (f.status === "done" && !task.done) return null;
  if (f.listIds.length && (task.list_id === null || !f.listIds.includes(task.list_id))) return null;
  if (f.hasSubtasks && task.subtasks.length === 0) return null;
  if (f.recurringOnly && !task.recurrence_id) return null;
  if (f.unscheduled && task.scheduled_date !== null) return null;
  if (!f.unscheduled && dated && !inRange(task.scheduled_date, f) && !inRange(match?.scheduled_date ?? null, f)) {
    return null;
  }
  return {
    id: task.id,
    title: task.title,
    notes_text: task.notes_text,
    list_id: task.list_id,
    scheduled_date: task.scheduled_date,
    done: task.done,
    recurrence_id: task.recurrence_id,
    subtask: match && {
      id: match.id,
      title: match.title,
      notes_text: match.notes_text,
      scheduled_date: match.scheduled_date,
    },
    label_ids: task.label_ids,
  };
}

/**
 * The subtask a result leads to: the matching subtask when the task itself
 * (title or notes) doesn't match the query. Opening the result reveals it.
 */
export function revealedSubtask(hit: SearchHit, query: string): SearchHit["subtask"] {
  const q = query.trim().toLowerCase();
  if (!hit.subtask) return null;
  return [hit.title, hit.notes_text].some((h) => q && h.toLowerCase().includes(q)) ? null : hit.subtask;
}

export interface Snippet {
  before: string;
  match: string;
  after: string;
  source: "notes" | "subtask" | "subtaskNotes";
}

/** Context around the first match outside the title, for result rows. */
export function snippetFor(hit: SearchHit, query: string, radius = 36): Snippet | null {
  const q = query.trim().toLowerCase();
  if (!q || hit.title.toLowerCase().includes(q)) return null;
  const sources: [string, Snippet["source"]][] = [[hit.notes_text, "notes"]];
  if (hit.subtask) sources.push([hit.subtask.title, "subtask"], [hit.subtask.notes_text, "subtaskNotes"]);
  for (const [text, source] of sources) {
    const index = text.toLowerCase().indexOf(q);
    if (index === -1) continue;
    const start = Math.max(0, index - radius);
    const end = Math.min(text.length, index + q.length + radius);
    return {
      before: (start > 0 ? "…" : "") + text.slice(start, index).replace(/\s+/g, " "),
      match: text.slice(index, index + q.length),
      after: text.slice(index + q.length, end).replace(/\s+/g, " ") + (end < text.length ? "…" : ""),
      source,
    };
  }
  return null;
}
