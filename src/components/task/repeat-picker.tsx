"use client";

import { Repeat } from "lucide-react";
import { useMemo, useState } from "react";
import { DateField } from "@/components/ui/date-field";
import { addDays, formatDay, WEEKDAY_LONG, weekdayOrder } from "@/lib/dates";
import {
  buildRule,
  defaultRepeat,
  describeRepeat,
  describeWeekdays,
  occurrencesBetween,
  parseRule,
  type RepeatConfig,
  type RepeatKind,
  type RepeatUnit,
} from "@/lib/recurrence";
import type { ISODate, Recurrence } from "@/lib/types";

interface RepeatPickerProps {
  recurrence: Recurrence | null;
  /** First occurrence if a new rule is created (the task's date or today). */
  anchorDate: ISODate;
  /** The user's work days, copied into the rule when "Work days" is picked. */
  workDays: number[];
  /** The planner's today and the ISO weekday weeks start on, for the "Ends" date picker and the weekday chips. */
  today: ISODate;
  weekStart: number;
  onApply: (config: RepeatConfig) => Promise<void>;
}

const KINDS: { value: RepeatKind; label: string }[] = [
  { value: "none", label: "Does not repeat" },
  { value: "daily", label: "Daily" },
  { value: "workdays", label: "Work days" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly (same day)" },
  { value: "custom", label: "Custom…" },
];

/** Single-letter chip labels indexed by ISO weekday − 1. */
const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"];

export function RepeatPicker({ recurrence, anchorDate, workDays, today, weekStart, onApply }: RepeatPickerProps) {
  const initial = useMemo(
    () => (recurrence ? parseRule({ ...recurrence, dtstart: anchorDate }, workDays) : defaultRepeat(anchorDate)),
    [recurrence, anchorDate, workDays],
  );
  const [config, setConfig] = useState<RepeatConfig>(initial);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<RepeatConfig>) => setConfig((c) => ({ ...c, ...patch }));
  const dirty = JSON.stringify(config) !== JSON.stringify(initial);
  const showWeekdays = config.kind === "weekly" || (config.kind === "custom" && config.unit === "week");
  const onWorkDays = config.weekdays.join() === workDays.join();

  const preview = useMemo(() => {
    const rrule = buildRule(config, anchorDate);
    if (!rrule) return [];
    return occurrencesBetween({ rrule, dtstart: anchorDate, until: config.until, exdates: [] }, anchorDate, addDays(anchorDate, 120)).slice(0, 3);
  }, [config, anchorDate]);

  return (
    <div className="flex flex-col gap-2.5">
      <label className="flex items-center gap-2 text-sm text-ink-muted">
        <Repeat size={15} aria-hidden />
        <span className="w-16 shrink-0">Repeat</span>
        <select
          value={config.kind}
          onChange={(e) => {
            const kind = e.target.value as RepeatKind;
            set(kind === "workdays" ? { kind, weekdays: workDays } : { kind });
          }}
          className="field min-w-0 flex-1"
        >
          {KINDS.map((k) => (
            <option key={k.value} value={k.value}>
              {k.value === "workdays" ? `${k.label} (${describeWeekdays(workDays)})` : k.label}
            </option>
          ))}
        </select>
      </label>

      {config.kind === "custom" && (
        <div className="flex items-center gap-2 pl-[6.5rem] text-sm text-ink-muted">
          Every
          <input
            type="number"
            min={1}
            max={99}
            aria-label="Interval"
            value={config.interval}
            onChange={(e) => set({ interval: Math.max(1, Math.min(99, Number(e.target.value) || 1)) })}
            className="field w-16"
          />
          <select
            aria-label="Unit"
            value={config.unit}
            onChange={(e) => set({ unit: e.target.value as RepeatUnit })}
            className="field"
          >
            <option value="day">days</option>
            <option value="week">weeks</option>
            <option value="month">months</option>
          </select>
        </div>
      )}

      {showWeekdays && (
        <div role="group" aria-label="Weekdays" className="flex flex-wrap items-center gap-1 pl-[6.5rem]">
          {weekdayOrder(weekStart).map((day) => {
            const on = config.weekdays.includes(day);
            return (
              <button
                key={day}
                type="button"
                aria-pressed={on}
                aria-label={WEEKDAY_LONG[day - 1]}
                onClick={() =>
                  set({
                    weekdays: on
                      ? config.weekdays.filter((d) => d !== day).length
                        ? config.weekdays.filter((d) => d !== day)
                        : config.weekdays
                      : [...config.weekdays, day].sort(),
                  })
                }
                className={`h-9 w-9 rounded-full text-xs pointer-coarse:h-11 pointer-coarse:w-11 ${
                  on ? "bg-accent text-accent-ink" : "bg-panel text-ink-muted hover:text-ink"
                }`}
              >
                {WEEKDAYS[day - 1]}
              </button>
            );
          })}
          <button
            type="button"
            aria-pressed={onWorkDays}
            onClick={() => set({ weekdays: workDays })}
            className={`ml-1 h-9 rounded-full px-3 text-xs pointer-coarse:h-11 ${
              onWorkDays ? "bg-accent-soft text-ink" : "text-ink-muted hover:bg-panel hover:text-ink"
            }`}
          >
            Work days
          </button>
        </div>
      )}

      {config.kind !== "none" && (
        <div className="flex items-center gap-2 pl-[6.5rem] text-sm text-ink-muted">
          Ends
          <DateField
            label="Ends"
            value={config.until}
            placeholder="Never"
            today={today}
            weekStart={weekStart}
            min={anchorDate}
            onChange={(until) => set({ until })}
            className="min-w-0 flex-1"
          />
        </div>
      )}

      {(dirty || recurrence) && (
        <div className="flex flex-wrap items-center justify-between gap-2 pl-[6.5rem] text-xs text-ink-muted">
          <span>
            {describeRepeat(config)}
            {preview.length > 0 && ` · next ${preview.map((d) => formatDay(d, "MMM d")).join(", ")}`}
            {recurrence && dirty && " · applies to this and future repeats"}
          </span>
          {dirty && (
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                await onApply(config);
                setBusy(false);
              }}
              className="rounded-xl bg-accent px-3 py-1.5 text-sm font-medium text-accent-ink disabled:opacity-60"
            >
              {busy ? "Saving…" : "Save repeat"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
