"use client";

import { useState } from "react";
import { LIST_COLORS, type ListColor, type PlannerList } from "@/lib/types";
import type { ListInput } from "@/hooks/planner/actions";
import { TINT } from "./list-label";

interface ListEditorProps {
  list?: PlannerList;
  onSave: (input: ListInput) => void;
  onCancel: () => void;
  onDelete?: () => void;
}

/** Create/rename form for a list, with an in-place two-step delete. */
export function ListEditor({ list, onSave, onCancel, onDelete }: ListEditorProps) {
  const [name, setName] = useState(list?.name ?? "");
  const [emoji, setEmoji] = useState(list?.emoji ?? "");
  const [color, setColor] = useState<ListColor | null>(list?.color ?? null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const locked = list?.is_default ?? false;

  return (
    <form
      className="flex flex-col gap-3 p-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        onSave({ name: name.trim(), emoji: emoji.trim() || null, color });
      }}
    >
      <div className="flex gap-2">
        <label className="sr-only" htmlFor="list-emoji">
          Emoji
        </label>
        <input
          id="list-emoji"
          value={emoji}
          onChange={(e) => setEmoji(Array.from(e.target.value).slice(-2).join(""))}
          placeholder="🙂"
          className="h-11 w-12 rounded-xl border border-line bg-bg text-center text-base focus:border-accent focus:outline-none"
        />
        <label className="sr-only" htmlFor="list-name">
          List name
        </label>
        <input
          id="list-name"
          data-autofocus
          value={name}
          disabled={locked}
          maxLength={80}
          onChange={(e) => setName(e.target.value)}
          placeholder="List name"
          className="h-11 min-w-0 flex-1 rounded-xl border border-line bg-bg px-3 text-base focus:border-accent focus:outline-none disabled:text-ink-muted"
        />
      </div>
      <fieldset className="flex flex-wrap items-center gap-2">
        <legend className="sr-only">Colour</legend>
        <button
          type="button"
          aria-pressed={color === null}
          aria-label="No colour"
          onClick={() => setColor(null)}
          className={`h-7 w-7 rounded-full border border-line ${color === null ? "ring-2 ring-accent ring-offset-2 ring-offset-card" : ""}`}
        />
        {LIST_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={color === c}
            aria-label={c}
            onClick={() => setColor(c)}
            style={{ background: TINT[c].bg, borderColor: TINT[c].ink }}
            className={`h-7 w-7 rounded-full border ${color === c ? "ring-2 ring-accent ring-offset-2 ring-offset-card" : ""}`}
          />
        ))}
      </fieldset>
      {confirmingDelete ? (
        <div className="flex items-center justify-between gap-2 rounded-xl bg-warn-soft px-3 py-2 text-sm text-warn-ink">
          <span>Delete list and its unscheduled tasks? Scheduled tasks stay on their days.</span>
          <span className="flex shrink-0 gap-1">
            <button type="button" onClick={() => setConfirmingDelete(false)} className="rounded-lg px-2 py-1 hover:underline">
              Keep
            </button>
            <button type="button" onClick={onDelete} className="rounded-lg px-2 py-1 font-medium hover:underline">
              Delete
            </button>
          </span>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2">
          {onDelete && !locked ? (
            <button
              type="button"
              onClick={() => setConfirmingDelete(true)}
              className="rounded-xl px-3 py-2 text-sm text-ink-muted hover:bg-card-hover hover:text-ink"
            >
              Delete
            </button>
          ) : (
            <span />
          )}
          <span className="flex gap-2">
            <button type="button" onClick={onCancel} className="rounded-xl px-3 py-2 text-sm text-ink-muted hover:bg-card-hover hover:text-ink">
              Cancel
            </button>
            <button type="submit" disabled={!name.trim()} className="rounded-xl bg-accent px-3 py-2 text-sm font-medium text-accent-ink disabled:opacity-50">
              {list ? "Save" : "Create"}
            </button>
          </span>
        </div>
      )}
    </form>
  );
}
