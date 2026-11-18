-- Nest a task as a subtask, promote a subtask to a task, move a subtask to
-- another task, and the "restore" RPCs behind Undo.
--   nest_task, promote_subtask, move_subtask     the user-facing operations
--   restore_task, restore_subtask                re-insert deleted rows under their original ids
--   restore_rollover                             put rolled-over tasks (and bookkeeping) back
--   rollover_open_tasks                          same as 0003, but also returns what it moved
-- All are SECURITY INVOKER (RLS applies on top of the explicit ownership checks),
-- take the same per-user advisory lock as rollover_open_tasks, and run as one transaction.
-- Safe to re-run: every step is idempotent.

-- ---------------------------------------------------------------------------
-- RPC: nest_task
-- ---------------------------------------------------------------------------
-- Turns p_task into a subtask of p_parent:
--   * a new subtask under the parent (title, done) after its existing ones,
--   * the task's own subtasks flattened after it (order and done state kept),
--   * the parent's notes replaced by p_notes / p_notes_text (the client merges
--     the task's notes into them) unless p_notes is null,
--   * the task row deleted (its date, list, rollover count and the old subtask
--     rows go with it).
-- Repeating instances and self-nesting are rejected. Returns
-- {"subtask_ids": [...], "subtasks": [{id, task_id, title, done, position}, ...]}
-- for the subtasks it created, in order.
create or replace function public.nest_task(
  p_task uuid,
  p_parent uuid,
  p_notes jsonb default null,
  p_notes_text text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_child public.tasks;
  v_position double precision;
  v_sub public.subtasks;
  v_item record;
  v_created jsonb := '[]'::jsonb;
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

  perform 1 from public.tasks t where t.id = p_parent and t.user_id = v_user for update;
  if not found then
    raise exception 'Parent task not found' using errcode = 'no_data_found';
  end if;

  select coalesce(max(s.position), 0) into v_position from public.subtasks s where s.task_id = p_parent;

  for v_item in
    select 0 as grp, 0::double precision as pos, null::timestamptz as created, null::uuid as sid,
           v_child.title as title, v_child.done as done
    union all
    select 1, s.position, s.created_at, s.id, s.title, s.done
      from public.subtasks s
     where s.task_id = p_task
    order by grp, pos, created, sid
  loop
    v_position := v_position + 1024;
    insert into public.subtasks (user_id, task_id, title, done, position)
    values (v_user, p_parent, v_item.title, v_item.done, v_position)
    returning * into v_sub;
    v_created := v_created || jsonb_build_array(jsonb_build_object(
      'id', v_sub.id, 'task_id', v_sub.task_id, 'title', v_sub.title, 'done', v_sub.done, 'position', v_sub.position
    ));
  end loop;

  if p_notes is not null and jsonb_typeof(p_notes) <> 'null' then
    update public.tasks t
       set notes = p_notes, notes_text = coalesce(p_notes_text, '')
     where t.id = p_parent;
  end if;

  delete from public.tasks t where t.id = p_task;

  return jsonb_build_object(
    'subtask_ids', (select coalesce(jsonb_agg(c -> 'id'), '[]'::jsonb) from jsonb_array_elements(v_created) as c),
    'subtasks', v_created
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: promote_subtask
-- ---------------------------------------------------------------------------
-- Creates a task from a subtask (title, done) and deletes the subtask. A date
-- schedules it (no list); otherwise it goes into p_list_id, or Brain Dump when
-- that is null: the same rule as the tasks_list_xor_scheduled check and the
-- tasks_normalize_placement trigger. Returns the new task id.
create or replace function public.promote_subtask(
  p_subtask uuid,
  p_scheduled_date date,
  p_list_id uuid,
  p_position double precision
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_sub public.subtasks;
  v_list uuid;
  v_id uuid;
begin
  if v_user is null then
    raise exception 'Not authenticated' using errcode = 'insufficient_privilege';
  end if;
  if p_subtask is null then
    raise exception 'Missing subtask' using errcode = 'invalid_parameter_value';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_user::text));

  select * into v_sub from public.subtasks s where s.id = p_subtask and s.user_id = v_user for update;
  if not found then
    raise exception 'Subtask not found' using errcode = 'no_data_found';
  end if;

  if p_scheduled_date is not null then
    v_list := null;
  elsif p_list_id is not null then
    select l.id into v_list from public.lists l where l.id = p_list_id and l.user_id = v_user;
    if v_list is null then
      raise exception 'List not found' using errcode = 'no_data_found';
    end if;
  else
    select l.id into v_list from public.lists l where l.user_id = v_user and l.is_default;
  end if;

  insert into public.tasks (user_id, list_id, title, scheduled_date, position, done, done_at)
  values (v_user, v_list, v_sub.title, p_scheduled_date, coalesce(p_position, 0), v_sub.done,
          case when v_sub.done then now() end)
  returning id into v_id;

  delete from public.subtasks s where s.id = p_subtask;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: move_subtask
-- ---------------------------------------------------------------------------
-- Moves a subtask to another task (or just re-positions it within its own).
create or replace function public.move_subtask(
  p_subtask uuid,
  p_parent uuid,
  p_position double precision
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'Not authenticated' using errcode = 'insufficient_privilege';
  end if;
  if p_subtask is null or p_parent is null then
    raise exception 'Missing subtask' using errcode = 'invalid_parameter_value';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_user::text));

  perform 1 from public.subtasks s where s.id = p_subtask and s.user_id = v_user for update;
  if not found then
    raise exception 'Subtask not found' using errcode = 'no_data_found';
  end if;
  perform 1 from public.tasks t where t.id = p_parent and t.user_id = v_user;
  if not found then
    raise exception 'Task not found' using errcode = 'no_data_found';
  end if;

  update public.subtasks s
     set task_id = p_parent, position = coalesce(p_position, s.position)
   where s.id = p_subtask;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: restore_task
