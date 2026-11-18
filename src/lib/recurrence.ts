import { RRule } from "rrule";
import { dayOfMonth, isoToUtcDate, isoWeekday, utcDateToIso } from "./dates";
import type { ISODate, Recurrence } from "./types";

export type RepeatKind = "none" | "daily" | "workdays" | "weekly" | "monthly" | "custom";
export type RepeatUnit = "day" | "week" | "month";

export interface RepeatConfig {
  kind: RepeatKind;
  /** Every N units (custom only; presets use 1). */
  interval: number;
  unit: RepeatUnit;
  /** ISO weekdays (Mon = 1) for weekly rules; the user's work days for "workdays". */
  weekdays: number[];
  until: ISODate | null;
}

const WEEKDAY_CODES = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];

export function defaultRepeat(dtstart: ISODate): RepeatConfig {
  return { kind: "none", interval: 1, unit: "day", weekdays: [isoWeekday(dtstart)], until: null };
}

/** Rule body stored in `recurrences.rrule` (DTSTART/UNTIL live in their own columns). */
export function buildRule(config: RepeatConfig, dtstart: ISODate): string | null {
  const byDay = (days: number[]) =>
    `BYDAY=${[...new Set(days.length ? days : [isoWeekday(dtstart)])]
      .sort()
      .map((d) => WEEKDAY_CODES[d - 1])
      .join(",")}`;
  const n = Math.max(1, Math.min(99, Math.round(config.interval) || 1));
  switch (config.kind) {
    case "none":
      return null;
    case "daily":
      return "FREQ=DAILY;INTERVAL=1";
    // Work days are expanded into BYDAY when the rule is saved, so changing
    // the setting later never rewrites existing series.
    case "workdays":
    case "weekly":
      return `FREQ=WEEKLY;INTERVAL=1;${byDay(config.weekdays)}`;
    case "monthly":
      return `FREQ=MONTHLY;INTERVAL=1;BYMONTHDAY=${dayOfMonth(dtstart)}`;
    case "custom":
      if (config.unit === "day") return `FREQ=DAILY;INTERVAL=${n}`;
      if (config.unit === "week") return `FREQ=WEEKLY;INTERVAL=${n};${byDay(config.weekdays)}`;
      return `FREQ=MONTHLY;INTERVAL=${n};BYMONTHDAY=${dayOfMonth(dtstart)}`;
  }
}

function ruleParts(rule: string): Record<string, string> {
  return Object.fromEntries(
    rule
      .replace(/^RRULE:/, "")
      .split(";")
      .map((part) => part.split("=") as [string, string]),
  );
}

/** Weekly rules on exactly the user's current work days read back as "Work days". */
export function parseRule(rec: Pick<Recurrence, "rrule" | "dtstart" | "until">, workDays: number[]): RepeatConfig {
  const parts = ruleParts(rec.rrule);
  const interval = Number(parts.INTERVAL ?? 1) || 1;
  const weekdays = (parts.BYDAY ?? "")
    .split(",")
    .filter(Boolean)
    .map((code) => WEEKDAY_CODES.indexOf(code) + 1)
    .filter((d) => d > 0);
  const base = { interval, until: rec.until, weekdays: weekdays.length ? weekdays : [isoWeekday(rec.dtstart)] };

  if (parts.FREQ === "DAILY") return { ...base, kind: interval === 1 ? "daily" : "custom", unit: "day" };
  if (parts.FREQ === "MONTHLY") return { ...base, kind: interval === 1 ? "monthly" : "custom", unit: "month" };
  if (interval !== 1) return { ...base, kind: "custom", unit: "week" };
  const isWorkWeek = weekdays.length === workDays.length && workDays.every((d) => weekdays.includes(d));
  return { ...base, kind: isWorkWeek ? "workdays" : "weekly", unit: "week" };
}

/** Occurrence dates inside [from, to] (inclusive), honouring until and exdates. */
export function occurrencesBetween(
  rec: Pick<Recurrence, "rrule" | "dtstart" | "until" | "exdates">,
  from: ISODate,
  to: ISODate,
): ISODate[] {
  const rule = new RRule({
    ...RRule.parseString(rec.rrule),
    dtstart: isoToUtcDate(rec.dtstart),
    until: rec.until ? isoToUtcDate(rec.until) : null,
  });
  const skip = new Set(rec.exdates);
  return rule
    .between(isoToUtcDate(from), isoToUtcDate(to), true)
    .map(utcDateToIso)
    .filter((d) => !skip.has(d));
}

export const WEEKDAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** "Mon–Fri", "Mon, Wed–Fri": runs of three or more days become a range. */
export function describeWeekdays(days: number[]): string {
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (sorted[j + 1] === sorted[j] + 1) j++;
    const names = sorted.slice(i, j + 1).map((d) => WEEKDAY_NAMES[d - 1]);
    parts.push(...(names.length >= 3 ? [`${names[0]}–${names[names.length - 1]}`] : names));
    i = j + 1;
  }
  return parts.join(", ");
}

export function describeRepeat(config: RepeatConfig): string {
  const days = describeWeekdays(config.weekdays);
  switch (config.kind) {
    case "none":
      return "Does not repeat";
    case "daily":
      return "Every day";
    case "workdays":
      return `Every work day (${days})`;
    case "weekly":
      return `Weekly on ${days}`;
    case "monthly":
      return "Monthly";
    case "custom": {
      const unit = config.interval === 1 ? config.unit : `${config.interval} ${config.unit}s`;
      return config.unit === "week" ? `Every ${unit} on ${days}` : `Every ${unit}`;
    }
  }
}
