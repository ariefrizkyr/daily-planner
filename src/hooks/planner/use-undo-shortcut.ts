"use client";

import { useEffect } from "react";
import { isTyping } from "@/lib/browser";
import { usePlanner } from "./provider";

/**
 * Cmd/Ctrl+Z undoes the latest planner change. Inside a text field or the notes
 * editor the browser's own text undo wins, and nothing happens mid-drag.
 */
export function useUndoShortcut(enabled: boolean) {
  const { undo, hasUndo } = usePlanner();
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const isUndo = event.key.toLowerCase() === "z" && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey;
      if (!isUndo || event.defaultPrevented || isTyping(event.target) || !hasUndo()) return;
      event.preventDefault();
      void undo();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [enabled, undo, hasUndo]);
}
