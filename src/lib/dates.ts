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

export function dayOfMonth(date: ISODate): number {
  return toUtc(date).getUTCDate();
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
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  const localDate = `${get("year")}-${get("month")}-${get("day")}`;
  const localMinutes = Number(get("hour")) * 60 + Number(get("minute"));
  return localMinutes < minutesOf(rolloverTime) ? addDays(localDate, -1) : localDate;
}

export function relativeDayLabel(date: ISODate, today: ISODate): string {
  const diff = diffDays(date, today);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  return formatDay(date, diff > -7 && diff < 7 ? "EEE MMM d" : "MMM d, yyyy");
}
