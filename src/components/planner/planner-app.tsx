"use client";

import { SearchProvider } from "@/components/search/search-state";
import { TaskDetails } from "@/components/task/task-details";
import { Toaster } from "@/components/ui/toaster";
import { PlannerProvider, usePlannerState } from "@/hooks/planner/provider";
import { useUndoShortcut } from "@/hooks/planner/use-undo-shortcut";
import { useIsMobile } from "@/hooks/use-media-query";
import type { PlannerUser } from "@/lib/types";
import { DaysBoard } from "./days-board";
import { DesktopBridge } from "./desktop-bridge";
import { FocusView } from "./focus-view";
import { ListPanel } from "./list-panel";
import { DateStrip, MobileTabBar } from "./mobile-nav";
import { PlannerDnd } from "./planner-dnd";
import { QuickDumpDialog } from "./quick-dump-dialog";
import { SettingsDialog } from "./settings-dialog";
import { TopBar } from "./top-bar";
import { useView, ViewProvider } from "./view-context";

export function PlannerApp({ user }: { user: PlannerUser }) {
  return (
    <PlannerProvider fallback={<PlannerFallback />}>
      <ViewProvider>
        <PlannerShell user={user} />
      </ViewProvider>
    </PlannerProvider>
  );
}

function PlannerShell({ user }: { user: PlannerUser }) {
  const isMobile = useIsMobile();
  const { mobileTab, sidebarOpen, focusMode, isDragging } = useView();
  useUndoShortcut(!isDragging);
  const showLists = isMobile ? mobileTab === "lists" : sidebarOpen;
  const showDays = !isMobile || mobileTab === "days";

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden">
      <SearchProvider>
        <TopBar user={user} />
        <PlannerDnd>
          {focusMode ? (
            <FocusView />
          ) : (
            <div className="flex min-h-0 flex-1">
              <div className={showLists ? "flex min-h-0 w-full md:w-auto" : "hidden"}>
                <ListPanel />
              </div>
              <main className={showDays ? "flex min-h-0 min-w-0 flex-1 flex-col" : "hidden"}>
                {isMobile && <DateStrip />}
                <DaysBoard />
              </main>
            </div>
          )}
        </PlannerDnd>
      </SearchProvider>
      {isMobile && !focusMode && <MobileTabBar />}
      <TaskDetails />
      <SettingsDialog />
      <QuickDumpDialog />
      <Toaster />
      <DesktopBridge />
    </div>
  );
}

/** Shown until the store has loaded (or if loading failed). */
export function PlannerFallback() {
  const { status, loadError } = usePlannerState();

  if (status === "error") {
    return (
      <div className="flex h-dvh items-center justify-center p-6">
        <div className="max-w-sm rounded-3xl border border-line bg-card p-6 text-center shadow-soft">
          <h1 className="text-lg font-semibold">Your planner didn’t load</h1>
          <p className="mt-2 text-sm text-ink-muted">{loadError}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-4 rounded-xl bg-accent px-4 py-2 text-sm font-medium text-accent-ink"
          >
            Try again
          </button>
        </div>
      </div>
    );
  }
  return <BoardSkeleton />;
}

export function BoardSkeleton() {
  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden" aria-busy="true" aria-label="Loading planner">
      <div className="h-14 shrink-0 border-b border-line md:h-16" />
      <div className="flex min-h-0 flex-1">
        <div className="hidden w-[340px] shrink-0 border-r border-line bg-panel md:block" />
        <div className="flex flex-1 gap-0 overflow-hidden">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="w-full shrink-0 border-r border-line/70 px-4 pt-6 md:w-80">
              <div className="h-5 w-28 rounded-lg bg-line/60" />
              <div className="mt-6 h-11 rounded-2xl bg-card/70" />
              <div className="mt-3 h-14 rounded-2xl bg-card/50" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
