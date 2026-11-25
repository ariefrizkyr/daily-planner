-- Labels: a name and a colour from a fixed palette, many per task.
--   * labels: the user's labels (name unique per user, case-insensitive;
--     colour is a palette key, never a hex value; position orders them).
--   * task_labels: which tasks carry which labels. Tasks only: nesting turns a
--     task into a row of `subtasks` (0004 / 0007), so every row of `tasks` is a
--     top-level task and subtasks can never carry a label. At most 12 per task.
--   * recurrences.label_ids: the series template's labels, copied onto every
--     instance materialize_recurrences creates. "This and future" in the app
--     rewrites the template and the open future instances, like title and notes.
--   * RPCs: set_task_labels (replace a task's labels), set_future_instance_labels
--     ("This and future"), delete_label / merge_labels / restore_label (with what
--     Undo needs), and the existing nest_task, restore_task,
--     materialize_recurrences and search_tasks extended for labels.
--   * MCP: mcp_create_label, mcp_update_label, mcp_set_task_labels;
--     mcp_create_task takes labels; mcp_snapshot / mcp_restore know the new
--     undo kinds (see below).
--
-- Nesting: nest_task deletes the task row, so its labels go with it (cascade).
-- It returns them as "label_ids"; the app's Undo re-inserts the task through
-- restore_task, whose snapshot now carries task.label_ids, so they come back.
-- Rollover keeps labels (same row). Deleting a label cascades to task_labels
-- and drops it from recurrence templates; merging re-points both.
--
-- MCP undo kinds added to the list in 0008_mcp.sql:
--   task_labels     label_ids (sorted)              set_task_labels
--   label           name, color                     update_label
--   label_created   updated_at, tasks (link count)  create_label (before null: delete)
--   task_created    also "labels" (sorted ids), only when the task has labels,
--                   so snapshots logged before 0010 still compare equal.
--
-- Security: RLS on both tables (auth.uid() = user_id, plus ownership of the
-- task and the label for a link); every RPC is SECURITY INVOKER with explicit
-- auth.uid() checks and the per-user advisory lock; grants to authenticated only.
-- Safe to re-run: every step is idempotent. Backfills nothing, seeds no labels.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- Keep the palette in sync with LABEL_COLORS in src/lib/types.ts.
create table if not exists public.labels (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null,
  color text not null,
  position double precision not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint labels_name_check check (name = btrim(name) and char_length(name) between 1 and 40),
  constraint labels_color_check check (
    color in ('sage', 'teal', 'sky', 'lavender', 'plum', 'rose', 'clay', 'sand', 'butter', 'slate')
  )
);

create unique index if not exists labels_user_name_key on public.labels (user_id, lower(name));
create index if not exists labels_user_position_idx on public.labels (user_id, position);

drop trigger if exists labels_updated_at on public.labels;
create trigger labels_updated_at before update on public.labels
  for each row execute function public.set_updated_at();

create table if not exists public.task_labels (
  task_id uuid not null references public.tasks (id) on delete cascade,
  label_id uuid not null references public.labels (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (task_id, label_id)
);

create index if not exists task_labels_label_idx on public.task_labels (label_id);
create index if not exists task_labels_user_idx on public.task_labels (user_id);

alter table public.recurrences add column if not exists label_ids uuid[] not null default '{}';
alter table public.recurrences drop constraint if exists recurrences_label_ids_check;
alter table public.recurrences add constraint recurrences_label_ids_check check (cardinality(label_ids) <= 12);

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

-- A link joins one user's task and label, and a task carries at most 12
-- labels (SQLSTATE 'LBLMX', which the app and the MCP tools show as is). The
-- task row is locked so two concurrent inserts can't both pass the count.
create or replace function public.task_labels_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_task_user uuid;
  v_label_user uuid;
begin
  select t.user_id into v_task_user from public.tasks t where t.id = new.task_id for update;
  select l.user_id into v_label_user from public.labels l where l.id = new.label_id;
  if v_task_user is null or v_label_user is null
     or v_task_user <> new.user_id or v_label_user <> new.user_id then
    raise exception 'Task or label not found' using errcode = 'no_data_found';
  end if;
  if (select count(*) from public.task_labels tl
       where tl.task_id = new.task_id and tl.label_id <> new.label_id) >= 12 then
    raise exception 'A task can have up to 12 labels' using errcode = 'LBLMX';
  end if;
  return new;
end;
$$;

drop trigger if exists task_labels_guard on public.task_labels;
create trigger task_labels_guard before insert on public.task_labels
  for each row execute function public.task_labels_guard();

-- A deleted label leaves the series templates too. Skipped when the statement
-- has no JWT subject (an account deletion cascading as GoTrue's role, see
-- 0009): the templates go with the account, and a stale id is harmless anyway
-- (materialize_recurrences only copies labels that exist).
create or replace function public.labels_forget_in_recurrences()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
              nullif(current_setting('request.jwt.claims', true), '')) is null then
    return null;
  end if;
  update public.recurrences r
     set label_ids = array_remove(r.label_ids, old.id)
   where r.user_id = old.user_id
     and old.id = any (r.label_ids);
  return null;
end;
$$;

drop trigger if exists labels_forget_in_recurrences on public.labels;
create trigger labels_forget_in_recurrences after delete on public.labels
  for each row execute function public.labels_forget_in_recurrences();

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------

alter table public.labels enable row level security;
alter table public.task_labels enable row level security;

drop policy if exists "labels_select_own" on public.labels;
drop policy if exists "labels_insert_own" on public.labels;
drop policy if exists "labels_update_own" on public.labels;
drop policy if exists "labels_delete_own" on public.labels;
create policy "labels_select_own" on public.labels for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "labels_insert_own" on public.labels for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "labels_update_own" on public.labels for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "labels_delete_own" on public.labels for delete to authenticated
  using ((select auth.uid()) = user_id);

-- Links are added and removed, never updated (merge_labels deletes and re-inserts).
drop policy if exists "task_labels_select_own" on public.task_labels;
drop policy if exists "task_labels_insert_own" on public.task_labels;
drop policy if exists "task_labels_delete_own" on public.task_labels;
create policy "task_labels_select_own" on public.task_labels for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "task_labels_insert_own" on public.task_labels for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.tasks t where t.id = task_id and t.user_id = (select auth.uid()))
    and exists (select 1 from public.labels l where l.id = label_id and l.user_id = (select auth.uid()))
  );
create policy "task_labels_delete_own" on public.task_labels for delete to authenticated
  using ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- A task's label ids in display order (label position, then name).
create or replace function public.task_label_ids(p_task uuid)
returns uuid[]
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(array_agg(l.id order by l.position, lower(l.name), l.id), '{}'::uuid[])
    from public.task_labels tl
    join public.labels l on l.id = tl.label_id
   where tl.task_id = p_task;
$$;

