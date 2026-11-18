-- Per-user "Week starts on" setting.
--   * user_settings.week_start: ISO weekday the calendars start their week on
--     (1 = Mon … 7 = Sun), default 1 (Monday, the previous hard-coded behaviour).
-- Existing rows get the default. The column is added with a constant default, so
-- Postgres 11+ doesn't rewrite the table. The check constraint is the only guard
-- (the user_settings_validate trigger needs no change: nothing to normalise).
-- Safe to re-run: every step is idempotent.

alter table public.user_settings
  add column if not exists week_start smallint not null default 1;

alter table public.user_settings drop constraint if exists user_settings_week_start_check;
alter table public.user_settings add constraint user_settings_week_start_check
  check (week_start between 1 and 7);
