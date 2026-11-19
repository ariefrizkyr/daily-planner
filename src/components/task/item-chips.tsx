"use client";

import { AlignLeft } from "lucide-react";
import { usePlannerState } from "@/hooks/planner/provider";
import { shortDayLabel } from "@/lib/dates";
import type { Subtask } from "@/lib/types";

/** "↻ n": rolled over n times; gently highlighted from 3 on. */
export function RolloverBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span title={`Rolled over ${count}×`} className={count >= 3 ? "rounded-full bg-warn-soft px-1.5 text-warn-ink" : ""}>
      ↻ {count}
    </span>
  );
}

/** Small indicators of a subtask row: notes, its own day, rollovers. Nothing for a plain subtask. */
export function SubtaskChips({ subtask }: { subtask: Subtask }) {
  const { today } = usePlannerState();
  return (
    <>
      {subtask.notes_text && <AlignLeft size={12} className="shrink-0 text-ink-faint" aria-label="Has notes" />}
      {subtask.scheduled_date && (
        <span className="shrink-0 whitespace-nowrap rounded-full bg-accent-soft px-1.5 text-[11px] leading-[18px] text-ink-muted">
          <span className="sr-only">Scheduled </span>
          {shortDayLabel(subtask.scheduled_date, today)}
        </span>
      )}
      {subtask.rolled_over_count > 0 && (
        <span className="shrink-0 text-[11px] text-ink-faint">
          <RolloverBadge count={subtask.rolled_over_count} />
        </span>
      )}
    </>
  );
}
