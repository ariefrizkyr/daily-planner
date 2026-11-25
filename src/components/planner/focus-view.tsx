"use client";

import { Lightbulb, Tag } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { LabelFilter } from "@/components/labels/label-filter";
import { useSearchState } from "@/components/search/search-state";
import { Popover } from "@/components/ui/popover";
import { useColumnItems, usePlannerState } from "@/hooks/planner/provider";
import { hasOpenDialog, isTyping } from "@/lib/browser";
import { formatDay } from "@/lib/dates";
import { hasLabelFilter, matchesLabelFilter } from "@/lib/labels";
import { dayContainer } from "@/lib/rules";
import { CloseDayButton } from "./close-day-button";
import { QuickAdd } from "./quick-add";
import { TaskDropList } from "./task-drop-list";
import { useView } from "./view-context";

/** Esc leaves focus mode and Q opens Quick dump, unless typing or a dialog/menu is open. */
function useFocusShortcuts() {
  const { setFocusMode, setQuickDumpOpen, isDragging } = useView();
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isDragging || isTyping(event.target) || hasOpenDialog()) return;
      if (event.key === "Escape") {
        setFocusMode(false);
      } else if (event.key.toLowerCase() === "q") {
        event.preventDefault();
        setQuickDumpOpen(true);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [setFocusMode, setQuickDumpOpen, isDragging]);
}

/** "Labels" button of Focus mode: the label filter (shared with the top bar's filters and the URL). */
function FocusLabelFilter() {
  const { labels } = usePlannerState();
  const { filters, setFilters } = useSearchState();
  const anchorRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  if (!labels.length) return null;
  const active = hasLabelFilter(filters);
  const count = filters.labelIds.length + (filters.noLabel ? 1 : 0);

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={active ? `Label filter (${count} active)` : "Label filter"}
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-2.5 text-sm transition-colors duration-150 pointer-coarse:h-11 ${
          active ? "bg-accent-soft text-ink" : "text-ink-muted hover:bg-card hover:text-ink"
        }`}
      >
        <Tag size={15} aria-hidden />
        <span className="max-sm:sr-only">Labels</span>
        {active && <span className="tabular-nums">· {count}</span>}
      </button>
      <Popover anchorRef={anchorRef} open={open} onClose={() => setOpen(false)} label="Label filter" align="end" className="w-80">
        <div className="flex flex-col gap-2 p-1">
          <LabelFilter filters={filters} onChange={(patch) => setFilters({ ...filters, ...patch })} />
          <div className="flex justify-end border-t border-line pt-2">
            <button
              type="button"
              disabled={!active}
              onClick={() => setFilters({ ...filters, labelIds: [], noLabel: false, labelMode: "any" })}
              className="rounded-xl px-3 py-2 text-sm text-ink-muted hover:bg-card-hover hover:text-ink disabled:opacity-40"
            >
              Show all
            </button>
          </div>
        </div>
      </Popover>
    </>
  );
}

/** Focus mode: today's tasks only, in one calm centered column, narrowed by the label filter when one is set. */
export function FocusView() {
  const { today } = usePlannerState();
  const { setQuickDumpOpen } = useView();
  const { filters, setFilters } = useSearchState();
  const date = today ?? "";
  const containerId = dayContainer(date);
  // Today's tasks and the subtasks scheduled for today (a subtask follows its parent's labels).
  const all = useColumnItems(containerId);
  const filtered = hasLabelFilter(filters);
  const items = useMemo(
    () =>
      filtered
        ? all.filter((i) => matchesLabelFilter(i.kind === "task" ? i.task.label_ids : i.parent.label_ids, filters))
        : all,
    [all, filtered, filters],
  );
  const done = items.filter((i) => i.done).length;
  useFocusShortcuts();

  if (!today) return null;
  const label = formatDay(today, "EEEE, MMMM d");

  return (
    <main className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain bg-today">
      <section aria-label={`Today, ${label}`} className="mx-auto flex w-full max-w-[560px] flex-col px-4 pt-6 md:px-6 md:pt-12">
        <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h2 className="text-2xl tracking-tight">
            <span className="font-semibold">Today</span> <span className="text-ink-faint">·</span>{" "}
            <span className="text-ink-muted">{formatDay(today, "EEE d MMM")}</span>
          </h2>
          {items.length > 0 && (
            <span className="text-sm tabular-nums text-ink-muted" aria-label={`${done} of ${items.length} done`}>
              {done}/{items.length} done
            </span>
          )}
          <span className="ml-auto flex items-center gap-2">
            <FocusLabelFilter />
            <CloseDayButton />
          </span>
        </header>

        <div className="mb-4 mt-6 flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <QuickAdd target={{ kind: "day", date: today }} label={`Add a task for ${label}`} />
          </div>
          <button
            type="button"
            onClick={() => setQuickDumpOpen(true)}
            aria-keyshortcuts="q"
            title="Quick dump (Q): file a thought in a list without putting it on today"
            className="inline-flex h-11 shrink-0 items-center gap-2 rounded-2xl bg-card/70 px-3.5 text-sm text-ink-muted transition-colors duration-150 hover:bg-card hover:text-ink"
          >
            <Lightbulb size={16} aria-hidden />
            <span className="max-sm:sr-only">Quick dump</span>
          </button>
        </div>

        <TaskDropList
          containerId={containerId}
          items={items}
          label={`Tasks for ${label}`}
          empty={
            filtered && all.length > 0 ? (
              <li className="list-none px-3 py-12 text-center text-sm text-ink-faint">
                <p className="text-base text-ink-muted">Nothing today with these labels</p>
                <button
                  type="button"
                  onClick={() => setFilters({ ...filters, labelIds: [], noLabel: false, labelMode: "any" })}
                  className="mt-2 rounded-xl px-3 py-1.5 text-sm text-ink-muted hover:bg-card hover:text-ink"
                >
                  Show all of today
                </button>
              </li>
            ) : (
              <li className="list-none px-3 py-12 text-center text-sm text-ink-faint">
                <p className="text-base text-ink-muted">Nothing planned for today</p>
                <p className="mt-1">Add a task above, or quick-dump a thought for later.</p>
              </li>
            )
          }
        />
      </section>
    </main>
  );
}
