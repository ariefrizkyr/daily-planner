"use client";

import { Plus } from "lucide-react";
import { useId, useState, type ChangeEvent, type KeyboardEvent, type RefObject, type SyntheticEvent } from "react";
import { Popover } from "@/components/ui/popover";
import { usePlanner, usePlannerState } from "@/hooks/planner/provider";
import { cleanLabelName, cutToken, findLabelByName, hashQueryAt, labelsOf, takeLabelTokens } from "@/lib/labels";
import { LABELS_PER_TASK_MAX, type Label } from "@/lib/types";
import { LabelChip, LabelDot } from "./label-chip";

const MAX_SUGGESTIONS = 8;

type Suggestion = { kind: "label"; label: Label } | { kind: "create"; name: string };

/**
 * A title field that takes labels: typing `#` at a word start suggests labels
 * (arrows + Enter / Tab, or a click; Enter alone takes a label starting with
 * the typed text); picking one (or "Create “name”") takes the `#text` out of
 * the title and attaches a chip. On submit `take()` also
 * turns `#name` words naming an existing label into labels; any other `#`
 * stays text, so "Fix issue #12" is just a title.
 */
export function useLabelEntry(anchorRef: RefObject<HTMLElement | null>) {
  const { labels } = usePlannerState();
  const { createLabel } = usePlanner();
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [token, setToken] = useState<{ start: number; end: number; query: string } | null>(null);
  /** The suggestion picked with the arrow keys; null until the user moves. */
  const [active, setActive] = useState<number | null>(null);
  const listId = useId();

  const full = picked.length >= LABELS_PER_TASK_MAX;
  const needle = token?.query.toLowerCase() ?? "";
  const newName = token ? cleanLabelName(token.query) : null;
  const suggestions: Suggestion[] = token && !full
    ? [
        ...labels
          .filter((l) => !picked.includes(l.id) && l.name.toLowerCase().includes(needle))
          .sort((a, b) => Number(b.name.toLowerCase().startsWith(needle)) - Number(a.name.toLowerCase().startsWith(needle)))
          .slice(0, MAX_SUGGESTIONS)
          .map((label) => ({ kind: "label" as const, label })),
        ...(newName && !findLabelByName(labels, newName) ? [{ kind: "create" as const, name: newName }] : []),
      ]
    : [];
  const open = suggestions.length > 0;
  // Enter picks only a highlighted suggestion. Without arrow keys that is an existing label
  // starting with what was typed, never "Create": "Fix issue #12" + Enter just adds the task.
  const first = suggestions[0];
  const current =
    active !== null
      ? Math.min(active, suggestions.length - 1)
      : first?.kind === "label" && needle && first.label.name.toLowerCase().startsWith(needle)
        ? 0
        : null;
  const optionId = (index: number) => `${listId}-${index}`;

  /** Re-reads the `#query` around the caret. */
  const track = (value: string, caret: number | null) => {
    const found = caret === null ? null : hashQueryAt(value, caret);
    setToken(found && caret !== null ? { start: found.start, end: caret, query: found.query } : null);
    setActive(null);
  };

  const attach = (id: string) => setPicked((ids) => (ids.includes(id) ? ids : [...ids, id]));

  const choose = async (suggestion: Suggestion | undefined) => {
    if (!suggestion || !token) return;
    setText((value) => cutToken(value, token.start, token.end));
    setToken(null);
    if (suggestion.kind === "label") {
      attach(suggestion.label.id);
    } else {
      const created = await createLabel(suggestion.name);
      if (created) attach(created.id);
    }
  };

  const inputProps = {
    value: text,
    role: "combobox" as const,
    "aria-expanded": open,
    "aria-controls": listId,
    "aria-autocomplete": "list" as const,
    "aria-activedescendant": open && current !== null ? optionId(current) : undefined,
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      setText(e.target.value);
      track(e.target.value, e.target.selectionStart);
    },
    // Caret moves (clicks, arrow keys) open or close the suggestions.
    onSelect: (e: SyntheticEvent<HTMLInputElement>) => {
      const input = e.currentTarget;
      if (token?.end !== input.selectionStart) track(input.value, input.selectionStart);
    },
  };

  /** The suggestion keys (arrows; Enter / Tab pick the highlighted one); returns whether it used the key. */
  const handleKey = (e: KeyboardEvent<HTMLInputElement>): boolean => {
    if (!open) return false;
    const last = suggestions.length - 1;
    const highlighted = current === null ? undefined : suggestions[current];
    // A complete label name: Enter adds the task right away (`take()` turns the #name into the label).
    if (
      e.key === "Enter" &&
      active === null &&
      highlighted?.kind === "label" &&
      highlighted.label.name.toLowerCase() === needle
    ) {
      return false;
    }
    if (e.key === "ArrowDown") setActive(current === null || current >= last ? 0 : current + 1);
    else if (e.key === "ArrowUp") setActive(current === null || current <= 0 ? last : current - 1);
    else if ((e.key === "Enter" || e.key === "Tab") && current !== null) void choose(suggestions[current]);
    else return false;
    e.preventDefault();
    return true;
  };

  const suggestionsPopover = (
    <Popover
      anchorRef={anchorRef}
      open={open}
      onClose={() => setToken(null)}
      label="Label suggestions"
      autoFocus={false}
      className="w-64"
    >
      <ul id={listId} role="listbox" aria-label="Labels" className="flex flex-col">
        {suggestions.map((suggestion, index) => (
          <li
            key={suggestion.kind === "label" ? suggestion.label.id : "create"}
            id={optionId(index)}
            role="option"
            aria-selected={index === current}
            onMouseDown={(e) => e.preventDefault()}
            onMouseEnter={() => setActive(index)}
            onClick={() => void choose(suggestion)}
            className={`flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-[15px] pointer-coarse:min-h-11 ${
              index === current ? "bg-card-hover" : ""
            } ${suggestion.kind === "create" ? "text-ink-muted" : "text-ink"}`}
          >
            {suggestion.kind === "label" ? (
              <>
                <LabelDot color={suggestion.label.color} className="h-2.5 w-2.5" />
                <span className="min-w-0 truncate">{suggestion.label.name}</span>
              </>
            ) : (
              <>
                <Plus size={15} aria-hidden className="shrink-0" />
                <span className="min-w-0 truncate">
                  Create <span className="text-ink">“{suggestion.name}”</span>
                </span>
              </>
            )}
          </li>
        ))}
      </ul>
    </Popover>
  );

  const chips = picked.length > 0 && (
    <span role="list" aria-label="Labels for the new task" className="flex flex-wrap items-center gap-1">
      {labelsOf(picked, labels).map((label) => (
        <span role="listitem" key={label.id}>
          <LabelChip label={label} onRemove={() => setPicked((ids) => ids.filter((id) => id !== label.id))} />
        </span>
      ))}
    </span>
  );

  return {
    text,
    inputProps,
    handleKey,
    suggestionsPopover,
    chips,
    /** The title without label words and every label for it (picked ones and `#name`s of existing labels). */
    take(): { title: string; labelIds: string[] } {
      const { title, labelIds } = takeLabelTokens(text, labels);
      return { title, labelIds: [...new Set([...picked, ...labelIds])].slice(0, LABELS_PER_TASK_MAX) };
    },
    /** Empties the field and its chips (after a save, or Escape). */
    reset() {
      setText("");
      setToken(null);
      setPicked([]);
    },
  };
}
