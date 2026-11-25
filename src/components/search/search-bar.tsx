"use client";

import { CheckCircle2, Repeat, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { LabelChips } from "@/components/labels/label-chip";
import { Popover } from "@/components/ui/popover";
import { ListLabel } from "@/components/planner/list-label";
import { useView } from "@/components/planner/view-context";
import { usePlanner, usePlannerState } from "@/hooks/planner/provider";
import { isTyping } from "@/lib/browser";
import { relativeDayLabel, shortDayLabel } from "@/lib/dates";
import { hasActiveFilters, revealedSubtask, snippetFor } from "@/lib/search";
import type { SearchFilters, SearchHit } from "@/lib/types";

interface SearchBarProps {
  query: string;
  filters: SearchFilters;
  onQueryChange: (query: string) => void;
  compact?: boolean;
}

export function SearchBar({ query, filters, onQueryChange, compact = false }: SearchBarProps) {
  const { search, openTask, setActiveList } = usePlanner();
  const { lists, today } = usePlannerState();
  const { revealTaskDate, setMobileTab } = useView();
  const inputRef = useRef<HTMLInputElement>(null);
  const anchorRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(query !== "");
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<{ key: string; hits: SearchHit[] } | null>(null);
  const [error, setError] = useState(false);
  const active = query.trim() !== "" || hasActiveFilters(filters);
  const key = JSON.stringify([query.trim(), filters]);

  // "/" focuses search when the user isn't typing somewhere else.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || isTyping(event.target)) return;
      event.preventDefault();
      setExpanded(true);
      requestAnimationFrame(() => inputRef.current?.focus());
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const hits = await search(query, filters);
        if (!cancelled) {
          setResults({ key, hits });
          setError(false);
        }
      } catch {
        if (!cancelled) setError(true);
      }
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [active, key, query, filters, search]);

  // A hit found through one of its subtasks scrolls to that subtask's own day (if it has one)
  // and opens the parent with the subtask expanded.
  const reveal = (hit: SearchHit) => {
    setOpen(false);
    const subtask = revealedSubtask(hit, query);
    const date = subtask?.scheduled_date ?? hit.scheduled_date;
    if (date) {
      setMobileTab("days");
      revealTaskDate(date);
    } else if (hit.list_id) {
      setActiveList(hit.list_id);
      setMobileTab("lists");
    }
    openTask(hit.id, subtask?.id ?? null);
  };

  const hits = results?.hits ?? [];
  const loading = active && results?.key !== key && !error;

  if (compact && !expanded) {
    return (
      <button
        type="button"
        aria-label="Search"
        onClick={() => {
          setExpanded(true);
          requestAnimationFrame(() => inputRef.current?.focus());
        }}
        className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-ink-muted hover:bg-card hover:text-ink"
      >
        <Search size={18} aria-hidden />
      </button>
    );
  }

  return (
    <div
      ref={anchorRef}
      className={`field-ring flex h-10 items-center gap-2 bg-card/60 px-3 pointer-coarse:h-11 ${
        compact ? "absolute inset-x-2 top-1/2 z-30 -translate-y-1/2 bg-card shadow-lift" : "w-full max-w-xs"
      }`}
    >
      <Search size={15} className="shrink-0 text-ink-faint" aria-hidden />
      <input
        ref={inputRef}
        type="search"
        role="combobox"
        aria-expanded={open && active}
        aria-controls="search-results"
        aria-label="Search tasks, notes and subtasks"
        placeholder="Search  /"
        value={query}
        onChange={(e) => {
          onQueryChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && hits[0]) reveal(hits[0]);
          if (e.key === "Escape") {
            setOpen(false);
            if (compact) setExpanded(false);
          }
        }}
        className="field-input [&::-webkit-search-cancel-button]:hidden"
      />
      {(query || compact) && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => {
            onQueryChange("");
            if (compact) setExpanded(false);
          }}
          className="rounded-lg p-1 text-ink-faint hover:text-ink"
        >
          <X size={14} aria-hidden />
        </button>
      )}
      <Popover
        anchorRef={anchorRef}
        open={open && active}
        onClose={() => setOpen(false)}
        label="Search results"
        autoFocus={false}
        className="w-[min(28rem,calc(100vw-16px))]"
      >
        <div id="search-results" className="max-h-[60vh] overflow-y-auto">
          {error ? (
            <p className="px-3 py-4 text-sm text-ink-muted">Search is unavailable right now.</p>
          ) : loading && !hits.length ? (
            <p className="px-3 py-4 text-sm text-ink-muted">Searching…</p>
          ) : hits.length === 0 ? (
            <p className="px-3 py-4 text-sm text-ink-muted">No matching tasks.</p>
          ) : (
            <ul className="flex flex-col">
              {hits.map((hit) => {
                const snippet = snippetFor(hit, query);
                const subtask = revealedSubtask(hit, query);
                const list = hit.list_id ? lists.find((l) => l.id === hit.list_id) : undefined;
                const marked = snippet && (
                  <>
                    {snippet.before}
                    <mark className="rounded bg-accent-soft px-0.5 text-ink">{snippet.match}</mark>
                    {snippet.after}
                  </>
                );
                return (
                  <li key={hit.id}>
                    <button
                      type="button"
                      onClick={() => reveal(hit)}
                      className="flex w-full flex-col gap-0.5 rounded-xl px-3 py-2.5 text-left hover:bg-card-hover"
                    >
                      <span className="flex items-center gap-2">
                        {hit.done && <CheckCircle2 size={14} className="shrink-0 text-done" aria-label="Done" />}
                        <span className={`truncate ${hit.done ? "text-done-ink" : "text-ink"}`}>{hit.title}</span>
                        {hit.recurrence_id && <Repeat size={12} className="shrink-0 text-ink-faint" aria-label="Repeats" />}
                      </span>
                      {subtask && (
                        <span className="flex min-w-0 items-center gap-1.5 text-xs text-ink-muted">
                          <span className="truncate">
                            ↳ {snippet?.source === "subtask" ? marked : subtask.title}
                          </span>
                          {subtask.scheduled_date && (
                            <span className="shrink-0 text-ink-faint">· {shortDayLabel(subtask.scheduled_date, today)}</span>
                          )}
                        </span>
                      )}
                      {snippet && snippet.source !== "subtask" && (
                        <span className="truncate text-xs text-ink-muted">
                          {snippet.source === "subtaskNotes" && "Subtask notes: "}
                          {marked}
                        </span>
                      )}
                      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-faint">
                        {hit.scheduled_date ? (
                          <span>{today ? relativeDayLabel(hit.scheduled_date, today) : hit.scheduled_date}</span>
                        ) : list ? (
                          <ListLabel list={list} />
                        ) : (
                          <span>Unscheduled</span>
                        )}
                        <LabelChips ids={hit.label_ids} />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </Popover>
    </div>
  );
}