-- ---------------------------------------------------------------------------
-- Undo of a delete or a nest. p_snapshot:
--   { "task": { id, list_id, title, notes, notes_text, scheduled_date, position,
--               done, done_at, rolled_over_count, recurrence_id, created_at,
--               subtasks: [{ id, title, done, position }, ...] },
--     "parent": { "id", "remove_subtask_ids": [...], "notes"?, "notes_text"? } }   -- optional
-- Re-inserts the task and its subtasks under their original ids. Ownership is
-- forced to auth.uid(); any user_id in the snapshot is ignored. A list that no
-- longer exists falls back to Brain Dump, a repeat rule that no longer exists
-- is dropped. "parent" reverts a nest: it deletes the listed subtasks of the
-- parent and, when "notes" is present, puts the parent's notes back (skipped
-- if the parent is gone). Returns the restored task id.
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
  v_id uuid;
  v_date date;
  v_list uuid;
  v_recurrence uuid;
  v_sub jsonb;
  v_parent_id uuid;
begin
  if v_user is null then
    raise exception 'Not authenticated' using errcode = 'insufficient_privilege';
  end if;
  if v_task is null or jsonb_typeof(v_task) <> 'object' then
    raise exception 'Invalid snapshot' using errcode = 'invalid_parameter_value';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_user::text));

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

  for v_sub in select e from jsonb_array_elements(coalesce(v_task -> 'subtasks', '[]'::jsonb)) as e loop
    insert into public.subtasks (id, user_id, task_id, title, done, position)
    values (
      coalesce((v_sub ->> 'id')::uuid, gen_random_uuid()),
      v_user,
      v_id,
      v_sub ->> 'title',
      coalesce((v_sub ->> 'done')::boolean, false),
      coalesce((v_sub ->> 'position')::double precision, 0)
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
      if jsonb_typeof(v_parent -> 'notes') is not null then
        update public.tasks t
           set notes = case when jsonb_typeof(v_parent -> 'notes') = 'object' then v_parent -> 'notes' end,
               notes_text = coalesce(v_parent ->> 'notes_text', '')
         where t.id = v_parent_id and t.user_id = v_user;
      end if;
    end if;
  end if;

  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: restore_subtask
-- ---------------------------------------------------------------------------
-- Undo of deleting or promoting a subtask: re-inserts p_subtask
-- ({ id, task_id, title, done, position }) under its original id and, when
-- p_remove_task is given, deletes the task it was promoted to, in one go.
create or replace function public.restore_subtask(
  p_subtask jsonb,
  p_remove_task uuid default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_task uuid;
  v_id uuid;
begin
  if v_user is null then
    raise exception 'Not authenticated' using errcode = 'insufficient_privilege';
  end if;
  if p_subtask is null or jsonb_typeof(p_subtask) <> 'object' then
    raise exception 'Invalid snapshot' using errcode = 'invalid_parameter_value';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_user::text));

  v_task := (p_subtask ->> 'task_id')::uuid;
  perform 1 from public.tasks t where t.id = v_task and t.user_id = v_user for update;
  if not found then
    raise exception 'Task not found' using errcode = 'no_data_found';
  end if;

  insert into public.subtasks (id, user_id, task_id, title, done, position)
  values (
    coalesce((p_subtask ->> 'id')::uuid, gen_random_uuid()),
    v_user,
    v_task,
    p_subtask ->> 'title',
    coalesce((p_subtask ->> 'done')::boolean, false),
    coalesce((p_subtask ->> 'position')::double precision, 0)
  )
  returning id into v_id;

  if p_remove_task is not null and p_remove_task <> v_task then
    delete from public.tasks t where t.id = p_remove_task and t.user_id = v_user;
  end if;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: restore_rollover
