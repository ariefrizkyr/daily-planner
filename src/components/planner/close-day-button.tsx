"use client";

import { Moon } from "lucide-react";
import { useRef, useState } from "react";
import { Popover } from "@/components/ui/popover";
import { usePlanner } from "@/hooks/planner/provider";
import { formatDay } from "@/lib/dates";
import type { RolloverResult } from "@/lib/types";

/** Manual rollover: previews (dry run) what will move, then confirms in place. */
export function CloseDayButton() {
  const { previewRollover, runRollover, notify } = usePlanner();
  const anchorRef = useRef<HTMLButtonElement>(null);
  const [preview, setPreview] = useState<RolloverResult | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const openPreview = async () => {
    setOpen(true);
    setPreview(null);
    try {
      setPreview(await previewRollover());
    } catch {
      setOpen(false);
      notify("Couldn't check which tasks would move");
    }
  };

  const confirm = async () => {
    setBusy(true);
    await runRollover();
    setBusy(false);
    setOpen(false);
  };

  const where = preview?.to_date ? formatDay(preview.to_date, "EEE MMM d") : "Brain Dump";

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        onClick={() => (open ? setOpen(false) : void openPreview())}
        aria-expanded={open}
        className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line px-3 text-xs text-ink-muted transition-colors duration-150 hover:bg-card hover:text-ink pointer-coarse:h-11"
      >
        <Moon size={13} aria-hidden /> Close day
      </button>
      <Popover anchorRef={anchorRef} open={open} onClose={() => setOpen(false)} label="Close day" align="end" className="w-72">
        <div className="p-2">
          {!preview ? (
            <p className="text-sm text-ink-muted">Checking open tasks…</p>
          ) : preview.moved === 0 ? (
            <>
              <p className="text-sm">All clear: nothing open to move.</p>
              <div className="mt-3 flex justify-end">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="rounded-xl px-3 py-2 text-sm text-ink-muted hover:bg-card-hover hover:text-ink"
                >
                  Close
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="text-sm">
                Move <strong className="font-medium">{preview.moved}</strong> open{" "}
                {preview.moved === 1 ? "task" : "tasks"} to <strong className="font-medium">{where}</strong>?
              </p>
              {preview.from_dates.length > 1 && (
                <p className="mt-1 text-xs text-ink-muted">
                  Includes tasks from {preview.from_dates.length} days, starting {formatDay(preview.from_dates[0], "MMM d")}.
                </p>
              )}
              <div className="mt-3 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="rounded-xl px-3 py-2 text-sm text-ink-muted hover:bg-card-hover hover:text-ink"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={confirm}
                  data-autofocus
                  className="rounded-xl bg-accent px-3 py-2 text-sm font-medium text-accent-ink disabled:opacity-60"
                >
                  {busy ? "Moving…" : "Move tasks"}
                </button>
              </div>
            </>
          )}
        </div>
      </Popover>
    </>
  );
}
