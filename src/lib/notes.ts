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
