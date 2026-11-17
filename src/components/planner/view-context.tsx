"use client";

import { createContext, use, useCallback, useMemo, useState, type ReactNode } from "react";
import { usePlanner, usePlannerState } from "@/hooks/planner/provider";
import type { ISODate } from "@/lib/types";

export type MobileTab = "lists" | "days";

interface ScrollTarget {
  date: ISODate;
  smooth: boolean;
  nonce: number;
}

interface ViewContextValue {
  mobileTab: MobileTab;
  setMobileTab: (tab: MobileTab) => void;
  sidebarOpen: boolean;
  toggleSidebar: () => void;
  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;
  /** Left-most (desktop) or current (mobile) day column. */
  visibleDate: ISODate | null;
  setVisibleDate: (date: ISODate) => void;
  scrollTarget: ScrollTarget | null;
  scrollToDate: (date: ISODate, smooth?: boolean) => void;
  isDragging: boolean;
  setDragging: (dragging: boolean) => void;
}

const ViewContext = createContext<ViewContextValue | null>(null);

/** UI-only state shared by the top bar, board, list panel and mobile tabs. */
export function ViewProvider({ children }: { children: ReactNode }) {
  const { revealDate } = usePlanner();
  const { today } = usePlannerState();
  const [mobileTab, setMobileTab] = useState<MobileTab>("days");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [visibleDate, setVisibleDate] = useState<ISODate | null>(null);
  const [isDragging, setDragging] = useState(false);
  const [scrollTarget, setScrollTarget] = useState<ScrollTarget | null>(
    today ? { date: today, smooth: false, nonce: 0 } : null,
  );

  const scrollToDate = useCallback(
    (date: ISODate, smooth = true) => {
      setScrollTarget((prev) => ({ date, smooth, nonce: (prev?.nonce ?? 0) + 1 }));
      void revealDate(date);
    },
    [revealDate],
  );

  const value = useMemo(
    () => ({
      mobileTab,
      setMobileTab,
      sidebarOpen,
      toggleSidebar: () => setSidebarOpen((open) => !open),
      settingsOpen,
      setSettingsOpen,
      visibleDate,
      setVisibleDate,
      scrollTarget,
      scrollToDate,
      isDragging,
      setDragging,
    }),
    [mobileTab, sidebarOpen, settingsOpen, visibleDate, scrollTarget, scrollToDate, isDragging],
  );

  return <ViewContext value={value}>{children}</ViewContext>;
}

export function useView(): ViewContextValue {
  const value = use(ViewContext);
  if (!value) throw new Error("useView must be used inside ViewProvider");
  return value;
}
