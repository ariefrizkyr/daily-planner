"use client";

import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

interface PopoverProps {
  anchorRef: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  label: string;
  align?: "start" | "end";
  className?: string;
  /** Move focus into the panel on open (off for type-ahead result lists). */
  autoFocus?: boolean;
}

const MARGIN = 8;

/**
 * Floating panel anchored to an element. Portaled with fixed positioning so
 * scroll containers never clip it; closes on outside press and Escape.
 */
export function Popover({
  anchorRef,
  open,
  onClose,
  children,
  label,
  align = "start",
  className = "",
  autoFocus = true,
}: PopoverProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useLayoutEffect(() => {
    const panel = panelRef.current;
    const anchor = anchorRef.current;
    if (!open || !panel || !anchor) return;
    const place = () => {
      const a = anchor.getBoundingClientRect();
      const width = Math.min(panel.offsetWidth, window.innerWidth - MARGIN * 2);
      const height = panel.offsetHeight;
      let left = align === "end" ? a.right - width : a.left;
      left = Math.max(MARGIN, Math.min(left, window.innerWidth - width - MARGIN));
      const below = a.bottom + 6;
      const top =
        below + height > window.innerHeight - MARGIN && a.top - height - 6 > MARGIN ? a.top - height - 6 : below;
      panel.style.left = `${left}px`;
      panel.style.top = `${Math.max(MARGIN, Math.min(top, window.innerHeight - height - MARGIN))}px`;
      panel.style.visibility = "visible";
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, anchorRef, align]);

  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    if (autoFocus) panel?.querySelector<HTMLElement>("[data-autofocus], input, button, [tabindex]")?.focus();

    // Popovers can nest (a date picker opened from the filter panel). Panels are
    // portaled in open order, so a panel later in the document is on top of this one.
    const layers = () => Array.from(document.querySelectorAll("[data-popover]"));
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (panel?.contains(target) || anchorRef.current?.contains(target)) return;
      const hit = (target as Element).closest?.("[data-popover]");
      if (hit && panel && layers().indexOf(hit) > layers().indexOf(panel)) return;
      onCloseRef.current();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (panel && layers().at(-1) !== panel) return;
      event.preventDefault();
      event.stopPropagation();
      onCloseRef.current();
      anchorRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, anchorRef, autoFocus]);

  if (!open) return null;
  return createPortal(
    <div
      ref={panelRef}
      role="dialog"
      data-popover=""
      aria-label={label}
      style={{ position: "fixed", top: 0, left: 0, visibility: "hidden" }}
      className={`z-50 max-w-[calc(100vw-16px)] rounded-2xl border border-line bg-card p-2 text-ink shadow-lift ${className}`}
      // Portals bubble through the React tree: keep presses inside the panel
      // from reaching drag listeners on the card that rendered it.
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
    >
      {children}
    </div>,
    document.body,
  );
}
