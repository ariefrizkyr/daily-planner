-- A task belongs to a list only while it is unscheduled: as soon as it has a
-- scheduled_date its list_id is null (and vice versa). Recurrences keep their
-- list_id as a template default, but their (always scheduled) instances don't.
-- Safe to re-run: every step is idempotent.

-- ---------------------------------------------------------------------------
-- Data fix, then the constraint
-- ---------------------------------------------------------------------------

alter table public.tasks alter column list_id drop not null;

-- Every account needs its default list (same backfill as 0001).
insert into public.lists (user_id, name, emoji, is_default, position)
select u.id, 'Brain Dump', '🧠', true, 0
from auth.users u
where not exists (select 1 from public.lists l where l.user_id = u.id and l.is_default);

update public.tasks
   set list_id = null
 where scheduled_date is not null
   and list_id is not null;

update public.tasks t
   set list_id = l.id
  from public.lists l
 where t.scheduled_date is null
   and t.list_id is null
   and l.user_id = t.user_id
   and l.is_default;

alter table public.tasks drop constraint if exists tasks_list_xor_scheduled;
alter table public.tasks add constraint tasks_list_xor_scheduled
  check ((scheduled_date is null) = (list_id is not null));

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

-- Keeps writes from clients that still send the old shape valid: scheduling a
-- task clears its list, unscheduling without a list files it in the default
-- list. The check constraint above stays the backstop.
create or replace function public.tasks_normalize_placement()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.scheduled_date is not null then
    new.list_id := null;
  elsif new.list_id is null then
    select l.id into new.list_id from public.lists l where l.user_id = new.user_id and l.is_default;
  end if;
  return new;
end;
$$;

drop trigger if exists tasks_normalize_placement on public.tasks;
create trigger tasks_normalize_placement before insert or update of scheduled_date, list_id on public.tasks
  for each row execute function public.tasks_normalize_placement();

-- The default list cannot be renamed or deleted. Deleting another list deletes
-- its (unscheduled) tasks through the foreign key cascade; scheduled tasks have
-- no list and are unaffected. Its recurrences move to the default list so the
-- series and their instances survive.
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
  update public.recurrences set list_id = v_default where list_id = old.id;
  return old;
end;
$$;

-- Moving a recurring instance off its date (to another day or into a list)
-- detaches it from the series and records the original date as an exception
-- so it is not re-materialised. list_id follows scheduled_date (see above).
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

-- ---------------------------------------------------------------------------
-- Row level security: list ownership is only checked when there is a list
-- ---------------------------------------------------------------------------

drop policy if exists "tasks_insert_own" on public.tasks;
create policy "tasks_insert_own" on public.tasks for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and (list_id is null or exists (
      select 1 from public.lists l where l.id = list_id and l.user_id = (select auth.uid())
    ))
    and (recurrence_id is null or exists (
      select 1 from public.recurrences r where r.id = recurrence_id and r.user_id = (select auth.uid())
    ))
  );

drop policy if exists "tasks_update_own" on public.tasks;
create policy "tasks_update_own" on public.tasks for update to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and (list_id is null or exists (
      select 1 from public.lists l where l.id = list_id and l.user_id = (select auth.uid())
    ))
    and (recurrence_id is null or exists (
      select 1 from public.recurrences r where r.id = recurrence_id and r.user_id = (select auth.uid())
    ))
  );

-- ---------------------------------------------------------------------------
-- RPC: rollover_open_tasks
-- ---------------------------------------------------------------------------
-- Same as 0001, except for the list: moving to a day keeps list_id null,
-- moving to Brain Dump unschedules the task into the default list.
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
               list_id = v_default_list,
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
-- Same as 0001, except that instances are scheduled and therefore list-less:
-- recurrences.list_id is not copied.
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
  select v_user, null::uuid, o.title, o.notes, o.notes_text, o.day,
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
-- Same as 0001. list_id is null for scheduled tasks, so a list filter only
-- matches unscheduled tasks filed in one of the given lists.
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
     and (p_list_ids is null or cardinality(p_list_ids) = 0
          or (t.list_id is not null and t.list_id = any (p_list_ids)))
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