-- The caller's labels among p_ids (unknown or foreign ids dropped), deduplicated.
create or replace function public.own_label_ids(p_ids uuid[])
returns uuid[]
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(array_agg(l.id order by l.position, lower(l.name), l.id), '{}'::uuid[])
    from public.labels l
   where l.user_id = auth.uid()
     and l.id = any (coalesce(p_ids, '{}'::uuid[]));
$$;

-- ---------------------------------------------------------------------------
-- RPC: set_task_labels
-- ---------------------------------------------------------------------------
-- Replaces a task's labels with p_label_ids (all must be the caller's; at most
-- 12). Returns the task's label ids in display order.
create or replace function public.set_task_labels(p_task uuid, p_label_ids uuid[])
returns uuid[]
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_wanted uuid[] := array(select distinct x from unnest(coalesce(p_label_ids, '{}'::uuid[])) as x where x is not null);
  v_own uuid[];
begin
  if v_user is null then
    raise exception 'Not authenticated' using errcode = 'insufficient_privilege';
  end if;
  if cardinality(v_wanted) > 12 then
    raise exception 'A task can have up to 12 labels' using errcode = 'LBLMX';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_user::text));

  perform 1 from public.tasks t where t.id = p_task and t.user_id = v_user for update;
  if not found then
    raise exception 'Task not found' using errcode = 'no_data_found';
  end if;
  v_own := public.own_label_ids(v_wanted);
  if cardinality(v_own) <> cardinality(v_wanted) then
    raise exception 'Label not found' using errcode = 'no_data_found';
  end if;

  delete from public.task_labels tl where tl.task_id = p_task and not (tl.label_id = any (v_own));
  insert into public.task_labels (task_id, label_id, user_id)
  select p_task, x, v_user from unnest(v_own) as x
  on conflict do nothing;

  return public.task_label_ids(p_task);
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: set_future_instance_labels
-- ---------------------------------------------------------------------------
-- "This and future": gives the open instances of a series scheduled after
-- p_after exactly p_label_ids (the template itself is updated through
-- recurrences.label_ids). Returns the number of instances.
create or replace function public.set_future_instance_labels(p_recurrence uuid, p_after date, p_label_ids uuid[])
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_own uuid[];
  v_tasks uuid[];
begin
  if v_user is null then
    raise exception 'Not authenticated' using errcode = 'insufficient_privilege';
  end if;
  if cardinality(coalesce(p_label_ids, '{}'::uuid[])) > 12 then
    raise exception 'A task can have up to 12 labels' using errcode = 'LBLMX';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_user::text));

  v_own := public.own_label_ids(p_label_ids);
  select coalesce(array_agg(t.id), '{}'::uuid[]) into v_tasks
    from public.tasks t
   where t.user_id = v_user
     and t.recurrence_id = p_recurrence
     and t.scheduled_date > p_after
     and not t.done;

  delete from public.task_labels tl where tl.task_id = any (v_tasks) and not (tl.label_id = any (v_own));
  insert into public.task_labels (task_id, label_id, user_id)
  select t, x, v_user from unnest(v_tasks) as t cross join unnest(v_own) as x
  on conflict do nothing;

  return cardinality(v_tasks);
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: delete_label, merge_labels, restore_label
-- ---------------------------------------------------------------------------
-- Label snapshots (what restore_label puts back):
--   { "label": { id, name, color, position },
--     "task_ids": [...],          tasks that carried it
--     "recurrence_ids": [...],    series templates that carried it
--     "merged_into"?: { "id", "task_ids": [...], "recurrence_ids": [...] } }
-- merged_into lists the links a merge added to the target label (the tasks
-- and templates that didn't have it yet); restore_label removes them again.

create or replace function public.label_snapshot(p_label uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
           'label', jsonb_build_object('id', l.id, 'name', l.name, 'color', l.color, 'position', l.position),
           'task_ids', (select coalesce(jsonb_agg(tl.task_id order by tl.task_id), '[]'::jsonb)
                          from public.task_labels tl where tl.label_id = l.id),
           'recurrence_ids', (select coalesce(jsonb_agg(r.id order by r.id), '[]'::jsonb)
                                from public.recurrences r where r.user_id = l.user_id and l.id = any (r.label_ids)))
    from public.labels l
   where l.id = p_label;
$$;

-- Deletes one of the caller's labels (its links go with it, the templates drop
-- it) and returns its snapshot.
create or replace function public.delete_label(p_label uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_snapshot jsonb;
begin
  if v_user is null then
    raise exception 'Not authenticated' using errcode = 'insufficient_privilege';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_user::text));

  perform 1 from public.labels l where l.id = p_label and l.user_id = v_user for update;
  if not found then
    raise exception 'Label not found' using errcode = 'no_data_found';
  end if;
  v_snapshot := public.label_snapshot(p_label);
  delete from public.labels l where l.id = p_label;
  return v_snapshot;
end;
$$;

-- Moves every link of p_from to p_into (tasks and templates that already have
-- p_into keep one), then deletes p_from. Returns p_from's snapshot with
-- merged_into, which restore_label uses to undo the merge.
create or replace function public.merge_labels(p_from uuid, p_into uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_snapshot jsonb;
  v_tasks uuid[];
  v_added_tasks uuid[];
  v_added_recurrences uuid[];
begin
  if v_user is null then
    raise exception 'Not authenticated' using errcode = 'insufficient_privilege';
  end if;
  if p_from is null or p_into is null or p_from = p_into then
    raise exception 'Pick two different labels' using errcode = 'invalid_parameter_value';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_user::text));

  perform 1 from public.labels l where l.id in (p_from, p_into) and l.user_id = v_user for update;
  if (select count(*) from public.labels l where l.id in (p_from, p_into) and l.user_id = v_user) <> 2 then
    raise exception 'Label not found' using errcode = 'no_data_found';
  end if;

  v_snapshot := public.label_snapshot(p_from);

  select coalesce(array_agg(tl.task_id), '{}'::uuid[]) into v_tasks
    from public.task_labels tl where tl.label_id = p_from;
  select coalesce(array_agg(t), '{}'::uuid[]) into v_added_tasks
    from unnest(v_tasks) as t
   where not exists (select 1 from public.task_labels tl where tl.task_id = t and tl.label_id = p_into);
  select coalesce(array_agg(r.id), '{}'::uuid[]) into v_added_recurrences
    from public.recurrences r
   where r.user_id = v_user and p_from = any (r.label_ids) and not (p_into = any (r.label_ids));

  -- Remove first: a task at the limit swaps one label for the other.
  delete from public.task_labels tl where tl.label_id = p_from;
  insert into public.task_labels (task_id, label_id, user_id)
  select t, p_into, v_user from unnest(v_added_tasks) as t
  on conflict do nothing;

  update public.recurrences r
     set label_ids = case when r.id = any (v_added_recurrences)
                          then array_replace(r.label_ids, p_from, p_into)
                          else array_remove(r.label_ids, p_from) end
   where r.user_id = v_user and p_from = any (r.label_ids);

  delete from public.labels l where l.id = p_from;

  return v_snapshot || jsonb_build_object('merged_into', jsonb_build_object(
    'id', p_into,
    'task_ids', to_jsonb(v_added_tasks),
    'recurrence_ids', to_jsonb(v_added_recurrences)
  ));
