"use client";

import { useCallback, useLayoutEffect, useMemo, useRef, type UIEvent } from "react";
import { usePlanner, usePlannerState, useShownWeekdays } from "@/hooks/planner/provider";
import { eachDay, isoWeekday, isShownDay, shownOnOrAfter } from "@/lib/dates";
import { DEFAULT_WORK_DAYS, type ISODate } from "@/lib/types";
import { DayColumn } from "./day-column";
import { useView } from "./view-context";

const EDGE_COLUMNS = 3;
const NO_DATES: ISODate[] = [];

function columnStride(scroller: HTMLElement): number {
  const first = scroller.querySelector<HTMLElement>("[data-date]");
  return first?.offsetWidth || scroller.clientWidth || 1;
}

/**
 * Horizontally scrolling day columns. The window grows by two weeks whenever
 * the user gets within three columns of either edge; prepending keeps the
 * current view in place by compensating scrollLeft.
 *
 * With "Show work days only" the board renders only the work days. Every bit of
 * scroll maths here works on that rendered list: column `i` sits at
 * `i * stride`, so indexes count columns, never calendar days, and a date that
 * has no column (a hidden day) is first resolved to the next one that has.
 */
export function DaysBoard() {
  const { range, today, settings } = usePlannerState();
  const workDays = settings?.work_days ?? DEFAULT_WORK_DAYS;
  const shown = useShownWeekdays();
  const filterKey = shown ? shown.join(",") : "";
  const { extendRange } = usePlanner();
  const { scrollTarget, visibleDate, setVisibleDate, isDragging } = useView();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const previousFirst = useRef<ISODate | undefined>(undefined);
  const previousFilterKey = useRef(filterKey);
  const latestVisibleDate = useRef(visibleDate);
  const handledTarget = useRef<number | null>(null);
  const extending = useRef(new Set<"past" | "future">());
  const frame = useRef(0);

  // The rendered days, plus for each one the hidden days that follow it up to the next column.
  // Hidden days before the first column belong to no column and are dropped.
  const { days, hiddenAfter } = useMemo(() => {
    const all = range ? eachDay(range.from, range.to) : [];
    const days: ISODate[] = [];
    const hiddenAfter = new Map<ISODate, ISODate[]>();
    for (const date of all) {
      if (isShownDay(date, shown)) {
        days.push(date);
      } else if (days.length > 0) {
        const last = days[days.length - 1];
        const run = hiddenAfter.get(last);
        if (run) run.push(date);
        else hiddenAfter.set(last, [date]);
      }
    }
    return { days, hiddenAfter };
  }, [range, shown]);

  const extend = useCallback(
    (direction: "past" | "future") => {
      if (extending.current.has(direction)) return;
      extending.current.add(direction);
      void Promise.resolve(extendRange(direction)).finally(() => extending.current.delete(direction));
    },
    [extendRange],
  );

  useLayoutEffect(() => {
    latestVisibleDate.current = visibleDate;
  }, [visibleDate]);

  // The columns changed: keep the current view where it was.
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    const first = previousFirst.current;
    const filterChanged = previousFilterKey.current !== filterKey;
    previousFirst.current = days[0];
    previousFilterKey.current = filterKey;
    if (!scroller || days.length === 0) return;

    if (filterChanged) {
      // Columns appeared or vanished anywhere: re-find the left-most day (or the next visible one) by date.
      const anchor = latestVisibleDate.current && shownOnOrAfter(latestVisibleDate.current, shown);
      const column = anchor && scroller.querySelector<HTMLElement>(`[data-date="${anchor}"]`);
      if (column && anchor) {
        scroller.scrollLeft = column.offsetLeft;
        setVisibleDate(anchor);
      }
      return;
    }
    // Columns were prepended: the old first column now sits at its index in the new list,
    // which counts the columns added, not the calendar days (hidden days have no column).
    if (first && first !== days[0]) {
      const added = days.indexOf(first);
      if (added > 0) scroller.scrollLeft += added * columnStride(scroller);
    }
  }, [days, filterKey, shown, setVisibleDate]);

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || !scrollTarget || handledTarget.current === scrollTarget.nonce) return;
    // A hidden day has no column: its target is the next rendered one.
    const date = shownOnOrAfter(scrollTarget.date, shown);
    const column = scroller.querySelector<HTMLElement>(`[data-date="${date}"]`);
    if (!column) return; // The range is still extending; runs again when days change.
    handledTarget.current = scrollTarget.nonce;
    scroller.scrollTo({ left: column.offsetLeft, behavior: scrollTarget.smooth ? "smooth" : "auto" });
    setVisibleDate(date);
  }, [scrollTarget, days, shown, setVisibleDate]);

  // Few columns (say one work day a week on a wide screen) can leave nothing to scroll, so no scroll event would load more.
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (scroller && days.length > 0 && scroller.clientWidth > 0 && scroller.scrollWidth <= scroller.clientWidth) {
      extend("future");
    }
  }, [days, extend]);

  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    const scroller = event.currentTarget;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const stride = columnStride(scroller);
      const first = Math.round(scroller.scrollLeft / stride); // index of the left-most column
      const visible = Math.max(1, Math.round(scroller.clientWidth / stride));
      if (days[first]) setVisibleDate(days[first]);
      if (first < EDGE_COLUMNS) extend("past");
      else if (first + visible > days.length - EDGE_COLUMNS) extend("future");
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
          hiddenAfter={hiddenAfter.get(date) ?? NO_DATES}
        />
      ))}
    </div>
  );
}
