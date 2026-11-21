import { format } from "date-fns";
import type { ISODate } from "./types";

// All planner dates are plain calendar days (`YYYY-MM-DD`). Arithmetic runs on
// UTC midnights so it never shifts with the browser's own timezone.

function toUtc(date: ISODate): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function fromUtc(date: Date): ISODate {
  return date.toISOString().slice(0, 10);
}

export function addDays(date: ISODate, days: number): ISODate {
  const next = toUtc(date);
  next.setUTCDate(next.getUTCDate() + days);
  return fromUtc(next);
}

export function diffDays(later: ISODate, earlier: ISODate): number {
  return Math.round((toUtc(later).getTime() - toUtc(earlier).getTime()) / 86_400_000);
}

export function eachDay(from: ISODate, to: ISODate): ISODate[] {
  const days: ISODate[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  return days;
}

/** ISO weekday, Monday = 1 … Sunday = 7. */
export function isoWeekday(date: ISODate): number {
  const day = toUtc(date).getUTCDay();
  return day === 0 ? 7 : day;
}

/**
 * First day strictly after `date` whose ISO weekday is a work day (the next
 * day if there are none). Mirrors the SQL in `rollover_open_tasks`.
 */
export function nextWorkingDay(date: ISODate, workDays: number[]): ISODate {
  for (let i = 1; i <= 7; i++) {
    const next = addDays(date, i);
    if (workDays.includes(isoWeekday(next))) return next;
  }
  return addDays(date, 1);
}

// "Shown" weekdays: the ISO weekdays the day board renders (the work days when
// "Show work days only" is on), or null when every day is shown.

/** Whether the board renders `date`. */
export function isShownDay(date: ISODate, shown: number[] | null): boolean {
  return !shown || shown.includes(isoWeekday(date));
}

/** `date`, or the first later day the board renders. A week has every weekday, so it is at most 6 days on. */
export function shownOnOrAfter(date: ISODate, shown: number[] | null): ISODate {
  if (!shown) return date;
  for (let i = 0; i < 7; i++) {
    const next = addDays(date, i);
    if (isShownDay(next, shown)) return next;
  }
  return date;
}

/** `date` moved by `count` rendered days (negative = back); `date` itself may be a hidden day. */
export function addShownDays(date: ISODate, count: number, shown: number[] | null): ISODate {
  if (!shown || !shown.some((d) => d >= 1 && d <= 7)) return addDays(date, count);
  const direction = count < 0 ? -1 : 1;
  let current = date;
  for (let left = Math.abs(count); left > 0; ) {
    current = addDays(current, direction);
    if (isShownDay(current, shown)) left--;
  }
  return current;
}

export function dayOfMonth(date: ISODate): number {
  return toUtc(date).getUTCDate();
}

/** The 1st of `date`'s month. */
export function startOfMonth(date: ISODate): ISODate {
  return `${date.slice(0, 7)}-01`;
}

/** `date` moved by whole months; the day is clamped to the target month's length (Jan 31 + 1 → Feb 28/29). */
export function addMonths(date: ISODate, months: number): ISODate {
  const [y, m, d] = date.split("-").map(Number);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const length = new Date(Date.UTC(year, month, 0)).getUTCDate(); // day 0 of the next month
  return `${year}-${String(month).padStart(2, "0")}-${String(Math.min(d, length)).padStart(2, "0")}`;
}

/** Full weekday names indexed by ISO weekday − 1 (Monday first). */
export const WEEKDAY_LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** Week start as ISO weekday: Monday = 1 … Sunday = 7. */
export const DEFAULT_WEEK_START = 1;

/** Coerces anything that isn't an ISO weekday 1..7 to the default (Monday). */
export function toWeekStart(value: unknown): number {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 7 ? n : DEFAULT_WEEK_START;
}

/** Days since the week began, 0 … 6 (0 on the first day of the week). */
function weekOffset(date: ISODate, weekStart: number): number {
  return (isoWeekday(date) - weekStart + 7) % 7;
}

/** First day of the week containing `date`. */
export function startOfWeek(date: ISODate, weekStart: number): ISODate {
  return addDays(date, -weekOffset(date, weekStart));
}

/** Last day of the week containing `date`. */
export function endOfWeek(date: ISODate, weekStart: number): ISODate {
  return addDays(date, 6 - weekOffset(date, weekStart));
}

/** The seven ISO weekdays in display order for a week starting on `weekStart` (7 → 7, 1, 2 … 6). */
export function weekdayOrder(weekStart: number): number[] {
  return Array.from({ length: 7 }, (_, i) => ((weekStart - 1 + i) % 7) + 1);
}

/**
 * The 42 days (six full weeks) shown for a month: the week containing the 1st
 * through to the end of the sixth week. `month` is 1..12. The leading padding is
 * `(weekday of the 1st − weekStart + 7) % 7` days, at most 6, and 6 + 31 ≤ 42,
 * so every month fits.
 */
export function monthGrid(year: number, month: number, weekStart: number): ISODate[] {
  const first: ISODate = `${year}-${String(month).padStart(2, "0")}-01`;
  const gridStart = startOfWeek(first, weekStart);
  return Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
}

/** Midnight UTC `Date` for libraries (rrule) that need a Date object. */
export function isoToUtcDate(date: ISODate): Date {
  return toUtc(date);
}

export function utcDateToIso(date: Date): ISODate {
  return fromUtc(date);
}

/** Formats a calendar day with date-fns tokens without timezone drift. */
export function formatDay(date: ISODate, pattern: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return format(new Date(y, m - 1, d), pattern);
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

function minutesOf(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * The current planner day for a user: their local date, shifted back by the
 * rollover time (a day ending at 04:00 is still "today" at 01:30).
 * Mirrors the SQL in `rollover_open_tasks`.
 */
export function plannerToday(timezone: string | null, rolloverTime: string, now = new Date()): ISODate {
  const tz = timezone && isValidTimeZone(timezone) ? timezone : "UTC";
  const local = wallClock(now, tz);
  const localMinutes = Number(local.hour) * 60 + Number(local.minute);
  return localMinutes < minutesOf(rolloverTime) ? addDays(local.date, -1) : local.date;
}

/** The wall clock in `timeZone` at `at`: `YYYY-MM-DD` plus two-digit hour, minute and second. */
function wallClock(at: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}` as ISODate,
    hour: get("hour"),
    minute: get("minute"),
    second: get("second"),
  };
}

/** `YYYY-MM-DD HH:MM` of an instant on the wall clock of a (valid) time zone. */
export function localDateTime(at: Date, timeZone: string): string {
  const local = wallClock(at, timeZone);
  return `${local.date} ${local.hour}:${local.minute}`;
}

/** The instant at which the wall clock of a (valid) time zone shows `date` at `time` (`HH:MM`). */
export function zonedInstant(date: ISODate, time: string, timeZone: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const wall = Date.UTC(y, m - 1, d) + minutesOf(time) * 60_000;
  const offset = (at: number) => {
    const local = wallClock(new Date(at), timeZone);
    const [ly, lm, ld] = local.date.split("-").map(Number);
    return Date.UTC(ly, lm - 1, ld, Number(local.hour), Number(local.minute), Number(local.second)) - Math.floor(at / 1000) * 1000;
  };
  // Second pass: the offset at the result, which differs from the first guess across a DST change.
  return new Date(wall - offset(wall - offset(wall)));
}

export function relativeDayLabel(date: ISODate, today: ISODate): string {
  const diff = diffDays(date, today);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  return formatDay(date, diff > -7 && diff < 7 ? "EEE MMM d" : "MMM d, yyyy");
}

/** Compact day for chips and toasts: "Today", "Tomorrow", "Yesterday" or "Fri 21 Nov". */
export function shortDayLabel(date: ISODate, today: ISODate | null): string {
  const diff = today ? diffDays(date, today) : null;
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  return formatDay(date, "EEE d MMM");
}
