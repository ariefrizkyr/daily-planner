"use client";

import { X } from "lucide-react";
import { usePlannerState } from "@/hooks/planner/provider";
import { labelsOf } from "@/lib/labels";
import { LABEL_COLORS, type Label, type LabelColor } from "@/lib/types";

/** Pastel background and deeper ink of each palette colour (the `--tint-*` tokens in globals.css). */
export const LABEL_TINT = Object.fromEntries(
  LABEL_COLORS.map((c) => [c, { bg: `var(--tint-${c})`, ink: `var(--tint-${c}-ink)` }]),
) as Record<LabelColor, { bg: string; ink: string }>;

/** "Sage", "Butter": the colour's name for screen readers and tooltips. */
export const colorName = (color: LabelColor) => color.charAt(0).toUpperCase() + color.slice(1);

export function LabelDot({ color, className = "h-1.5 w-1.5" }: { color: LabelColor; className?: string }) {
  return <span aria-hidden className={`shrink-0 rounded-full ${className}`} style={{ background: LABEL_TINT[color].ink }} />;
}

/**
 * Colour dot + name on the label's tint; the text is the regular ink, readable
 * on every tint. "sm" on cards and results, "md" in the details.
 */
export function LabelChip({ label, onRemove, size = "sm" }: { label: Label; onRemove?: () => void; size?: "sm" | "md" }) {
  const text = size === "md" ? "gap-1.5 pl-2 text-xs leading-6" : "gap-1 pl-1.5 text-[11px] leading-[18px]";
  return (
    <span
      className={`inline-flex min-w-0 max-w-[11rem] items-center rounded-full text-ink ${text} ${
        onRemove ? "pr-0.5" : size === "md" ? "pr-2.5" : "pr-2"
      }`}
      style={{ background: LABEL_TINT[label.color].bg }}
    >
      <LabelDot color={label.color} />
      <span className="truncate">{label.name}</span>
      {onRemove && (
        <button
          type="button"
          aria-label={`Remove label ${label.name}`}
          title={`Remove ${label.name}`}
          onClick={onRemove}
          className={`inline-flex shrink-0 items-center justify-center rounded-full text-ink-muted hover:bg-card/70 hover:text-ink pointer-coarse:h-7 pointer-coarse:w-7 ${
            size === "md" ? "h-5 w-5" : "h-4 w-4"
          }`}
        >
          <X size={size === "md" ? 12 : 10} aria-hidden />
        </button>
      )}
    </span>
  );
}

/**
 * A task's labels as chips in display order: the first `max`, then "+N"
 * (whose tooltip and accessible name list the rest). Nothing without labels.
 */
export function LabelChips({ ids, max = 3, className = "" }: { ids: string[]; max?: number; className?: string }) {
  const { labels } = usePlannerState();
  const shown = labelsOf(ids, labels);
  if (!shown.length) return null;
  const rest = shown.slice(max);
  return (
    <span role="list" aria-label="Labels" className={`flex min-w-0 flex-wrap items-center gap-1 ${className}`}>
      {shown.slice(0, max).map((label) => (
        <span role="listitem" key={label.id} className="min-w-0">
          <LabelChip label={label} />
        </span>
      ))}
      {rest.length > 0 && (
        <span
          role="listitem"
          title={rest.map((l) => l.name).join(", ")}
          aria-label={`and ${rest.length} more: ${rest.map((l) => l.name).join(", ")}`}
          className="rounded-full bg-panel px-1.5 text-[11px] leading-[18px] text-ink-muted"
        >
          +{rest.length}
        </span>
      )}
    </span>
  );
}
