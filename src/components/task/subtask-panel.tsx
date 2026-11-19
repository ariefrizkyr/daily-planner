"use client";

import { CalendarDays } from "lucide-react";
import { useRef, useState } from "react";
import { DatePicker } from "@/components/ui/date-picker";
import { Popover } from "@/components/ui/popover";
import { usePlanner, usePlannerState, useWeekStart } from "@/hooks/planner/provider";
import { addDays, shortDayLabel } from "@/lib/dates";
import type { ISODate, Subtask, Task } from "@/lib/types";
import { NotesEditor } from "./notes-editor";
import { PromoteMenu } from "./promote-menu";

const quick = "rounded-xl bg-accent-soft/60 px-3 py-1.5 text-sm text-ink hover:bg-accent-soft pointer-coarse:min-h-11";

/** The expanded part of a subtask row in the details: its own notes, its own day, and "Promote to task". */
export function SubtaskPanel({ id, task, subtask }: { id: string; task: Task; subtask: Subtask }) {
  const { updateSubtaskNotes } = usePlanner();
  return (
    <div id={id} className="flex basis-full flex-col gap-3 pb-2 pl-8 pr-1 pt-1">
      <NotesEditor
        content={subtask.notes}
        label={`Notes for “${subtask.title}”`}
        onSave={(doc) => void updateSubtaskNotes(task.id, subtask.id, doc)}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        {task.recurrence_id ? (
          <p className="text-xs text-ink-faint">Subtasks of a repeating task stay on its day.</p>
        ) : (
          <SubtaskDateField taskId={task.id} subtask={subtask} />
        )}
        <PromoteMenu taskId={task.id} subtask={subtask} />
      </div>
    </div>
  );
}

/** A subtask's own day: Today / Tomorrow / Clear, or any date (the calendar follows "Week starts on"). */
function SubtaskDateField({ taskId, subtask }: { taskId: string; subtask: Subtask }) {
  const { scheduleSubtask } = usePlanner();
  const { today } = usePlannerState();
  const weekStart = useWeekStart();
  const anchorRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const value = subtask.scheduled_date ? shortDayLabel(subtask.scheduled_date, today) : "No date";

  const pick = (date: ISODate | null) => {
    setOpen(false);
    void scheduleSubtask(taskId, subtask.id, date);
  };

  return (
    <div className="flex min-w-0 flex-1 items-center gap-2 text-sm text-ink-muted">
      <CalendarDays size={15} aria-hidden />
      <button
        ref={anchorRef}
        type="button"
        aria-label={`Date of “${subtask.title}”: ${value}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="field min-w-0 max-w-56 flex-1 text-left"
      >
        {value}
      </button>
      <Popover anchorRef={anchorRef} open={open} onClose={() => setOpen(false)} label="Subtask date">
        {today && (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-1.5 px-1 pt-1">
              <button type="button" className={quick} onClick={() => pick(today)}>
                Today
              </button>
              <button type="button" className={quick} onClick={() => pick(addDays(today, 1))}>
                Tomorrow
              </button>
              {subtask.scheduled_date && (
                <button type="button" className={quick} onClick={() => pick(null)}>
                  Clear
                </button>
              )}
            </div>
            <DatePicker value={subtask.scheduled_date} today={today} weekStart={weekStart} onChange={pick} />
          </div>
        )}
      </Popover>
    </div>
  );
}
