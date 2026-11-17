"use client";

import { useEditorState, type Editor } from "@tiptap/react";
import {
  Bold,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Link2,
  List,
  ListOrdered,
  Strikethrough,
  Underline,
  type LucideIcon,
} from "lucide-react";
import { useSyncExternalStore } from "react";

const noopSubscribe = () => () => {};

function useIsMac(): boolean {
  return useSyncExternalStore(
    noopSubscribe,
    () => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent),
    () => false,
  );
}

interface ToolbarProps {
  editor: Editor;
  linkActive: boolean;
  onLink: () => void;
}

export function EditorToolbar({ editor, linkActive, onLink }: ToolbarProps) {
  const mod = useIsMac() ? "⌘" : "Ctrl+";
  const shift = useIsMac() ? "⇧" : "Shift+";
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      underline: e.isActive("underline"),
      strike: e.isActive("strike"),
      bullet: e.isActive("bulletList"),
      ordered: e.isActive("orderedList"),
      link: e.isActive("link"),
      canSink: e.can().sinkListItem("listItem"),
      canLift: e.can().liftListItem("listItem"),
    }),
  });

  const buttons: { label: string; keys: string; Icon: LucideIcon; active?: boolean; disabled?: boolean; run: () => void }[] = [
    { label: "Bold", keys: `${mod}B`, Icon: Bold, active: state.bold, run: () => editor.chain().focus().toggleBold().run() },
    { label: "Italic", keys: `${mod}I`, Icon: Italic, active: state.italic, run: () => editor.chain().focus().toggleItalic().run() },
    { label: "Underline", keys: `${mod}U`, Icon: Underline, active: state.underline, run: () => editor.chain().focus().toggleUnderline().run() },
    { label: "Strikethrough", keys: `${mod}${shift}X`, Icon: Strikethrough, active: state.strike, run: () => editor.chain().focus().toggleStrike().run() },
    { label: "Bulleted list", keys: `${mod}${shift}8`, Icon: List, active: state.bullet, run: () => editor.chain().focus().toggleBulletList().run() },
    { label: "Numbered list", keys: `${mod}${shift}7`, Icon: ListOrdered, active: state.ordered, run: () => editor.chain().focus().toggleOrderedList().run() },
    { label: "Indent", keys: "Tab", Icon: IndentIncrease, disabled: !state.canSink, run: () => editor.chain().focus().sinkListItem("listItem").run() },
    { label: "Outdent", keys: `${shift}Tab`, Icon: IndentDecrease, disabled: !state.canLift, run: () => editor.chain().focus().liftListItem("listItem").run() },
    { label: "Link", keys: `${mod}K`, Icon: Link2, active: state.link || linkActive, run: onLink },
  ];

  return (
    <div role="toolbar" aria-label="Formatting" className="flex flex-wrap items-center gap-0.5">
      {buttons.map(({ label, keys, Icon, active, disabled, run }) => (
        <button
          key={label}
          type="button"
          aria-label={`${label} (${keys})`}
          title={`${label} (${keys})`}
          aria-pressed={active ?? undefined}
          disabled={disabled}
          onMouseDown={(e) => e.preventDefault()}
          onClick={run}
          className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors duration-150 disabled:opacity-30 pointer-coarse:h-11 pointer-coarse:w-11 ${
            active ? "bg-accent-soft text-ink" : "text-ink-muted hover:bg-card-hover hover:text-ink"
          }`}
        >
          <Icon size={15} aria-hidden />
        </button>
      ))}
    </div>
  );
}
