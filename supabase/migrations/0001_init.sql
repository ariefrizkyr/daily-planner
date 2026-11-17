-- Daily Planner schema: lists, recurrences, tasks, subtasks, user_settings,
-- row level security, auth trigger, and the RPCs used by the app
-- (rollover_open_tasks, materialize_recurrences, search_tasks).

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.lists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  emoji text check (emoji is null or char_length(emoji) <= 16),
  color text check (color is null or color in ('sage', 'sky', 'lavender', 'rose', 'sand', 'clay')),
  is_default boolean not null default false,
  position double precision not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index lists_one_default_per_user on public.lists (user_id) where is_default;
create index lists_user_position_idx on public.lists (user_id, position);

create table public.recurrences (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  list_id uuid not null references public.lists (id) on delete cascade,
  -- RFC 5545 rule body without DTSTART/UNTIL, e.g. 'FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,WE'.
  rrule text not null,
  dtstart date not null,
  until date,
  -- Occurrence dates that must not be (re)created: deleted or moved instances.
  exdates date[] not null default '{}',
  title text not null check (char_length(btrim(title)) > 0),
  notes jsonb,
  notes_text text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index recurrences_user_idx on public.recurrences (user_id);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  list_id uuid not null references public.lists (id) on delete cascade,
  title text not null check (char_length(btrim(title)) > 0),
  notes jsonb,
  notes_text text not null default '',
  scheduled_date date,
  position double precision not null default 0,
  done boolean not null default false,
  done_at timestamptz,
  rolled_over_count integer not null default 0,
  recurrence_id uuid references public.recurrences (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tasks_recurrence_day_unique unique (recurrence_id, scheduled_date)
);

create index tasks_user_date_idx on public.tasks (user_id, scheduled_date);
create index tasks_user_list_idx on public.tasks (user_id, list_id);

create table public.subtasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  task_id uuid not null references public.tasks (id) on delete cascade,
  title text not null check (char_length(btrim(title)) > 0),
  done boolean not null default false,
  position double precision not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index subtasks_task_idx on public.subtasks (task_id, position);
create index subtasks_user_idx on public.subtasks (user_id);

create table public.user_settings (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  rollover_mode text not null default 'manual' check (rollover_mode in ('auto', 'manual')),
  rollover_destination text not null default 'next_day'
    check (rollover_destination in ('next_day', 'brain_dump')),
  -- Local time at which a planner day ends (00:00 = midnight, 04:00 = night owl).
  rollover_time time not null default '00:00',
  -- IANA zone; null until the browser reports one on first login.
  timezone text,
  move_done_to_bottom boolean not null default false,
  last_rollover_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

create trigger lists_updated_at before update on public.lists
  for each row execute function public.set_updated_at();
create trigger recurrences_updated_at before update on public.recurrences
  for each row execute function public.set_updated_at();
create trigger tasks_updated_at before update on public.tasks
  for each row execute function public.set_updated_at();
create trigger subtasks_updated_at before update on public.subtasks
  for each row execute function public.set_updated_at();
create trigger user_settings_updated_at before update on public.user_settings
  for each row execute function public.set_updated_at();

-- The default list cannot be renamed or deleted. Deleting another list moves
-- its tasks and recurrences into the default list first. Security definer so
-- it can tell an account deletion (cascade, user row already gone) apart.
create or replace function public.lists_guard_default()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_default uuid;
begin
  if tg_op = 'UPDATE' then
    if old.is_default and (not new.is_default or new.name is distinct from old.name) then
      raise exception 'The default list cannot be renamed' using errcode = 'check_violation';
    end if;
    if new.is_default and not old.is_default then
      raise exception 'Only the Brain Dump list can be the default' using errcode = 'check_violation';
    end if;
    return new;
  end if;

  if not exists (select 1 from auth.users u where u.id = old.user_id) then
    return old;
  end if;
  if old.is_default then
    raise exception 'The default list cannot be deleted' using errcode = 'check_violation';
  end if;

  select l.id into v_default from public.lists l where l.user_id = old.user_id and l.is_default;
  update public.tasks set list_id = v_default where list_id = old.id;
  update public.recurrences set list_id = v_default where list_id = old.id;
  return old;
end;
$$;

create trigger lists_guard_default_update before update on public.lists
  for each row execute function public.lists_guard_default();
create trigger lists_guard_default_delete before delete on public.lists
  for each row execute function public.lists_guard_default();

-- Moving a recurring instance off its date detaches it from the series and
-- records the original date as an exception so it is not re-materialised.
create or replace function public.tasks_detach_moved_occurrence()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.recurrence_id is not null
     and old.scheduled_date is not null
     and new.recurrence_id is not distinct from old.recurrence_id
     and new.scheduled_date is distinct from old.scheduled_date then
    update public.recurrences r
       set exdates = array_append(r.exdates, old.scheduled_date)
     where r.id = old.recurrence_id
       and not (old.scheduled_date = any (r.exdates));
    new.recurrence_id := null;
  end if;
  return new;
end;
$$;

create trigger tasks_detach_moved_occurrence before update on public.tasks
  for each row execute function public.tasks_detach_moved_occurrence();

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
  return new;
end;
$$;

create trigger user_settings_validate before insert or update on public.user_settings
  for each row execute function public.user_settings_validate();

-- New account: create the default "Brain Dump" list and the settings row.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.lists (user_id, name, emoji, is_default, position)
  values (new.id, 'Brain Dump', '🧠', true, 0);
  insert into public.user_settings (user_id) values (new.id);
  return new;
end;
$$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Backfill accounts that existed before this migration.
insert into public.lists (user_id, name, emoji, is_default, position)
select u.id, 'Brain Dump', '🧠', true, 0
from auth.users u
where not exists (select 1 from public.lists l where l.user_id = u.id and l.is_default);

insert into public.user_settings (user_id)
select u.id from auth.users u
on conflict (user_id) do nothing;

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------

alter table public.lists enable row level security;
alter table public.recurrences enable row level security;
alter table public.tasks enable row level security;
alter table public.subtasks enable row level security;
alter table public.user_settings enable row level security;

create policy "lists_select_own" on public.lists for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "lists_insert_own" on public.lists for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "lists_update_own" on public.lists for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "lists_delete_own" on public.lists for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy "recurrences_select_own" on public.recurrences for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "recurrences_insert_own" on public.recurrences for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.lists l where l.id = list_id and l.user_id = (select auth.uid()))
  );
