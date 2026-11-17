"use client";

import { Trash2 } from "lucide-react";
import type { DeleteScope } from "@/hooks/planner/actions";

interface DeleteSectionProps {
  recurring: boolean;
  confirming: boolean;
  setConfirming: (value: boolean) => void;
  onDelete: (scope: DeleteScope) => void;
}

/** Two-step, in-page delete (never a native confirm dialog). */
export function DeleteSection({ recurring, confirming, setConfirming, onDelete }: DeleteSectionProps) {
  const button = "rounded-xl px-3 py-2 text-sm transition-colors duration-150 pointer-coarse:min-h-11";

  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className={`${button} inline-flex items-center gap-2 self-start text-ink-muted hover:bg-card-hover hover:text-ink`}
      >
        <Trash2 size={15} aria-hidden /> Delete task
      </button>
    );
  }

  return (
    <div role="group" aria-label="Confirm delete" className="flex flex-col gap-2 rounded-2xl bg-warn-soft p-3 text-warn-ink">
      <p className="text-sm">{recurring ? "Delete this repeating task?" : "Delete this task? This can't be undone."}</p>
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={() => setConfirming(false)} className={`${button} hover:bg-card/60`} data-autofocus>
          Cancel
        </button>
        {recurring ? (
          <>
            <button type="button" onClick={() => onDelete("this")} className={`${button} bg-card/70 font-medium hover:bg-card`}>
              This task only
            </button>
            <button type="button" onClick={() => onDelete("future")} className={`${button} bg-card/70 font-medium hover:bg-card`}>
              All future
            </button>
          </>
        ) : (
          <button type="button" onClick={() => onDelete("this")} className={`${button} bg-card/70 font-medium hover:bg-card`}>
            Delete
          </button>
        )}
      </div>
    </div>
  );
}
