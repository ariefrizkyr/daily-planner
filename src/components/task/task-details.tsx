"use client";

import { Repeat, X } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { LabelsField } from "@/components/labels/labels-field";
import { CheckButton } from "@/components/ui/check-button";
import { IconButton } from "@/components/ui/icon-button";
import { usePlanner, usePlannerState, useTask, useWeekStart } from "@/hooks/planner/provider";
import { useFocusTrap } from "@/hooks/use-focus-trap";
import { SUBTASKS_OPEN_MESSAGE } from "@/lib/errors";
import { completionBlocked, isMissedOccurrence } from "@/lib/rules";
import { DEFAULT_WORK_DAYS, type Task } from "@/lib/types";
import { DeleteSection } from "./delete-section";
import { NotesEditor } from "./notes-editor";
import { RepeatPicker } from "./repeat-picker";
import { SubtaskList } from "./subtask-list";
import { TaskMetaFields } from "./task-meta-fields";
import { TitleField } from "./title-field";

/**
 * Task details: a centered modal on desktop, a full-screen sheet on mobile.
 * Popovers inside (date, lists) are portaled, so the scrolling body never clips them.
 */
export function TaskDetails() {
  const { openTaskId, openSubtaskId } = usePlannerState();
  const task = useTask(openTaskId);
  if (!task) return null;
  return <DetailsDialog key={task.id} task={task} focusSubtaskId={openSubtaskId} />;
}

function DetailsDialog({ task, focusSubtaskId }: { task: Task; focusSubtaskId: string | null }) {
  const { openTask, toggleDone, updateTask, updateNotes, setRepeat, applyToFuture, deleteTask, moveTo } = usePlanner();
  const { recurrences, lists, today, settings } = usePlannerState();
  const weekStart = useWeekStart();
  const panelRef = useRef<HTMLDivElement>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [scopePrompt, setScopePrompt] = useState(false);
  const close = useCallback(() => openTask(null), [openTask]);
  useFocusTrap(panelRef, true, close);

  const recurrence = task.recurrence_id ? (recurrences[task.recurrence_id] ?? null) : null;
  const brainDump = lists.find((l) => l.is_default);
  const editedRecurring = () => recurrence && setScopePrompt(true);

  return (
    <div className="fixed inset-0 z-40 flex md:items-center md:justify-center md:p-6">
      <div aria-hidden className="absolute inset-0 animate-fade-in bg-ink/15 backdrop-blur-[2px]" onClick={close} />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={`Task: ${task.title}`}
        tabIndex={-1}
        className="relative flex h-full w-full animate-dialog-in flex-col bg-card shadow-lift focus:outline-none md:h-auto md:max-h-[85vh] md:max-w-[720px] md:rounded-2xl md:border md:border-line"
      >
        <div className="flex h-14 shrink-0 items-center gap-2 border-b border-line px-4">
          <CheckButton
            checked={task.done}
            onToggle={() => toggleDone(task.id)}
            label={task.done ? "Mark as not done" : "Complete task"}
            blocked={completionBlocked(task, settings) ? SUBTASKS_OPEN_MESSAGE : undefined}
          />
          <span className={`ml-2 text-sm ${task.done ? "text-done-ink" : "text-ink-muted"}`}>
            {task.done ? "Done" : "Open"}
          </span>
          {recurrence && (
            <span className="inline-flex items-center gap-1 text-xs text-ink-faint">
              <Repeat size={12} aria-hidden /> Repeating
              {today && isMissedOccurrence(task, today) && " · missed"}
            </span>
          )}
          <IconButton label="Close" onClick={close} className="ml-auto">
            <X size={18} aria-hidden />
          </IconButton>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto overscroll-contain px-5 py-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] md:flex-auto md:px-6 md:pb-6">
          <TitleField
            value={task.title}
            done={task.done}
            onSave={(title) => {
              void updateTask(task.id, { title });
              editedRecurring();
            }}
          />

          {task.rolled_over_count >= 3 && !task.done && (
            <div className="flex flex-col gap-2 rounded-2xl bg-warn-soft p-3 text-sm text-warn-ink">
              <p>Rolled over {task.rolled_over_count}×: still relevant?</p>
              <div className="flex flex-wrap gap-2">
                {brainDump && (
                  <button
                    type="button"
                    onClick={() => moveTo(task.id, { kind: "list", listId: brainDump.id })}
                    className="rounded-xl bg-card/70 px-3 py-1.5 hover:bg-card"
                  >
                    Move to {brainDump.name}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setConfirmingDelete(true)}
                  className="rounded-xl bg-card/70 px-3 py-1.5 hover:bg-card"
                >
                  Delete
                </button>
              </div>
            </div>
          )}

          {scopePrompt && recurrence && (
            <div role="group" aria-label="Apply changes to" className="flex flex-col gap-2 rounded-2xl bg-accent-soft p-3 text-sm">
              <p>You edited a repeating task. Apply the changes to:</p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setScopePrompt(false)}
                  className="rounded-xl bg-card/80 px-3 py-1.5 hover:bg-card"
                >
                  This task only
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setScopePrompt(false);
                    void applyToFuture(task.id);
                  }}
                  className="rounded-xl bg-card/80 px-3 py-1.5 font-medium hover:bg-card"
                >
                  This and future
                </button>
              </div>
            </div>
          )}

          <div className="flex flex-col gap-2.5">
            <TaskMetaFields task={task} />
            <LabelsField task={task} onChanged={editedRecurring} />
            {today && (
              <RepeatPicker
                key={recurrence ? `${recurrence.id}:${recurrence.rrule}:${recurrence.until}` : "none"}
                recurrence={recurrence}
                anchorDate={task.scheduled_date ?? today}
                workDays={settings?.work_days ?? DEFAULT_WORK_DAYS}
                today={today}
                weekStart={weekStart}
                onApply={(config) => setRepeat(task.id, config)}
              />
            )}
          </div>

          <section aria-label="Notes">
            <NotesEditor
              content={task.notes}
              onSave={(doc) => {
                void updateNotes(task.id, doc);
                editedRecurring();
              }}
            />
          </section>

          <SubtaskList task={task} focusId={focusSubtaskId} />

          <DeleteSection
            recurring={Boolean(recurrence)}
            confirming={confirmingDelete}
            setConfirming={setConfirmingDelete}
            onDelete={(scope) => {
              close();
              void deleteTask(task.id, scope);
            }}
          />
        </div>
      </div>
    </div>
  );
}
