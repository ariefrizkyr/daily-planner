"use client";

import { CalendarDays, Folder } from "lucide-react";
import { useRef, useState } from "react";
import { ListLabel } from "@/components/planner/list-label";
import { DatePicker } from "@/components/ui/date-picker";
import { Popover } from "@/components/ui/popover";
import { usePlanner, usePlannerState } from "@/hooks/planner/provider";
import { relativeDayLabel } from "@/lib/dates";
import type { Task } from "@/lib/types";

const field =
  "h-10 min-w-0 flex-1 rounded-xl border border-line bg-bg px-2.5 text-left text-base text-ink focus:border-accent focus:outline-none md:text-sm pointer-coarse:h-11";

/**
 * List and date rows of the task details. Only unscheduled tasks belong to a
 * list; scheduled ones offer "Unschedule to…" instead.
 */
export function TaskMetaFields({ task }: { task: Task }) {
  const { lists, today } = usePlannerState();
  const { moveTo } = usePlanner();
  const dateRef = useRef<HTMLButtonElement>(null);
  const unscheduleRef = useRef<HTMLButtonElement>(null);
  const [picking, setPicking] = useState<"date" | "list" | null>(null);
  const close = () => setPicking(null);

  return (
    <div className="flex flex-col gap-2.5">
      {task.list_id !== null && (
        <label className="flex items-center gap-2 text-sm text-ink-muted">
          <Folder size={15} aria-hidden />
          <span className="w-16 shrink-0">List</span>
          <select
            value={task.list_id}
            onChange={(e) => void moveTo(task.id, { kind: "list", listId: e.target.value })}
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
      )}

      <div className="flex items-center gap-2 text-sm text-ink-muted">
        <CalendarDays size={15} aria-hidden />
        <span className="w-16 shrink-0" id="task-date-label">
          {task.scheduled_date ? "Scheduled" : "Date"}
        </span>
        <button
          ref={dateRef}
          type="button"
          aria-labelledby="task-date-label"
          aria-haspopup="dialog"
          aria-expanded={picking === "date"}
          onClick={() => setPicking((v) => (v === "date" ? null : "date"))}
          className={field}
        >
          {task.scheduled_date && today ? relativeDayLabel(task.scheduled_date, today) : "Unscheduled"}
        </button>
        {task.scheduled_date && (
          <button
            ref={unscheduleRef}
            type="button"
            aria-haspopup="dialog"
            aria-expanded={picking === "list"}
            onClick={() => setPicking((v) => (v === "list" ? null : "list"))}
            className="shrink-0 rounded-xl px-2.5 py-2 text-sm text-ink-muted hover:bg-card-hover hover:text-ink pointer-coarse:min-h-11"
          >
            Unschedule to…
          </button>
        )}
        <Popover anchorRef={dateRef} open={picking === "date"} onClose={close} label="Pick a date">
          {today && (
            <DatePicker
              value={task.scheduled_date}
              today={today}
              onChange={(date) => {
                close();
                void moveTo(task.id, { kind: "day", date });
              }}
            />
          )}
        </Popover>
        <Popover anchorRef={unscheduleRef} open={picking === "list"} onClose={close} label="Unschedule to list" align="end" className="w-60">
          <div className="flex flex-col">
            {lists.map((list) => (
              <button
                key={list.id}
                type="button"
                onClick={() => {
                  close();
                  void moveTo(task.id, { kind: "list", listId: list.id });
                }}
                className="flex w-full items-center rounded-xl px-3 py-2 text-left text-[15px] text-ink transition-colors duration-150 hover:bg-card-hover pointer-coarse:min-h-11"
              >
                <ListLabel list={list} />
              </button>
            ))}
          </div>
        </Popover>
      </div>
    </div>
  );
}
