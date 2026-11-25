"use client";

import { useId } from "react";
import { usePlannerState } from "@/hooks/planner/provider";
import type { LabelMode, SearchFilters } from "@/lib/types";
import { LABEL_TINT, LabelDot } from "./label-chip";

type LabelFilters = Pick<SearchFilters, "labelIds" | "labelMode" | "noLabel">;

const MODES: { value: LabelMode; label: string }[] = [
  { value: "any", label: "Any" },
  { value: "all", label: "All" },
];

const chip =
  "inline-flex h-8 max-w-full items-center gap-1.5 rounded-full px-2.5 text-sm transition-colors duration-150 pointer-coarse:h-11";

/**
 * Label part of the filters: toggle chips for every label and "No label",
 * plus Any / All once two labels are picked. Nothing when there are no labels.
 */
export function LabelFilter({ filters, onChange }: { filters: LabelFilters; onChange: (patch: Partial<LabelFilters>) => void }) {
  const { labels } = usePlannerState();
  const modeId = useId();
  if (!labels.length) return null;

  const toggle = (id: string) =>
    onChange({
      labelIds: filters.labelIds.includes(id) ? filters.labelIds.filter((l) => l !== id) : [...filters.labelIds, id],
    });

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="px-3 pb-1 text-xs font-medium uppercase tracking-wide text-ink-faint">Labels</legend>
      <div className="flex flex-wrap gap-1.5 px-2">
        {labels.map((label) => {
          const on = filters.labelIds.includes(label.id);
          return (
            <button
              key={label.id}
              type="button"
              aria-pressed={on}
              onClick={() => toggle(label.id)}
              style={on ? { background: LABEL_TINT[label.color].bg } : undefined}
              className={`${chip} ${on ? "font-medium text-ink" : "bg-panel text-ink-muted hover:text-ink"}`}
            >
              <LabelDot color={label.color} className="h-2 w-2" />
              <span className="truncate">{label.name}</span>
            </button>
          );
        })}
        <button
          type="button"
          aria-pressed={filters.noLabel}
          onClick={() => onChange({ noLabel: !filters.noLabel })}
          className={`${chip} ${filters.noLabel ? "bg-accent-soft font-medium text-ink" : "bg-panel text-ink-muted hover:text-ink"}`}
        >
          No label
        </button>
      </div>
      {filters.labelIds.length > 1 && (
        <div className="flex items-center gap-2 px-3 text-xs text-ink-muted">
          <span id={modeId}>Tasks with</span>
          <div role="radiogroup" aria-labelledby={modeId} className="grid grid-cols-2 gap-1 rounded-xl bg-panel p-1">
            {MODES.map((mode) => (
              <button
                key={mode.value}
                type="button"
                role="radio"
                aria-checked={filters.labelMode === mode.value}
                onClick={() => onChange({ labelMode: mode.value })}
                className={`rounded-lg px-3 py-1 text-sm ${
                  filters.labelMode === mode.value ? "bg-card text-ink shadow-soft" : "text-ink-muted"
                }`}
              >
                {mode.label}
              </button>
            ))}
          </div>
          <span>of these labels</span>
        </div>
      )}
    </fieldset>
  );
}
