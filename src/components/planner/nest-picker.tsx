"use client";

import { ChevronLeft } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { isTempId } from "@/hooks/planner/actions";
import { usePlannerState } from "@/hooks/planner/provider";
import { relativeDayLabel } from "@/lib/dates";
import type { Task } from "@/lib/types";

const MAX_RESULTS = 40;

interface NestPickerProps {
  /** The task that will become a subtask. */
  task: Task;
  onPick: (parent: Task) => void;
  onBack: () => void;
}

/** Searchable list of open tasks to nest `task` under: the non-drag way to make a subtask. */
export function NestPicker({ task, onPick, onBack }: NestPickerProps) {
  const { tasks, lists, today } = usePlannerState();
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();

  useEffect(() => inputRef.current?.focus(), []);

  const needle = query.trim().toLowerCase();
  const matches = useMemo(() => {
    // Today and later first, then unscheduled, then overdue.
    const rank = (t: Task) => (t.scheduled_date === null ? 1 : today && t.scheduled_date < today ? 2 : 0);
    return Object.values(tasks)
      .filter((t) => t.id !== task.id && !t.done && !isTempId(t.id) && t.title.toLowerCase().includes(needle))
      .sort(
        (a, b) =>
          rank(a) - rank(b) || (a.scheduled_date ?? "").localeCompare(b.scheduled_date ?? "") || a.position - b.position,
      )
      .slice(0, MAX_RESULTS);
  }, [tasks, task.id, today, needle]);

  const whereIs = (t: Task) => {
    if (t.scheduled_date) return today ? relativeDayLabel(t.scheduled_date, today) : t.scheduled_date;
    const list = lists.find((l) => l.id === t.list_id);
    return list ? `${list.emoji ? `${list.emoji} ` : ""}${list.name}` : "Unscheduled";
  };

  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        onClick={onBack}
        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[15px] text-ink-muted transition-colors duration-150 hover:bg-card-hover pointer-coarse:min-h-11"
      >
        <ChevronLeft size={16} aria-hidden /> Back
      </button>
      <div className="px-1">
        <label htmlFor={inputId} className="sr-only">
          Find a task to add “{task.title}” to
        </label>
        <input
          ref={inputRef}
          id={inputId}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Make a subtask of…"
          autoComplete="off"
          className="field w-full"
        />
      </div>
      <ul aria-label="Open tasks" className="mt-1 flex max-h-64 flex-col overflow-y-auto overscroll-contain">
        {matches.map((t) => (
          <li key={t.id}>
            <button
              type="button"
              onClick={() => onPick(t)}
              className="flex w-full flex-col rounded-xl px-3 py-2 text-left transition-colors duration-150 hover:bg-card-hover pointer-coarse:min-h-11"
            >
              <span className="w-full truncate text-[15px] text-ink">{t.title}</span>
              <span className="w-full truncate text-xs text-ink-faint">{whereIs(t)}</span>
            </button>
          </li>
        ))}
        {matches.length === 0 && <li className="px-3 py-3 text-sm text-ink-faint">No open tasks match.</li>}
      </ul>
    </div>
  );
}
