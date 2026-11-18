"use client";

import { useEffect, useRef, useState } from "react";
import { useDebouncedCallback } from "@/hooks/use-debounced-callback";

interface TitleFieldProps {
  value: string;
  done: boolean;
  onSave: (title: string) => void;
}

/** Debounced title editor; external changes resync unless the field is focused. */
export function TitleField({ value, done, onSave }: TitleFieldProps) {
  const [draft, setDraft] = useState(value);
  const [synced, setSynced] = useState(value);
  const [focused, setFocused] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const save = useDebouncedCallback((title: string) => {
    if (title.trim() && title.trim() !== value) onSave(title.trim());
  }, 600);

  if (value !== synced && !focused) {
    setSynced(value);
    setDraft(value);
  }

  // Grow with content instead of scrolling.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    // scrollHeight excludes the 1px border drawn by .field-ring.
    el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
  }, [draft]);

  return (
    <div>
      <label htmlFor="task-title" className="sr-only">
        Title
      </label>
      <textarea
        id="task-title"
        ref={ref}
        rows={1}
        value={draft}
        maxLength={500}
        onChange={(e) => {
          setDraft(e.target.value);
          save(e.target.value);
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          save.flush();
          if (!draft.trim()) setDraft(value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
        aria-invalid={!draft.trim()}
        className={`field-ring field-ring-quiet -mx-2 block w-[calc(100%+1rem)] resize-none overflow-hidden rounded-xl bg-transparent px-2 py-1 text-xl font-semibold leading-snug tracking-tight ${
          done ? "text-done-ink" : "text-ink"
        }`}
      />
      {!draft.trim() && <p className="text-xs text-warn-ink">A task needs a title.</p>}
    </div>
  );
}
