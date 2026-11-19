"use client";

import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type Ref,
} from "react";
import { useView } from "./view-context";

type Point = { x: number; y: number };

export interface CardMenuHandle {
  /** Open at a viewport point (right-click), or under the "⋯" button when null (keyboard). */
  openAt: (point: Point | null) => void;
}

/** Fields and the subtask rows keep the browser's own context menu (spellcheck, paste, ...). */
const NATIVE_MENU = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [data-native-menu]';

/**
 * Right-click / menu key / Shift+F10 on a card opens its "⋯" menu at the
 * pointer. Never while dragging or on touch (long-press belongs to the drag;
 * "⋯" is the touch path), and fields keep the native menu.
 */
export function useCardContextMenu() {
  const { isDragging } = useView();
  const menuRef = useRef<CardMenuHandle>(null);
  // Some browsers also fire `contextmenu` for the menu key; remember when we opened it from the keyboard.
  const keyMenuAt = useRef(-Infinity);

  const onContextMenu = (e: MouseEvent<HTMLElement>) => {
    const target = e.target as Element;
    // Portaled menu content also bubbles here through the React tree.
    const menu = menuRef.current;
    if (!menu || !e.currentTarget.contains(target) || target.closest(NATIVE_MENU)) return;
    if ((e.nativeEvent as PointerEvent).pointerType === "touch") return;
    e.preventDefault();
    if (isDragging || e.timeStamp - keyMenuAt.current < 1000) return;
    menu.openAt({ x: e.clientX, y: e.clientY });
  };
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "ContextMenu" && !(e.shiftKey && e.key === "F10")) return;
    const target = e.target as Element;
    const menu = menuRef.current;
    if (!menu || !e.currentTarget.contains(target) || target.closest(NATIVE_MENU)) return;
    e.preventDefault();
    if (isDragging) return;
    keyMenuAt.current = e.timeStamp;
    menu.openAt(null);
  };
  return { menuRef, onContextMenu, onKeyDown };
}

/**
 * Open state of a card's "⋯" menu, exposed to the card through `ref`
 * (`openAt`). `reset` puts sub-views back whenever it opens or closes.
 */
export function useCardMenu(ref: Ref<CardMenuHandle> | undefined, onOpenChange: ((open: boolean) => void) | undefined, reset: () => void) {
  const [open, setOpenState] = useState(false);
  const [point, setPoint] = useState<Point | null>(null);
  const setOpen = (value: boolean) => {
    setOpenState(value);
    onOpenChange?.(value);
  };
  const close = () => {
    setOpen(false);
    reset();
  };
  const openAt = (at: Point | null) => {
    reset();
    setPoint(at);
    setOpen(true);
  };
  useImperativeHandle(ref, () => ({ openAt }));
  return { open, point, openAt, close };
}

/** Two-step confirm ("Delete" → "Tap again to delete") that quietly disarms if the second tap doesn't come. */
export function useArmed(ms = 3000): [boolean, (armed: boolean) => void] {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = window.setTimeout(() => setArmed(false), ms);
    return () => window.clearTimeout(timer);
  }, [armed, ms]);
  return [armed, setArmed];
}
