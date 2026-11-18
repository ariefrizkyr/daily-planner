"use client";

import { Calendar } from "lucide-react";
import { useRef, useState } from "react";
import { formatDay } from "@/lib/dates";
import type { ISODate } from "@/lib/types";
import { DatePicker } from "./date-picker";
import { Popover } from "./popover";

interface DateFieldProps {
  /** Visible name of the field, used for the accessible label. */
  label: string;
  value: ISODate | null;
  /** Shown while there is no date, e.g. "Any date". */
  placeholder: string;
  today: ISODate;
  weekStart: number;
  min?: ISODate;
  onChange: (date: ISODate | null) => void;
  className?: string;
}

/**
 * A date input that opens the app's own picker, so it follows the "week starts
 * on" setting (the browser's native date input can't).
 */
export function DateField({ label, value, placeholder, today, weekStart, min, onChange, className = "" }: DateFieldProps) {
  const anchorRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const text = value ? formatDay(value, "MMM d, yyyy") : placeholder;

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${label}: ${text}`}
        onClick={() => setOpen((v) => !v)}
        className={`field flex items-center justify-between gap-2 text-left ${value ? "" : "text-ink-faint"} ${className}`}
      >
        <span className="truncate">{text}</span>
        <Calendar size={15} aria-hidden className="shrink-0 text-ink-faint" />
      </button>
      <Popover anchorRef={anchorRef} open={open} onClose={() => setOpen(false)} label={`Pick ${label.toLowerCase()} date`}>
        <DatePicker
          value={value}
          today={today}
          weekStart={weekStart}
          min={min}
          onChange={(date) => {
            setOpen(false);
            onChange(date);
            anchorRef.current?.focus();
          }}
        />
        {value && (
          <div className="flex justify-end border-t border-line px-1 pt-2">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onChange(null);
                anchorRef.current?.focus();
              }}
              className="rounded-xl px-3 py-1.5 text-sm text-ink-muted hover:bg-card-hover hover:text-ink pointer-coarse:min-h-11"
            >
              Clear
            </button>
          </div>
        )}
      </Popover>
    </>
  );
}
