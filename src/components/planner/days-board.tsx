"use client";

import { useLayoutEffect, useMemo, useRef, type UIEvent } from "react";
import { usePlanner, usePlannerState } from "@/hooks/planner/provider";
import { diffDays, eachDay, isoWeekday } from "@/lib/dates";
import { DEFAULT_WORK_DAYS } from "@/lib/types";
import { DayColumn } from "./day-column";
import { useView } from "./view-context";

const EDGE_COLUMNS = 3;

function columnStride(scroller: HTMLElement): number {
  const first = scroller.querySelector<HTMLElement>("[data-date]");
  return first?.offsetWidth || scroller.clientWidth || 1;
}

/**
 * Horizontally scrolling day columns. The window grows by two weeks whenever
 * the user gets within three columns of either edge; prepending keeps the
 * current view in place by compensating scrollLeft.
 */
export function DaysBoard() {
  const { range, today, settings } = usePlannerState();
  const workDays = settings?.work_days ?? DEFAULT_WORK_DAYS;
  const { extendRange } = usePlanner();
  const { scrollTarget, setVisibleDate, isDragging } = useView();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const previousFrom = useRef(range?.from);
  const handledTarget = useRef<number | null>(null);
  const frame = useRef(0);

  const days = useMemo(() => (range ? eachDay(range.from, range.to) : []), [range]);

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || !range) return;
    if (previousFrom.current && previousFrom.current !== range.from) {
      scroller.scrollLeft += diffDays(previousFrom.current, range.from) * columnStride(scroller);
    }
    previousFrom.current = range.from;
  }, [range]);

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || !scrollTarget || handledTarget.current === scrollTarget.nonce) return;
    const column = scroller.querySelector<HTMLElement>(`[data-date="${scrollTarget.date}"]`);
    if (!column) return; // The range is still extending; runs again when days change.
    handledTarget.current = scrollTarget.nonce;
    scroller.scrollTo({ left: column.offsetLeft, behavior: scrollTarget.smooth ? "smooth" : "auto" });
    setVisibleDate(scrollTarget.date);
  }, [scrollTarget, days, setVisibleDate]);

  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    const scroller = event.currentTarget;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const stride = columnStride(scroller);
      const first = Math.round(scroller.scrollLeft / stride);
      const visible = Math.max(1, Math.round(scroller.clientWidth / stride));
      if (days[first]) setVisibleDate(days[first]);
      if (first < EDGE_COLUMNS) void extendRange("past");
      else if (first + visible > days.length - EDGE_COLUMNS) void extendRange("future");
    });
  };

  return (
    <div
      ref={scrollerRef}
      onScroll={onScroll}
      tabIndex={-1}
      aria-label="Days"
      className={`relative flex h-full min-w-0 flex-1 overflow-x-auto overflow-y-hidden overscroll-x-contain focus:outline-none ${
        isDragging ? "" : "snap-x snap-mandatory"
      }`}
    >
      {days.map((date) => (
        <DayColumn
          key={date}
          date={date}
          isToday={date === today}
          isPast={today !== null && date < today}
          isOffDay={!workDays.includes(isoWeekday(date))}
        />
      ))}
    </div>
  );
}
