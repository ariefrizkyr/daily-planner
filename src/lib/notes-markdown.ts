import { normalizeLink } from "./notes";
import type { NotesDoc } from "./types";

// Notes ↔ markdown for the MCP tools, covering exactly what the notes editor
// supports: paragraphs (line breaks inside them), bold, italic, underline,
// strike, links, and nested bullet / numbered lists.
//   **bold**   _italic_ (or *italic*)   <u>underline</u>   ~~strike~~   [text](https://…)
//   - item / * item / + item   1. item   (indent by the marker's width to nest)
// Anything else (headings, quotes, code, tables, images) is kept as plain text.
// Links only keep http(s)/mailto targets (normalizeLink); others become their text.

type Mark = { type: "bold" | "italic" | "underline" | "strike" } | { type: "link"; attrs: { href: string } };
type Inline = NotesDoc;

// ---------------------------------------------------------------------------
// Tiptap JSON → markdown
// ---------------------------------------------------------------------------

/** Wrapping order, outermost first. */
const MARK_ORDER = ["link", "bold", "italic", "underline", "strike"];
const OPEN: Record<string, string> = { bold: "**", italic: "_", underline: "<u>", strike: "~~" };
const CLOSE: Record<string, string> = { bold: "**", italic: "_", underline: "</u>", strike: "~~" };

