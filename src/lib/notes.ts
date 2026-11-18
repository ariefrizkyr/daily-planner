import type { NotesDoc } from "./types";

const BLOCK_TYPES = new Set(["paragraph", "listItem", "heading", "blockquote", "codeBlock"]);

/** Plain text of a Tiptap document, one line per block (stored as `notes_text`). */
export function notesToText(doc: NotesDoc | null | undefined): string {
  if (!doc) return "";
  const lines: string[] = [];
  let current = "";

  const walk = (node: NotesDoc) => {
    if (node.type === "text") current += node.text ?? "";
    if (node.type === "hardBreak") current += "\n";
    node.content?.forEach(walk);
    if (node.type && BLOCK_TYPES.has(node.type) && current) {
      lines.push(current);
      current = "";
    }
  };
  walk(doc);
  if (current) lines.push(current);
  return lines.join("\n").trim();
}

/**
 * Notes of a task that becomes a subtask, appended to its new parent's notes:
 * a bold paragraph with the child's title, then the child's content. Returns
 * null when the child has no notes (nothing is added).
 */
export function appendNestedNotes(
  parent: NotesDoc | null,
  childTitle: string,
  child: NotesDoc | null,
): { notes: NotesDoc; notes_text: string } | null {
  if (!child || !notesToText(child)) return null;
  const heading: NotesDoc = {
    type: "paragraph",
    content: [{ type: "text", text: childTitle, marks: [{ type: "bold" }] }],
  };
  const notes: NotesDoc = {
    type: "doc",
    content: [...structuredClone(parent?.content ?? []), heading, ...structuredClone(child.content ?? [])],
  };
  return { notes, notes_text: notesToText(notes) };
}

const SAFE_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

/** Accepts http(s)/mailto links; bare domains get https://. Anything else is rejected. */
export function normalizeLink(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(raw)
    ? raw
    : raw.includes("@") && !raw.includes("/")
      ? `mailto:${raw}`
      : `https://${raw}`;
  try {
    const url = new URL(candidate);
    return SAFE_PROTOCOLS.has(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

export function isSafeLink(href: string): boolean {
  try {
    return SAFE_PROTOCOLS.has(new URL(href).protocol);
  } catch {
    return false;
  }
}
