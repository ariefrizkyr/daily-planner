"use client";

import { useEffect, useEffectEvent, useRef } from "react";
import { useColumnItems, usePlanner, usePlannerState, useWeekStart } from "@/hooks/planner/provider";
import { hasOpenDialog } from "@/lib/browser";
import { startOfWeek } from "@/lib/dates";
import { isDesktop, onMenu, onTasksChanged, setBadge, type MenuAction } from "@/lib/desktop";
import { dayContainer } from "@/lib/rules";
import { useView } from "./view-context";

/** The focus safety net reloads at most this often. */
const REFRESH_EVERY_MS = 5_000;

/**
 * Mac app: today's open count on the Dock badge, the native Go menu's
 * actions, and reloading the planner when quick capture adds a task.
 * Everywhere (browser tabs too): reloading it when the window comes back into
 * view, so changes made elsewhere (another device, an AI app over MCP) show up.
 */
export function DesktopBridge() {
  const { today } = usePlannerState();
  const weekStart = useWeekStart();
  const view = useView();
  const { refreshTasks } = usePlanner();
  const lastRefresh = useRef(0);
  const heldBack = useRef(false);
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

  // Tasks added elsewhere (quick capture saves straight to the database): reload in place.
  // Never mid-drag or under an open dialog; a held-back refresh runs on the next chance.
  const refresh = useEffectEvent((force: boolean) => {
    if (view.isDragging || hasOpenDialog()) {
      heldBack.current = true;
      return;
    }
    if (!force && !heldBack.current && Date.now() - lastRefresh.current < REFRESH_EVERY_MS) return;
    heldBack.current = false;
    lastRefresh.current = Date.now();
    void refreshTasks();
  });

  useEffect(() => onTasksChanged(() => refresh(true)), []);

  // Back in front (also after the window was hidden or the app / tab in the background).
  useEffect(() => {
    const onShown = () => {
      if (document.visibilityState !== "hidden") refresh(false);
    };
    window.addEventListener("focus", onShown);
    document.addEventListener("visibilitychange", onShown);
    return () => {
      window.removeEventListener("focus", onShown);
      document.removeEventListener("visibilitychange", onShown);
    };
  }, []);

  useEffect(() => {
    if (!view.isDragging && heldBack.current) refresh(true);
  }, [view.isDragging]);

  return null;
}
