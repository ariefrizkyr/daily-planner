import type { SearchFilters, SearchHit, Task } from "./types";

export const EMPTY_FILTERS: SearchFilters = {
  status: "all",
  listIds: [],
  hasSubtasks: false,
  recurringOnly: false,
  unscheduled: false,
  from: null,
  to: null,
};

export function hasActiveFilters(f: SearchFilters): boolean {
  return (
    f.status !== "all" ||
    f.listIds.length > 0 ||
    f.hasSubtasks ||
    f.recurringOnly ||
    f.unscheduled ||
    f.from !== null ||
    f.to !== null
  );
}

/** In-memory equivalent of the `search_tasks` RPC (used by the demo store). */
export function matchesSearch(task: Task, query: string, f: SearchFilters): boolean {
  const q = query.trim().toLowerCase();
  if (q) {
    const haystacks = [task.title, task.notes_text, ...task.subtasks.map((s) => s.title)];
    if (!haystacks.some((h) => h.toLowerCase().includes(q))) return false;
  }
  if (f.status === "open" && task.done) return false;
  if (f.status === "done" && !task.done) return false;
  if (f.listIds.length && (task.list_id === null || !f.listIds.includes(task.list_id))) return false;
  if (f.hasSubtasks && task.subtasks.length === 0) return false;
  if (f.recurringOnly && !task.recurrence_id) return false;
  if (f.unscheduled) return task.scheduled_date === null;
  if (f.from && (!task.scheduled_date || task.scheduled_date < f.from)) return false;
  if (f.to && (!task.scheduled_date || task.scheduled_date > f.to)) return false;
  return true;
}

export function toSearchHit(task: Task): SearchHit {
  return {
    id: task.id,
    title: task.title,
    notes_text: task.notes_text,
    list_id: task.list_id,
    scheduled_date: task.scheduled_date,
    done: task.done,
    recurrence_id: task.recurrence_id,
    subtask_titles: [...task.subtasks].sort((a, b) => a.position - b.position).map((s) => s.title),
  };
}

export interface Snippet {
  before: string;
  match: string;
  after: string;
  source: "notes" | "subtask";
}

/** Context around the first match outside the title, for result rows. */
export function snippetFor(hit: SearchHit, query: string, radius = 36): Snippet | null {
  const q = query.trim().toLowerCase();
  if (!q || hit.title.toLowerCase().includes(q)) return null;
  const sources: [string, Snippet["source"]][] = [
    [hit.notes_text, "notes"],
    ...hit.subtask_titles.map((t): [string, Snippet["source"]] => [t, "subtask"]),
  ];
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
