"use client";

import { useCallback, useSyncExternalStore } from "react";

// Which task cards show their subtask list. Remembered per task in
// localStorage (only expanded ones are stored); collapsed by default.

const STORAGE_KEY = "daily-planner:subtasks-open";

let cache: Record<string, true> | null = null;
const listeners = new Set<() => void>();

function read(): Record<string, true> {
  if (cache) return cache;
  cache = {};
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) cache = parsed as Record<string, true>;
  } catch {
    // Unavailable or corrupt storage: start collapsed.
  }
  return cache;
}

function write(next: Record<string, true>) {
  cache = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage unavailable: keep it for this session.
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Another tab changed it.
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY) return;
    cache = null;
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useSubtasksExpanded(taskId: string): [boolean, () => void] {
  const expanded = useSyncExternalStore(
    subscribe,
    () => Boolean(read()[taskId]),
    () => false,
  );
  const toggle = useCallback(() => {
    const next = { ...read() };
    if (next[taskId]) delete next[taskId];
    else next[taskId] = true;
    write(next);
  }, [taskId]);
  return [expanded, toggle];
}
