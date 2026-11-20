"use client";

import { useEffect, useEffectEvent } from "react";
import { useColumnItems, usePlannerState, useWeekStart } from "@/hooks/planner/provider";
import { hasOpenDialog } from "@/lib/browser";
import { startOfWeek } from "@/lib/dates";
import { isDesktop, onMenu, setBadge, type MenuAction } from "@/lib/desktop";
import { dayContainer } from "@/lib/rules";
import { useView } from "./view-context";

/** Mac app only: today's open count on the Dock badge, and the native Go menu's actions. */
export function DesktopBridge() {
  const { today } = usePlannerState();
  const weekStart = useWeekStart();
  const view = useView();
  // Open tasks on today plus open subtasks scheduled for today ("today" is in the user's timezone).
  const open = useColumnItems(dayContainer(today ?? "")).filter((item) => !item.done).length;

  useEffect(() => {
    if (today) void setBadge(open);
  }, [today, open]);

  useEffect(() => {
    if (!isDesktop()) return;
    return () => void setBadge(0);
  }, []);

  const onAction = useEffectEvent((action: MenuAction) => {
    if (!today) return;
    if (action === "focus") return view.setFocusMode(!view.focusMode);
    if (action === "today" || action === "week") {
      if (view.focusMode && action === "week") view.setFocusMode(false);
      view.setMobileTab("days");
      return view.scrollToDate(action === "today" ? today : startOfWeek(today, weekStart));
    }
    // Never stack a modal on another one.
    if (hasOpenDialog()) return;
    if (action === "quick-dump") view.setQuickDumpOpen(true);
    else view.setSettingsOpen(true);
  });

  useEffect(() => onMenu((action) => onAction(action)), []);

  return null;
}
