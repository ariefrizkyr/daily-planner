"use client";

import { Plus, Tag } from "lucide-react";
import { useRef, useState } from "react";
import { Popover } from "@/components/ui/popover";
import { usePlanner, usePlannerState } from "@/hooks/planner/provider";
import { labelsOf } from "@/lib/labels";
import type { Task } from "@/lib/types";
import { LabelChip } from "./label-chip";
import { LabelPicker } from "./label-picker";

/** The labels in the task details and the picker that edits them. */
export function useTaskLabelEditing(task: Task, onChanged?: () => void) {
  const { toggleTaskLabel, createLabel } = usePlanner();
  return {
    toggle: (labelId: string) => {
      void toggleTaskLabel(task.id, labelId);
      onChanged?.();
    },
    create: async (name: string) => {
      const label = await createLabel(name);
      if (!label) return;
      void toggleTaskLabel(task.id, label.id);
      onChanged?.();
    },
  };
}

/**
 * Labels row of the task details: the chips (each removable) and "Add label",
 * which opens the type-to-filter picker. `onChanged` runs after every change
 * (a repeating task then asks whether it applies to the future ones too).
 */
export function LabelsField({ task, onChanged }: { task: Task; onChanged: () => void }) {
  const { labels } = usePlannerState();
  const { toggle, create } = useTaskLabelEditing(task, onChanged);
  const anchorRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const chips = labelsOf(task.label_ids, labels);

  return (
    <div className="flex items-start gap-2 text-sm text-ink-muted">
      <Tag size={15} aria-hidden className="mt-3 shrink-0" />
      <span className="w-16 shrink-0 pt-2.5" id="task-labels-label">
        Labels
      </span>
      <div role="group" aria-labelledby="task-labels-label" className="flex min-h-10 min-w-0 flex-1 flex-wrap items-center gap-1.5 py-1.5">
        {chips.map((label) => (
          <LabelChip key={label.id} label={label} size="md" onRemove={() => toggle(label.id)} />
        ))}
        <button
          ref={anchorRef}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs leading-5 text-ink-muted transition-colors duration-150 hover:bg-card-hover hover:text-ink pointer-coarse:min-h-11"
        >
          <Plus size={13} aria-hidden /> {chips.length ? "Edit" : "Add label"}
        </button>
      </div>
      <Popover anchorRef={anchorRef} open={open} onClose={() => setOpen(false)} label="Labels" className="w-72">
        <LabelPicker
          selected={task.label_ids}
          onToggle={toggle}
          onCreate={(name) => void create(name)}
          label={`Labels of “${task.title}”`}
        />
      </Popover>
    </div>
  );
}
