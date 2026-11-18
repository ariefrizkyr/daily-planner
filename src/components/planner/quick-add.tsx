"use client";

import { Plus } from "lucide-react";
import { useId, useState } from "react";
import { usePlanner } from "@/hooks/planner/provider";
import type { ContainerTarget } from "@/lib/rules";

/** "Add a task" row: Enter adds and keeps focus for the next one. */
export function QuickAdd({ target, label }: { target: ContainerTarget; label: string }) {
  const { createTask } = usePlanner();
  const [title, setTitle] = useState("");
  const id = useId();

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!title.trim()) return;
        void createTask(target, title);
        setTitle("");
      }}
      className="field-ring field-ring-quiet flex h-10 items-center gap-2.5 rounded-2xl bg-card/70 px-3 pointer-coarse:h-11 focus-within:bg-card hover:bg-card"
    >
      <Plus size={16} className="shrink-0 text-ink-faint" aria-hidden />
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <input
        id={id}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && (setTitle(""), e.currentTarget.blur())}
        placeholder="Add a task"
        autoComplete="off"
        enterKeyHint="done"
        className="field-input"
      />
    </form>
  );
}
