"use client";

import { Moon } from "lucide-react";
import { useRef, useState } from "react";
import { Popover } from "@/components/ui/popover";
import { usePlanner } from "@/hooks/planner/provider";
import { formatDay } from "@/lib/dates";
import { rolloverCountLabel } from "@/lib/rules";
import type { RolloverDestination, RolloverResult } from "@/lib/types";

const DESTINATION_HINT: Record<RolloverDestination, string> = {
  next_day: "next day",
  next_working_day: "next working day",
  brain_dump: "unscheduled",
};

const secondary = "rounded-xl px-3 py-2 text-sm text-ink-muted hover:bg-card-hover hover:text-ink";

/** "Close day" on today: previews (dry run) what will move (tasks and scheduled subtasks), then confirms in place. */
export function CloseDayButton() {
  const { previewCloseDay, closeDay, notify } = usePlanner();
  const anchorRef = useRef<HTMLButtonElement>(null);
  const [preview, setPreview] = useState<RolloverResult | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const openPreview = async () => {
    setOpen(true);
    setPreview(null);
    try {
      setPreview(await previewCloseDay());
    } catch {
      setOpen(false);
      notify("Couldn't check which tasks would move");
    }
  };

  const confirm = async () => {
    setBusy(true);
    await closeDay();
    setBusy(false);
    setOpen(false);
  };

  const where = preview?.to_date ? formatDay(preview.to_date, "EEE d MMM") : "Brain Dump";

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        onClick={() => (open ? setOpen(false) : void openPreview())}
        aria-expanded={open}
        className="inline-flex h-8 shrink-0 items-center whitespace-nowrap gap-1.5 rounded-full border border-line px-3 text-xs text-ink-muted transition-colors duration-150 hover:bg-card hover:text-ink pointer-coarse:h-11"
      >
        <Moon size={13} aria-hidden /> Close day
      </button>
      <Popover anchorRef={anchorRef} open={open} onClose={() => setOpen(false)} label="Close day" align="end" className="w-72">
        <div className="p-2">
          {!preview ? (
            <p className="text-sm text-ink-muted">Checking open items…</p>
          ) : preview.moved === 0 ? (
            <p className="text-sm">All clear: nothing open to move.</p>
          ) : (
            <>
              <p className="text-sm">
                <strong className="font-medium">{rolloverCountLabel(preview)}</strong>{" "}
                → <strong className="font-medium">{where}</strong>{" "}
                <span className="text-ink-muted">({DESTINATION_HINT[preview.destination]})</span>
              </p>
              {preview.from_dates.length > 1 && (
                <p className="mt-1 text-xs text-ink-muted">
                  Includes {preview.moved_subtasks.length > 0 ? "items" : "tasks"} from {preview.from_dates.length} days, starting {formatDay(preview.from_dates[0], "d MMM")}.
                </p>
              )}
            </>
          )}
          {preview && (
            <div className="mt-3 flex justify-end gap-2">
              <button type="button" onClick={() => setOpen(false)} className={secondary}>
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={confirm}
                data-autofocus
                className="rounded-xl bg-accent px-3 py-2 text-sm font-medium text-accent-ink disabled:opacity-60"
              >
                {busy ? "Closing…" : "Close day"}
              </button>
            </div>
          )}
        </div>
      </Popover>
    </>
  );
}