const escapeText = (text: string) => text.replace(/([\\*_~[\]<`])/g, "\\$1");

/** A paragraph line that would read back as a list item gets its marker escaped. */
const escapeLineStart = (line: string) => line.replace(/^(\s*)([-*+])(\s)/, "$1\\$2$3").replace(/^(\s*)(\d+)([.)])(\s)/, "$1$2\\$3$4");

function markKey(marks: NotesDoc["marks"]): string {
  return JSON.stringify(
    (marks ?? [])
      .filter((m) => MARK_ORDER.includes(m.type))
      .map((m) => (m.type === "link" ? `link:${String(m.attrs?.href ?? "")}` : m.type))
      .sort(),
  );
}

function wrap(text: string, marks: NotesDoc["marks"]): string {
  // Markers hug the words: surrounding spaces stay outside.
  const [, lead, core, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text) ?? ["", "", text, ""];
  if (!core) return text;
  const sorted = [...(marks ?? [])]
    .filter((m) => MARK_ORDER.includes(m.type))
    .sort((a, b) => MARK_ORDER.indexOf(a.type) - MARK_ORDER.indexOf(b.type));
  let out = core;
  for (const mark of [...sorted].reverse()) {
    if (mark.type === "link") {
      const href = normalizeLink(String(mark.attrs?.href ?? ""));
      if (href) out = `[${out}](${href.replace(/[()\s]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`)})`;
    } else {
      out = `${OPEN[mark.type]}${out}${CLOSE[mark.type]}`;
    }
  }
  return `${lead}${out}${trail}`;
}

/** Inline content of a paragraph; hard breaks become "\n". Adjacent runs with the same marks are merged. */
function inlineToMarkdown(nodes: NotesDoc[] = []): string {
  const runs: { text: string; marks: NotesDoc["marks"]; key: string }[] = [];
  for (const node of nodes) {
    if (node.type === "hardBreak") {
      runs.push({ text: "\n", marks: [], key: "break" });
      continue;
    }
    const text = node.type === "text" ? (node.text ?? "") : plainText(node);
    if (!text) continue;
    const key = markKey(node.marks);
    const last = runs[runs.length - 1];
    if (last && last.key === key && key !== "break") last.text += text;
    else runs.push({ text, marks: node.marks, key });
  }
  return runs.map((r) => (r.key === "break" ? "\n" : wrap(escapeText(r.text), r.marks))).join("");
}

function plainText(node: NotesDoc): string {
  if (node.type === "text") return node.text ?? "";
  if (node.type === "hardBreak") return "\n";
  return (node.content ?? []).map(plainText).join("");
}

function paragraphToMarkdown(node: NotesDoc, indent: string): string {
  return inlineToMarkdown(node.content)
    .split("\n")
    .map((line, i) => (i === 0 ? escapeLineStart(line) : `${indent}${escapeLineStart(line)}`))
    .join("\n");
}

function listToMarkdown(node: NotesDoc, indent: string): string {
  const ordered = node.type === "orderedList";
  let number = Number(node.attrs?.start ?? 1) || 1;
  return (node.content ?? [])
    .map((item) => {
      const marker = ordered ? `${number++}.` : "-";
      const childIndent = indent + " ".repeat(marker.length + 1);
      const parts = (item.content ?? []).map((child, i) => {
        if (child.type === "bulletList" || child.type === "orderedList") return listToMarkdown(child, childIndent);
        const text = child.type === "paragraph" ? paragraphToMarkdown(child, childIndent) : escapeText(plainText(child));
        return i === 0 ? text : `${childIndent}${text}`;
      });
      const [first = "", ...rest] = parts;
      return [`${indent}${marker} ${first}`, ...rest].join("\n");
    })
    .join("\n");
}

function blockToMarkdown(node: NotesDoc): string {
  if (node.type === "bulletList" || node.type === "orderedList") return listToMarkdown(node, "");
  if (node.type === "paragraph") return paragraphToMarkdown(node, "");
  return escapeLineStart(escapeText(plainText(node)));
}

/** Markdown for a Tiptap notes document ("" for none). Blocks are separated by a blank line. */
export function notesToMarkdown(doc: NotesDoc | null | undefined): string {
  if (!doc?.content) return "";
  return doc.content
    .map(blockToMarkdown)
    .filter((block) => block.trim() !== "")
    .join("\n\n");
}

// ---------------------------------------------------------------------------
// markdown → Tiptap JSON
// ---------------------------------------------------------------------------

const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const ESCAPABLE = /[\\*_~[\]<>`()#+\-.!|{}]/;

const indentOf = (line: string) => line.replace(/\t/g, "    ").match(/^ */)?.[0].length ?? 0;

function textNode(text: string, marks: Mark[]): Inline {
  return marks.length ? { type: "text", text, marks: marks.map((m) => ({ ...m })) } : { type: "text", text };
}

/** Index of the closing `token` after `from`, with a non-empty, non-space-padded inside; -1 if none. */
function findClose(src: string, token: string, from: number): number {
  for (let i = src.indexOf(token, from); i !== -1; i = src.indexOf(token, i + 1)) {
    if (src[i - 1] === "\\") continue;
    const inner = src.slice(from, i);
    if (inner.trim() && !/^\s/.test(inner) && !/\s$/.test(inner)) return i;
  }
  return -1;
}

const isWordChar = (ch: string | undefined) => ch !== undefined && /[\p{L}\p{N}]/u.test(ch);

/** Inline markdown → text nodes with marks. Unknown or unbalanced syntax stays literal. */
function parseInline(src: string, marks: Mark[] = []): Inline[] {
  const nodes: Inline[] = [];
  let buffer = "";
  const flush = () => {
    if (buffer) nodes.push(textNode(buffer, marks));
    buffer = "";
  };
  const nest = (inner: string, mark: Mark) => {
    flush();
    nodes.push(...parseInline(inner, marks.some((m) => m.type === mark.type) ? marks : [...marks, mark]));
  };

  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    const rest = src.slice(i);

    if (ch === "\\" && i + 1 < src.length && ESCAPABLE.test(src[i + 1])) {
      buffer += src[i + 1];
      i += 2;
      continue;
    }

    const double = rest.startsWith("**") ? "**" : rest.startsWith("__") ? "__" : rest.startsWith("~~") ? "~~" : null;
    if (double) {
      const close = findClose(src, double, i + 2);
      if (close !== -1) {
        nest(src.slice(i + 2, close), { type: double === "~~" ? "strike" : "bold" });
        i = close + 2;
        continue;
      }
    }

    if (rest.startsWith("<u>")) {
      const close = src.indexOf("</u>", i + 3);
      if (close > i + 3) {
        nest(src.slice(i + 3, close), { type: "underline" });
        i = close + 4;
        continue;
      }
    }

    // _italic_ only at word boundaries, so snake_case stays as it is.
    if ((ch === "*" || ch === "_") && !(ch === "_" && isWordChar(src[i - 1]))) {
      let close = findClose(src, ch, i + 1);
      while (close !== -1 && (src[close + 1] === ch || (ch === "_" && isWordChar(src[close + 1])))) {
        close = findClose(src, ch, close + 2);
      }
      if (close !== -1) {
        nest(src.slice(i + 1, close), { type: "italic" });
        i = close + 1;
        continue;
      }
    }

    if (ch === "[") {
      const link = /^\[([^\]\n]+)\]\(\s*<?([^()\s<>]+)>?\s*\)/.exec(rest);
      if (link) {
        const href = normalizeLink(link[2]);
        if (href) nest(link[1], { type: "link", attrs: { href } });
        else buffer += link[1];
        i += link[0].length;
        continue;
      }
    }

    buffer += ch;
    i++;
  }
  flush();
  return mergeText(nodes);
}

/** Joins neighbouring text nodes with identical marks. */
function mergeText(nodes: Inline[]): Inline[] {
  const out: Inline[] = [];
  for (const node of nodes) {
    const last = out[out.length - 1];
    if (last?.type === "text" && node.type === "text" && JSON.stringify(last.marks) === JSON.stringify(node.marks)) {
      last.text = (last.text ?? "") + (node.text ?? "");
    } else {
      out.push(node);
    }
  }
  return out;
}

/** Lines → inline content with hard breaks between them. */
function linesToInline(lines: string[]): Inline[] {
  return lines.flatMap((line, i) => [...(i ? [{ type: "hardBreak" }] : []), ...parseInline(line.trim())]);
}

function paragraph(lines: string[]): NotesDoc {
  const content = linesToInline(lines);
  return content.length ? { type: "paragraph", content } : { type: "paragraph" };
}

interface Cursor {
  lines: string[];
  index: number;
}

/** A list starting at the cursor whose items sit at `base` indentation; nested lists recurse. */
function parseList(cur: Cursor, base: number): NotesDoc {
  const first = LIST_ITEM.exec(cur.lines[cur.index])!;
  const ordered = /\d/.test(first[2]);
  const items: { lines: string[]; children: NotesDoc[] }[] = [];

  while (cur.index < cur.lines.length) {
    const line = cur.lines[cur.index];
    if (!line.trim()) {
      // A blank line ends the list unless more of it follows.
      let next = cur.index + 1;
      while (next < cur.lines.length && !cur.lines[next].trim()) next++;
      const match = next < cur.lines.length ? LIST_ITEM.exec(cur.lines[next]) : null;
      if (match && indentOf(cur.lines[next]) >= base) {
        cur.index = next;
        continue;
      }
      break;
    }
    const indent = indentOf(line);
    const match = LIST_ITEM.exec(line);
    const last = items[items.length - 1];
    if (match && indent <= base + 1 && indent >= base) {
      if (/\d/.test(match[2]) !== ordered) break; // another kind of list starts here
      items.push({ lines: [match[3]], children: [] });
      cur.index++;
    } else if (match && indent > base + 1 && last) {
      last.children.push(parseList(cur, indent));
    } else if (!match && indent > base && last) {
      if (last.children.length) break;
      last.lines.push(line);
      cur.index++;
    } else {
      break;
    }
  }

  const start = ordered ? Number.parseInt(first[2], 10) : 1;
  return {
    type: ordered ? "orderedList" : "bulletList",
    ...(ordered && start !== 1 ? { attrs: { start } } : {}),
    content: items.map((item) => ({ type: "listItem", content: [paragraph(item.lines), ...item.children] })),
  };
}

/** A Tiptap notes document for markdown, or null when it is blank. */
export function markdownToNotes(markdown: string): NotesDoc | null {
  const cur: Cursor = { lines: markdown.replace(/\r\n?/g, "\n").split("\n"), index: 0 };
  const blocks: NotesDoc[] = [];
  while (cur.index < cur.lines.length) {
    const line = cur.lines[cur.index];
    if (!line.trim()) {
      cur.index++;
    } else if (LIST_ITEM.test(line)) {
      blocks.push(parseList(cur, indentOf(line)));
    } else {
      const lines: string[] = [];
      while (cur.index < cur.lines.length && cur.lines[cur.index].trim() && !LIST_ITEM.test(cur.lines[cur.index])) {
        lines.push(cur.lines[cur.index]);
        cur.index++;
      }
      blocks.push(paragraph(lines));
    }
  }
  return blocks.length ? { type: "doc", content: blocks } : null;
}
