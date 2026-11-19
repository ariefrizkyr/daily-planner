-- Per-user "Show work days only" setting.
--   * user_settings.work_days_only: when true the day board (and the mobile day
--     strip) shows only the user's work days (user_settings.work_days). Purely a
--     display preference: tasks on the other days are untouched and still found by
--     search, rollover and the rest.
-- Existing rows get false (every day shown, the previous behaviour). The column is
-- added with a constant default, so Postgres 11+ doesn't rewrite the table. No
-- trigger, constraint or function needs a change.
-- Safe to re-run: the statement is idempotent.

alter table public.user_settings
  add column if not exists work_days_only boolean not null default false;
