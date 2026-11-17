import type { ListColor, PlannerList } from "@/lib/types";

export const TINT: Record<ListColor, { bg: string; ink: string }> = {
  sage: { bg: "var(--tint-sage)", ink: "var(--tint-sage-ink)" },
  sky: { bg: "var(--tint-sky)", ink: "var(--tint-sky-ink)" },
  lavender: { bg: "var(--tint-lavender)", ink: "var(--tint-lavender-ink)" },
  rose: { bg: "var(--tint-rose)", ink: "var(--tint-rose-ink)" },
  sand: { bg: "var(--tint-sand)", ink: "var(--tint-sand-ink)" },
  clay: { bg: "var(--tint-clay)", ink: "var(--tint-clay-ink)" },
};

/** Emoji (or colour dot) + name. */
export function ListLabel({ list }: { list: PlannerList }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      {list.emoji ? (
        <span aria-hidden className="w-5 text-center">
          {list.emoji}
        </span>
      ) : (
        <span
          aria-hidden
          className="mx-1.5 h-2.5 w-2.5 shrink-0 rounded-full"
          style={{ background: list.color ? TINT[list.color].ink : "var(--ink-faint)" }}
        />
      )}
      <span className="truncate">{list.name}</span>
    </span>
  );
}

/** Small tinted chip naming a task's list on day cards. */
export function ListChip({ list }: { list: PlannerList }) {
  const tint = list.color ? TINT[list.color] : null;
  return (
    <span
      className="inline-flex max-w-[9rem] items-center gap-1 truncate rounded-full px-2 py-0.5 text-xs"
      style={{ background: tint?.bg ?? "var(--panel)", color: tint?.ink ?? "var(--ink-muted)" }}
    >
      {list.emoji && <span aria-hidden>{list.emoji}</span>}
      <span className="truncate">{list.name}</span>
    </span>
  );
}
