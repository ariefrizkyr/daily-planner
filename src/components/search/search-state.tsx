"use client";

import { createContext, use, useEffect, useMemo, useState, type ReactNode } from "react";
import { usePlannerState } from "@/hooks/planner/provider";
import { replaceQuery } from "@/lib/browser";
import { EMPTY_FILTERS } from "@/lib/search";
import type { SearchFilters, StatusFilter } from "@/lib/types";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function readUrl(): { query: string; filters: SearchFilters } {
  const p = new URLSearchParams(window.location.search);
  const status = p.get("status");
  const date = (key: string) => {
    const value = p.get(key);
    return value && DATE.test(value) ? value : null;
  };
  const ids = (key: string) => (p.get(key) ?? "").split(",").filter(Boolean);
  return {
    query: p.get("q") ?? "",
    filters: {
      status: status === "open" || status === "done" ? (status as StatusFilter) : "all",
      listIds: ids("lists"),
      hasSubtasks: p.get("subtasks") === "1",
      recurringOnly: p.get("recurring") === "1",
      unscheduled: p.get("unscheduled") === "1",
      from: date("from"),
      to: date("to"),
      labelIds: ids("labels"),
      labelMode: p.get("labelmode") === "all" ? "all" : "any",
      noLabel: p.get("nolabel") === "1",
    },
  };
}

const KEYS = ["q", "status", "lists", "subtasks", "recurring", "unscheduled", "from", "to", "labels", "labelmode", "nolabel"];

/** Rewrites only the search keys, so other state in the URL (e.g. `focus`) survives. */
function writeUrl(query: string, f: SearchFilters) {
  replaceQuery((p) => {
    KEYS.forEach((key) => p.delete(key));
    if (query.trim()) p.set("q", query.trim());
    if (f.status !== "all") p.set("status", f.status);
    if (f.listIds.length) p.set("lists", f.listIds.join(","));
    if (f.hasSubtasks) p.set("subtasks", "1");
    if (f.recurringOnly) p.set("recurring", "1");
    if (f.unscheduled) p.set("unscheduled", "1");
    if (f.from) p.set("from", f.from);
    if (f.to) p.set("to", f.to);
    if (f.labelIds.length) p.set("labels", f.labelIds.join(","));
    if (f.labelIds.length && f.labelMode === "all") p.set("labelmode", "all");
    if (f.noLabel) p.set("nolabel", "1");
  });
}

interface SearchState {
  query: string;
  filters: SearchFilters;
  setQuery: (query: string) => void;
  setFilters: (filters: SearchFilters) => void;
}

const SearchContext = createContext<SearchState | null>(null);

/** Search query + filters, mirrored into the URL query string; shared by the top bar and Focus mode (label filter). */
export function SearchProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ query: string; filters: SearchFilters }>(() =>
    typeof window === "undefined" ? { query: "", filters: EMPTY_FILTERS } : readUrl(),
  );

  const { labels } = usePlannerState();

  useEffect(() => {
    writeUrl(state.query, state.filters);
  }, [state]);

  const value = useMemo(() => {
    // A label deleted since (or a stale link) filters nothing.
    const labelIds = state.filters.labelIds.filter((id) => labels.some((l) => l.id === id));
    const filters = labelIds.length === state.filters.labelIds.length ? state.filters : { ...state.filters, labelIds };
    return {
      query: state.query,
      filters,
      setQuery: (query: string) => setState((s) => ({ ...s, query })),
      setFilters: (next: SearchFilters) => setState((s) => ({ ...s, filters: next })),
    };
  }, [state, labels]);

  return <SearchContext value={value}>{children}</SearchContext>;
}

export function useSearchState(): SearchState {
  const value = use(SearchContext);
  if (!value) throw new Error("useSearchState must be used inside SearchProvider");
  return value;
}
