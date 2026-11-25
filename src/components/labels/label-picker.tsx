"use client";

import { Check, Plus } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { usePlannerState } from "@/hooks/planner/provider";
import { cleanLabelName, findLabelByName } from "@/lib/labels";
import { LABEL_NAME_MAX, LABELS_PER_TASK_MAX } from "@/lib/types";
import { LabelDot } from "./label-chip";

interface LabelPickerProps {
  /** Label ids that are on. */
  selected: string[];
  onToggle: (labelId: string) => void;
  /** Creates a label named `name` (and turns it on). */
  onCreate: (name: string) => void;
  /** Accessible name of the filter field, e.g. “Labels of “Buy milk””. */
  label: string;
}

type Option = { kind: "label"; id: string } | { kind: "create"; name: string };

/**
 * Type-to-filter checklist of the user's labels (a combobox: focus stays in
 * the field, arrows move, Enter toggles; a click toggles too), with
 * "Create “name”" when nothing matches exactly.
 */
export function LabelPicker({ selected, onToggle, onCreate, label }: LabelPickerProps) {
  const { labels } = usePlannerState();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();

  useEffect(() => inputRef.current?.focus(), []);

  const needle = query.trim().toLowerCase();
  const matches = labels.filter((l) => l.name.toLowerCase().includes(needle));
  const newName = cleanLabelName(query);
  const options: Option[] = [
    ...matches.map((l) => ({ kind: "label" as const, id: l.id })),
    ...(newName && !findLabelByName(labels, newName) ? [{ kind: "create" as const, name: newName }] : []),
  ];
  const full = selected.length >= LABELS_PER_TASK_MAX;
  const current = Math.min(active, options.length - 1);
  const optionId = (index: number) => `${listId}-${index}`;

  const choose = (option: Option | undefined) => {
    if (!option) return;
    if (option.kind === "create") {
      if (full) return;
      onCreate(option.name);
      setQuery("");
      setActive(0);
    } else if (selected.includes(option.id) || !full) {
      onToggle(option.id);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const last = options.length - 1;
    if (e.key === "ArrowDown") setActive(current >= last ? 0 : current + 1);
    else if (e.key === "ArrowUp") setActive(current <= 0 ? last : current - 1);
    else if (e.key === "Home" && options.length) setActive(0);
    else if (e.key === "End" && options.length) setActive(last);
    else if (e.key === "Enter") choose(options[current]);
    else return;
    e.preventDefault();
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="px-1">
        <input
          ref={inputRef}
          role="combobox"
          aria-label={label}
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={current >= 0 ? optionId(current) : undefined}
          value={query}
          maxLength={LABEL_NAME_MAX}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          placeholder={labels.length ? "Find or create a label" : "Name a new label"}
          autoComplete="off"
          className="field w-full"
        />
      </div>
      <ul
        id={listId}
        role="listbox"
        aria-label="Labels"
        aria-multiselectable="true"
        className="mt-1 flex max-h-64 flex-col overflow-y-auto overscroll-contain"
      >
        {options.map((option, index) => {
          const isActive = index === current;
          const row = `flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[15px] transition-colors duration-150 pointer-coarse:min-h-11 ${
            isActive ? "bg-card-hover" : "hover:bg-card-hover"
          }`;
          if (option.kind === "create") {
            return (
              <li
                key="create"
                id={optionId(index)}
                role="option"
                aria-selected="false"
                aria-disabled={full || undefined}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(option)}
                className={`${row} text-ink-muted ${full ? "opacity-50" : ""}`}
              >
                <Plus size={15} aria-hidden className="shrink-0" />
                <span className="min-w-0 truncate">
                  Create <span className="text-ink">“{option.name}”</span>
                </span>
              </li>
            );
          }
          const item = labels.find((l) => l.id === option.id);
          if (!item) return null;
          const on = selected.includes(item.id);
          const disabled = full && !on;
          return (
            <li
              key={item.id}
              id={optionId(index)}
              role="option"
              aria-selected={on}
              aria-disabled={disabled || undefined}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(index)}
              onClick={() => choose(option)}
              className={`${row} text-ink ${disabled ? "opacity-50" : ""}`}
            >
              <span
                aria-hidden
                className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-md border ${
                  on ? "border-accent bg-accent text-accent-ink" : "border-line"
                }`}
              >
                {on && <Check size={12} strokeWidth={3} />}
              </span>
              <LabelDot color={item.color} className="h-2.5 w-2.5" />
              <span className="min-w-0 truncate">{item.name}</span>
            </li>
          );
        })}
      </ul>
      {options.length === 0 && (
        <p className="px-3 py-3 text-sm text-ink-faint">
          {labels.length ? "No labels match." : "No labels yet. Type a name to create one."}
        </p>
      )}
      {full && <p className="px-3 pb-1 text-xs text-ink-faint">Up to {LABELS_PER_TASK_MAX} labels per task.</p>}
    </div>
  );
}
