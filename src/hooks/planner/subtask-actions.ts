import { subtaskKey } from "@/lib/column-items";
import { notesToText } from "@/lib/notes";
import { positionAfterLast, positionBetween } from "@/lib/position";
import { placementPatch, REPEATING_SUBTASK_DATE_MESSAGE, type ContainerTarget } from "@/lib/rules";
import type { ISODate, NotesDoc, Subtask, SubtaskPatch, Task } from "@/lib/types";
import { byPosition, errorMessage, isTempId, pick, quote, tempId, type Core } from "./core";

/** Position for a new subtask: just after `afterPosition`, falling back to the end. */
function subtaskPosition(subtasks: Subtask[], afterPosition?: number): number {
  const sorted = subtasks.map((s) => s.position).sort((a, b) => a - b);
  if (afterPosition !== undefined) {
    const between = positionBetween(afterPosition, sorted.find((p) => p > afterPosition));
    if (between !== null) return between;
  }
  return positionAfterLast(sorted);
}

/**
 * Subtask mutations, optimistic like the task ones. Each change that the
 * database's auto-complete rule reacts to (add, check, uncheck, delete,
 * promote, move to another task) mirrors the rule on the parent right away and
 * settles it after saving (see `applyParentRule` / `settleParent` in core).
 */
export function createSubtaskActions(core: Core) {
  const { store, dispatch, notify, remember, task, subtaskOwner, findSubtask, patchSubtasks } = core;

  /**
   * Patches a subtask optimistically and saves it; a changed done state also
   * runs the parent rule. With `history` the change goes on the undo stack
   * (undo writes the patched fields' earlier values back), and `message`
   * shows it in a toast. Resolves to whether it was saved.
   */
  async function saveSubtask(
    taskId: string,
    subtaskId: string,
    patch: SubtaskPatch,
    history?: { label: string; message?: string },
  ): Promise<boolean> {
    const parent = task(taskId);
    const before = parent?.subtasks.find((s) => s.id === subtaskId);
    if (!parent || !before || isTempId(subtaskId)) return false;
    if (patch.title !== undefined && !patch.title.trim()) return false;
    const apply = (value: Subtask) => (subs: Subtask[]) =>
      subs.map((s) => (s.id === subtaskId ? value : s)).sort(byPosition);
    const toggled = patch.done !== undefined && patch.done !== before.done;
    patchSubtasks(taskId, apply({ ...before, ...patch }));
    const ruled = toggled ? core.applyParentRule(taskId, !patch.done) : null;
    try {
      await store.updateSubtask(subtaskId, patch);
    } catch (err) {
      patchSubtasks(taskId, apply(before));
      core.rollbackParent(parent, ruled);
      notify(errorMessage(err, "Couldn't save the subtask"));
      return false;
    }
    if (history) {
      const previous = pick(before, Object.keys(patch) as (keyof Subtask)[]) as SubtaskPatch;
      remember(
        history.label,
        async () => {
          const owner = subtaskOwner(subtaskId);
          if (!owner) throw new Error("The subtask is gone");
          await saveSubtask(owner.id, subtaskId, previous);
        },
        history.message,
      );
    }
    if (toggled) void core.settleParent(parent, ruled);
    return true;
  }

  /** Moves a subtask under another task optimistically (the rule runs for both); resolves to whether it was saved. */
  async function relocateSubtask(subtaskId: string, fromId: string, toId: string, position: number): Promise<boolean> {
    const from = task(fromId);
    const to = task(toId);
    const sub = from?.subtasks.find((s) => s.id === subtaskId);
    if (!from || !sub || !to || fromId === toId || isTempId(subtaskId)) return false;
    // Subtasks of a repeating instance have no date of their own (as move_subtask does).
    const moved: Subtask = { ...sub, task_id: toId, position, scheduled_date: to.recurrence_id ? null : sub.scheduled_date };
    patchSubtasks(fromId, (subs) => subs.filter((s) => s.id !== subtaskId));
    patchSubtasks(toId, (subs) => [...subs.filter((s) => s.id !== subtaskId), moved].sort(byPosition));
    const fromRuled = core.applyParentRule(fromId, false);
    const toRuled = core.applyParentRule(toId, !sub.done);
    try {
      await store.moveSubtask(subtaskId, toId, position);
    } catch (err) {
      patchSubtasks(toId, (subs) => subs.filter((s) => s.id !== subtaskId));
      patchSubtasks(fromId, (subs) => [...subs.filter((s) => s.id !== subtaskId), sub].sort(byPosition));
      core.rollbackParent(from, fromRuled);
      core.rollbackParent(to, toRuled);
      notify(errorMessage(err, "Couldn't move the subtask"));
      return false;
    }
    void core.settleParent(from, fromRuled);
    void core.settleParent(to, toRuled);
    return true;
  }

  return {
    /** The task a subtask belongs to, found by the subtask's id. */
    getSubtask: findSubtask,

    /** Adds a subtask at the end, or right after `afterPosition` when given. Returns the position it got. */
    async addSubtask(taskId: string, title: string, afterPosition?: number): Promise<number | undefined> {
      const parent = task(taskId);
      const trimmed = title.trim();
      if (!parent || !trimmed || isTempId(taskId)) return undefined;
      const draft: Subtask = {
        id: tempId(),
        task_id: taskId,
        title: trimmed,
        done: false,
        position: subtaskPosition(parent.subtasks, afterPosition),
        notes: null,
        notes_text: "",
        scheduled_date: null,
        day_position: 0,
        rolled_over_count: 0,
      };
      patchSubtasks(taskId, (subs) => [...subs, draft].sort(byPosition));
      // A new open subtask reopens a done parent.
      const ruled = core.applyParentRule(taskId, true);
      try {
        const saved = await store.createSubtask({ task_id: taskId, title: trimmed, position: draft.position });
        patchSubtasks(taskId, (subs) => subs.map((s) => (s.id === draft.id ? saved : s)));
      } catch (err) {
        patchSubtasks(taskId, (subs) => subs.filter((s) => s.id !== draft.id));
        core.rollbackParent(parent, ruled);
        notify(errorMessage(err, "Couldn't add the subtask"));
        return undefined;
      }
      void core.settleParent(parent, ruled);
      return draft.position;
    },

    async updateSubtask(taskId: string, subtaskId: string, patch: SubtaskPatch) {
      await saveSubtask(taskId, subtaskId, patch);
    },

    /** Notes are text edits: saved (debounced by the editor) without an undo entry, like task notes. */
    updateSubtaskNotes(taskId: string, subtaskId: string, notes: NotesDoc) {
      return saveSubtask(taskId, subtaskId, { notes, notes_text: notesToText(notes) });
    },

    /** Checks or unchecks a subtask (quiet; Ctrl+Z reverts it). The parent rule may follow with its own toast. */
    async toggleSubtask(taskId: string, subtaskId: string) {
      const before = task(taskId)?.subtasks.find((s) => s.id === subtaskId);
      if (!before) return;
      await saveSubtask(taskId, subtaskId, { done: !before.done }, {
        label: `${before.done ? "Reopened" : "Completed"} ${quote(before.title)}`,
      });
    },

    async deleteSubtask(taskId: string, subtaskId: string) {
      const parent = task(taskId);
      const removed = parent?.subtasks.find((s) => s.id === subtaskId);
      if (!parent || !removed || isTempId(subtaskId)) return;
      patchSubtasks(taskId, (subs) => subs.filter((s) => s.id !== subtaskId));
      const ruled = core.applyParentRule(taskId, false);
      try {
        await store.deleteSubtask(subtaskId);
      } catch (err) {
        patchSubtasks(taskId, (subs) => [...subs.filter((s) => s.id !== subtaskId), removed].sort(byPosition));
        core.rollbackParent(parent, ruled);
        notify(errorMessage(err, "Couldn't delete the subtask"));
        return;
      }
      remember(
        `Deleted ${quote(removed.title)}`,
        async () => {
          // Re-inserted as it was (notes, date, rollover count); the restore applies no parent rule.
          patchSubtasks(taskId, (subs) => [...subs, removed].sort(byPosition));
          try {
            await store.restoreSubtask(removed, null);
          } catch (err) {
            patchSubtasks(taskId, (subs) => subs.filter((s) => s.id !== removed.id));
            throw err;
          }
        },
        "Subtask deleted",
      );
      void core.settleParent(parent, ruled);
    },

    /** Reorders a subtask to `toIndex` within its task. */
    async moveSubtask(taskId: string, subtaskId: string, toIndex: number) {
      const current = task(taskId)?.subtasks;
      const before = current?.find((s) => s.id === subtaskId);
      const subs = current?.filter((s) => s.id !== subtaskId);
      if (!subs || !before) return;
      const position =
        positionBetween(subs[toIndex - 1]?.position, subs[toIndex]?.position) ??
        ((subs[toIndex - 1]?.position ?? 0) + (subs[toIndex]?.position ?? 0)) / 2;
      await saveSubtask(taskId, subtaskId, { position }, { label: `Reordered ${quote(before.title)}` });
    },

    /**
     * Gives a subtask its own day (it shows there as a card and stays under its
     * parent), or clears it with `date` null. On a day it lands at its slot in
     * `orderedKeys` (the day's final order, its key included) or at the end.
     * Moving to another day or unscheduling says so with Undo; a reorder within
     * its day is quiet.
     */
    async scheduleSubtask(taskId: string, subtaskId: string, date: ISODate | null, orderedKeys?: string[]) {
      const parent = task(taskId);
      const sub = parent?.subtasks.find((s) => s.id === subtaskId);
      if (!parent || !sub) return;
      if (date && parent.recurrence_id) {
        notify(REPEATING_SUBTASK_DATE_MESSAGE);
        return;
      }
      if (date === sub.scheduled_date && !orderedKeys) return;
      if (date === null) {
        const label = `Unscheduled ${quote(sub.title)}`;
        await saveSubtask(taskId, subtaskId, { scheduled_date: null }, { label, message: label });
        return;
      }
      const key = subtaskKey(subtaskId);
      const target: ContainerTarget = { kind: "day", date };
      const order = orderedKeys ?? [...core.itemsIn(target, key).map((i) => i.key), key];
      await saveSubtask(
        taskId,
        subtaskId,
        { scheduled_date: date, day_position: core.slotPosition(key, order) },
        {
          label: `Moved ${quote(sub.title)}`,
          message: date === sub.scheduled_date ? undefined : `Moved to ${core.placeName(target)}`,
        },
      );
    },

    /**
     * Turns a subtask into a standalone task (title, done state, notes, rollover
     * count) on a day or in a list. It lands at its slot in `orderedKeys` (the
     * target's final order, the subtask's column key standing in for the new
     * task), at the end when that is omitted, or, promoted onto its own day,
     * exactly where its card was.
     */
    async promoteSubtask(taskId: string, subtaskId: string, target: ContainerTarget, orderedKeys?: string[]) {
      const parent = task(taskId);
      const sub = parent?.subtasks.find((s) => s.id === subtaskId);
      if (!parent || !sub || isTempId(subtaskId) || isTempId(taskId)) return;
      const key = subtaskKey(subtaskId);
      const inPlace = !orderedKeys && target.kind === "day" && target.date === sub.scheduled_date;
      const position = inPlace
        ? sub.day_position
        : core.slotPosition(key, orderedKeys ?? [...core.itemsIn(target, key).map((i) => i.key), key]);
      const placement = placementPatch(target, position);
      const draft: Task = {
        ...placement,
        id: tempId(),
        title: sub.title,
        notes: sub.notes,
        notes_text: sub.notes_text,
        done: sub.done,
        done_at: sub.done ? new Date().toISOString() : null,
        rolled_over_count: sub.rolled_over_count,
        recurrence_id: null,
        created_at: new Date().toISOString(),
        subtasks: [],
        label_ids: [],
      };
      dispatch({ type: "tasksUpserted", tasks: [draft] });
      patchSubtasks(taskId, (subs) => subs.filter((s) => s.id !== subtaskId));
      const ruled = core.applyParentRule(taskId, false);

      let saved: Task;
      try {
        saved = await store.promoteSubtask(subtaskId, placement, placement.position);
      } catch (err) {
        dispatch({ type: "tasksRemoved", ids: [draft.id] });
        patchSubtasks(taskId, (subs) => [...subs, sub].sort(byPosition));
        core.rollbackParent(parent, ruled);
        notify(errorMessage(err, "Couldn't promote the subtask"));
        return;
      }
      dispatch({ type: "taskReplaced", tempId: draft.id, task: saved });

      remember(
        `Promoted ${quote(sub.title)}`,
        async () => {
          const promoted = task(saved.id) ?? saved;
          dispatch({ type: "tasksRemoved", ids: [saved.id] });
          patchSubtasks(taskId, (subs) => [...subs.filter((s) => s.id !== subtaskId), sub].sort(byPosition));
          try {
            await store.restoreSubtask(sub, saved.id);
          } catch (err) {
            dispatch({ type: "tasksUpserted", tasks: [promoted] });
            patchSubtasks(taskId, (subs) => subs.filter((s) => s.id !== subtaskId));
            throw err;
          }
        },
        `Promoted to ${core.placeName(target)}`,
      );
      void core.settleParent(parent, ruled);
    },

    /** Moves a subtask to the end of another task's subtasks (it keeps its notes and date). */
    async reparentSubtask(subtaskId: string, fromId: string, toId: string) {
      const sub = task(fromId)?.subtasks.find((s) => s.id === subtaskId);
      const to = task(toId);
      if (!sub || !to || fromId === toId || isTempId(toId)) return;
      const position = positionAfterLast(to.subtasks.map((s) => s.position));
      if (!(await relocateSubtask(subtaskId, fromId, toId, position))) return;
      remember(
        `Moved ${quote(sub.title)} to ${quote(to.title)}`,
        async () => {
          const owner = subtaskOwner(subtaskId);
          if (owner) await relocateSubtask(subtaskId, owner.id, fromId, sub.position);
        },
        `Moved subtask to ${quote(to.title)}`,
      );
    },
  };
}
