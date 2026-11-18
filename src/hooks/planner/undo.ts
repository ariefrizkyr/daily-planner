export const UNDO_LIMIT = 30;

export interface UndoEntry {
  id: number;
  /** Past-tense description of the change, e.g. “Moved “Buy milk” to Wed 19 Nov”. */
  label: string;
  /** Reverts the change using the snapshot taken when it was made. Throws if it can't. */
  undo: () => Promise<void>;
}

/**
 * Undo history: the latest `limit` changes, newest last. Entries are pushed by
 * the action that made a (persisted) change and carry a snapshot of what it
 * touched. In memory only, so the history ends with the page.
 */
export function createUndoStack(limit = UNDO_LIMIT) {
  const entries: UndoEntry[] = [];
  let lastId = 0;

  return {
    push(label: string, undo: () => Promise<void>): number {
      const id = ++lastId;
      entries.push({ id, label, undo });
      if (entries.length > limit) entries.shift();
      return id;
    },
    /** Removes and returns an entry (the newest by default). */
    take(id?: number): UndoEntry | undefined {
      const index = id === undefined ? entries.length - 1 : entries.findIndex((e) => e.id === id);
      return index === -1 ? undefined : entries.splice(index, 1)[0];
    },
    get size() {
      return entries.length;
    },
  };
}
