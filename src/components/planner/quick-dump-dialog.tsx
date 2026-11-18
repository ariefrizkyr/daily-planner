"use client";

import { Lightbulb } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { usePlanner, usePlannerState } from "@/hooks/planner/provider";
import { useFocusTrap } from "@/hooks/use-focus-trap";
import { useView } from "./view-context";

const LAST_LIST_KEY = "daily-planner:quick-dump-list";

function readLastList(): string | null {
  try {
    return window.localStorage.getItem(LAST_LIST_KEY);
  } catch {
    return null;
  }
}

function rememberList(id: string) {
  try {
    window.localStorage.setItem(LAST_LIST_KEY, id);
  } catch {
    // Storage unavailable: Brain Dump stays the default.
  }
}

/** Quick dump: files a thought as an unscheduled task in a list, never on today. */
export function QuickDumpDialog() {
  const { quickDumpOpen } = useView();
  return quickDumpOpen ? <QuickDumpPanel /> : null;
}

function QuickDumpPanel() {
  const { lists } = usePlannerState();
  const { createTask, notify } = usePlanner();
  const { setQuickDumpOpen } = useView();
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const [title, setTitle] = useState("");
  const [missingTitle, setMissingTitle] = useState(false);
  const [listId, setListId] = useState(() => {
    const last = readLastList();
    return lists.some((l) => l.id === last) ? last : (lists.find((l) => l.is_default)?.id ?? lists[0]?.id);
  });
  const close = useCallback(() => setQuickDumpOpen(false), [setQuickDumpOpen]);
  useFocusTrap(panelRef, true, close);
  // After the trap has recorded what to restore focus to.
  useEffect(() => inputRef.current?.focus(), []);

  const list = lists.find((l) => l.id === listId);

  const save = (another: boolean) => {
    const trimmed = title.trim();
    if (!trimmed || !list) {
      setMissingTitle(true);
      inputRef.current?.focus();
      return;
    }
    void createTask({ kind: "list", listId: list.id }, trimmed).then((saved) => {
      if (saved) notify(`Added to ${list.name}`);
    });
    if (!another) return close();
    setTitle("");
    inputRef.current?.focus();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div aria-hidden className="absolute inset-0 animate-fade-in bg-ink/15 backdrop-blur-[2px]" onClick={close} />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="relative w-full max-w-md animate-dialog-in rounded-3xl border border-line bg-card p-5 shadow-lift focus:outline-none"
      >
        <h2 id={titleId} className="flex items-center gap-2 text-lg font-semibold">
          <Lightbulb size={18} className="text-ink-muted" aria-hidden /> Quick dump
        </h2>
        <p className="mt-0.5 text-sm text-ink-muted">Get it out of your head; it won’t land on today.</p>
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            save(false);
          }}
          className="mt-4 flex flex-col gap-3"
        >
          <input
            ref={inputRef}
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              if (e.target.value.trim()) setMissingTitle(false);
            }}
            aria-label="Title"
            aria-required="true"
            aria-invalid={missingTitle || undefined}
            aria-describedby={missingTitle ? `${titleId}-error` : undefined}
            placeholder="What’s on your mind?"
            autoComplete="off"
            enterKeyHint="done"
            className="h-11 rounded-xl border border-line bg-bg px-3 text-base text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none md:text-[15px]"
          />
          {missingTitle && (
            <p id={`${titleId}-error`} className="-mt-1 text-xs text-warn-ink">
              Give it a title first.
            </p>
          )}
          <label className="flex items-center gap-2 text-sm text-ink-muted">
            <span className="shrink-0">Add to</span>
            <select
              value={listId ?? ""}
              onChange={(e) => {
                setListId(e.target.value);
                rememberList(e.target.value);
              }}
              className="h-10 min-w-0 flex-1 rounded-xl border border-line bg-bg px-2.5 text-base text-ink focus:border-accent focus:outline-none md:text-sm pointer-coarse:h-11"
            >
              {lists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.emoji ? `${l.emoji} ` : ""}
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <div className="mt-1 flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={close}
              className="rounded-xl px-3 py-2 text-sm text-ink-muted hover:bg-card-hover hover:text-ink pointer-coarse:min-h-11"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => save(true)}
              className="rounded-xl border border-line px-3 py-2 text-sm text-ink hover:bg-card-hover pointer-coarse:min-h-11"
            >
              Save &amp; add another
            </button>
            <button
              type="submit"
              className="rounded-xl bg-accent px-3 py-2 text-sm font-medium text-accent-ink pointer-coarse:min-h-11"
            >
              Save
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
