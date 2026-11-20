"use client";

import { useSyncExternalStore } from "react";
import { isDesktop } from "@/lib/desktop";

const subscribe = () => () => {};

/** Inside the DayDitto Mac app? null during SSR and the first hydration pass, so callers can render nothing until it's known. */
export function useIsDesktop(): boolean | null {
  return useSyncExternalStore(subscribe, isDesktop, () => null);
}
