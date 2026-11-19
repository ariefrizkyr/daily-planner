"use client";

import { X } from "lucide-react";
import { useEffect, useState } from "react";
import type { Toast } from "@/hooks/planner/state";
import { usePlanner, usePlannerState } from "@/hooks/planner/provider";

const DURATION_MS = 5000;
const UNDO_DURATION_MS = 6000;

/** One toast. Its timer is paused while the pointer is over it or focus is inside, so "Undo" can be reached. */
function ToastItem({ toast }: { toast: Toast }) {
  const { dismissToast, undoEntry } = usePlanner();
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused) return;
    const timer = window.setTimeout(
      () => dismissToast(toast.id),
      toast.undoId === undefined && !toast.action ? DURATION_MS : UNDO_DURATION_MS,
    );
    return () => window.clearTimeout(timer);
  }, [paused, toast.id, toast.undoId, toast.action, dismissToast]);

  return (
    <div
      role="status"
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className="pointer-events-auto flex max-w-md animate-fade-in items-center gap-3 rounded-2xl border border-line bg-card py-2.5 pl-4 pr-2.5 text-sm text-ink shadow-lift"
    >
      <span>{toast.message}</span>
      {toast.undoId !== undefined && (
        <button
          type="button"
          onClick={() => {
            const undoId = toast.undoId;
            dismissToast(toast.id);
            if (undoId !== undefined) void undoEntry(undoId);
          }}
          className="shrink-0 rounded-lg px-2 py-1 font-medium text-done-ink hover:bg-accent-soft pointer-coarse:min-h-11 pointer-coarse:px-3"
        >
          Undo
        </button>
      )}
      {toast.action && (
        <button
          type="button"
          onClick={() => {
            const run = toast.action?.run;
            dismissToast(toast.id);
            run?.();
          }}
          className="shrink-0 rounded-lg px-2 py-1 font-medium text-done-ink hover:bg-accent-soft pointer-coarse:min-h-11 pointer-coarse:px-3"
        >
          {toast.action.label}
        </button>
      )}
      <button
        type="button"
        aria-label="Dismiss"
        onClick={() => dismissToast(toast.id)}
        className="shrink-0 rounded-lg p-1 text-ink-muted hover:text-ink pointer-coarse:p-3"
      >
        <X size={14} aria-hidden />
      </button>
    </div>
  );
}

export function Toaster() {
  const { toasts } = usePlannerState();
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-20 z-[60] flex flex-col items-center gap-2 px-4 md:bottom-6"
    >
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} />
      ))}
    </div>
  );
}
