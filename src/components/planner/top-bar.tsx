"use client";

import { ChevronLeft, ChevronRight, PanelLeft, Settings } from "lucide-react";
import { FilterPopover } from "@/components/search/filter-popover";
import { SearchBar } from "@/components/search/search-bar";
import { useSearchState } from "@/components/search/use-search-state";
import { IconButton } from "@/components/ui/icon-button";
import { usePlannerState } from "@/hooks/planner/provider";
import { useIsMobile } from "@/hooks/use-media-query";
import { addDays } from "@/lib/dates";
import type { PlannerUser } from "@/lib/types";
import { AccountMenu } from "./account-menu";
import { useView } from "./view-context";

export function TopBar({ user }: { user: PlannerUser }) {
  const { today } = usePlannerState();
  const { sidebarOpen, toggleSidebar, visibleDate, scrollToDate, setSettingsOpen, setMobileTab } = useView();
  const isMobile = useIsMobile();
  const { query, filters, setQuery, setFilters } = useSearchState();
  const step = (delta: number) => {
    const from = visibleDate ?? today;
    if (from) scrollToDate(addDays(from, delta));
  };

  return (
    <header className="relative flex h-14 min-w-0 shrink-0 items-center gap-1.5 border-b border-line bg-bg px-2 md:h-16 md:gap-2 md:px-4">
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
        className="h-10 rounded-xl border border-line px-3.5 text-sm text-ink transition-colors duration-150 hover:bg-card pointer-coarse:h-11"
      >
        Today
      </button>
      {/* Very narrow phones navigate with the date strip and swipes instead. */}
      <IconButton label="Previous day" onClick={() => step(-1)} className="max-[379px]:hidden">
        <ChevronLeft size={18} aria-hidden />
      </IconButton>
      <IconButton label="Next day" onClick={() => step(1)} className="max-[379px]:hidden">
        <ChevronRight size={18} aria-hidden />
      </IconButton>

      <div className="ml-auto flex items-center justify-end gap-1.5 md:flex-1 md:gap-2">
        <SearchBar query={query} filters={filters} onQueryChange={setQuery} compact={isMobile} />
        <FilterPopover filters={filters} onChange={setFilters} compact={isMobile} />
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