-- ---------------------------------------------------------------------------
-- Undo of "Close day" / automatic rollover. p_snapshot:
--   { "tasks": [{ id, scheduled_date, list_id, position, rolled_over_count }, ...],
--     "settings": { "last_closed_date"?: date|null, "last_rollover_date"?: date|null } }
-- Puts the tasks back (a list that no longer exists falls back to Brain Dump)
-- and resets whichever bookkeeping column is present. Returns the tasks restored.
create or replace function public.restore_rollover(p_snapshot jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_default uuid;
  v_settings jsonb := coalesce(p_snapshot -> 'settings', '{}'::jsonb);
  v_count integer := 0;
begin
  if v_user is null then
    raise exception 'Not authenticated' using errcode = 'insufficient_privilege';
  end if;
  if p_snapshot is null or jsonb_typeof(p_snapshot) <> 'object' then
    raise exception 'Invalid snapshot' using errcode = 'invalid_parameter_value';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_user::text));

  select l.id into v_default from public.lists l where l.user_id = v_user and l.is_default;

  with previous as (
    select (e ->> 'id')::uuid as id,
           nullif(e ->> 'scheduled_date', '')::date as scheduled_date,
           nullif(e ->> 'list_id', '')::uuid as list_id,
           (e ->> 'position')::double precision as pos,
           coalesce((e ->> 'rolled_over_count')::integer, 0) as rolled_over_count
      from jsonb_array_elements(coalesce(p_snapshot -> 'tasks', '[]'::jsonb)) as e
  ), restored as (
    update public.tasks t
       set scheduled_date = p.scheduled_date,
           list_id = case
             when p.scheduled_date is not null then null
             else coalesce((select l.id from public.lists l where l.id = p.list_id and l.user_id = v_user), v_default)
           end,
           position = coalesce(p.pos, t.position),
           rolled_over_count = p.rolled_over_count
      from previous p
     where t.id = p.id and t.user_id = v_user
    returning t.id
  )
  select count(*)::integer into v_count from restored;

  if jsonb_typeof(v_settings -> 'last_closed_date') is not null then
    update public.user_settings s
       set last_closed_date = nullif(v_settings ->> 'last_closed_date', '')::date
     where s.user_id = v_user;
  end if;
  if jsonb_typeof(v_settings -> 'last_rollover_date') is not null then
    update public.user_settings s
       set last_rollover_date = nullif(v_settings ->> 'last_rollover_date', '')::date
     where s.user_id = v_user;
  end if;

  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: rollover_open_tasks
-- ---------------------------------------------------------------------------
-- Same as 0003 (same signature, same behaviour). The result additionally has
--   "moved_tasks":       [{ id, scheduled_date, list_id, position, rolled_over_count }]
--                        the moved tasks as they were before, and
--   "previous_settings": { "last_closed_date" | "last_rollover_date": previous value }
--                        the bookkeeping column this run changed ({} if nothing ran),
-- which is exactly what restore_rollover needs.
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
  v_moved_tasks jsonb := '[]'::jsonb;
  v_previous_settings jsonb := '{}'::jsonb;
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
        select t.id,
               t.scheduled_date as from_date,
               t.list_id as old_list_id,
               t.rolled_over_count as old_rolled_over_count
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
        returning c.from_date,
                  jsonb_build_object(
                    'id', t.id,
                    'scheduled_date', c.from_date,
                    'list_id', c.old_list_id,
                    'position', t.position,
                    'rolled_over_count', c.old_rolled_over_count
                  ) as previous
      )
      select count(*)::integer,
             coalesce(jsonb_agg(distinct m.from_date order by m.from_date), '[]'::jsonb),
             coalesce(jsonb_agg(m.previous), '[]'::jsonb)
        into v_moved, v_from_dates, v_moved_tasks
        from moved m;

      if coalesce(p_manual, false) then
        v_previous_settings := jsonb_build_object('last_closed_date', v_settings.last_closed_date);
        update public.user_settings s set last_closed_date = v_today where s.user_id = p_user;
      else
        v_previous_settings := jsonb_build_object('last_rollover_date', v_settings.last_rollover_date);
        update public.user_settings s set last_rollover_date = v_today where s.user_id = p_user;
      end if;
    end if;

    v_result := jsonb_build_object(
      'moved', v_moved,
      'destination', v_settings.rollover_destination,
      'to_date', v_target,
      'from_dates', v_from_dates,
      'moved_tasks', v_moved_tasks,
      'previous_settings', v_previous_settings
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
-- Grants
-- ---------------------------------------------------------------------------

revoke execute on function public.nest_task(uuid, uuid, jsonb, text) from public, anon;
revoke execute on function public.promote_subtask(uuid, date, uuid, double precision) from public, anon;
revoke execute on function public.move_subtask(uuid, uuid, double precision) from public, anon;
revoke execute on function public.restore_task(jsonb) from public, anon;
revoke execute on function public.restore_subtask(jsonb, uuid) from public, anon;
revoke execute on function public.restore_rollover(jsonb) from public, anon;
revoke execute on function public.rollover_open_tasks(uuid, boolean, boolean) from public, anon;

grant execute on function public.nest_task(uuid, uuid, jsonb, text) to authenticated;
grant execute on function public.promote_subtask(uuid, date, uuid, double precision) to authenticated;
grant execute on function public.move_subtask(uuid, uuid, double precision) to authenticated;
grant execute on function public.restore_task(jsonb) to authenticated;
grant execute on function public.restore_subtask(jsonb, uuid) to authenticated;
grant execute on function public.restore_rollover(jsonb) to authenticated;
grant execute on function public.rollover_open_tasks(uuid, boolean, boolean) to authenticated;
