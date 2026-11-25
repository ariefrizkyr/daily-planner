"use client";

import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { usePlanner, usePlannerState, useShownWeekdays } from "@/hooks/planner/provider";
import { replaceQuery } from "@/lib/browser";
import { formatDay, isShownDay, shownOnOrAfter } from "@/lib/dates";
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
  /** Today-only, single-column view. Persisted (localStorage) and mirrored as `?focus=1`. */
  focusMode: boolean;
  setFocusMode: (on: boolean) => void;
  quickDumpOpen: boolean;
  setQuickDumpOpen: (open: boolean) => void;
  /** Left-most (desktop) or current (mobile) day column. */
  visibleDate: ISODate | null;
  setVisibleDate: (date: ISODate) => void;
  scrollTarget: ScrollTarget | null;
  /** Scrolls the board to `date`; a day hidden by "Show work days only" goes to the next visible day. */
  scrollToDate: (date: ISODate, smooth?: boolean) => void;
  /** Like `scrollToDate` for a day holding a task the user asked for; on a hidden day it also offers "Show all days". */
  revealTaskDate: (date: ISODate) => void;
  isDragging: boolean;
  setDragging: (dragging: boolean) => void;
}

const ViewContext = createContext<ViewContextValue | null>(null);

const FOCUS_KEY = "daily-planner:focus";

/** `?settings=labels` / `?settings=mcp` opens Settings at that section (the dialog drops the parameter). */
export const SETTINGS_PARAM = "settings";

const settingsLinked = () =>
  typeof window !== "undefined" && new URLSearchParams(window.location.search).has(SETTINGS_PARAM);

/** The URL wins (shared links, refresh); otherwise the last choice on this device. */
function readFocusMode(): boolean {
  if (typeof window === "undefined") return false;
  if (new URLSearchParams(window.location.search).get("focus") === "1") return true;
  try {
    return window.localStorage.getItem(FOCUS_KEY) === "1";
  } catch {
    return false;
  }
}

function writeFocusMode(on: boolean) {
  try {
    if (on) window.localStorage.setItem(FOCUS_KEY, "1");
    else window.localStorage.removeItem(FOCUS_KEY);
  } catch {
    // Storage unavailable: the URL still carries it.
  }
  replaceQuery((p) => (on ? p.set("focus", "1") : p.delete("focus")));
}

/** UI-only state shared by the top bar, board, list panel and mobile tabs. */
export function ViewProvider({ children }: { children: ReactNode }) {
  const { revealDate, notifyAction, updateSettings } = usePlanner();
  const { today } = usePlannerState();
  const shown = useShownWeekdays();
  const [mobileTab, setMobileTab] = useState<MobileTab>("days");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(settingsLinked);
  const [focusMode, setFocusModeState] = useState(readFocusMode);
  const [quickDumpOpen, setQuickDumpOpen] = useState(false);
  const [visibleDate, setVisibleDate] = useState<ISODate | null>(null);
  const [isDragging, setDragging] = useState(false);
  const [scrollTarget, setScrollTarget] = useState<ScrollTarget | null>(
    today ? { date: today, smooth: false, nonce: 0 } : null,
  );

  useEffect(() => writeFocusMode(focusMode), [focusMode]);

  const scrollToDate = useCallback(
    (date: ISODate, smooth = true) => {
      const target = shownOnOrAfter(date, shown);
      setScrollTarget((prev) => ({ date: target, smooth, nonce: (prev?.nonce ?? 0) + 1 }));
      void revealDate(target);
    },
    [revealDate, shown],
  );

  const revealTaskDate = useCallback(
    (date: ISODate) => {
      scrollToDate(date);
      if (isShownDay(date, shown)) return;
      notifyAction(`That task is on a hidden day (${formatDay(date, "EEE d MMM")})`, {
        label: "Show all days",
        run: () => {
          void updateSettings({ work_days_only: false });
          // The board lays out every day again, then scrolls to the day itself.
          setScrollTarget((prev) => ({ date, smooth: true, nonce: (prev?.nonce ?? 0) + 1 }));
        },
      });
    },
    [scrollToDate, shown, notifyAction, updateSettings],
  );

  // Leaving focus lands on today's column, where the user just was.
  const setFocusMode = useCallback(
    (on: boolean) => {
      setFocusModeState(on);
      if (on || !today) return;
      setMobileTab("days");
      scrollToDate(today, false);
    },
    [today, scrollToDate],
  );

  const value = useMemo(
    () => ({
      mobileTab,
      setMobileTab,
      sidebarOpen,
      toggleSidebar: () => setSidebarOpen((open) => !open),
      settingsOpen,
      setSettingsOpen,
      focusMode,
      setFocusMode,
      quickDumpOpen,
      setQuickDumpOpen,
      visibleDate,
      setVisibleDate,
      scrollTarget,
      scrollToDate,
      revealTaskDate,
      isDragging,
      setDragging,
    }),
    [
      mobileTab,
      sidebarOpen,
      settingsOpen,
      focusMode,
      setFocusMode,
      quickDumpOpen,
      visibleDate,
      scrollTarget,
      scrollToDate,
      revealTaskDate,
      isDragging,
    ],
  );

  return <ViewContext value={value}>{children}</ViewContext>;
}

export function useView(): ViewContextValue {
  const value = use(ViewContext);
  if (!value) throw new Error("useView must be used inside ViewProvider");
  return value;
}