create policy "recurrences_update_own" on public.recurrences for update to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.lists l where l.id = list_id and l.user_id = (select auth.uid()))
  );
create policy "recurrences_delete_own" on public.recurrences for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy "tasks_select_own" on public.tasks for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "tasks_insert_own" on public.tasks for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.lists l where l.id = list_id and l.user_id = (select auth.uid()))
    and (recurrence_id is null or exists (
      select 1 from public.recurrences r where r.id = recurrence_id and r.user_id = (select auth.uid())
    ))
  );
create policy "tasks_update_own" on public.tasks for update to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.lists l where l.id = list_id and l.user_id = (select auth.uid()))
    and (recurrence_id is null or exists (
      select 1 from public.recurrences r where r.id = recurrence_id and r.user_id = (select auth.uid())
    ))
  );
create policy "tasks_delete_own" on public.tasks for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy "subtasks_select_own" on public.subtasks for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "subtasks_insert_own" on public.subtasks for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.tasks t where t.id = task_id and t.user_id = (select auth.uid()))
  );
create policy "subtasks_update_own" on public.subtasks for update to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.tasks t where t.id = task_id and t.user_id = (select auth.uid()))
  );
create policy "subtasks_delete_own" on public.subtasks for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy "user_settings_select_own" on public.user_settings for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "user_settings_insert_own" on public.user_settings for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "user_settings_update_own" on public.user_settings for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "user_settings_delete_own" on public.user_settings for delete to authenticated
  using ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------------------
