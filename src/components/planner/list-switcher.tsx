"use client";

import { Check, ChevronsUpDown, Pencil, Plus } from "lucide-react";
import { useRef, useState } from "react";
import { Popover } from "@/components/ui/popover";
import { usePlanner, usePlannerState } from "@/hooks/planner/provider";
import type { PlannerList } from "@/lib/types";
import { ListEditor } from "./list-editor";
import { ListLabel } from "./list-label";

type Mode = { kind: "pick" } | { kind: "new" } | { kind: "edit"; list: PlannerList };

/** "Brain Dump ⇅" header: pick, create, edit and delete lists. */
export function ListSwitcher() {
  const { lists, activeListId } = usePlannerState();
  const { setActiveList, createList, updateList, deleteList } = usePlanner();
  const anchorRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>({ kind: "pick" });
  const active = lists.find((l) => l.id === activeListId) ?? lists[0];

  const close = () => {
    setOpen(false);
    setMode({ kind: "pick" });
  };

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
        className="-ml-2 flex min-w-0 items-center gap-1.5 rounded-xl px-2 py-1.5 text-lg font-semibold tracking-tight text-ink transition-colors duration-150 hover:bg-card-hover"
      >
        {active && <ListLabel list={active} />}
        <ChevronsUpDown size={16} className="shrink-0 text-ink-muted" aria-hidden />
        <span className="sr-only">Switch list</span>
      </button>
      <Popover anchorRef={anchorRef} open={open} onClose={close} label="Lists" className="w-72">
        {mode.kind === "pick" && (
          <div className="flex flex-col">
            <ul className="flex flex-col">
              {lists.map((list) => (
                <li key={list.id} className="group flex items-center">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveList(list.id);
                      close();
                    }}
                    className="flex min-h-10 min-w-0 flex-1 items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-[15px] hover:bg-card-hover pointer-coarse:min-h-11"
                  >
                    <ListLabel list={list} />
                    {list.id === active?.id && <Check size={15} className="shrink-0 text-accent" aria-label="Selected" />}
                  </button>
                  <button
                    type="button"
                    aria-label={`Edit ${list.name}`}
                    onClick={() => setMode({ kind: "edit", list })}
                    className="rounded-lg p-2 text-ink-faint hover:text-ink pointer-coarse:p-3"
                  >
                    <Pencil size={14} aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
            <div className="my-1 h-px bg-line" />
            <button
              type="button"
              onClick={() => setMode({ kind: "new" })}
              className="flex items-center gap-2 rounded-xl px-3 py-2 text-[15px] text-ink-muted hover:bg-card-hover hover:text-ink pointer-coarse:min-h-11"
            >
              <Plus size={15} aria-hidden /> New list
            </button>
          </div>
        )}
        {mode.kind === "new" && (
          <ListEditor
            onCancel={() => setMode({ kind: "pick" })}
            onSave={async (input) => {
              close();
              await createList(input);
            }}
          />
        )}
        {mode.kind === "edit" && (
          <ListEditor
            list={mode.list}
            onCancel={() => setMode({ kind: "pick" })}
            onSave={(input) => {
              close();
              void updateList(mode.list.id, mode.list.is_default ? { emoji: input.emoji, color: input.color } : input);
            }}
            onDelete={() => {
              close();
              void deleteList(mode.list.id);
            }}
          />
        )}
      </Popover>
    </>
  );
}