end;
$$;

-- Undo of delete_label / merge_labels (and of the app's "create label"): puts
-- the label back under its original id with its links to the tasks and
-- templates that still exist (a task already at 12 labels is skipped), after
-- removing the links a merge added (merged_into). A label with the same name
-- created since makes it fail (unique name). Returns the label id.
create or replace function public.restore_label(p_snapshot jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_label jsonb := p_snapshot -> 'label';
  v_merged jsonb := p_snapshot -> 'merged_into';
  v_id uuid;
  v_into uuid;
begin
  if v_user is null then
    raise exception 'Not authenticated' using errcode = 'insufficient_privilege';
  end if;
  if v_label is null or jsonb_typeof(v_label) <> 'object' then
    raise exception 'Invalid snapshot' using errcode = 'invalid_parameter_value';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_user::text));

  v_id := (v_label ->> 'id')::uuid;

  if jsonb_typeof(v_merged) = 'object' then
    v_into := (v_merged ->> 'id')::uuid;
    delete from public.task_labels tl
     where tl.label_id = v_into
       and tl.user_id = v_user
       and tl.task_id in (select x.value::uuid from jsonb_array_elements_text(coalesce(v_merged -> 'task_ids', '[]'::jsonb)) as x(value));
    update public.recurrences r
       set label_ids = array_remove(r.label_ids, v_into)
     where r.user_id = v_user
       and r.id in (select x.value::uuid from jsonb_array_elements_text(coalesce(v_merged -> 'recurrence_ids', '[]'::jsonb)) as x(value));
  end if;

  insert into public.labels (id, user_id, name, color, position)
  values (v_id, v_user, btrim(v_label ->> 'name'), v_label ->> 'color', coalesce((v_label ->> 'position')::double precision, 0));

  insert into public.task_labels (task_id, label_id, user_id)
  select t.id, v_id, v_user
    from public.tasks t
   where t.user_id = v_user
     and t.id in (select x.value::uuid from jsonb_array_elements_text(coalesce(p_snapshot -> 'task_ids', '[]'::jsonb)) as x(value))
     and (select count(*) from public.task_labels tl where tl.task_id = t.id) < 12
  on conflict do nothing;

  update public.recurrences r
     set label_ids = array_append(r.label_ids, v_id)
   where r.user_id = v_user
     and r.id in (select x.value::uuid from jsonb_array_elements_text(coalesce(p_snapshot -> 'recurrence_ids', '[]'::jsonb)) as x(value))
     and not (v_id = any (r.label_ids))
     and cardinality(r.label_ids) < 12;

  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: materialize_recurrences
