"use client";

import { CalendarDays, Folder } from "lucide-react";
import { useRef, useState } from "react";
import { DatePicker } from "@/components/ui/date-picker";
import { Popover } from "@/components/ui/popover";
import { usePlanner, usePlannerState } from "@/hooks/planner/provider";
import { relativeDayLabel } from "@/lib/dates";
import type { Task } from "@/lib/types";

const field =
  "h-10 min-w-0 flex-1 rounded-xl border border-line bg-bg px-2.5 text-left text-base text-ink focus:border-accent focus:outline-none md:text-sm pointer-coarse:h-11";

/** List and scheduled-date rows of the task drawer. */
export function TaskMetaFields({ task, onContentEdit }: { task: Task; onContentEdit: () => void }) {
  const { lists, today } = usePlannerState();
  const { updateTask, moveTo } = usePlanner();
  const dateRef = useRef<HTMLButtonElement>(null);
  const [picking, setPicking] = useState(false);

  return (
    <div className="flex flex-col gap-2.5">
      <label className="flex items-center gap-2 text-sm text-ink-muted">
        <Folder size={15} aria-hidden />
        <span className="w-16 shrink-0">List</span>
        <select
          value={task.list_id}
          onChange={(e) => {
            void updateTask(task.id, { list_id: e.target.value });
            onContentEdit();
          }}
          className={field}
        >
          {lists.map((list) => (
            <option key={list.id} value={list.id}>
              {list.emoji ? `${list.emoji} ` : ""}
              {list.name}
            </option>
          ))}
        </select>
      </label>

      <div className="flex items-center gap-2 text-sm text-ink-muted">
        <CalendarDays size={15} aria-hidden />
        <span className="w-16 shrink-0" id="task-date-label">
          Date
        </span>
        <button
          ref={dateRef}
          type="button"
          aria-labelledby="task-date-label"
          aria-haspopup="dialog"
          aria-expanded={picking}
          onClick={() => setPicking((v) => !v)}
          className={field}
        >
          {task.scheduled_date && today ? relativeDayLabel(task.scheduled_date, today) : "Unscheduled"}
        </button>
        {task.scheduled_date && (
          <button
            type="button"
            onClick={() => moveTo(task.id, { kind: "list", listId: task.list_id })}
            className="shrink-0 rounded-xl px-2.5 py-2 text-sm text-ink-muted hover:bg-card-hover hover:text-ink"
          >
            Unschedule
          </button>
        )}
        <Popover anchorRef={dateRef} open={picking} onClose={() => setPicking(false)} label="Pick a date">
          {today && (
            <DatePicker
              value={task.scheduled_date}
              today={today}
              onChange={(date) => {
                setPicking(false);
                void moveTo(task.id, { kind: "day", date });
              }}
            />
          )}
        </Popover>
      </div>
    </div>
  );
}
