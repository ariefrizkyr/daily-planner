"use client";

import { useSyncExternalStore } from "react";
import type { DropIntent } from "@/lib/drop-intent";
import type { ContainerId } from "@/lib/rules";

// The drop intent being previewed while dragging. A tiny external store, so
// only the card, row or column the intent points at re-renders as it changes.

export type DropMark = "before" | "after" | "nest" | "blocked";

let current: DropIntent | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function sameIntent(a: DropIntent | null, b: DropIntent | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.kind !== b.kind) return false;
  return (
    ("targetId" in a ? a.targetId : null) === ("targetId" in b ? b.targetId : null) &&
    ("containerId" in a ? a.containerId : null) === ("containerId" in b ? b.containerId : null)
  );
}

export function setDropIntent(next: DropIntent | null) {
  if (sameIntent(current, next)) return;
  current = next;
  listeners.forEach((l) => l());
}

function markFor(id: string): DropMark | null {
  if (!current || !("targetId" in current) || current.targetId !== id) return null;
  switch (current.kind) {
    case "before":
    case "subBefore":
      return "before";
    case "after":
    case "subAfter":
      return "after";
    case "nest":
      return current.blocked ? "blocked" : "nest";
    default:
      return null;
  }
}

/** How a drop would hit this card or subtask row (an insertion line, or a nest ring), or null. */
export function useDropMark(id: string, enabled = true): DropMark | null {
  return useSyncExternalStore(
    subscribe,
    () => (enabled ? markFor(id) : null),
    () => null,
  );
}

/** A drop would append to this column (it has no card to draw a line on). */
export function useDropColumn(containerId: ContainerId): boolean {
  return useSyncExternalStore(
    subscribe,
    () => current?.kind === "end" && current.containerId === containerId,
    () => false,
  );
}