-- ---------------------------------------------------------------------------
-- Same as 0002 (same signature), plus: every instance it creates gets its
-- series template's labels (recurrences.label_ids, those that still exist).
-- Instances created earlier are left alone ("This and future" in the app
-- rewrites the open ones, set_future_instance_labels).
create or replace function public.materialize_recurrences(p_from date, p_to date)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_ids uuid[];
  v_series uuid[];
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
  ), created as (
    insert into public.tasks (user_id, list_id, title, notes, notes_text, scheduled_date, position, recurrence_id)
    select v_user, null::uuid, o.title, o.notes, o.notes_text, o.day,
           coalesce((select min(t.position) from public.tasks t
                      where t.user_id = v_user and t.scheduled_date = o.day), 1024) - 1,
           o.id
      from occurrences o
    on conflict (recurrence_id, scheduled_date) do nothing
    returning id, recurrence_id
  )
  select coalesce(array_agg(c.id), '{}'::uuid[]), coalesce(array_agg(c.recurrence_id), '{}'::uuid[])
    into v_ids, v_series
    from created c;

  -- A separate statement: the new task rows must be visible to the link guard.
  insert into public.task_labels (task_id, label_id, user_id)
  select n.task_id, l.id, v_user
    from unnest(v_ids, v_series) as n(task_id, recurrence_id)
    join public.recurrences r on r.id = n.recurrence_id
   cross join lateral unnest(r.label_ids) as x(label_id)
    join public.labels l on l.id = x.label_id and l.user_id = v_user
  on conflict do nothing;

  return cardinality(v_ids);
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: nest_task
-- ---------------------------------------------------------------------------
-- Same as 0007 (same signature and behaviour). Subtasks carry no labels, so
-- the nested task's labels go with its row; the result additionally has
-- "label_ids", the labels it had, for the undo snapshot (restore_task puts
-- them back with the task).
create or replace function public.nest_task(p_task uuid, p_parent uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_child public.tasks;
  v_parent public.tasks;
  v_position double precision;
  v_sub public.subtasks;
  v_item record;
  v_opened boolean := false;
  v_created jsonb := '[]'::jsonb;
  v_labels uuid[];
begin
  if v_user is null then
    raise exception 'Not authenticated' using errcode = 'insufficient_privilege';
  end if;
  if p_task is null or p_parent is null then
    raise exception 'Missing task' using errcode = 'invalid_parameter_value';
  end if;
  if p_task = p_parent then
    raise exception 'A task can''t become its own subtask' using errcode = 'invalid_parameter_value';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_user::text));

  select * into v_child from public.tasks t where t.id = p_task and t.user_id = v_user for update;
  if not found then
    raise exception 'Task not found' using errcode = 'no_data_found';
  end if;
  if v_child.recurrence_id is not null then
    raise exception 'Repeating tasks can''t become subtasks' using errcode = 'check_violation';
  end if;

  select * into v_parent from public.tasks t where t.id = p_parent and t.user_id = v_user for update;
  if not found then
    raise exception 'Parent task not found' using errcode = 'no_data_found';
  end if;

  perform set_config('app.skip_subtask_guard', 'on', true);

  v_labels := public.task_label_ids(p_task);

  select coalesce(max(s.position), 0) into v_position from public.subtasks s where s.task_id = p_parent;

  for v_item in
    select 0 as grp, 0::double precision as pos, null::timestamptz as created, null::uuid as sid,
           v_child.title as title, v_child.done as done, v_child.notes as notes, v_child.notes_text as notes_text,
           v_child.scheduled_date as scheduled_date, v_child.position as day_position,
           v_child.rolled_over_count as rolled_over_count
    union all
    select 1, s.position, s.created_at, s.id, s.title, s.done, s.notes, s.notes_text,
           s.scheduled_date, s.day_position, s.rolled_over_count
      from public.subtasks s
     where s.task_id = p_task
    order by grp, pos, created, sid
  loop
    v_position := v_position + 1024;
    insert into public.subtasks (
      user_id, task_id, title, done, position, notes, notes_text, scheduled_date, day_position, rolled_over_count
    )
    values (
      v_user, p_parent, v_item.title, v_item.done, v_position, v_item.notes, coalesce(v_item.notes_text, ''),
      case when v_parent.recurrence_id is null then v_item.scheduled_date end,
      coalesce(v_item.day_position, 0), coalesce(v_item.rolled_over_count, 0)
    )
    returning * into v_sub;
    v_opened := v_opened or not v_sub.done;
    v_created := v_created || jsonb_build_array(to_jsonb(v_sub) - 'user_id' - 'created_at' - 'updated_at');
  end loop;

  delete from public.tasks t where t.id = p_task;

  perform public.apply_subtask_rule(p_parent, v_opened);

  return jsonb_build_object('subtasks', v_created, 'label_ids', to_jsonb(v_labels));
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: restore_task
-- ---------------------------------------------------------------------------
-- Same as 0007 (same signature and snapshot), plus task.label_ids: the
-- task's labels, re-linked when they still exist (at most 12). Undo of a
-- delete or a nest therefore brings the labels back too.
create or replace function public.restore_task(p_snapshot jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_task jsonb := p_snapshot -> 'task';
  v_parent jsonb := p_snapshot -> 'parent';
  v_state jsonb;
  v_id uuid;
  v_date date;
  v_list uuid;
  v_recurrence uuid;
  v_sub jsonb;
  v_parent_id uuid;
  v_parent_date date;
begin
  if v_user is null then
    raise exception 'Not authenticated' using errcode = 'insufficient_privilege';
  end if;
  if v_task is null or jsonb_typeof(v_task) <> 'object' then
    raise exception 'Invalid snapshot' using errcode = 'invalid_parameter_value';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_user::text));
  perform set_config('app.skip_subtask_guard', 'on', true);

  v_id := (v_task ->> 'id')::uuid;
  v_date := nullif(v_task ->> 'scheduled_date', '')::date;

  if v_date is null then
    select l.id into v_list from public.lists l
     where l.id = nullif(v_task ->> 'list_id', '')::uuid and l.user_id = v_user;
    if v_list is null then
      select l.id into v_list from public.lists l where l.user_id = v_user and l.is_default;
    end if;
  end if;

  select r.id into v_recurrence from public.recurrences r
   where r.id = nullif(v_task ->> 'recurrence_id', '')::uuid and r.user_id = v_user;

  insert into public.tasks (
    id, user_id, list_id, title, notes, notes_text, scheduled_date, position,
    done, done_at, rolled_over_count, recurrence_id, created_at
  )
  values (
    v_id,
    v_user,
    v_list,
    v_task ->> 'title',
    case when jsonb_typeof(v_task -> 'notes') = 'object' then v_task -> 'notes' end,
    coalesce(v_task ->> 'notes_text', ''),
    v_date,
    coalesce((v_task ->> 'position')::double precision, 0),
    coalesce((v_task ->> 'done')::boolean, false),
    nullif(v_task ->> 'done_at', '')::timestamptz,
    coalesce((v_task ->> 'rolled_over_count')::integer, 0),
    v_recurrence,
    coalesce(nullif(v_task ->> 'created_at', '')::timestamptz, now())
  );

  insert into public.task_labels (task_id, label_id, user_id)
  select v_id, l.id, v_user
    from public.labels l
   where l.user_id = v_user
     and l.id in (
       select x.value::uuid
         from jsonb_array_elements_text(
                case when jsonb_typeof(v_task -> 'label_ids') = 'array' then v_task -> 'label_ids' else '[]'::jsonb end
              ) as x(value)
     )
   order by l.position
   limit 12
  on conflict do nothing;

  for v_sub in select e from jsonb_array_elements(coalesce(v_task -> 'subtasks', '[]'::jsonb)) as e loop
    insert into public.subtasks (
      id, user_id, task_id, title, done, position, notes, notes_text, scheduled_date, day_position, rolled_over_count
    )
    values (
      coalesce((v_sub ->> 'id')::uuid, gen_random_uuid()),
      v_user,
      v_id,
      v_sub ->> 'title',
      coalesce((v_sub ->> 'done')::boolean, false),
      coalesce((v_sub ->> 'position')::double precision, 0),
      case when jsonb_typeof(v_sub -> 'notes') = 'object' then v_sub -> 'notes' end,
      coalesce(v_sub ->> 'notes_text', ''),
      case when v_recurrence is null then nullif(v_sub ->> 'scheduled_date', '')::date end,
      coalesce((v_sub ->> 'day_position')::double precision, 0),
      coalesce((v_sub ->> 'rolled_over_count')::integer, 0)
    );
  end loop;

  if v_parent is not null and jsonb_typeof(v_parent) = 'object' then
    v_parent_id := (v_parent ->> 'id')::uuid;
    perform 1 from public.tasks t where t.id = v_parent_id and t.user_id = v_user for update;
    if found then
      delete from public.subtasks s
       where s.task_id = v_parent_id
         and s.user_id = v_user
         and s.id in (
           select r.value::uuid
             from jsonb_array_elements_text(coalesce(v_parent -> 'remove_subtask_ids', '[]'::jsonb)) as r(value)
         );
      v_state := v_parent -> 'state';
      if jsonb_typeof(v_state) = 'object' then
        v_parent_date := nullif(v_state ->> 'scheduled_date', '')::date;
        -- A missing or deleted list leaves list_id null: tasks_normalize_placement files it in Brain Dump.
        update public.tasks t
           set done = coalesce((v_state ->> 'done')::boolean, t.done),
               done_at = nullif(v_state ->> 'done_at', '')::timestamptz,
               scheduled_date = v_parent_date,
               list_id = case when v_parent_date is null then (
                 select l.id from public.lists l
                  where l.id = nullif(v_state ->> 'list_id', '')::uuid and l.user_id = v_user
               ) end,
               position = coalesce((v_state ->> 'position')::double precision, t.position)
         where t.id = v_parent_id and t.user_id = v_user;
      end if;
    end if;
  end if;

  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: search_tasks
