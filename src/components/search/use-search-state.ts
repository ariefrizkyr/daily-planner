"use client";

import { useEffect, useState } from "react";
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
  return {
    query: p.get("q") ?? "",
    filters: {
      status: status === "open" || status === "done" ? (status as StatusFilter) : "all",
      listIds: (p.get("lists") ?? "").split(",").filter(Boolean),
      hasSubtasks: p.get("subtasks") === "1",
      recurringOnly: p.get("recurring") === "1",
      unscheduled: p.get("unscheduled") === "1",
      from: date("from"),
      to: date("to"),
    },
  };
}

const KEYS = ["q", "status", "lists", "subtasks", "recurring", "unscheduled", "from", "to"];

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
  });
}

/** Search query + filters, mirrored into the URL query string. */
export function useSearchState() {
  const [state, setState] = useState<{ query: string; filters: SearchFilters }>(() =>
    typeof window === "undefined" ? { query: "", filters: EMPTY_FILTERS } : readUrl(),
  );

  useEffect(() => {
    writeUrl(state.query, state.filters);
  }, [state]);

  return {
    query: state.query,
    filters: state.filters,
    setQuery: (query: string) => setState((s) => ({ ...s, query })),
    setFilters: (filters: SearchFilters) => setState((s) => ({ ...s, filters })),
  };
}
