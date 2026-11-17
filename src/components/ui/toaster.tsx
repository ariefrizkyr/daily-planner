"use client";

import { X } from "lucide-react";
import { usePlanner, usePlannerState } from "@/hooks/planner/provider";

export function Toaster() {
  const { toasts } = usePlannerState();
  const { dismissToast } = usePlanner();
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-20 z-[60] flex flex-col items-center gap-2 px-4 md:bottom-6"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role="status"
          className="pointer-events-auto flex max-w-md items-center gap-3 rounded-2xl border border-line bg-card px-4 py-2.5 text-sm text-ink shadow-lift"
        >
          <span>{toast.message}</span>
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => dismissToast(toast.id)}
            className="rounded-lg p-1 text-ink-muted hover:text-ink"
          >
            <X size={14} aria-hidden />
          </button>
        </div>
      ))}
    </div>
  );
}
