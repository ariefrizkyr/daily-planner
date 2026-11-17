import { isDemoMode } from "../env";
import type { PlannerStore } from "./store";

export type { PlannerStore } from "./store";

/** Picks the adapter: in-memory demo store only when NEXT_PUBLIC_DEMO_MODE=1. */
export async function loadStore(): Promise<PlannerStore> {
  if (isDemoMode) {
    const { createLocalStore } = await import("./local-store");
    return createLocalStore();
  }
  const { createSupabaseStore } = await import("./supabase-store");
  return createSupabaseStore();
}
