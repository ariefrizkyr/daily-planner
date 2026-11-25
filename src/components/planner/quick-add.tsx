"use client";

import { Plus } from "lucide-react";
import { useId, useRef } from "react";
import { useLabelEntry } from "@/components/labels/use-label-entry";
import { usePlanner } from "@/hooks/planner/provider";
import type { ContainerTarget } from "@/lib/rules";

/** "Add a task" row: Enter adds and keeps focus for the next one; `#` attaches labels. */
export function QuickAdd({ target, label }: { target: ContainerTarget; label: string }) {
  const { createTask } = usePlanner();
  const rowRef = useRef<HTMLDivElement>(null);
  const entry = useLabelEntry(rowRef);
  const id = useId();

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const { title, labelIds } = entry.take();
        if (!title) return;
        void createTask(target, title, labelIds);
        entry.reset();
      }}
      className="field-ring field-ring-quiet flex flex-col bg-card/70 focus-within:bg-card hover:bg-card"
    >
      <div ref={rowRef} className="flex h-10 items-center gap-2.5 px-3 pointer-coarse:h-11">
        <Plus size={16} className="shrink-0 text-ink-faint" aria-hidden />
        <label htmlFor={id} className="sr-only">
          {label}
        </label>
        <input
          id={id}
          {...entry.inputProps}
          onKeyDown={(e) => {
            if (entry.handleKey(e)) return;
            if (e.key === "Escape") {
              entry.reset();
              e.currentTarget.blur();
            }
          }}
          placeholder="Add a task"
          autoComplete="off"
          enterKeyHint="done"
          className="field-input"
        />
      </div>
      {entry.chips && <div className="px-3 pb-2 pl-[2.35rem]">{entry.chips}</div>}
      {entry.suggestionsPopover}
    </form>
  );
}