-- ---------------------------------------------------------------------------
-- Same as 0007, plus labels:
--   * p_label_ids / p_label_mode ('any' | 'all') / p_no_label (all defaulted,
--     so callers without them keep working): a task passes when it has no
--     label and p_no_label is on, or when it has any / all of p_label_ids.
--     Neither given: no label filter.
--   * The query also matches label names (a leading # is ignored for them).
--   * The result gains label_ids (display order), so the return type changes:
--     the 9-argument version is dropped and the grants re-applied below.
-- Mirrors searchHit() in src/lib/search.ts.
drop function if exists public.search_tasks(text, text, uuid[], boolean, boolean, date, date, boolean, integer);

create or replace function public.search_tasks(
  q text default '',
  p_status text default 'all',
  p_list_ids uuid[] default null,
  p_has_subtasks boolean default false,
  p_recurring_only boolean default false,
  p_from date default null,
  p_to date default null,
  p_unscheduled boolean default false,
  p_limit integer default 50,
  p_label_ids uuid[] default null,
  p_label_mode text default 'any',
  p_no_label boolean default false
)
returns table (
  id uuid,
  title text,
  notes_text text,
  list_id uuid,
  scheduled_date date,
  done boolean,
  recurrence_id uuid,
  match_subtask_id uuid,
  match_subtask_title text,
  match_subtask_notes_text text,
  match_subtask_date date,
  label_ids uuid[]
)
language sql
stable
security invoker
set search_path = ''
as $$
  with term as (
    select btrim(coalesce(q, '')) as raw,
           '%' || replace(replace(replace(btrim(coalesce(q, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%' as pattern,
           '%' || replace(replace(replace(regexp_replace(btrim(coalesce(q, '')), '^#', ''), '\', '\\'), '%', '\%'), '_', '\_') || '%'
             as label_pattern
  ), wanted as (
    select coalesce(p_label_ids, '{}'::uuid[]) as ids
  )
  select t.id, t.title, t.notes_text, t.list_id, t.scheduled_date, t.done, t.recurrence_id,
         ms.id, ms.title, ms.notes_text, ms.scheduled_date,
         coalesce(lb.ids, '{}'::uuid[])
    from public.tasks t
   cross join term
   cross join wanted
    left join lateral (
      select array_agg(l.id order by l.position, lower(l.name), l.id) as ids,
             bool_or(term.raw <> '' and l.name ilike term.label_pattern) as name_match
        from public.task_labels tl
        join public.labels l on l.id = tl.label_id
       where tl.task_id = t.id
    ) lb on true
    left join lateral (
      select s.id, s.title, s.notes_text, s.scheduled_date
        from public.subtasks s
       where s.task_id = t.id
         and case
               when term.raw <> '' then s.title ilike term.pattern or s.notes_text ilike term.pattern
               else s.scheduled_date is not null
                    and (p_from is not null or p_to is not null)
                    and (p_from is null or s.scheduled_date >= p_from)
                    and (p_to is null or s.scheduled_date <= p_to)
             end
       order by (s.scheduled_date is not null
                 and (p_from is null or s.scheduled_date >= p_from)
                 and (p_to is null or s.scheduled_date <= p_to)) desc,
                s.position,
                s.id
       limit 1
    ) ms on true
   where t.user_id = auth.uid()
     and (
       term.raw = ''
       or t.title ilike term.pattern
       or t.notes_text ilike term.pattern
       or ms.id is not null
       or coalesce(lb.name_match, false)
     )
     and (coalesce(p_status, 'all') = 'all'
          or (p_status = 'done' and t.done)
          or (p_status = 'open' and not t.done))
     and (p_list_ids is null or cardinality(p_list_ids) = 0
          or (t.list_id is not null and t.list_id = any (p_list_ids)))
     and (not coalesce(p_has_subtasks, false) or exists (select 1 from public.subtasks s where s.task_id = t.id))
     and (not coalesce(p_recurring_only, false) or t.recurrence_id is not null)
     and (
       case when coalesce(p_unscheduled, false) then t.scheduled_date is null
       else (p_from is null and p_to is null)
            or ((p_from is null or t.scheduled_date >= p_from) and (p_to is null or t.scheduled_date <= p_to))
            or ((p_from is null or ms.scheduled_date >= p_from) and (p_to is null or ms.scheduled_date <= p_to))
       end
     )
     and (
       (cardinality(wanted.ids) = 0 and not coalesce(p_no_label, false))
       or (coalesce(p_no_label, false) and lb.ids is null)
       or (cardinality(wanted.ids) > 0 and lb.ids is not null
           and case when p_label_mode = 'all' then lb.ids @> wanted.ids else lb.ids && wanted.ids end)
     )
   order by (term.raw <> '' and t.title ilike term.pattern) desc,
            t.scheduled_date desc nulls first,
            t.updated_at desc
   limit least(greatest(coalesce(p_limit, 50), 1), 200);
$$;

-- ---------------------------------------------------------------------------
-- MCP: snapshots and restore (see 0008_mcp.sql and the header)
-- ---------------------------------------------------------------------------

-- Same as 0008 for the existing kinds (task_created gains "labels" only when
-- the task has some), plus task_labels, label and label_created.
create or replace function public.mcp_snapshot(p_kind text, p_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select case p_kind
    when 'task_placement' then (
      select jsonb_build_object('scheduled_date', t.scheduled_date, 'list_id', t.list_id,
                                'position', t.position, 'recurrence_id', t.recurrence_id)
        from public.tasks t where t.id = p_id)
    when 'task_completion' then (
      select jsonb_build_object('done', t.done, 'done_at', public.mcp_ts(t.done_at),
                                'scheduled_date', t.scheduled_date, 'list_id', t.list_id, 'position', t.position)
        from public.tasks t where t.id = p_id)
    when 'task_content' then (
      select jsonb_build_object('title', t.title, 'notes', t.notes, 'notes_text', t.notes_text)
        from public.tasks t where t.id = p_id)
    when 'task_created' then (
      select jsonb_build_object(
               'updated_at', public.mcp_ts(t.updated_at),
               'subtasks', (select coalesce(jsonb_agg(jsonb_build_array(s.id, public.mcp_ts(s.updated_at)) order by s.id), '[]'::jsonb)
                              from public.subtasks s where s.task_id = t.id))
             || coalesce((select jsonb_build_object('labels', jsonb_agg(tl.label_id order by tl.label_id))
                            from public.task_labels tl where tl.task_id = t.id
                          having count(*) > 0), '{}'::jsonb)
        from public.tasks t where t.id = p_id)
    when 'task_labels' then (
      select jsonb_build_object(
               'label_ids', (select coalesce(jsonb_agg(tl.label_id order by tl.label_id), '[]'::jsonb)
                               from public.task_labels tl where tl.task_id = t.id))
        from public.tasks t where t.id = p_id)
    when 'subtask_schedule' then (
      select jsonb_build_object('scheduled_date', s.scheduled_date, 'day_position', s.day_position)
        from public.subtasks s where s.id = p_id)
    when 'subtask_completion' then (
      select jsonb_build_object('done', s.done, 'done_at', public.mcp_ts(s.done_at))
        from public.subtasks s where s.id = p_id)
    when 'subtask_created' then (
      select jsonb_build_object('updated_at', public.mcp_ts(s.updated_at))
        from public.subtasks s where s.id = p_id)
    when 'template' then (
      select jsonb_build_object('name', m.name, 'instructions', m.instructions)
        from public.summary_templates m where m.id = p_id)
    when 'label' then (
      select jsonb_build_object('name', l.name, 'color', l.color)
        from public.labels l where l.id = p_id)
    when 'label_created' then (
      select jsonb_build_object('updated_at', public.mcp_ts(l.updated_at),
                                'tasks', (select count(*) from public.task_labels tl where tl.label_id = l.id))
        from public.labels l where l.id = p_id)
  end;
$$;

-- Same as 0008, plus the label kinds: task_labels puts the task's earlier
-- labels back (those that still exist), label its name and colour, and a
-- null "before" of label_created deletes the label.
create or replace function public.mcp_restore(p_kind text, p_id uuid, p_before jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_task public.tasks;
  v_date date;
  v_list uuid;
  v_recurrence uuid;
begin
  if p_before is null or jsonb_typeof(p_before) = 'null' then
    if p_kind like 'label%' then
      delete from public.labels l where l.id = p_id and l.user_id = v_user;
    elsif p_kind like 'task\_%' then
      delete from public.tasks t where t.id = p_id and t.user_id = v_user;
    elsif p_kind like 'subtask\_%' then
      delete from public.subtasks s where s.id = p_id and s.user_id = v_user;
    elsif p_kind = 'template' then
      delete from public.summary_templates m where m.id = p_id and m.user_id = v_user;
    end if;
    return;
  end if;

  if p_kind in ('task_placement', 'task_completion') then
    select * into v_task from public.tasks t where t.id = p_id and t.user_id = v_user for update;
    v_date := nullif(p_before ->> 'scheduled_date', '')::date;
    if v_date is null then
      -- A list that no longer exists leaves list_id null: tasks_normalize_placement files it in Brain Dump.
      select l.id into v_list from public.lists l
       where l.id = nullif(p_before ->> 'list_id', '')::uuid and l.user_id = v_user;
    end if;

    if p_kind = 'task_placement' then
      -- The move detached a repeating instance: re-attach it and drop the exception date it recorded.
      if p_before ->> 'recurrence_id' is not null and v_task.recurrence_id is null then
        select r.id into v_recurrence from public.recurrences r
         where r.id = (p_before ->> 'recurrence_id')::uuid and r.user_id = v_user;
        if v_recurrence is not null and v_date is not null then
          update public.recurrences r set exdates = array_remove(r.exdates, v_date) where r.id = v_recurrence;
        end if;
      end if;
      update public.tasks t
         set scheduled_date = v_date,
             list_id = v_list,
             position = (p_before ->> 'position')::double precision,
             recurrence_id = coalesce(v_recurrence, t.recurrence_id)
       where t.id = p_id;
    else
      update public.tasks t
         set done = (p_before ->> 'done')::boolean,
             done_at = nullif(p_before ->> 'done_at', '')::timestamptz,
             scheduled_date = v_date,
             list_id = v_list,
             position = (p_before ->> 'position')::double precision
       where t.id = p_id;
    end if;

  elsif p_kind = 'task_content' then
    update public.tasks t
       set title = p_before ->> 'title',
           notes = case when jsonb_typeof(p_before -> 'notes') = 'object' then p_before -> 'notes' end,
           notes_text = coalesce(p_before ->> 'notes_text', '')
     where t.id = p_id and t.user_id = v_user;

  elsif p_kind = 'task_labels' then
    perform 1 from public.tasks t where t.id = p_id and t.user_id = v_user for update;
    if found then
      delete from public.task_labels tl where tl.task_id = p_id;
      insert into public.task_labels (task_id, label_id, user_id)
      select p_id, l.id, v_user
        from public.labels l
       where l.user_id = v_user
         and l.id in (select x.value::uuid from jsonb_array_elements_text(coalesce(p_before -> 'label_ids', '[]'::jsonb)) as x(value))
      on conflict do nothing;
    end if;

  elsif p_kind = 'subtask_schedule' then
    -- A date is dropped if the parent has become a repeating instance since.
    update public.subtasks s
       set scheduled_date = case
             when exists (select 1 from public.tasks t where t.id = s.task_id and t.recurrence_id is not null) then null
             else nullif(p_before ->> 'scheduled_date', '')::date
           end,
           day_position = (p_before ->> 'day_position')::double precision
     where s.id = p_id and s.user_id = v_user;

  elsif p_kind = 'subtask_completion' then
    update public.subtasks s
       set done = (p_before ->> 'done')::boolean,
           done_at = nullif(p_before ->> 'done_at', '')::timestamptz
     where s.id = p_id and s.user_id = v_user;

  elsif p_kind = 'template' then
    update public.summary_templates m
       set name = p_before ->> 'name', instructions = p_before ->> 'instructions'
     where m.id = p_id and m.user_id = v_user;

  elsif p_kind = 'label' then
    update public.labels l
       set name = p_before ->> 'name', color = p_before ->> 'color'
     where l.id = p_id and l.user_id = v_user;

  else
    raise exception 'Unknown snapshot kind %', p_kind using errcode = 'invalid_parameter_value';
  end if;
end;
$$;

-- Label names for result sentences: “A”, “B” (empty for none).
create or replace function public.mcp_label_names(p_ids uuid[])
returns text
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(string_agg(public.mcp_quote(l.name), ', ' order by l.position, lower(l.name)), '')
    from public.labels l
   where l.id = any (coalesce(p_ids, '{}'::uuid[]));
$$;

-- ---------------------------------------------------------------------------
-- RPC: mcp_create_task (create_task)
-- ---------------------------------------------------------------------------
-- Same as 0008, plus p_labels: label ids (the caller's, at most 12; the MCP
-- server resolves names). A new parameter changes the signature, so the
-- 7-argument version is dropped.
drop function if exists public.mcp_create_task(text, text, date, uuid, jsonb, text, text[]);

create or replace function public.mcp_create_task(
  p_client text,
  p_title text,
  p_date date default null,
  p_list uuid default null,
  p_notes jsonb default null,
  p_notes_text text default '',
  p_subtasks text[] default '{}',
  p_labels uuid[] default '{}'
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_title text := btrim(coalesce(p_title, ''));
  v_wanted uuid[] := array(select distinct x from unnest(coalesce(p_labels, '{}'::uuid[])) as x where x is not null);
  v_labels uuid[];
  v_list uuid;
  v_list_name text;
  v_id uuid;
  v_sub text;
  v_position double precision := 0;
  v_count integer := 0;
  v_summary text;
  v_activity uuid;
begin
  if v_user is null then
    raise exception 'Not authenticated' using errcode = 'insufficient_privilege';
  end if;
  if v_title = '' then
    raise exception 'Give the task a title' using errcode = 'invalid_parameter_value';
  end if;
  if p_date is not null and p_list is not null then
    raise exception 'Pass either a date or a list, not both' using errcode = 'invalid_parameter_value';
  end if;
  if cardinality(v_wanted) > 12 then
    raise exception 'A task can have up to 12 labels' using errcode = 'LBLMX';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_user::text));
  -- A new open task with open subtasks: the auto-complete rule has nothing to do.
  perform set_config('app.skip_subtask_guard', 'on', true);

  v_labels := public.own_label_ids(v_wanted);
  if cardinality(v_labels) <> cardinality(v_wanted) then
    raise exception 'Label not found; call list_labels' using errcode = 'no_data_found';
  end if;

  if p_date is null then
    v_list := public.mcp_list_or_default(p_list);
    select l.name into v_list_name from public.lists l where l.id = v_list;
  end if;

  insert into public.tasks (user_id, list_id, title, notes, notes_text, scheduled_date, position)
  values (
    v_user, v_list, v_title,
    case when jsonb_typeof(p_notes) = 'object' then p_notes end,
    coalesce(p_notes_text, ''),
    p_date,
    case when p_date is null then public.mcp_list_end(v_list) else public.mcp_day_end(p_date) end
  )
  returning id into v_id;

  foreach v_sub in array coalesce(p_subtasks, '{}'::text[]) loop
    if btrim(v_sub) <> '' then
      v_position := v_position + 1024;
      v_count := v_count + 1;
      insert into public.subtasks (user_id, task_id, title, position) values (v_user, v_id, btrim(v_sub), v_position);
    end if;
  end loop;

  insert into public.task_labels (task_id, label_id, user_id)
  select v_id, x, v_user from unnest(v_labels) as x;

  v_summary := 'Created ' || public.mcp_quote(v_title)
    || case when p_date is null then ' in ' || coalesce(v_list_name, 'Brain Dump') else ' on ' || public.mcp_day_label(p_date) end
    || case when v_count = 0 then '' when v_count = 1 then ' with 1 subtask' else ' with ' || v_count || ' subtasks' end
    || case when cardinality(v_labels) = 0 then '' else ', labelled ' || public.mcp_label_names(v_labels) end;

  v_activity := public.mcp_log(
    p_client, 'create_task', v_summary,
    jsonb_build_object('task_id', v_id, 'title', v_title, 'scheduled_date', p_date, 'list_id', v_list,
                       'label_ids', to_jsonb(v_labels)),
    jsonb_build_object('changes', jsonb_build_array(jsonb_build_object(
      'kind', 'task_created', 'id', v_id, 'before', null, 'after', public.mcp_snapshot('task_created', v_id)
    )))
  );

  return jsonb_build_object(
    'activity_id', v_activity, 'summary', v_summary, 'changed', true,
    'task_id', v_id, 'title', v_title, 'scheduled_date', p_date, 'list_id', v_list, 'list_name', v_list_name,
    'subtasks', v_count, 'label_ids', to_jsonb(public.task_label_ids(v_id))
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: mcp_set_task_labels (set_task_labels)
-- ---------------------------------------------------------------------------
-- p_replace (not null): the task gets exactly these labels; otherwise p_add
-- are added and p_remove removed. Ids only (the MCP server resolves names);
-- every id must be one of the caller's labels. At most 12 per task.
create or replace function public.mcp_set_task_labels(
  p_client text,
  p_task uuid,
  p_task_title text,
  p_add uuid[] default '{}',
  p_remove uuid[] default '{}',
  p_replace uuid[] default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_task public.tasks;
  v_mentioned uuid[] := array(
    select distinct x
      from unnest(coalesce(p_add, '{}'::uuid[]) || coalesce(p_remove, '{}'::uuid[]) || coalesce(p_replace, '{}'::uuid[])) as x
     where x is not null
  );
  v_current uuid[];
  v_next uuid[];
  v_added uuid[];
  v_removed uuid[];
  v_before jsonb;
  v_parts text[] := '{}';
  v_summary text;
  v_activity uuid;
begin
  if v_user is null then
    raise exception 'Not authenticated' using errcode = 'insufficient_privilege';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_user::text));

  select * into v_task from public.tasks t where t.id = p_task and t.user_id = v_user for update;
  if not found then
    raise exception 'Task not found' using errcode = 'no_data_found';
  end if;
  perform public.mcp_check_title(v_task.title, p_task_title);
  if cardinality(public.own_label_ids(v_mentioned)) <> cardinality(v_mentioned) then
    raise exception 'Label not found; call list_labels' using errcode = 'no_data_found';
  end if;

  v_current := public.task_label_ids(p_task);
  if p_replace is not null then
    v_next := public.own_label_ids(p_replace);
  else
    v_next := public.own_label_ids(
      array(select x from unnest(v_current || coalesce(p_add, '{}'::uuid[])) as x
             where not (x = any (coalesce(p_remove, '{}'::uuid[]))))
    );
  end if;
  if cardinality(v_next) > 12 then
    raise exception 'A task can have up to 12 labels' using errcode = 'LBLMX';
  end if;

  v_added := array(select x from unnest(v_next) as x where not (x = any (v_current)));
  v_removed := array(select x from unnest(v_current) as x where not (x = any (v_next)));
  if cardinality(v_added) = 0 and cardinality(v_removed) = 0 then
    return jsonb_build_object(
      'changed', false, 'task_id', p_task, 'label_ids', to_jsonb(v_current),
      'summary', 'Nothing to change on ' || public.mcp_quote(v_task.title)
    );
  end if;

  v_before := public.mcp_snapshot('task_labels', p_task);
  delete from public.task_labels tl where tl.task_id = p_task and tl.label_id = any (v_removed);
  insert into public.task_labels (task_id, label_id, user_id)
  select p_task, x, v_user from unnest(v_added) as x;

  if cardinality(v_added) > 0 then
    v_parts := v_parts || ('added ' || public.mcp_label_names(v_added));
  end if;
  if cardinality(v_removed) > 0 then
    v_parts := v_parts || ('removed ' || public.mcp_label_names(v_removed));
  end if;
  v_summary := 'Labels of ' || public.mcp_quote(v_task.title) || ': ' || array_to_string(v_parts, ', ');

  v_activity := public.mcp_log(
    p_client, 'set_task_labels', v_summary,
    jsonb_build_object('task_id', p_task, 'title', v_task.title,
                       'added', to_jsonb(v_added), 'removed', to_jsonb(v_removed)),
    jsonb_build_object('changes', jsonb_build_array(jsonb_build_object(
      'kind', 'task_labels', 'id', p_task, 'before', v_before, 'after', public.mcp_snapshot('task_labels', p_task)
    )))
  );

  return jsonb_build_object(
    'activity_id', v_activity, 'summary', v_summary, 'changed', true,
    'task_id', p_task, 'label_ids', to_jsonb(public.task_label_ids(p_task)),
    'added', to_jsonb(v_added), 'removed', to_jsonb(v_removed)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: mcp_create_label (create_label)
-- ---------------------------------------------------------------------------
-- A new label at the end of the user's labels. A name already in use
-- (case-insensitive) is refused.
create or replace function public.mcp_create_label(p_client text, p_name text, p_color text)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_name text := btrim(coalesce(p_name, ''));
  v_id uuid;
  v_summary text;
  v_activity uuid;
begin
  if v_user is null then
    raise exception 'Not authenticated' using errcode = 'insufficient_privilege';
  end if;
  if char_length(v_name) not between 1 and 40 then
    raise exception 'Give the label a name of up to 40 characters' using errcode = 'invalid_parameter_value';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_user::text));

  if exists (select 1 from public.labels l where l.user_id = v_user and lower(l.name) = lower(v_name)) then
    raise exception 'A label named % already exists', public.mcp_quote(v_name) using errcode = 'unique_violation';
  end if;

  insert into public.labels (user_id, name, color, position)
  values (
    v_user, v_name, p_color,
    (select coalesce(max(l.position), 0) + 1024 from public.labels l where l.user_id = v_user)
  )
  returning id into v_id;

  v_summary := 'Created the label ' || public.mcp_quote(v_name) || ' (' || p_color || ')';
  v_activity := public.mcp_log(
    p_client, 'create_label', v_summary,
    jsonb_build_object('label_id', v_id, 'name', v_name, 'color', p_color),
    jsonb_build_object('changes', jsonb_build_array(jsonb_build_object(
      'kind', 'label_created', 'id', v_id, 'before', null, 'after', public.mcp_snapshot('label_created', v_id)
    )))
  );

  return jsonb_build_object(
    'activity_id', v_activity, 'summary', v_summary, 'changed', true,
    'label_id', v_id, 'name', v_name, 'color', p_color
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: mcp_update_label (update_label)
-- ---------------------------------------------------------------------------
-- Renames and/or recolours a label (null keeps that field). p_label_name is
-- the name the AI saw, checked like a task title.
create or replace function public.mcp_update_label(
  p_client text,
  p_label uuid,
  p_label_name text,
  p_name text default null,
  p_color text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_label public.labels;
  v_name text;
  v_color text;
  v_before jsonb;
  v_parts text[] := '{}';
  v_summary text;
  v_activity uuid;
begin
  if v_user is null then
    raise exception 'Not authenticated' using errcode = 'insufficient_privilege';
  end if;
  if p_name is not null and char_length(btrim(p_name)) not between 1 and 40 then
    raise exception 'Give the label a name of up to 40 characters' using errcode = 'invalid_parameter_value';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_user::text));

  select * into v_label from public.labels l where l.id = p_label and l.user_id = v_user for update;
  if not found then
    raise exception 'Label not found; call list_labels' using errcode = 'no_data_found';
  end if;
  if public.mcp_norm_title(v_label.name) <> public.mcp_norm_title(p_label_name) then
    raise exception 'Label name doesn''t match; call list_labels' using errcode = 'MCPTI';
  end if;

  v_name := coalesce(btrim(p_name), v_label.name);
  v_color := coalesce(p_color, v_label.color);
  if v_name = v_label.name and v_color = v_label.color then
    return jsonb_build_object('changed', false, 'label_id', p_label,
                              'summary', 'The label ' || public.mcp_quote(v_label.name) || ' already looks like that');
  end if;
  if lower(v_name) <> lower(v_label.name)
     and exists (select 1 from public.labels l where l.user_id = v_user and lower(l.name) = lower(v_name)) then
    raise exception 'A label named % already exists', public.mcp_quote(v_name) using errcode = 'unique_violation';
  end if;

  v_before := public.mcp_snapshot('label', p_label);
  update public.labels l set name = v_name, color = v_color where l.id = p_label;

  if v_name <> v_label.name then
    v_parts := v_parts || ('Renamed the label ' || public.mcp_quote(v_label.name) || ' to ' || public.mcp_quote(v_name));
  end if;
  if v_color <> v_label.color then
    v_parts := v_parts || ('Changed the colour of ' || public.mcp_quote(v_name) || ' to ' || v_color);
  end if;
  v_summary := array_to_string(v_parts, '; ');

  v_activity := public.mcp_log(
    p_client, 'update_label', v_summary,
    jsonb_build_object('label_id', p_label, 'name', v_name, 'previous_name', v_label.name,
                       'color', v_color, 'previous_color', v_label.color),
    jsonb_build_object('changes', jsonb_build_array(jsonb_build_object(
      'kind', 'label', 'id', p_label, 'before', v_before, 'after', public.mcp_snapshot('label', p_label)
    )))
  );

  return jsonb_build_object(
    'activity_id', v_activity, 'summary', v_summary, 'changed', true,
    'label_id', p_label, 'name', v_name, 'color', v_color
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke execute on function public.task_label_ids(uuid) from public, anon;
revoke execute on function public.own_label_ids(uuid[]) from public, anon;
revoke execute on function public.set_task_labels(uuid, uuid[]) from public, anon;
revoke execute on function public.set_future_instance_labels(uuid, date, uuid[]) from public, anon;
revoke execute on function public.label_snapshot(uuid) from public, anon;
revoke execute on function public.delete_label(uuid) from public, anon;
revoke execute on function public.merge_labels(uuid, uuid) from public, anon;
revoke execute on function public.restore_label(jsonb) from public, anon;
revoke execute on function public.materialize_recurrences(date, date) from public, anon;
revoke execute on function public.nest_task(uuid, uuid) from public, anon;
revoke execute on function public.restore_task(jsonb) from public, anon;
revoke execute on function public.search_tasks(text, text, uuid[], boolean, boolean, date, date, boolean, integer, uuid[], text, boolean) from public, anon;
revoke execute on function public.mcp_snapshot(text, uuid) from public, anon;
revoke execute on function public.mcp_restore(text, uuid, jsonb) from public, anon;
revoke execute on function public.mcp_label_names(uuid[]) from public, anon;
revoke execute on function public.mcp_create_task(text, text, date, uuid, jsonb, text, text[], uuid[]) from public, anon;
revoke execute on function public.mcp_set_task_labels(text, uuid, text, uuid[], uuid[], uuid[]) from public, anon;
revoke execute on function public.mcp_create_label(text, text, text) from public, anon;
revoke execute on function public.mcp_update_label(text, uuid, text, text, text) from public, anon;

grant execute on function public.task_label_ids(uuid) to authenticated;
grant execute on function public.own_label_ids(uuid[]) to authenticated;
grant execute on function public.set_task_labels(uuid, uuid[]) to authenticated;
grant execute on function public.set_future_instance_labels(uuid, date, uuid[]) to authenticated;
grant execute on function public.label_snapshot(uuid) to authenticated;
grant execute on function public.delete_label(uuid) to authenticated;
grant execute on function public.merge_labels(uuid, uuid) to authenticated;
grant execute on function public.restore_label(jsonb) to authenticated;
grant execute on function public.materialize_recurrences(date, date) to authenticated;
grant execute on function public.nest_task(uuid, uuid) to authenticated;
grant execute on function public.restore_task(jsonb) to authenticated;
grant execute on function public.search_tasks(text, text, uuid[], boolean, boolean, date, date, boolean, integer, uuid[], text, boolean) to authenticated;
grant execute on function public.mcp_snapshot(text, uuid) to authenticated;
grant execute on function public.mcp_restore(text, uuid, jsonb) to authenticated;
grant execute on function public.mcp_label_names(uuid[]) to authenticated;
grant execute on function public.mcp_create_task(text, text, date, uuid, jsonb, text, text[], uuid[]) to authenticated;
grant execute on function public.mcp_set_task_labels(text, uuid, text, uuid[], uuid[], uuid[]) to authenticated;
grant execute on function public.mcp_create_label(text, text, text) to authenticated;
grant execute on function public.mcp_update_label(text, uuid, text, text, text) to authenticated;
