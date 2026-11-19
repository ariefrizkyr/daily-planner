"use client";

import { ChevronLeft, ChevronRight, Focus, PanelLeft, Settings, X } from "lucide-react";
import { FilterPopover } from "@/components/search/filter-popover";
import { SearchBar } from "@/components/search/search-bar";
import { useSearchState } from "@/components/search/use-search-state";
import { Logo } from "@/components/logo";
import { IconButton } from "@/components/ui/icon-button";
import { usePlannerState, useShownWeekdays, useWeekStart } from "@/hooks/planner/provider";
import { useIsMobile } from "@/hooks/use-media-query";
import { addDays, addShownDays, shownOnOrAfter, startOfWeek } from "@/lib/dates";
import type { PlannerUser } from "@/lib/types";
import { AccountMenu } from "./account-menu";
import { useView } from "./view-context";

const pill =
  "inline-flex h-10 shrink-0 items-center gap-2 rounded-field border px-3.5 text-sm transition-colors duration-150 pointer-coarse:h-11";

export function TopBar({ user }: { user: PlannerUser }) {
  const { today } = usePlannerState();
  const view = useView();
  const { sidebarOpen, toggleSidebar, visibleDate, scrollToDate, setSettingsOpen, setMobileTab, setFocusMode } = view;
  const isMobile = useIsMobile();
  const weekStart = useWeekStart();
  const { query, filters, setQuery, setFilters } = useSearchState();
  const shown = useShownWeekdays();
  // Steps over the days the board hides.
  const step = (delta: number) => {
    const from = visibleDate ?? today;
    if (from) scrollToDate(addShownDays(from, delta, shown));
  };

  // Week jumps put the week-start day in the left-most column (a hidden one lands on the week's first visible day,
  // which `scrollToDate` resolves). From mid-week, "previous" goes to that week's start.
  const showWeek = (target: "this" | "prev" | "next") => {
    const anchor = target === "this" ? today : (visibleDate ?? today);
    if (!anchor) return;
    const start = startOfWeek(anchor, weekStart);
    const atStart = anchor === shownOnOrAfter(start, shown);
    const date = target === "this" ? start : target === "next" ? addDays(start, 7) : atStart ? addDays(start, -7) : start;
    setMobileTab("days");
    scrollToDate(date);
  };

  if (view.focusMode) {
    return (
      <header className="flex h-14 min-w-0 shrink-0 items-center gap-2 bg-today px-3 md:h-16 md:px-5">
        <Logo className="mr-2" />
        <span className="inline-flex items-center gap-2 text-sm text-ink-muted">
          <Focus size={16} aria-hidden /> Focus
        </span>
        <div className="ml-auto flex items-center gap-2">
          <AccountMenu user={user} />
          <button type="button" onClick={() => setFocusMode(false)} className={`${pill} border-transparent bg-accent-soft font-medium text-ink hover:bg-card`}>
            <X size={16} aria-hidden /> Exit focus
          </button>
        </div>
      </header>
    );
  }

  return (
    <header className="relative flex h-14 min-w-0 shrink-0 items-center gap-1.5 border-b border-line bg-bg px-2 md:h-16 md:gap-2 md:px-4">
      <Logo className="mr-1 md:mr-3" />
      {!isMobile && (
        <IconButton label={sidebarOpen ? "Hide lists" : "Show lists"} active={sidebarOpen} onClick={toggleSidebar}>
          <PanelLeft size={18} aria-hidden />
        </IconButton>
      )}
      <button
        type="button"
        onClick={() => {
          if (!today) return;
          setMobileTab("days");
          scrollToDate(today);
        }}
        className={`${pill} border-line text-ink hover:bg-card`}
      >
        Today
      </button>
      {!isMobile && (
        <div role="group" aria-label="Week" className="flex h-10 shrink-0 items-center rounded-xl border border-line">
          <button
            type="button"
            onClick={() => showWeek("this")}
            title="Show this week, starting on the first day of your week"
            className="h-full rounded-l-[11px] px-3.5 text-sm text-ink hover:bg-card"
          >
            Week
          </button>
          <IconButton label="Previous week" onClick={() => showWeek("prev")} className="h-full rounded-none">
            <ChevronLeft size={16} aria-hidden />
          </IconButton>
          <IconButton label="Next week" onClick={() => showWeek("next")} className="h-full rounded-l-none rounded-r-[11px]">
            <ChevronRight size={16} aria-hidden />
          </IconButton>
        </div>
      )}
      {/* Narrow phones navigate with the date strip and swipes instead. */}
      <IconButton label="Previous day" onClick={() => step(-1)} className="max-[419px]:hidden">
        <ChevronLeft size={18} aria-hidden />
      </IconButton>
      <IconButton label="Next day" onClick={() => step(1)} className="max-[419px]:hidden">
        <ChevronRight size={18} aria-hidden />
      </IconButton>

      <div className="ml-auto flex items-center justify-end gap-1.5 md:flex-1 md:gap-2">
        <SearchBar query={query} filters={filters} onQueryChange={setQuery} compact={isMobile} />
        <FilterPopover filters={filters} onChange={setFilters} compact={isMobile} />
        {isMobile ? (
          <IconButton label="Focus on today" onClick={() => setFocusMode(true)}>
            <Focus size={18} aria-hidden />
          </IconButton>
        ) : (
          <button type="button" onClick={() => setFocusMode(true)} title="Focus on today" className={`${pill} border-line text-ink-muted hover:bg-card hover:text-ink`}>
            <Focus size={16} aria-hidden /> Focus
          </button>
        )}
        {!isMobile && (
          <IconButton label="Settings" onClick={() => setSettingsOpen(true)}>
            <Settings size={18} aria-hidden />
          </IconButton>
        )}
        <AccountMenu user={user} />
      </div>
    </header>
  );
}
