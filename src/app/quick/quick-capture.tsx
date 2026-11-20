"use client";

import { Check } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { loadStore, type PlannerStore } from "@/lib/data";
import { useIsDesktop } from "@/hooks/use-is-desktop";
import { hideQuick, notifyQuickSaved, onQuickShown } from "@/lib/desktop";
import { positionAfterLast } from "@/lib/position";
import { initialQuickList, rememberQuickList } from "@/lib/quick-dump";
import type { PlannerList } from "@/lib/types";
import { quickCard } from "./card";

const ADDED_MS = 700;

/**
 * Files a thought as an unscheduled task in a list (Brain Dump by default, the
 * last pick remembered), like the in-app Quick dump. Enter saves and closes,
 * Cmd/Ctrl+Enter saves and stays, Esc closes (clears in a browser tab).
 */
export function QuickCapture() {
  const [store, setStore] = useState<PlannerStore | null>(null);
  const [lists, setLists] = useState<PlannerList[]>([]);
  const [listId, setListId] = useState<string>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [title, setTitle] = useState("");
  const [missingTitle, setMissingTitle] = useState(false);
  const [saving, setSaving] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const timerRef = useRef<number>(undefined);
  const titleId = useId();
  const desktop = useIsDesktop();

  // Load the lists, and refresh them (and refocus the field) every time the window is shown again.
  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      try {
        const next = await loadStore();
        const fresh = await next.listLists();
        if (cancelled) return;
        setStore(next);
        setLists(fresh);
        setListId((current) => (fresh.some((l) => l.id === current) ? current : initialQuickList(fresh)));
        setLoadFailed(false);
      } catch {
        if (!cancelled) setLoadFailed(true);
      }
    };
    const onFocus = () => {
      inputRef.current?.focus();
      void refresh();
    };
    void refresh();
    window.addEventListener("focus", onFocus);
    // The Mac app shows its panel without activating itself, so the page may not get `focus`.
    const stopShown = onQuickShown(onFocus);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
      stopShown();
      window.clearTimeout(timerRef.current);
    };
  }, []);

  const list = lists.find((l) => l.id === listId);

  const save = async (another: boolean) => {
    const trimmed = title.trim();
    if (!trimmed) {
      setMissingTitle(true);
      inputRef.current?.focus();
      return;
    }
    if (!store || !list || saving) return;
    setSaving(true);
    setSaveFailed(false);
    try {
      const last = await store.lastListPosition(list.id);
      await store.createTask({
        list_id: list.id,
        title: trimmed,
        scheduled_date: null,
        position: positionAfterLast(last === null ? [] : [last]),
      });
      // The main window reloads its planner so the task shows there right away.
      void notifyQuickSaved();
      setTitle("");
      setAdded(list.name);
      window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        setAdded(null);
        if (!another) void hideQuick();
      }, another ? ADDED_MS * 2 : ADDED_MS);
    } catch {
      setSaveFailed(true);
    } finally {
      setSaving(false);
      inputRef.current?.focus();
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    if (desktop) void hideQuick();
    setTitle("");
    setMissingTitle(false);
  };

  if (loadFailed && !store) {
    return (
      <div role="alert" className={`${quickCard} flex items-center gap-3`}>
        <p className="min-w-0 flex-1 text-[15px]">Couldn’t load your lists.</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="shrink-0 rounded-xl border border-line px-3 py-2 text-sm text-ink hover:bg-card-hover"
        >
          Try again
        </button>
      </div>
    );
  }

  const status = added ? `Added to ${added}` : saveFailed ? "Couldn’t add it. Try again." : null;

  return (
    <form
      noValidate
      aria-labelledby={titleId}
      onKeyDown={onKeyDown}
      onSubmit={(e) => {
        e.preventDefault();
        void save(false);
      }}
      className={`${quickCard} flex flex-col gap-3`}
    >
      <h1 id={titleId} className="sr-only">
        Quick capture
      </h1>
      <input
        ref={inputRef}
        autoFocus
        value={title}
        onChange={(e) => {
          setTitle(e.target.value);
          if (e.target.value.trim()) setMissingTitle(false);
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
          e.preventDefault();
          void save(e.metaKey || e.ctrlKey);
        }}
        aria-label="Title"
        aria-required="true"
        aria-invalid={missingTitle || undefined}
        aria-describedby={missingTitle ? `${titleId}-error` : undefined}
        placeholder="What’s on your mind?"
        autoComplete="off"
        enterKeyHint="done"
        className="field"
      />
      <div className="flex items-center gap-2 text-sm text-ink-muted">
        <label className="flex min-w-0 flex-1 items-center gap-2">
          <span className="shrink-0">Add to</span>
          <select
            value={listId ?? ""}
            disabled={!store}
            onChange={(e) => {
              setListId(e.target.value);
              rememberQuickList(e.target.value);
            }}
            className="field min-w-0 flex-1"
          >
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.emoji ? `${l.emoji} ` : ""}
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          disabled={!store || saving}
          className="shrink-0 rounded-xl bg-accent px-3 py-2 text-sm font-medium text-accent-ink disabled:opacity-60"
        >
          Save
        </button>
      </div>
      <p role="status" className="flex h-5 items-center gap-1.5 text-xs text-ink-faint">
        {missingTitle ? (
          <span id={`${titleId}-error`} className="text-warn-ink">
            Give it a title first.
          </span>
        ) : status ? (
          <span className={added ? "inline-flex items-center gap-1.5 text-done-ink" : "text-warn-ink"}>
            {added && <Check size={14} aria-hidden />}
            {status}
          </span>
        ) : (
          `Enter saves · ⌘/Ctrl+Enter saves and adds another · Esc ${desktop ? "closes" : "clears"}`
        )}
      </p>
    </form>
  );
}
