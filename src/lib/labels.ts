import { LABEL_COLORS, LABEL_NAME_MAX, type Label, type LabelColor, type SearchFilters } from "./types";

// Label rules shared by the optimistic UI, the demo store and the quick-add parsing.

/** Display order: position, then name. Mirrors `task_label_ids` in 0010_labels.sql. */
export function byLabelOrder(a: Label, b: Label): number {
  return a.position - b.position || a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id);
}

/** The known labels among `ids`, in display order (unknown ids are dropped). */
export function labelsOf(ids: string[], labels: Label[]): Label[] {
  return labels.filter((l) => ids.includes(l.id)).sort(byLabelOrder);
}

/** `ids` deduplicated, without unknown labels, in display order. */
export function orderLabelIds(ids: string[], labels: Label[]): string[] {
  return labelsOf(ids, labels).map((l) => l.id);
}

/** A new label's colour: the palette in turn, so neighbours differ. */
export function nextLabelColor(labels: Label[]): LabelColor {
  return LABEL_COLORS[labels.length % LABEL_COLORS.length];
}

/** Trimmed, inner whitespace collapsed; null when empty or too long (mirrors `labels_name_check`). */
export function cleanLabelName(name: string): string | null {
  const clean = name.trim().replace(/\s+/g, " ");
  return clean && clean.length <= LABEL_NAME_MAX ? clean : null;
}

export function findLabelByName(labels: Label[], name: string): Label | undefined {
  const needle = name.trim().toLowerCase();
  return labels.find((l) => l.name.toLowerCase() === needle);
}

export const hasLabelFilter = (f: Pick<SearchFilters, "labelIds" | "noLabel">) => f.labelIds.length > 0 || f.noLabel;

/**
 * Whether a task with `labelIds` passes the label part of the filters: no
 * label and "No label" on, or any / all of the picked labels. Mirrors
 * `search_tasks`.
 */
export function matchesLabelFilter(labelIds: string[], f: Pick<SearchFilters, "labelIds" | "labelMode" | "noLabel">): boolean {
  if (!hasLabelFilter(f)) return true;
  if (f.noLabel && labelIds.length === 0) return true;
  if (!f.labelIds.length) return false;
  return f.labelMode === "all"
    ? f.labelIds.every((id) => labelIds.includes(id))
    : f.labelIds.some((id) => labelIds.includes(id));
}

/** `#` starts a label only at the start of the text or after whitespace ("issue#12" is plain text). */
const atWordStart = (text: string, index: number) => index === 0 || /\s/.test(text[index - 1]);

/** The `#query` being typed at `caret`, if any: where its `#` is and what follows it. */
export function hashQueryAt(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const start = before.lastIndexOf("#");
  if (start === -1 || !atWordStart(text, start)) return null;
  const query = before.slice(start + 1);
  return /\s/.test(query) ? null : { start, query };
}

/** `text` without `text[start, end)`, the spaces around the gap collapsed. */
export function cutToken(text: string, start: number, end: number): string {
  const head = text.slice(0, start).replace(/\s+$/, "");
  const tail = text.slice(end).replace(/^\s+/, "");
  return head && tail ? `${head} ${tail}` : head || tail;
}

/**
 * Quick-add parsing: each `#name` (at a word start) naming an existing label
 * (case-insensitive, longest name first, so "#deep work" beats "#deep") is
 * taken out of the title and returned as a label. Anything else stays text,
 * so "Fix issue #12" is left alone.
 */
export function takeLabelTokens(text: string, labels: Label[]): { title: string; labelIds: string[] } {
  const byLength = [...labels].sort((a, b) => b.name.length - a.name.length);
  const found: string[] = [];
  let title = text;
  let index = title.indexOf("#");
  while (index !== -1) {
    const rest = title.slice(index + 1).toLowerCase();
    const label = atWordStart(title, index)
      ? byLength.find((l) => {
          const name = l.name.toLowerCase();
          return rest.startsWith(name) && (rest.length === name.length || /[\s.,;:!?)]/.test(rest[name.length]));
        })
      : undefined;
    if (label) {
      if (!found.includes(label.id)) found.push(label.id);
      title = cutToken(title, index, index + 1 + label.name.length);
      // The cut shifts the text: scan again from the start (earlier `#`s just don't match again).
      index = title.indexOf("#");
    } else {
      index = title.indexOf("#", index + 1);
    }
  }
  return { title: title.trim(), labelIds: found };
}
