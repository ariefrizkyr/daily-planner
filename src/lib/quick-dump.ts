import type { PlannerList } from "./types";

// The list Quick dump files into, shared by the in-app dialog and the /quick capture window.
const LAST_LIST_KEY = "daily-planner:quick-dump-list";

/** The last list picked if it still exists, otherwise Brain Dump. */
export function initialQuickList(lists: PlannerList[]): string | undefined {
  let last: string | null = null;
  try {
    last = window.localStorage.getItem(LAST_LIST_KEY);
  } catch {
    // Storage unavailable: Brain Dump stays the default.
  }
  return lists.some((l) => l.id === last) ? (last ?? undefined) : (lists.find((l) => l.is_default)?.id ?? lists[0]?.id);
}

export function rememberQuickList(id: string) {
  try {
    window.localStorage.setItem(LAST_LIST_KEY, id);
  } catch {
    // Storage unavailable: Brain Dump stays the default.
  }
}
