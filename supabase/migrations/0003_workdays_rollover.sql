-- Work days and the rollover rework:
--   * user_settings.work_days: ISO weekdays (1 = Mon … 7 = Sun), at least one.
--   * auto_rollover (on/off) replaces rollover_mode; "Close day" is always
--     available and records last_closed_date, which the automatic rollover
--     respects (a day closed by hand is never auto-closed again).
--   * rollover_destination gains 'next_working_day'.
--   * rollover_open_tasks(p_user, p_dry_run, p_manual) replaces the 2-arg version.
-- Safe to re-run: every step is idempotent.

drop function if exists public.rollover_open_tasks(uuid, boolean);

-- ---------------------------------------------------------------------------
-- Settings columns
-- ---------------------------------------------------------------------------

alter table public.user_settings
  add column if not exists work_days smallint[] not null default '{1,2,3,4,5}',
  add column if not exists auto_rollover boolean not null default false,
  add column if not exists last_closed_date date;

do $$
begin
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'user_settings' and column_name = 'rollover_mode'
  ) then
    update public.user_settings set auto_rollover = (rollover_mode = 'auto');
    alter table public.user_settings drop column rollover_mode;
  end if;
end;
$$;

alter table public.user_settings drop constraint if exists user_settings_rollover_destination_check;
alter table public.user_settings add constraint user_settings_rollover_destination_check
  check (rollover_destination in ('next_day', 'next_working_day', 'brain_dump'));

-- `<@` is false for null elements, so this also rejects nulls.
alter table public.user_settings drop constraint if exists user_settings_work_days_check;
alter table public.user_settings add constraint user_settings_work_days_check
  check (cardinality(work_days) >= 1 and work_days <@ '{1,2,3,4,5,6,7}'::smallint[]);

-- Same timezone check as before; work days are stored sorted and unique.
-- Runs before the check constraints, which stay the backstop.
create or replace function public.user_settings_validate()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.timezone is not null then
    -- Raises "time zone ... not recognized" for unknown zones.
    perform now() at time zone new.timezone;
  end if;
  if new.work_days is not null then
    new.work_days := array(select distinct d from unnest(new.work_days) as d order by d);
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: rollover_open_tasks
-- ---------------------------------------------------------------------------
-- The planner day is the user's local date shifted back by rollover_time, so a
-- day "ends" at rollover_time on the following calendar day.
--   p_manual = true ("Close day"): closes today. Open tasks on days <= today
--     move to the destination; records last_closed_date = today.
--   p_manual = false (automatic, on load/focus): does nothing unless
--     auto_rollover is on, and runs at most once per planner day
--     (last_rollover_date). Closes every ended day (< today) except the ones
--     already closed by hand (<= last_closed_date), as if yesterday were closed.
-- Destination, computed from the day being closed (today, or yesterday for
-- the automatic run, which sends tasks from several ended days to the same date):
--   'next_day'         the following day, list_id stays null;
--   'next_working_day' the first later day whose ISO weekday is in work_days;
--   'brain_dump'       unscheduled into the default list.
-- Recurring instances never roll over. p_dry_run computes the same result and
-- rolls the changes back.
create or replace function public.rollover_open_tasks(
  p_user uuid default auth.uid(),
  p_dry_run boolean default false,
  p_manual boolean default false
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_settings public.user_settings;
  v_today date;
  v_closing date;
  v_closed_until date;
  v_target date;
  v_default_list uuid;
  v_moved integer := 0;
  v_from_dates jsonb := '[]'::jsonb;
  v_result jsonb;
begin
  if p_user is null or p_user is distinct from auth.uid() then
    raise exception 'Not allowed' using errcode = 'insufficient_privilege';
  end if;

  perform pg_advisory_xact_lock(hashtext(p_user::text));

  select * into v_settings from public.user_settings s where s.user_id = p_user;
  if not found then
    raise exception 'Missing user settings' using errcode = 'no_data_found';
  end if;

  v_today := ((now() at time zone coalesce(v_settings.timezone, 'UTC'))
              - (v_settings.rollover_time - time '00:00'))::date;

  if coalesce(p_manual, false) then
    v_closing := v_today;
  else
    v_closing := v_today - 1;
    v_closed_until := v_settings.last_closed_date;
  end if;

  if v_settings.rollover_destination = 'brain_dump' then
    select l.id into v_default_list from public.lists l where l.user_id = p_user and l.is_default;
  elsif v_settings.rollover_destination = 'next_working_day' then
    -- Mirrors nextWorkingDay() in src/lib/dates.ts.
    select v_closing + i into v_target
      from generate_series(1, 7) as i
     where extract(isodow from v_closing + i)::smallint = any (v_settings.work_days)
     order by i
     limit 1;
    v_target := coalesce(v_target, v_closing + 1);
  else
    v_target := v_closing + 1;
  end if;

  begin
    if coalesce(p_manual, false)
       or (v_settings.auto_rollover
           and (v_settings.last_rollover_date is null or v_settings.last_rollover_date < v_today)) then
      with candidates as (
        select t.id, t.scheduled_date as from_date
          from public.tasks t
         where t.user_id = p_user
           and not t.done
           and t.recurrence_id is null
           and t.scheduled_date is not null
           and t.scheduled_date <= v_closing
           and (v_closed_until is null or t.scheduled_date > v_closed_until)
         for update
      ), moved as (
        update public.tasks t
           set scheduled_date = v_target,
               list_id = v_default_list,
               rolled_over_count = t.rolled_over_count + 1
          from candidates c
         where t.id = c.id
        returning c.from_date
      )
      select count(*)::integer, coalesce(jsonb_agg(distinct m.from_date order by m.from_date), '[]'::jsonb)
        into v_moved, v_from_dates
        from moved m;

      if coalesce(p_manual, false) then
        update public.user_settings s set last_closed_date = v_today where s.user_id = p_user;
      else
        update public.user_settings s set last_rollover_date = v_today where s.user_id = p_user;
      end if;
    end if;

    v_result := jsonb_build_object(
      'moved', v_moved,
      'destination', v_settings.rollover_destination,
      'to_date', v_target,
      'from_dates', v_from_dates
    );

    if p_dry_run then
      raise exception 'dry run' using errcode = 'DRYRN';
    end if;
  exception
    when sqlstate 'DRYRN' then
      -- Changes inside this block are rolled back; v_result keeps the preview.
      null;
  end;

  return v_result;
end;
$$;

revoke execute on function public.rollover_open_tasks(uuid, boolean, boolean) from public, anon;
grant execute on function public.rollover_open_tasks(uuid, boolean, boolean) to authenticated;
