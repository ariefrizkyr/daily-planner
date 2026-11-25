import { LABELS_MAX_MESSAGE, StoreError, UNIQUE_VIOLATION_CODE } from "@/lib/errors";
import { cleanLabelName, findLabelByName, nextLabelColor, orderLabelIds } from "@/lib/labels";
import { positionAfterLast } from "@/lib/position";
import { LABEL_NAME_MAX, LABELS_PER_TASK_MAX, type Label, type LabelSnapshot, type Task } from "@/lib/types";
import { errorMessage, quote, type Core } from "./core";

export type LabelInput = Partial<Pick<Label, "name" | "color">>;

const TAKEN_MESSAGE = "A label with that name already exists";
const NAME_MESSAGE = `Give the label a name of up to ${LABEL_NAME_MAX} characters`;

function labelError(err: unknown, fallback: string): string {
  return err instanceof StoreError && err.code === UNIQUE_VIOLATION_CODE ? TAKEN_MESSAGE : errorMessage(err, fallback);
}

/**
 * Labels and the labels of tasks, optimistic like the other actions. Every
 * saved change goes on the undo stack: deleting or merging a label is undone
 * from a snapshot of its links (`restoreLabel`), so tasks outside the loaded
 * window get it back too.
 */
export function createLabelActions(core: Core) {
  const { store, dispatch, get, notify, remember, task, mutateTask } = core;
  const findLabel = (id: string) => get().labels.find((l) => l.id === id);

  /** The loaded tasks rewritten by `update` (only those it changes). */
  function patchLoadedTasks(update: (task: Task) => string[] | null) {
    const changed = Object.values(get().tasks).flatMap((t) => {
      const ids = update(t);
      return ids ? [{ ...t, label_ids: orderLabelIds(ids, get().labels) }] : [];
    });
    if (changed.length) dispatch({ type: "tasksUpserted", tasks: changed });
  }

  /** Puts a deleted or merged label back (undo), here and in the store. */
  async function restore(snapshot: LabelSnapshot) {
    await store.restoreLabel(snapshot);
    const { label, task_ids: taskIds, merged_into: merged } = snapshot;
    if (merged) {
      patchLoadedTasks((t) =>
        merged.task_ids.includes(t.id) ? t.label_ids.filter((id) => id !== merged.id) : null,
      );
    }
    dispatch({ type: "labelUpserted", label });
    patchLoadedTasks((t) =>
      taskIds.includes(t.id) && t.label_ids.length < LABELS_PER_TASK_MAX ? [...t.label_ids, label.id] : null,
    );
    await core.syncRecurrences();
  }

  /** Optimistically gives a task exactly `labelIds`; resolves to whether it was saved. */
  function saveTaskLabels(taskId: string, labelIds: string[]): Promise<boolean> {
    const next = orderLabelIds(labelIds, get().labels);
    if (next.length > LABELS_PER_TASK_MAX) {
      notify(LABELS_MAX_MESSAGE);
      return Promise.resolve(false);
    }
    // The optimistic labels stay (`taskSynced` keeps local labels): a reply to an
    // older toggle must not overwrite a newer one that is still being saved.
    return mutateTask(taskId, { label_ids: next }, async () => {
      await store.setTaskLabels(taskId, next);
      return task(taskId) as Task;
    });
  }

  async function setTaskLabels(taskId: string, labelIds: string[]) {
    const current = task(taskId);
    if (!current) return;
    const before = current.label_ids;
    if (orderLabelIds(labelIds, get().labels).join() === before.join()) return;
    if (!(await saveTaskLabels(taskId, labelIds))) return;
    // Quiet like a check, still on the Ctrl+Z stack.
    remember(`Changed the labels of ${quote(current.title)}`, async () => {
      if (!task(taskId)) throw new Error("The task is gone");
      await saveTaskLabels(taskId, before);
    });
  }

  /** Creates a label at the end (colour: the next one of the palette unless given); resolves to it, or null. */
  async function createLabel(name: string, color = nextLabelColor(get().labels)): Promise<Label | null> {
    const clean = cleanLabelName(name);
    if (!clean) {
      notify(NAME_MESSAGE);
      return null;
    }
    if (findLabelByName(get().labels, clean)) {
      notify(TAKEN_MESSAGE);
      return null;
    }
    try {
      const label = await store.createLabel({
        name: clean,
        color,
        position: positionAfterLast(get().labels.map((l) => l.position)),
      });
      dispatch({ type: "labelUpserted", label });
      remember(`Created the label ${quote(label.name)}`, async () => {
        await store.deleteLabel(label.id);
        dispatch({ type: "labelRemoved", id: label.id });
        await core.syncRecurrences();
      });
      return label;
    } catch (err) {
      notify(labelError(err, "Couldn't create the label"));
      return null;
    }
  }

  /** Optimistic rename / recolour / move; resolves to whether it was saved. */
  async function saveLabel(id: string, patch: Partial<Label>): Promise<boolean> {
    const before = findLabel(id);
    if (!before) return false;
    dispatch({ type: "labelUpserted", label: { ...before, ...patch } });
    try {
      dispatch({ type: "labelUpserted", label: await store.updateLabel(id, patch) });
      return true;
    } catch (err) {
      if (findLabel(id)) dispatch({ type: "labelUpserted", label: before });
      notify(labelError(err, "Couldn't save the label"));
      return false;
    }
  }

  return {
    setTaskLabels,

    /** Adds or removes one label (menus, the details' picker). */
    toggleTaskLabel(taskId: string, labelId: string) {
      const current = task(taskId);
      if (!current) return Promise.resolve();
      const on = current.label_ids.includes(labelId);
      return setTaskLabels(taskId, on ? current.label_ids.filter((id) => id !== labelId) : [...current.label_ids, labelId]);
    },

    createLabel,

    /** Renames and/or recolours a label. */
    async updateLabel(id: string, input: LabelInput) {
      const before = findLabel(id);
      if (!before) return;
      const patch: Partial<Label> = {};
      if (input.name !== undefined) {
        const clean = cleanLabelName(input.name);
        if (!clean) return notify(NAME_MESSAGE);
        const taken = findLabelByName(get().labels, clean);
        if (taken && taken.id !== id) return notify(TAKEN_MESSAGE);
        if (clean !== before.name) patch.name = clean;
      }
      if (input.color !== undefined && input.color !== before.color) patch.color = input.color;
      if (!Object.keys(patch).length || !(await saveLabel(id, patch))) return;
      const previous = { name: before.name, color: before.color };
      remember(`${patch.name ? "Renamed" : "Recoloured"} the label ${quote(before.name)}`, async () => {
        if (!findLabel(id)) throw new Error("The label is gone");
        await saveLabel(id, previous);
      });
    },

    /** Swaps a label with its neighbour above (-1) or below (+1). */
    async moveLabel(id: string, delta: -1 | 1) {
      const labels = get().labels;
      const index = labels.findIndex((l) => l.id === id);
      const other = labels[index + delta];
      if (index === -1 || !other) return;
      const self = labels[index];
      // Distinct positions even if two were equal: the label moving down ends up after its neighbour.
      const [mine, theirs] =
        self.position === other.position
          ? delta > 0
            ? [other.position + 1, other.position]
            : [other.position - 1, other.position]
          : [other.position, self.position];
      const saved = await Promise.all([saveLabel(self.id, { position: mine }), saveLabel(other.id, { position: theirs })]);
      if (!saved.every(Boolean)) return;
      remember(`Moved the label ${quote(self.name)}`, async () => {
        await Promise.all([saveLabel(self.id, { position: self.position }), saveLabel(other.id, { position: other.position })]);
      });
    },

    /** Deletes a label everywhere; Undo puts it back on every task and repeat rule that had it. */
    async deleteLabel(id: string) {
      const label = findLabel(id);
      if (!label) return;
      const before = Object.values(get().tasks).filter((t) => t.label_ids.includes(id));
      dispatch({ type: "labelRemoved", id });
      let snapshot: LabelSnapshot;
      try {
        snapshot = await store.deleteLabel(id);
      } catch (err) {
        dispatch({ type: "labelUpserted", label });
        dispatch({ type: "tasksUpserted", tasks: before.filter((t) => task(t.id)) });
        notify(labelError(err, "Couldn't delete the label"));
        return;
      }
      void core.syncRecurrences().catch(() => undefined);
      remember(`Deleted the label ${quote(label.name)}`, () => restore(snapshot), `Deleted the label ${quote(label.name)}`);
    },

    /** Moves every task (and repeat rule) of `fromId` to `intoId` and deletes `fromId`. */
    async mergeLabels(fromId: string, intoId: string) {
      const from = findLabel(fromId);
      const into = findLabel(intoId);
      if (!from || !into || fromId === intoId) return;
      const before = Object.values(get().tasks).filter((t) => t.label_ids.includes(fromId));
      patchLoadedTasks((t) =>
        t.label_ids.includes(fromId) ? [...t.label_ids.filter((l) => l !== fromId), intoId] : null,
      );
      dispatch({ type: "labelRemoved", id: fromId });
      let snapshot: LabelSnapshot;
      try {
        snapshot = await store.mergeLabels(fromId, intoId);
      } catch (err) {
        dispatch({ type: "labelUpserted", label: from });
        dispatch({ type: "tasksUpserted", tasks: before.filter((t) => task(t.id)) });
        notify(labelError(err, "Couldn't merge the labels"));
        return;
      }
      void core.syncRecurrences().catch(() => undefined);
      const label = `Merged ${quote(from.name)} into ${quote(into.name)}`;
      remember(label, () => restore(snapshot), label);
    },

    /** How many tasks carry each label (all of them, not only the loaded ones). */
    labelUsage: () => store.labelUsage(),
  };
}