-- RPC: rollover_open_tasks
-- ---------------------------------------------------------------------------
-- The planner day is the user's local date shifted back by rollover_time, so a
-- day "ends" at rollover_time on the following calendar day.
--   manual mode ("Close day"): open tasks on days <= today move to tomorrow.
--   auto mode: open tasks on ended days (< today) move to today, at most once
--              per planner day (user_settings.last_rollover_date).
-- destination 'brain_dump' unschedules them into the default list instead.
-- Recurring instances never roll over. p_dry_run computes the same result and
-- rolls the changes back.
create or replace function public.rollover_open_tasks(
  p_user uuid default auth.uid(),
  p_dry_run boolean default false
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_settings public.user_settings;
  v_today date;
  v_cutoff date;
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

  if v_settings.rollover_mode = 'manual' then
    v_cutoff := v_today;
    v_target := v_today + 1;
  else
    v_cutoff := v_today - 1;
    v_target := v_today;
  end if;

  if v_settings.rollover_destination = 'brain_dump' then
    v_target := null;
    select l.id into v_default_list from public.lists l where l.user_id = p_user and l.is_default;
  end if;

  begin
    if not (v_settings.rollover_mode = 'auto' and v_settings.last_rollover_date is not distinct from v_today) then
      with candidates as (
        select t.id, t.scheduled_date as from_date
          from public.tasks t
         where t.user_id = p_user
           and not t.done
           and t.recurrence_id is null
           and t.scheduled_date is not null
           and t.scheduled_date <= v_cutoff
         for update
      ), moved as (
        update public.tasks t
           set scheduled_date = v_target,
               list_id = coalesce(v_default_list, t.list_id),
               rolled_over_count = t.rolled_over_count + 1
          from candidates c
         where t.id = c.id
        returning c.from_date
      )
      select count(*)::integer, coalesce(jsonb_agg(distinct m.from_date order by m.from_date), '[]'::jsonb)
        into v_moved, v_from_dates
        from moved m;

      update public.user_settings s set last_rollover_date = v_today where s.user_id = p_user;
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

-- ---------------------------------------------------------------------------
-- RPC: materialize_recurrences
-- ---------------------------------------------------------------------------
-- Creates the task instances of every recurrence of the caller inside
-- [p_from, p_to]. Understands the rules the app writes: FREQ=DAILY|WEEKLY|MONTHLY
-- with INTERVAL, BYDAY (weekly) and BYMONTHDAY (monthly). Idempotent through
-- the (recurrence_id, scheduled_date) unique constraint. Returns rows created.
create or replace function public.materialize_recurrences(p_from date, p_to date)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_count integer;
begin
  if v_user is null then
    raise exception 'Not authenticated' using errcode = 'insufficient_privilege';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then
    raise exception 'Invalid date range' using errcode = 'invalid_parameter_value';
  end if;

  with rules as (
    select r.*,
           coalesce(substring(r.rrule from 'FREQ=([A-Z]+)'), 'DAILY') as freq,
           greatest(coalesce(substring(r.rrule from 'INTERVAL=([0-9]+)')::integer, 1), 1) as step,
           string_to_array(substring(r.rrule from 'BYDAY=([A-Z,]+)'), ',') as byday,
           coalesce(substring(r.rrule from 'BYMONTHDAY=([0-9]+)')::integer,
                    extract(day from r.dtstart)::integer) as monthday
      from public.recurrences r
     where r.user_id = v_user
       and r.dtstart <= p_to
       and (r.until is null or r.until >= p_from)
  ), occurrences as (
    select rl.*, d::date as day
      from rules rl
     cross join lateral generate_series(
       greatest(p_from, rl.dtstart)::timestamp,
       least(p_to, coalesce(rl.until, p_to))::timestamp,
       interval '1 day'
     ) as d
     where not (d::date = any (rl.exdates))
       and case rl.freq
         when 'DAILY' then (d::date - rl.dtstart) % rl.step = 0
         when 'WEEKLY' then
           ((date_trunc('week', d)::date - date_trunc('week', rl.dtstart::timestamp)::date) / 7) % rl.step = 0
           and (
             (rl.byday is null and extract(isodow from d) = extract(isodow from rl.dtstart))
             or (array['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'])[extract(isodow from d)::integer] = any (rl.byday)
           )
         when 'MONTHLY' then
           extract(day from d)::integer = rl.monthday
           and ((extract(year from d)::integer * 12 + extract(month from d)::integer)
                - (extract(year from rl.dtstart)::integer * 12 + extract(month from rl.dtstart)::integer)) % rl.step = 0
         else false
       end
  )
  insert into public.tasks (user_id, list_id, title, notes, notes_text, scheduled_date, position, recurrence_id)
  select v_user, o.list_id, o.title, o.notes, o.notes_text, o.day,
         coalesce((select min(t.position) from public.tasks t
                    where t.user_id = v_user and t.scheduled_date = o.day), 1024) - 1,
         o.id
    from occurrences o
  on conflict (recurrence_id, scheduled_date) do nothing;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: search_tasks
-- ---------------------------------------------------------------------------
-- Case-insensitive substring search over title, notes_text and subtask titles,
-- combined with optional filters. An empty query returns filter matches only.
create or replace function public.search_tasks(
  q text default '',
  p_status text default 'all',
  p_list_ids uuid[] default null,
  p_has_subtasks boolean default false,
  p_recurring_only boolean default false,
  p_from date default null,
  p_to date default null,
  p_unscheduled boolean default false,
  p_limit integer default 50
)
returns table (
  id uuid,
  title text,
  notes_text text,
  list_id uuid,
  scheduled_date date,
  done boolean,
  recurrence_id uuid,
  subtask_titles text[]
)
language sql
stable
security invoker
set search_path = ''
as $$
  with term as (
    select btrim(coalesce(q, '')) as raw,
           '%' || replace(replace(replace(btrim(coalesce(q, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%' as pattern
  )
  select t.id, t.title, t.notes_text, t.list_id, t.scheduled_date, t.done, t.recurrence_id,
         coalesce(st.titles, '{}'::text[])
    from public.tasks t
   cross join term
    left join lateral (
      select array_agg(s.title order by s.position) as titles
        from public.subtasks s
       where s.task_id = t.id
    ) st on true
   where t.user_id = auth.uid()
     and (
       term.raw = ''
       or t.title ilike term.pattern
       or t.notes_text ilike term.pattern
       or exists (select 1 from unnest(st.titles) as sub(title) where sub.title ilike term.pattern)
     )
     and (coalesce(p_status, 'all') = 'all'
          or (p_status = 'done' and t.done)
          or (p_status = 'open' and not t.done))
     and (p_list_ids is null or cardinality(p_list_ids) = 0 or t.list_id = any (p_list_ids))
     and (not coalesce(p_has_subtasks, false) or st.titles is not null)
     and (not coalesce(p_recurring_only, false) or t.recurrence_id is not null)
     and (
       case when coalesce(p_unscheduled, false) then t.scheduled_date is null
       else (p_from is null or t.scheduled_date >= p_from) and (p_to is null or t.scheduled_date <= p_to)
       end
     )
   order by (term.raw <> '' and t.title ilike term.pattern) desc,
            t.scheduled_date desc nulls first,
            t.updated_at desc
   limit least(greatest(coalesce(p_limit, 50), 1), 200);
$$;

revoke execute on function public.rollover_open_tasks(uuid, boolean) from public, anon;
revoke execute on function public.materialize_recurrences(date, date) from public, anon;
revoke execute on function public.search_tasks(text, text, uuid[], boolean, boolean, date, date, boolean, integer) from public, anon;
grant execute on function public.rollover_open_tasks(uuid, boolean) to authenticated;
grant execute on function public.materialize_recurrences(date, date) to authenticated;
grant execute on function public.search_tasks(text, text, uuid[], boolean, boolean, date, date, boolean, integer) to authenticated;
