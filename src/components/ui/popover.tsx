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
  /** Open at a viewport point (a context menu) instead of under the anchor. The anchor still owns outside presses and focus return. */
  point?: { x: number; y: number } | null;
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
  point = null,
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
    if (!open || !panel || (!anchor && !point)) return;
    const place = () => {
      const width = Math.min(panel.offsetWidth, window.innerWidth - MARGIN * 2);
      const height = panel.offsetHeight;
      let left = MARGIN;
      let top = MARGIN;
      if (point) {
        // Pointer is the top-left corner; flip to the left / upwards when it would overflow.
        left = point.x + width > window.innerWidth - MARGIN ? point.x - width : point.x;
        top = point.y + height > window.innerHeight - MARGIN ? point.y - height : point.y;
      } else if (anchor) {
        const a = anchor.getBoundingClientRect();
        left = align === "end" ? a.right - width : a.left;
        const below = a.bottom + 6;
        top = below + height > window.innerHeight - MARGIN && a.top - height - 6 > MARGIN ? a.top - height - 6 : below;
      }
      left = Math.max(MARGIN, Math.min(left, window.innerWidth - width - MARGIN));
      panel.style.left = `${left}px`;
      panel.style.top = `${Math.max(MARGIN, Math.min(top, window.innerHeight - height - MARGIN))}px`;
      panel.style.visibility = "visible";
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    // Sub-views (date picker, nest list) change the panel's size: keep it inside the viewport.
    const observer = new ResizeObserver(place);
    observer.observe(panel);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      observer.disconnect();
    };
  }, [open, anchorRef, align, point]);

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
