"use client";

import { createContext, use, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { loadStore } from "@/lib/data";
import { addDays, browserTimeZone, plannerToday, toWeekStart } from "@/lib/dates";
import { containerOf, dayContainer, sortTasks, type ContainerId } from "@/lib/rules";
import type { ISODate, Task } from "@/lib/types";
import { createActions, type PlannerActions } from "./actions";
import { initialState, reducer, type Action, type PlannerState } from "./state";

const INITIAL_SPAN = 14;

/** Tiny external store so actions can read the latest state synchronously. */
function createStateContainer() {
  let state = initialState;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    dispatch(action: Action) {
      state = reducer(state, action);
      listeners.forEach((l) => l());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

interface PlannerContextValue {
  state: PlannerState;
  byContainer: Map<ContainerId, Task[]>;
}

const StateContext = createContext<PlannerContextValue | null>(null);
const ActionsContext = createContext<PlannerActions | null>(null);

export function PlannerProvider({ children, fallback }: { children: ReactNode; fallback: ReactNode }) {
  const [container] = useState(createStateContainer);
  const state = useSyncExternalStore(container.subscribe, container.get, () => initialState);
  const [actions, setActions] = useState<PlannerActions | null>(null);

  // Initial load: settings (timezone on first login), auto rollover (when on),
  // recurring instances for the window, then lists/tasks.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const store = await loadStore();
        let settings = await store.getSettings();
        if (!settings.timezone) settings = await store.updateSettings({ timezone: browserTimeZone() });
        if (settings.auto_rollover) await store.rollover({ manual: false, dryRun: false });
        const today = plannerToday(settings.timezone, settings.rollover_time);
        const range = { from: addDays(today, -INITIAL_SPAN), to: addDays(today, INITIAL_SPAN) };
        await store.materialize(today, range.to);
        const [lists, recurrences, tasks, fresh] = await Promise.all([
          store.listLists(),
          store.listRecurrences(),
          store.listTasks({ ...range, includeUnscheduled: true }),
          store.getSettings(),
        ]);
        if (cancelled) return;
        container.dispatch({ type: "todaySet", today });
        container.dispatch({ type: "loaded", lists, recurrences, tasks, settings: fresh, range });
        setActions(createActions({ store, dispatch: container.dispatch, get: container.get }));
      } catch (err) {
        if (!cancelled) {
          container.dispatch({
            type: "loadFailed",
            error: err instanceof Error ? err.message : "Something went wrong while loading your planner.",
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [container]);

  // Keep "today" current (timezone + rollover time), and roll over / refresh
  // when the app regains focus or the planner day changes.
  const timezone = state.settings?.timezone ?? null;
  const rolloverTime = state.settings?.rollover_time ?? "00:00";
  useEffect(() => {
    if (!actions) return;
    const tick = () => {
      const next = plannerToday(timezone, rolloverTime);
      const previous = container.get().today;
      actions.setToday(next);
      return previous !== next;
    };
    const onFocus = async () => {
      if (document.visibilityState === "hidden") return;
      const dayChanged = tick();
      await actions.autoRollover();
      if (dayChanged) await actions.refreshForNewDay().catch(() => undefined);
    };
    // A timezone / rollover-time change can move "today" too.
    if (tick()) void actions.refreshForNewDay().catch(() => undefined);
    const interval = window.setInterval(() => {
      if (tick()) void onFocus();
    }, 60_000);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [actions, container, timezone, rolloverTime]);

  const moveDoneToBottom = state.settings?.move_done_to_bottom ?? false;
  const byContainer = useMemo(() => {
    const groups = new Map<ContainerId, Task[]>();
    for (const task of Object.values(state.tasks)) {
      const key = containerOf(task);
      const group = groups.get(key);
      if (group) group.push(task);
      else groups.set(key, [task]);
    }
    for (const [key, tasks] of groups) groups.set(key, sortTasks(tasks, moveDoneToBottom));
    return groups;
  }, [state.tasks, moveDoneToBottom]);

  const value = useMemo(() => ({ state, byContainer }), [state, byContainer]);

  return (
    <StateContext value={value}>
      <ActionsContext value={actions}>{actions && state.status === "ready" ? children : fallback}</ActionsContext>
    </StateContext>
  );
}

export function usePlannerState(): PlannerState {
  const value = use(StateContext);
  if (!value) throw new Error("usePlannerState must be used inside PlannerProvider");
  return value.state;
}

/** The user's "week starts on" setting as an ISO weekday (Monday until settings load). */
export function useWeekStart(): number {
  return toWeekStart(usePlannerState().settings?.week_start);
}

/** The ISO weekdays the day board renders: the work days when "Show work days only" is on, otherwise null (all days). */
export function useShownWeekdays(): number[] | null {
  const settings = usePlannerState().settings;
  return settings?.work_days_only ? settings.work_days : null;
}

export function usePlanner(): PlannerActions {
  const actions = use(ActionsContext);
  if (!actions) throw new Error("usePlanner must be used inside a ready PlannerProvider");
  return actions;
}

const EMPTY: Task[] = [];

export function useContainerTasks(id: ContainerId): Task[] {
  const value = use(StateContext);
  return value?.byContainer.get(id) ?? EMPTY;
}

/** How many tasks (open and done) each of the given days holds, in the same order. */
export function useDayTaskCounts(dates: ISODate[]): number[] {
  const value = use(StateContext);
  return dates.map((date) => value?.byContainer.get(dayContainer(date))?.length ?? 0);
}

export function useTask(id: string | null): Task | null {
  const state = usePlannerState();
  return id ? (state.tasks[id] ?? null) : null;
}
