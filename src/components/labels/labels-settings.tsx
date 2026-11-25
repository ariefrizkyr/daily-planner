"use client";

import { ArrowDown, ArrowUp, MoreHorizontal, Plus } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { confirmBox, confirmButton, listBox, quiet } from "@/components/planner/settings-styles";
import { IconButton } from "@/components/ui/icon-button";
import { menuDangerItem, menuItem } from "@/components/ui/menu-items";
import { Popover } from "@/components/ui/popover";
import { usePlanner, usePlannerState } from "@/hooks/planner/provider";
import { nextLabelColor } from "@/lib/labels";
import { LABEL_COLORS, LABEL_NAME_MAX, type Label, type LabelColor } from "@/lib/types";
import { colorName, LABEL_TINT, LabelDot } from "./label-chip";

export const LABELS_SECTION_ID = "settings-labels";

const tasksText = (n: number) => `${n} ${n === 1 ? "task" : "tasks"}`;

/** A colour dot that opens the palette (swatches) in a popover. */
function ColorButton({ color, label, onPick }: { color: LabelColor; label: string; onPick: (color: LabelColor) => void }) {
  const anchorRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton
        ref={anchorRef}
        size="sm"
        label={`${label}: ${colorName(color)}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <LabelDot color={color} className="h-3.5 w-3.5" />
      </IconButton>
      <Popover anchorRef={anchorRef} open={open} onClose={() => setOpen(false)} label={label} className="w-[13.5rem]">
        <div role="group" aria-label="Colours" className="grid grid-cols-5 gap-2 p-1">
          {LABEL_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={c === color}
              aria-label={colorName(c)}
              title={colorName(c)}
              data-autofocus={c === color ? "" : undefined}
              onClick={() => {
                setOpen(false);
                onPick(c);
              }}
              style={{ background: LABEL_TINT[c].bg, borderColor: LABEL_TINT[c].ink }}
              className={`h-8 w-8 rounded-full border pointer-coarse:h-10 pointer-coarse:w-10 ${
                c === color ? "ring-2 ring-accent ring-offset-2 ring-offset-card" : ""
              }`}
            />
          ))}
        </div>
      </Popover>
    </>
  );
}

/** Name field that saves on Enter / blur and reverts on Escape. */
function NameInput({ label, onRename }: { label: Label; onRename: (name: string) => void }) {
  const [draft, setDraft] = useState(label.name);
  const [synced, setSynced] = useState(label.name);
  if (label.name !== synced) {
    setSynced(label.name);
    setDraft(label.name);
  }
  const commit = () => {
    if (draft.trim() && draft.trim() !== label.name) onRename(draft);
    else setDraft(label.name);
  };
  return (
    <input
      aria-label={`Name of the label ${label.name}`}
      value={draft}
      maxLength={LABEL_NAME_MAX}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        } else if (e.key === "Escape") {
          // Only the edit is cancelled, not the Settings dialog.
          e.preventDefault();
          setDraft(label.name);
          e.currentTarget.blur();
        }
      }}
      className="field-ring field-ring-quiet h-9 min-w-0 flex-1 bg-transparent px-2 text-base text-ink hover:bg-card-hover focus:bg-bg md:text-[15px] pointer-coarse:h-11"
    />
  );
}

type Mode = { kind: "delete" } | { kind: "merge"; into: string } | null;

function LabelRow({
  label,
  index,
  count,
  onChanged,
}: {
  label: Label;
  index: number;
  count: number | undefined;
  onChanged: () => void;
}) {
  const { labels } = usePlannerState();
  const { updateLabel, moveLabel, deleteLabel, mergeLabels } = usePlanner();
  const menuRef = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [mode, setMode] = useState<Mode>(null);
  const others = labels.filter((l) => l.id !== label.id);
  const mergeId = useId();

  return (
    <li className="flex flex-col gap-2 px-2 py-1.5">
      <div className="flex items-center gap-1">
        <ColorButton color={label.color} label={`Colour of ${label.name}`} onPick={(color) => void updateLabel(label.id, { color })} />
        <NameInput label={label} onRename={(name) => void updateLabel(label.id, { name })} />
        <span className="w-16 shrink-0 text-right text-xs tabular-nums text-ink-faint">
          {count === undefined ? "" : tasksText(count)}
        </span>
        <IconButton size="sm" label={`Move ${label.name} up`} disabled={index === 0} onClick={() => void moveLabel(label.id, -1)}>
          <ArrowUp size={15} aria-hidden />
        </IconButton>
        <IconButton
          size="sm"
          label={`Move ${label.name} down`}
          disabled={index === labels.length - 1}
          onClick={() => void moveLabel(label.id, 1)}
        >
          <ArrowDown size={15} aria-hidden />
        </IconButton>
        <IconButton
          ref={menuRef}
          size="sm"
          label={`More for ${label.name}`}
          aria-haspopup="dialog"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((v) => !v)}
        >
          <MoreHorizontal size={15} aria-hidden />
        </IconButton>
        <Popover anchorRef={menuRef} open={menuOpen} onClose={() => setMenuOpen(false)} label={`${label.name} actions`} align="end" className="w-52">
          <div className="flex flex-col">
            {others.length > 0 && (
              <button
                type="button"
                className={menuItem}
                onClick={() => {
                  setMenuOpen(false);
                  setMode({ kind: "merge", into: others[0].id });
                }}
              >
                Merge into…
              </button>
            )}
            <button
              type="button"
              className={menuDangerItem(false)}
              onClick={() => {
                setMenuOpen(false);
                setMode({ kind: "delete" });
              }}
            >
              Delete
            </button>
          </div>
        </Popover>
      </div>

      {mode?.kind === "delete" && (
        <div role="group" aria-label={`Delete ${label.name}`} className={confirmBox}>
          <p className="text-sm">
            Delete “{label.name}”?{" "}
            {count === 0 ? "No task has it." : `${count === undefined ? "Its tasks" : tasksText(count)} will lose it.`}
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" data-autofocus onClick={() => setMode(null)} className={`${confirmButton} hover:bg-card/60`}>
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                setMode(null);
                void deleteLabel(label.id).then(onChanged);
              }}
              className={`${confirmButton} bg-card/70 font-medium hover:bg-card`}
            >
              Delete
            </button>
          </div>
        </div>
      )}

      {mode?.kind === "merge" && (
        <div role="group" aria-label={`Merge ${label.name}`} className={confirmBox}>
          <label htmlFor={mergeId} className="text-sm">
            Merge “{label.name}” into
          </label>
          <select
            id={mergeId}
            value={mode.into}
            onChange={(e) => setMode({ kind: "merge", into: e.target.value })}
            className="field text-ink"
          >
            {others.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
          <p className="text-xs">
            {count === 0
              ? "No task has it yet"
              : `${count === undefined ? "Its tasks get" : count === 1 ? "1 task gets" : `${count} tasks get`} “${
                  others.find((l) => l.id === mode.into)?.name ?? ""
                }” instead`}
            , then “{label.name}” is deleted.
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setMode(null)} className={`${confirmButton} hover:bg-card/60`}>
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                const into = mode.into;
                setMode(null);
                void mergeLabels(label.id, into).then(onChanged);
              }}
              className={`${confirmButton} bg-card/70 font-medium hover:bg-card`}
            >
              Merge
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

function NewLabelForm({ onDone }: { onDone: (created: boolean) => void }) {
  const { labels } = usePlannerState();
  const { createLabel } = usePlanner();
  const [name, setName] = useState("");
  const [color, setColor] = useState<LabelColor>(() => nextLabelColor(labels));
  const [saving, setSaving] = useState(false);
  const id = useId();

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim()) return;
        setSaving(true);
        const created = await createLabel(name, color);
        setSaving(false);
        if (created) onDone(true);
      }}
      className="flex items-center gap-1 rounded-2xl bg-panel p-2"
    >
      <ColorButton color={color} label="Colour of the new label" onPick={setColor} />
      <label htmlFor={id} className="sr-only">
        New label name
      </label>
      <input
        id={id}
        autoFocus
        value={name}
        maxLength={LABEL_NAME_MAX}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onDone(false);
          }
        }}
        placeholder="Label name"
        className="field min-w-0 flex-1"
      />
      <button type="button" onClick={() => onDone(false)} className={quiet}>
        Cancel
      </button>
      <button
        type="submit"
        disabled={!name.trim() || saving}
        className="rounded-xl bg-accent px-3 py-2 text-sm font-medium text-accent-ink disabled:opacity-60 pointer-coarse:min-h-11"
      >
        Add
      </button>
    </form>
  );
}

/** Settings → Labels: rename, recolour, reorder, merge and delete labels, with how many tasks use each. */
export function LabelsSettings() {
  const { labels } = usePlannerState();
  const { labelUsage } = usePlanner();
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const [adding, setAdding] = useState(false);

  const loadCounts = useCallback(() => {
    labelUsage().then(setCounts, () => setCounts(null));
  }, [labelUsage]);
  useEffect(loadCounts, [loadCounts]);

  return (
    <section id={LABELS_SECTION_ID} aria-labelledby={`${LABELS_SECTION_ID}-title`} className="flex scroll-mt-4 flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h3 id={`${LABELS_SECTION_ID}-title`} className="text-xs font-medium uppercase tracking-wide text-ink-faint">
          Labels
        </h3>
        {!adding && (
          <button type="button" onClick={() => setAdding(true)} className={`${quiet} inline-flex items-center gap-1`}>
            <Plus size={15} aria-hidden /> New label
          </button>
        )}
      </div>
      {adding && (
        <NewLabelForm
          onDone={(created) => {
            setAdding(false);
            if (created) loadCounts();
          }}
        />
      )}
      {labels.length === 0 ? (
        !adding && (
          <p className="rounded-2xl border border-dashed border-line px-3 py-3 text-sm text-ink-muted">
            No labels yet. Add one here, or type #name when adding a task.
          </p>
        )
      ) : (
        <ul className={listBox}>
          {labels.map((label, index) => (
            <LabelRow key={label.id} label={label} index={index} count={counts?.[label.id]} onChanged={loadCounts} />
          ))}
        </ul>
      )}
    </section>
  );
}
