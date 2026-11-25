"use client";

import { X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { LABELS_SECTION_ID, LabelsSettings } from "@/components/labels/labels-settings";
import { ThemeChoice } from "@/components/theme-choice";
import { IconButton } from "@/components/ui/icon-button";
import { usePlanner, usePlannerState } from "@/hooks/planner/provider";
import { useFocusTrap } from "@/hooks/use-focus-trap";
import { replaceQuery } from "@/lib/browser";
import { browserTimeZone, toWeekStart, WEEKDAY_LONG } from "@/lib/dates";
import type { RolloverDestination } from "@/lib/types";
import { MCP_SECTION_ID, McpSettings } from "./mcp-settings";
import { SETTINGS_PARAM, useView } from "./view-context";
import { WorkDaysField } from "./work-days-field";

const checkbox = "h-5 w-5 accent-[var(--accent)]";

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <div>
        <p className="text-[15px] text-ink">{label}</p>
        {hint && <p className="text-xs text-ink-muted">{hint}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export function SettingsDialog() {
  const { settingsOpen } = useView();
  return settingsOpen ? <SettingsPanel /> : null;
}

function SettingsPanel() {
  const { settings } = usePlannerState();
  const { updateSettings } = usePlanner();
  const { setSettingsOpen } = useView();
  const panelRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setSettingsOpen(false), [setSettingsOpen]);
  useFocusTrap(panelRef, true, close);

  // Deep link (?settings=labels, ?settings=mcp): scroll to that section once, then drop the parameter.
  const ready = settings !== null;
  useEffect(() => {
    if (!ready) return;
    const section = new URLSearchParams(window.location.search).get(SETTINGS_PARAM);
    const target = section === "labels" ? LABELS_SECTION_ID : section === "mcp" ? MCP_SECTION_ID : null;
    if (target) document.getElementById(target)?.scrollIntoView({ block: "start" });
    if (section !== null) replaceQuery((p) => p.delete(SETTINGS_PARAM));
  }, [ready]);

  const zones = useMemo(() => {
    const all = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [browserTimeZone()];
    const current = settings?.timezone;
    return current && !all.includes(current) ? [current, ...all] : all;
  }, [settings?.timezone]);

  if (!settings) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
      <div aria-hidden className="absolute inset-0 bg-ink/15" onClick={close} />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        tabIndex={-1}
        className="relative flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-line bg-card shadow-lift focus:outline-none sm:max-w-lg sm:rounded-3xl"
      >
        <div className="flex items-center justify-between border-b border-line px-5 py-3">
          <h2 id="settings-title" className="text-lg font-semibold">
            Settings
          </h2>
          <IconButton label="Close settings" onClick={close}>
            <X size={18} aria-hidden />
          </IconButton>
        </div>
        <div className="flex flex-col gap-6 overflow-y-auto px-5 py-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          <section className="flex flex-col gap-4">
            <h3 className="text-xs font-medium uppercase tracking-wide text-ink-faint">Days</h3>
            <Row label="Week starts on" hint="The first column of every calendar.">
              <select
                aria-label="Week starts on"
                value={settings.week_start}
                onChange={(e) => updateSettings({ week_start: Number(e.target.value) })}
                className="field"
              >
                {WEEKDAY_LONG.map((name, i) => (
                  <option key={name} value={i + 1}>
                    {name}
                  </option>
                ))}
              </select>
            </Row>
            <div className="flex flex-col gap-2">
              <div>
                <p className="text-[15px] text-ink">Work days</p>
                <p className="text-xs text-ink-muted">Used by “Work days” repeats and “Next working day”.</p>
              </div>
              <WorkDaysField
                value={settings.work_days}
                weekStart={toWeekStart(settings.week_start)}
                onChange={(work_days) => updateSettings({ work_days })}
              />
            </div>
            <Row
              label="Show work days only"
              hint="Hides your days off from the board. Their tasks stay, noted on the day before."
            >
              <input
                type="checkbox"
                aria-label="Show work days only"
                checked={settings.work_days_only}
                onChange={(e) => updateSettings({ work_days_only: e.target.checked })}
                className={checkbox}
              />
            </Row>
            <Row label="Day ends at" hint="Night owl? Use e.g. 04:00 so late tasks still count as today.">
              <input
                type="time"
                aria-label="Day ends at"
                value={settings.rollover_time}
                onChange={(e) => e.target.value && updateSettings({ rollover_time: e.target.value })}
                className="field"
              />
            </Row>
            <Row label="Time zone">
              <select
                aria-label="Time zone"
                value={settings.timezone ?? ""}
                onChange={(e) => updateSettings({ timezone: e.target.value })}
                className="field max-w-[14rem]"
              >
                {zones.map((zone) => (
                  <option key={zone} value={zone}>
                    {zone.replaceAll("_", " ")}
                  </option>
                ))}
              </select>
            </Row>
          </section>

          <section className="flex flex-col gap-4">
            <h3 className="text-xs font-medium uppercase tracking-wide text-ink-faint">Rollover</h3>
            <Row label="Auto rollover" hint="Moves open tasks of ended days when you open the planner. “Close day” always works.">
              <input
                type="checkbox"
                aria-label="Auto rollover"
                checked={settings.auto_rollover}
                onChange={(e) => updateSettings({ auto_rollover: e.target.checked })}
                className={checkbox}
              />
            </Row>
            <Row label="Move open tasks to">
              <select
                aria-label="Move open tasks to"
                value={settings.rollover_destination}
                onChange={(e) => updateSettings({ rollover_destination: e.target.value as RolloverDestination })}
                className="field"
              >
                <option value="next_day">Next day</option>
                <option value="next_working_day">Next working day</option>
                <option value="brain_dump">Brain Dump</option>
              </select>
            </Row>
          </section>

          <section className="flex flex-col gap-4">
            <h3 className="text-xs font-medium uppercase tracking-wide text-ink-faint">Subtasks</h3>
            <Row
              label="Complete parent when all subtasks are done"
              hint="Unchecking a subtask, or adding a new one, reopens it."
            >
              <input
                type="checkbox"
                aria-label="Complete parent when all subtasks are done"
                checked={settings.auto_complete_parent}
                onChange={(e) => updateSettings({ auto_complete_parent: e.target.checked })}
                className={checkbox}
              />
            </Row>
            <Row
              label="Don't allow completing a parent until its subtasks are done"
              hint="Its check stays off while a subtask is open."
            >
              <input
                type="checkbox"
                aria-label="Don't allow completing a parent until its subtasks are done"
                checked={settings.require_subtasks_done}
                onChange={(e) => updateSettings({ require_subtasks_done: e.target.checked })}
                className={checkbox}
              />
            </Row>
          </section>

          <section className="flex flex-col gap-4">
            <h3 className="text-xs font-medium uppercase tracking-wide text-ink-faint">Display</h3>
            <Row label="Move done tasks to the bottom" hint="Off keeps completed tasks where they were.">
              <input
                type="checkbox"
                aria-label="Move done tasks to the bottom"
                checked={settings.move_done_to_bottom}
                onChange={(e) => updateSettings({ move_done_to_bottom: e.target.checked })}
                className={checkbox}
              />
            </Row>
            <div className="flex flex-col gap-2">
              <p className="text-[15px] text-ink">Theme</p>
              <ThemeChoice />
            </div>
          </section>

          <LabelsSettings />

          <McpSettings />
        </div>
      </div>
    </div>
  );
}
