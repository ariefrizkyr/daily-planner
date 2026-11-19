"use client";

import { Lightbulb } from "lucide-react";
import { useEffect } from "react";
import { useColumnItems, usePlannerState } from "@/hooks/planner/provider";
import { hasOpenDialog, isTyping } from "@/lib/browser";
import { formatDay } from "@/lib/dates";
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

/** Focus mode: today's tasks only, in one calm centered column. */
export function FocusView() {
  const { today } = usePlannerState();
  const { setQuickDumpOpen } = useView();
  const date = today ?? "";
  const containerId = dayContainer(date);
  // Today's tasks and the subtasks scheduled for today.
  const items = useColumnItems(containerId);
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
          <span className="ml-auto">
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
            <li className="list-none px-3 py-12 text-center text-sm text-ink-faint">
              <p className="text-base text-ink-muted">Nothing planned for today</p>
              <p className="mt-1">Add a task above, or quick-dump a thought for later.</p>
            </li>
          }
        />
      </section>
    </main>
  );
}
