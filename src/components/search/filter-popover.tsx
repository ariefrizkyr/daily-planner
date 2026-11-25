"use client";

import { SlidersHorizontal } from "lucide-react";
import { useRef, useState } from "react";
import { LabelFilter } from "@/components/labels/label-filter";
import { DateField } from "@/components/ui/date-field";
import { Popover } from "@/components/ui/popover";
import { ListLabel } from "@/components/planner/list-label";
import { usePlannerState, useWeekStart } from "@/hooks/planner/provider";
import { activeFilterCount, EMPTY_FILTERS } from "@/lib/search";
import type { SearchFilters, StatusFilter } from "@/lib/types";

interface FilterPopoverProps {
  filters: SearchFilters;
  onChange: (filters: SearchFilters) => void;
  compact?: boolean;
}

const STATUSES: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "open", label: "Open" },
  { value: "done", label: "Done" },
];

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex min-h-10 cursor-pointer items-center justify-between gap-3 rounded-xl px-3 text-[15px] hover:bg-card-hover">
      {label}
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
    </label>
  );
}

export function FilterPopover({ filters, onChange, compact = false }: FilterPopoverProps) {
  const { lists, today } = usePlannerState();
  const weekStart = useWeekStart();
  const anchorRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const count = activeFilterCount(filters);
  const active = count > 0;
  const set = (patch: Partial<SearchFilters>) => onChange({ ...filters, ...patch });

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={active ? `Filters (${count} active)` : "Filters"}
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex h-10 items-center gap-2 rounded-field border px-3 text-sm transition-colors duration-150 pointer-coarse:h-11 ${
          active ? "border-accent bg-accent-soft text-ink" : "border-line text-ink-muted hover:bg-card hover:text-ink"
        }`}
      >
        <SlidersHorizontal size={15} aria-hidden />
        {!compact && "Filter"}
        {active && (
          <span aria-hidden className="min-w-5 rounded-full bg-accent px-1.5 text-center text-xs font-medium leading-5 text-accent-ink">
            {count}
          </span>
        )}
      </button>
      <Popover anchorRef={anchorRef} open={open} onClose={() => setOpen(false)} label="Filters" align="end" className="max-h-[calc(100dvh-16px)] w-80 overflow-y-auto overscroll-contain">
        <div className="flex flex-col gap-3 p-1">
          <div role="radiogroup" aria-label="Status" className="grid grid-cols-3 gap-1 rounded-xl bg-panel p-1">
            {STATUSES.map((s) => (
              <button
                key={s.value}
                type="button"
                role="radio"
                aria-checked={filters.status === s.value}
                onClick={() => set({ status: s.value })}
                className={`rounded-lg py-1.5 text-sm ${filters.status === s.value ? "bg-card text-ink shadow-soft" : "text-ink-muted"}`}
              >
                {s.label}
              </button>
            ))}
          </div>

          <fieldset>
            <legend className="px-3 pb-1 text-xs font-medium uppercase tracking-wide text-ink-faint">Lists</legend>
            <p className="px-3 pb-1 text-xs text-ink-faint">Only unscheduled tasks belong to a list.</p>
            {lists.map((list) => (
              <label key={list.id} className="flex min-h-10 cursor-pointer items-center justify-between gap-3 rounded-xl px-3 text-[15px] hover:bg-card-hover">
                <ListLabel list={list} />
                <input
                  type="checkbox"
                  checked={filters.listIds.includes(list.id)}
                  onChange={(e) =>
                    set({
                      listIds: e.target.checked
                        ? [...filters.listIds, list.id]
                        : filters.listIds.filter((id) => id !== list.id),
                    })
                  }
                  className="h-4 w-4 accent-[var(--accent)]"
                />
              </label>
            ))}
          </fieldset>

          <LabelFilter filters={filters} onChange={set} />

          <div>
            <Toggle label="Has subtasks" checked={filters.hasSubtasks} onChange={(v) => set({ hasSubtasks: v })} />
            <Toggle label="Recurring only" checked={filters.recurringOnly} onChange={(v) => set({ recurringOnly: v })} />
            <Toggle
              label="Unscheduled only"
              checked={filters.unscheduled}
              onChange={(v) => set({ unscheduled: v, from: v ? null : filters.from, to: v ? null : filters.to })}
            />
          </div>

          {!filters.unscheduled && today && (
            <div className="grid grid-cols-2 gap-2 px-1">
              <div className="flex min-w-0 flex-col gap-1 text-xs text-ink-muted">
                From
                <DateField
                  label="From"
                  value={filters.from}
                  placeholder="Any date"
                  today={today}
                  weekStart={weekStart}
                  onChange={(from) => set({ from })}
                />
              </div>
              <div className="flex min-w-0 flex-col gap-1 text-xs text-ink-muted">
                To
                <DateField
                  label="To"
                  value={filters.to}
                  placeholder="Any date"
                  today={today}
                  weekStart={weekStart}
                  onChange={(to) => set({ to })}
                />
              </div>
            </div>
          )}

          <div className="flex justify-end border-t border-line pt-2">
            <button
              type="button"
              disabled={!active}
              onClick={() => onChange(EMPTY_FILTERS)}
              className="rounded-xl px-3 py-2 text-sm text-ink-muted hover:bg-card-hover hover:text-ink disabled:opacity-40"
            >
              Clear filters
            </button>
          </div>
        </div>
      </Popover>
    </>
  );
}
