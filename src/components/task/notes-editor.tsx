"use client";

import Placeholder from "@tiptap/extension-placeholder";
import { EditorContent, Extension, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useEffect, useId, useRef, useState } from "react";
import { useDebouncedCallback } from "@/hooks/use-debounced-callback";
import { isSafeLink, normalizeLink } from "@/lib/notes";
import type { NotesDoc } from "@/lib/types";
import { EditorToolbar } from "./editor-toolbar";

const SAVE_DELAY = 600;

/** Mod-Shift-X strikethrough and Mod-K for the inline link input. */
const NotesShortcuts = Extension.create<{ onLink: () => void }>({
  name: "notesShortcuts",
  addOptions() {
    return { onLink: () => undefined };
  },
  addKeyboardShortcuts() {
    return {
      "Mod-Shift-x": () => this.editor.commands.toggleStrike(),
      "Mod-k": () => {
        this.options.onLink();
        return true;
      },
    };
  },
});

interface NotesEditorProps {
  content: NotesDoc | null;
  onSave: (doc: NotesDoc) => void;
  /** Accessible name of the editing area (several editors can be open in one dialog). */
  label?: string;
}

export function NotesEditor({ content, onSave, label = "Notes" }: NotesEditorProps) {
  const [linkOpen, setLinkOpen] = useState(false);
  const lastSynced = useRef(JSON.stringify(content ?? null));
  const save = useDebouncedCallback(onSave, SAVE_DELAY);

  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        heading: false,
        blockquote: false,
        code: false,
        codeBlock: false,
        horizontalRule: false,
        link: {
          // Opened by handleClick below so the new tab never gets window.opener.
          openOnClick: false,
          autolink: true,
          linkOnPaste: true,
          defaultProtocol: "https",
          isAllowedUri: (url, { defaultValidate }) => defaultValidate(url) && isSafeLink(url),
          HTMLAttributes: { target: "_blank", rel: "noopener noreferrer nofollow", title: "⌘/Ctrl-click to open" },
        },
      }),
      Placeholder.configure({ placeholder: "Add notes…" }),
      NotesShortcuts.configure({ onLink: () => setLinkOpen(true) }),
    ],
    content: content ?? "",
    editorProps: {
      attributes: { class: "notes-content text-base md:text-[15px]", "aria-label": label },
      // ⌘/Ctrl-click opens a link; a plain click places the caret for editing.
      handleClick: (_view, _pos, event) => {
        const anchor = (event.target as HTMLElement | null)?.closest("a");
        if (!anchor || !(event.metaKey || event.ctrlKey) || !isSafeLink(anchor.href)) return false;
        window.open(anchor.href, "_blank", "noopener,noreferrer");
        return true;
      },
    },
    onUpdate: ({ editor: e }) => {
      const doc = e.getJSON();
      lastSynced.current = JSON.stringify(doc);
      save(doc);
    },
    onBlur: () => save.flush(),
  });

  // Resync when the task changes elsewhere, but never while the user types.
  useEffect(() => {
    if (!editor) return;
    const incoming = JSON.stringify(content ?? null);
    if (incoming === lastSynced.current || editor.isFocused) return;
    lastSynced.current = incoming;
    editor.commands.setContent(content ?? "", { emitUpdate: false });
  }, [editor, content]);

  if (!editor) return <div className="notes-content" aria-hidden />;

  return (
    <div className="flex flex-col gap-2">
      <EditorToolbar editor={editor} linkActive={linkOpen} onLink={() => setLinkOpen(true)} />
      {linkOpen && <LinkInput editor={editor} onClose={() => setLinkOpen(false)} />}
      <div className="field-ring bg-bg/60 px-3.5 py-3">
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}

function LinkInput({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const [currentHref] = useState(() => (editor.getAttributes("link").href as string | undefined) ?? "");
  const [value, setValue] = useState(currentHref);
  const [invalid, setInvalid] = useState(false);
  const id = useId();
  const hasLink = editor.isActive("link");

  const finish = () => {
    onClose();
    editor.commands.focus();
  };
  const apply = () => {
    const href = normalizeLink(value);
    if (!href) {
      setInvalid(true);
      return;
    }
    const chain = editor.chain().focus();
    if (editor.state.selection.empty && !hasLink) {
      chain.insertContent({ type: "text", text: value.trim(), marks: [{ type: "link", attrs: { href } }] }).run();
    } else {
      chain.extendMarkRange("link").setLink({ href }).run();
    }
    onClose();
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        apply();
      }}
      className="field-ring flex flex-wrap items-center gap-2 bg-bg px-2 py-0.5"
    >
      <label htmlFor={id} className="sr-only">
        Link URL
      </label>
      <input
        id={id}
        autoFocus
        value={value}
        placeholder="Paste or type a link"
        aria-invalid={invalid}
        aria-describedby={invalid ? `${id}-error` : undefined}
        onChange={(e) => {
          setValue(e.target.value);
          setInvalid(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            finish();
          }
        }}
        className="field-input px-1 py-1.5"
      />
      {hasLink && isSafeLink(currentHref) && (
        <a
          href={currentHref}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="rounded-lg px-2 py-1 text-sm text-ink-muted hover:text-ink"
        >
          Open
        </a>
      )}
      {hasLink && (
        <button
          type="button"
          onClick={() => {
            editor.chain().focus().extendMarkRange("link").unsetLink().run();
            onClose();
          }}
          className="rounded-lg px-2 py-1 text-sm text-ink-muted hover:text-ink"
        >
          Remove
        </button>
      )}
      <button type="submit" className="rounded-lg bg-accent px-3 py-1 text-sm font-medium text-accent-ink">
        Apply
      </button>
      {invalid && (
        <p id={`${id}-error`} className="w-full px-1 text-xs text-warn-ink">
          Use an http(s) or mailto link.
        </p>
      )}
    </form>
  );
}
