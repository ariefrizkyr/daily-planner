-- Subtasks with their own notes and day, and completion settings for parents.
--   * subtasks: notes / notes_text (like tasks), scheduled_date, day_position
--     (order inside a day column, the same float space as tasks.position) and
--     rolled_over_count. A scheduled subtask shows on its day and stays a
--     subtask of its parent, which keeps its own placement.
--   * user_settings: auto_complete_parent ("Complete parent when all subtasks
--     are done") and require_subtasks_done ("Don't allow completing a parent
--     until its subtasks are done"), both off by default.
--   * Triggers: the auto-complete / reopen rule after subtask changes, the
--     "finish the subtasks first" guard on tasks, and no own date for subtasks
--     of repeating instances.
--   * RPCs: rollover_open_tasks also rolls scheduled subtasks; nest_task,
--     promote_subtask and move_subtask carry notes and dates; the restore_*
--     helpers behind Undo restore the new columns; search_tasks searches
--     subtask notes and reports the matching subtask.
--
-- How the triggers and the RPCs stay out of each other's way
--   The rule lives in apply_subtask_rule(). The per-row trigger on subtasks
--   calls it unless the transaction-local setting app.skip_subtask_guard is
--   'on' (set_config(..., true): it ends with the transaction, i.e. with the RPC
--   call). RPCs that change several subtasks at once (nest_task, restore_task,
--   restore_subtask, move_subtask, promote_subtask) set it, so no intermediate
--   row flips the parent back and forth, and then apply the rule once at the end
--   where it is a real change (nest, move, promote), or not at all where the goal
--   is to put an earlier state back exactly (the restore_* helpers behind Undo).
--   The same setting also lets those RPCs restore a done parent with open
--   subtasks past the guard. It only skips side effects for the caller's own
--   rows (RLS still applies), so setting it by hand gains nothing.
--   No recursion: the subtask trigger only writes tasks (done, done_at and, for
--   an unscheduled parent, scheduled_date / list_id / position), and no trigger
--   on tasks writes subtasks.done or subtasks.task_id. The only tasks trigger
--   that writes subtasks (a parent becoming a repeating instance) changes
--   subtasks.scheduled_date, which the auto-complete trigger doesn't listen to.
--
-- RLS: the new columns live on rows already covered by the subtasks and
-- user_settings policies (auth.uid() = user_id, and the parent task must belong
-- to the caller on insert/update), so no policy changes.
-- Safe to re-run: every step is idempotent.

-- ---------------------------------------------------------------------------
-- Columns
-- ---------------------------------------------------------------------------

alter table public.subtasks
  add column if not exists notes jsonb,
  add column if not exists notes_text text not null default '',
  add column if not exists scheduled_date date,
  add column if not exists day_position double precision not null default 0,
  add column if not exists rolled_over_count integer not null default 0;

create index if not exists subtasks_user_date_idx on public.subtasks (user_id, scheduled_date)
  where scheduled_date is not null;

alter table public.user_settings
  add column if not exists auto_complete_parent boolean not null default false,
  add column if not exists require_subtasks_done boolean not null default false;

-- ---------------------------------------------------------------------------
-- The auto-complete rule
-- ---------------------------------------------------------------------------
-- For one parent task, when its owner has auto_complete_parent on:
--   * all of its subtasks are done (at least one) and it is open: it is
--     completed (done_at = now). An unscheduled parent also moves to the end of
--     today (the owner's planner day) and leaves its list, exactly like checking
--     a task in the list panel; tasks_normalize_placement agrees (a date means
--     no list) and the guard below has nothing to object to (no open subtask).
--   * p_opened (an open subtask was just added to it, or one was unchecked) and
--     it is done: it is reopened (done_at cleared, placement kept).
-- Mirrors parentEffect() in src/lib/rules.ts. Executable by `authenticated`
-- because the trigger runs as the caller, so it is also reachable as an RPC:
-- that only re-applies the rule to one of the caller's own tasks (RLS).
create or replace function public.apply_subtask_rule(p_task uuid, p_opened boolean)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_task public.tasks;
  v_settings public.user_settings;
  v_total integer;
  v_open integer;
  v_today date;
  v_last double precision;
begin
  select * into v_task from public.tasks t where t.id = p_task for update;
  if not found then
    return; -- the parent is being deleted (cascade) or isn't the caller's
  end if;
  select * into v_settings from public.user_settings s where s.user_id = v_task.user_id;
  if not found or not v_settings.auto_complete_parent then
    return;
  end if;

  select count(*)::integer, (count(*) filter (where not s.done))::integer
    into v_total, v_open
    from public.subtasks s
   where s.task_id = p_task;

  if not v_task.done and v_total > 0 and v_open = 0 then
    if v_task.scheduled_date is null then
      v_today := ((now() at time zone coalesce(v_settings.timezone, 'UTC'))
                  - (v_settings.rollover_time - time '00:00'))::date;
      -- After the last item of today: tasks and scheduled subtasks share the order.
      select max(p.pos) into v_last
        from (
          select t.position as pos from public.tasks t
           where t.user_id = v_task.user_id and t.scheduled_date = v_today
          union all
          select s.day_position from public.subtasks s
           where s.user_id = v_task.user_id and s.scheduled_date = v_today
        ) p;
      update public.tasks t
         set done = true,
             done_at = now(),
             scheduled_date = v_today,
             list_id = null,
             position = coalesce(v_last + 1024, 1024)
       where t.id = p_task;
    else
      update public.tasks t set done = true, done_at = now() where t.id = p_task;
    end if;
  elsif v_task.done and coalesce(p_opened, false) and v_open > 0 then
    update public.tasks t set done = false, done_at = null where t.id = p_task;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

-- Runs the rule for the parent(s) a subtask change touched: an insert (opens it
-- when the new subtask is open), a check or uncheck, a delete, or a move to
-- another parent (the old one as after a delete, the new one as after an insert).
-- Skipped while app.skip_subtask_guard is on (see the header).
create or replace function public.subtasks_sync_parent()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(current_setting('app.skip_subtask_guard', true), '') = 'on' then
    return null;
  end if;
  if tg_op = 'INSERT' then
    perform public.apply_subtask_rule(new.task_id, not new.done);
  elsif tg_op = 'DELETE' then
    perform public.apply_subtask_rule(old.task_id, false);
  elsif new.task_id is distinct from old.task_id then
    perform public.apply_subtask_rule(old.task_id, false);
    perform public.apply_subtask_rule(new.task_id, not new.done);
  elsif new.done is distinct from old.done then
    perform public.apply_subtask_rule(new.task_id, not new.done);
  end if;
  return null;
end;
$$;

drop trigger if exists subtasks_sync_parent on public.subtasks;
create trigger subtasks_sync_parent after insert or delete or update of done, task_id on public.subtasks
  for each row execute function public.subtasks_sync_parent();

-- require_subtasks_done: a task with an open subtask can't be completed. The
-- dedicated SQLSTATE 'SUBOP' is what the app maps to a friendly toast. The
-- auto-complete rule never trips it (it only completes when nothing is open);
-- the bulk RPCs that set app.skip_subtask_guard pass.
create or replace function public.tasks_guard_open_subtasks()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(current_setting('app.skip_subtask_guard', true), '') = 'on' then
    return new;
  end if;
  if exists (select 1 from public.user_settings s where s.user_id = new.user_id and s.require_subtasks_done)
     and exists (select 1 from public.subtasks s where s.task_id = new.id and not s.done) then
    raise exception 'Finish the subtasks first'
      using errcode = 'SUBOP', hint = 'require_subtasks_done is on and the task has open subtasks';
  end if;
  return new;
end;
$$;

drop trigger if exists tasks_guard_open_subtasks on public.tasks;
create trigger tasks_guard_open_subtasks before update of done on public.tasks
  for each row when (new.done and not old.done)
  execute function public.tasks_guard_open_subtasks();

-- Subtasks of a repeating instance can't have a day of their own (the series
-- couldn't carry it). Covers inserts, date changes and moves under such a task.
create or replace function public.subtasks_check_schedule()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.scheduled_date is not null and exists (
    select 1 from public.tasks t where t.id = new.task_id and t.recurrence_id is not null
  ) then
    raise exception 'Subtasks of a repeating task can''t have their own date' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists subtasks_check_schedule on public.subtasks;
create trigger subtasks_check_schedule before insert or update of scheduled_date, task_id on public.subtasks
  for each row execute function public.subtasks_check_schedule();

-- A task that becomes a repeating instance (a repeat rule set on it) keeps its
-- subtasks, but they lose their own dates (same rule as above).
create or replace function public.tasks_unschedule_repeating_subtasks()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.subtasks s
     set scheduled_date = null
   where s.task_id = new.id
     and s.scheduled_date is not null;
  return null;
end;
$$;

drop trigger if exists tasks_unschedule_repeating_subtasks on public.tasks;
create trigger tasks_unschedule_repeating_subtasks after update of recurrence_id on public.tasks
  for each row when (new.recurrence_id is not null and new.recurrence_id is distinct from old.recurrence_id)
  execute function public.tasks_unschedule_repeating_subtasks();

-- ---------------------------------------------------------------------------
-- RPC: nest_task
-- ---------------------------------------------------------------------------
-- Same as 0004, except that the nested task's notes are no longer merged into
-- the parent's: they become the new subtask's own notes. The p_notes /
-- p_notes_text parameters are gone, so the old overload is dropped.
-- Turns p_task into a subtask of p_parent:
--   * a new subtask under the parent after its existing ones, with the task's
--     title, done state, notes, rolled_over_count and, unless the parent is a
--     repeating instance, its date (day_position = the task's position, so it
--     keeps its spot in the day column),
--   * the task's own subtasks flattened after it (order, done state, and their
--     own notes and dates kept),
--   * the task row deleted.
-- The per-row trigger is skipped; the rule then runs once for the parent
-- (reopened when an open subtask arrived, completed when all are done).
-- Repeating instances and self-nesting are rejected. Returns
-- {"subtasks": [{id, task_id, title, done, position, notes, notes_text,
--  scheduled_date, day_position, rolled_over_count}, ...]} in order.
drop function if exists public.nest_task(uuid, uuid, jsonb, text);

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

  return jsonb_build_object('subtasks', v_created);
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: promote_subtask
-- ---------------------------------------------------------------------------
-- Same as 0004 (same signature), plus: the new task gets the subtask's notes
-- and rolled_over_count; with neither a date nor a list it lands on the
-- subtask's own day (at its day_position unless p_position is given) when it
-- has one, else in Brain Dump as before. Removing the subtask can leave the
-- parent with only done subtasks: the rule runs once for it at the end.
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
  v_date date := p_scheduled_date;
  v_position double precision := p_position;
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

  if v_date is null and p_list_id is null and v_sub.scheduled_date is not null then
    v_date := v_sub.scheduled_date;
    v_position := coalesce(p_position, v_sub.day_position);
  end if;

  if v_date is not null then
    v_list := null;
  elsif p_list_id is not null then
    select l.id into v_list from public.lists l where l.id = p_list_id and l.user_id = v_user;
    if v_list is null then
      raise exception 'List not found' using errcode = 'no_data_found';
    end if;
  else
    select l.id into v_list from public.lists l where l.user_id = v_user and l.is_default;
  end if;

  perform set_config('app.skip_subtask_guard', 'on', true);

  insert into public.tasks (
    user_id, list_id, title, notes, notes_text, scheduled_date, position, done, done_at, rolled_over_count
  )
  values (
    v_user, v_list, v_sub.title, v_sub.notes, v_sub.notes_text, v_date, coalesce(v_position, 0), v_sub.done,
    case when v_sub.done then now() end, v_sub.rolled_over_count
  )
  returning id into v_id;

  delete from public.subtasks s where s.id = p_subtask;

  perform public.apply_subtask_rule(v_sub.task_id, false);
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: move_subtask
-- ---------------------------------------------------------------------------
-- Same as 0004 (same signature). The subtask keeps its notes and date, except
-- that a date is dropped under a repeating instance. Moving to another parent
-- runs the rule once for each: the old one (as after a delete), then the new
-- one (as after an insert).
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
  v_sub public.subtasks;
  v_parent public.tasks;
begin
  if v_user is null then
    raise exception 'Not authenticated' using errcode = 'insufficient_privilege';
  end if;
  if p_subtask is null or p_parent is null then
    raise exception 'Missing subtask' using errcode = 'invalid_parameter_value';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_user::text));

  select * into v_sub from public.subtasks s where s.id = p_subtask and s.user_id = v_user for update;
  if not found then
    raise exception 'Subtask not found' using errcode = 'no_data_found';
  end if;
  select * into v_parent from public.tasks t where t.id = p_parent and t.user_id = v_user;
  if not found then
    raise exception 'Task not found' using errcode = 'no_data_found';
  end if;

  perform set_config('app.skip_subtask_guard', 'on', true);

  update public.subtasks s
     set task_id = p_parent,
         position = coalesce(p_position, s.position),
         scheduled_date = case when v_parent.recurrence_id is null then s.scheduled_date end
   where s.id = p_subtask;

  if v_sub.task_id <> p_parent then
    perform public.apply_subtask_rule(v_sub.task_id, false);
    perform public.apply_subtask_rule(p_parent, not v_sub.done);
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: restore_task
-- ---------------------------------------------------------------------------
-- Undo of a delete or a nest (same signature as 0004). p_snapshot:
--   { "task": { id, list_id, title, notes, notes_text, scheduled_date, position,
--               done, done_at, rolled_over_count, recurrence_id, created_at,
--               subtasks: [{ id, title, done, position, notes, notes_text,
--                            scheduled_date, day_position, rolled_over_count }, ...] },
--     "parent": { "id", "remove_subtask_ids": [...],
--                 "state"?: { done, done_at, scheduled_date, list_id, position } } }   -- optional
-- Re-inserts the task and its subtasks under their original ids. Ownership is
-- forced to auth.uid(); any user_id in the snapshot is ignored. A list that no
-- longer exists falls back to Brain Dump, a repeat rule that no longer exists
-- is dropped. "parent" reverts a nest: it deletes the listed subtasks of the
-- parent and, when "state" is present (the nest completed or reopened it),
-- puts the parent's completion and placement back (skipped if the parent is
-- gone). Since 0007 a nest no longer touches the parent's notes. Runs with
-- app.skip_subtask_guard on and applies no rule: Undo puts the earlier state
-- back exactly. Returns the restored task id.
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
-- RPC: restore_subtask
-- ---------------------------------------------------------------------------
-- Undo of deleting or promoting a subtask (same signature as 0004): re-inserts
-- p_subtask ({ id, task_id, title, done, position, notes, notes_text,
-- scheduled_date, day_position, rolled_over_count }) under its original id and,
-- when p_remove_task is given, deletes the task it was promoted to, in one go.
-- Runs with app.skip_subtask_guard on and applies no rule (a parent change the
-- original action caused has its own undo entry). A date is dropped if the
-- parent has become a repeating instance since.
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
  v_parent public.tasks;
  v_id uuid;
begin
  if v_user is null then
    raise exception 'Not authenticated' using errcode = 'insufficient_privilege';
  end if;
  if p_subtask is null or jsonb_typeof(p_subtask) <> 'object' then
    raise exception 'Invalid snapshot' using errcode = 'invalid_parameter_value';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_user::text));
  perform set_config('app.skip_subtask_guard', 'on', true);

  select * into v_parent from public.tasks t
   where t.id = (p_subtask ->> 'task_id')::uuid and t.user_id = v_user
   for update;
  if not found then
    raise exception 'Task not found' using errcode = 'no_data_found';
  end if;

  insert into public.subtasks (
    id, user_id, task_id, title, done, position, notes, notes_text, scheduled_date, day_position, rolled_over_count
  )
  values (
    coalesce((p_subtask ->> 'id')::uuid, gen_random_uuid()),
    v_user,
    v_parent.id,
    p_subtask ->> 'title',
    coalesce((p_subtask ->> 'done')::boolean, false),
    coalesce((p_subtask ->> 'position')::double precision, 0),
    case when jsonb_typeof(p_subtask -> 'notes') = 'object' then p_subtask -> 'notes' end,
    coalesce(p_subtask ->> 'notes_text', ''),
    case when v_parent.recurrence_id is null then nullif(p_subtask ->> 'scheduled_date', '')::date end,
    coalesce((p_subtask ->> 'day_position')::double precision, 0),
    coalesce((p_subtask ->> 'rolled_over_count')::integer, 0)
  )
  returning id into v_id;

  if p_remove_task is not null and p_remove_task <> v_parent.id then
    delete from public.tasks t where t.id = p_remove_task and t.user_id = v_user;
  end if;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: restore_rollover
-- ---------------------------------------------------------------------------
-- Same as 0004 (same signature), plus "subtasks" in p_snapshot:
--   [{ id, scheduled_date, day_position, rolled_over_count }, ...]
-- the scheduled subtasks the rollover moved, put back the same way (a date is
-- dropped if the parent has become a repeating instance since). Returns the
-- tasks and subtasks restored.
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
  v_subtasks integer := 0;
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

  with previous as (
    select (e ->> 'id')::uuid as id,
           nullif(e ->> 'scheduled_date', '')::date as scheduled_date,
           (e ->> 'day_position')::double precision as pos,
           coalesce((e ->> 'rolled_over_count')::integer, 0) as rolled_over_count
      from jsonb_array_elements(coalesce(p_snapshot -> 'subtasks', '[]'::jsonb)) as e
  ), restored as (
    update public.subtasks s
       set scheduled_date = case
             when exists (select 1 from public.tasks t where t.id = s.task_id and t.recurrence_id is not null) then null
             else p.scheduled_date
           end,
           day_position = coalesce(p.pos, s.day_position),
           rolled_over_count = p.rolled_over_count
      from previous p
     where s.id = p.id and s.user_id = v_user
    returning s.id
  )
  select count(*)::integer into v_subtasks from restored;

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

  return v_count + v_subtasks;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: rollover_open_tasks
-- ---------------------------------------------------------------------------
-- Same as 0004 (same signature, same manual/auto semantics, advisory lock and
-- dry run), extended to scheduled subtasks: open subtasks on the closed days
-- (whatever their parent's state or placement) move with the tasks.
--   'next_day' / 'next_working_day'  scheduled_date = the target day,
--   'brain_dump'                     unscheduled: scheduled_date = null, the
--                                    subtask stays under its parent;
-- both increment rolled_over_count, like tasks. The result additionally has
--   "moved_subtasks": [{ id, scheduled_date, day_position, rolled_over_count }]
--                     the moved subtasks as they were before,
-- and "moved" / "from_dates" count tasks and subtasks together.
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
  v_moved_task_count integer := 0;
  v_moved_subtask_count integer := 0;
  v_task_dates date[];
  v_subtask_dates date[];
  v_from_dates jsonb := '[]'::jsonb;
  v_moved_tasks jsonb := '[]'::jsonb;
  v_moved_subtasks jsonb := '[]'::jsonb;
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
      select count(*)::integer, array_agg(m.from_date), coalesce(jsonb_agg(m.previous), '[]'::jsonb)
        into v_moved_task_count, v_task_dates, v_moved_tasks
        from moved m;

      -- v_target is null for 'brain_dump': the subtasks are unscheduled.
      with candidates as (
        select s.id,
               s.scheduled_date as from_date,
               s.rolled_over_count as old_rolled_over_count
          from public.subtasks s
         where s.user_id = p_user
           and not s.done
           and s.scheduled_date is not null
           and s.scheduled_date <= v_closing
           and (v_closed_until is null or s.scheduled_date > v_closed_until)
         for update
      ), moved as (
        update public.subtasks s
           set scheduled_date = v_target,
               rolled_over_count = s.rolled_over_count + 1
          from candidates c
         where s.id = c.id
        returning c.from_date,
                  jsonb_build_object(
                    'id', s.id,
                    'scheduled_date', c.from_date,
                    'day_position', s.day_position,
                    'rolled_over_count', c.old_rolled_over_count
                  ) as previous
      )
      select count(*)::integer, array_agg(m.from_date), coalesce(jsonb_agg(m.previous), '[]'::jsonb)
        into v_moved_subtask_count, v_subtask_dates, v_moved_subtasks
        from moved m;

      select coalesce(jsonb_agg(distinct d order by d), '[]'::jsonb)
        into v_from_dates
        from unnest(v_task_dates || v_subtask_dates) as d;

      if coalesce(p_manual, false) then
        v_previous_settings := jsonb_build_object('last_closed_date', v_settings.last_closed_date);
        update public.user_settings s set last_closed_date = v_today where s.user_id = p_user;
      else
        v_previous_settings := jsonb_build_object('last_rollover_date', v_settings.last_rollover_date);
        update public.user_settings s set last_rollover_date = v_today where s.user_id = p_user;
      end if;
    end if;

    v_result := jsonb_build_object(
      'moved', v_moved_task_count + v_moved_subtask_count,
      'destination', v_settings.rollover_destination,
      'to_date', v_target,
      'from_dates', v_from_dates,
      'moved_tasks', v_moved_tasks,
      'moved_subtasks', v_moved_subtasks,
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
-- RPC: search_tasks
-- ---------------------------------------------------------------------------
-- Same arguments as 0002. The result gains the matching subtask and loses
-- subtask_titles (the app only needs the match now), so the return type
-- changes and the function is dropped and recreated (grants re-applied below).
--   * The query also matches subtask notes (title, notes_text, subtask titles,
--     subtask notes_text).
--   * match_subtask_*: the first subtask (by position) whose title or notes
--     match, preferring one scheduled inside the date filter; with an empty
--     query, the first subtask scheduled inside the date filter (only when a
--     date filter is set). Null when none.
--   * A scheduled subtask is a hit of its parent: the date filter passes when
--     the parent's date or the matching subtask's date is inside the range.
-- Mirrors searchHit() in src/lib/search.ts.
drop function if exists public.search_tasks(text, text, uuid[], boolean, boolean, date, date, boolean, integer);

create function public.search_tasks(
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
  match_subtask_id uuid,
  match_subtask_title text,
  match_subtask_notes_text text,
  match_subtask_date date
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
         ms.id, ms.title, ms.notes_text, ms.scheduled_date
    from public.tasks t
   cross join term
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
   order by (term.raw <> '' and t.title ilike term.pattern) desc,
            t.scheduled_date desc nulls first,
            t.updated_at desc
   limit least(greatest(coalesce(p_limit, 50), 1), 200);
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
-- apply_subtask_rule must be executable by `authenticated`: the subtask trigger
-- runs as the calling user.

revoke execute on function public.apply_subtask_rule(uuid, boolean) from public, anon;
revoke execute on function public.nest_task(uuid, uuid) from public, anon;
revoke execute on function public.promote_subtask(uuid, date, uuid, double precision) from public, anon;
revoke execute on function public.move_subtask(uuid, uuid, double precision) from public, anon;
revoke execute on function public.restore_task(jsonb) from public, anon;
revoke execute on function public.restore_subtask(jsonb, uuid) from public, anon;
revoke execute on function public.restore_rollover(jsonb) from public, anon;
revoke execute on function public.rollover_open_tasks(uuid, boolean, boolean) from public, anon;
revoke execute on function public.search_tasks(text, text, uuid[], boolean, boolean, date, date, boolean, integer) from public, anon;

grant execute on function public.apply_subtask_rule(uuid, boolean) to authenticated;
grant execute on function public.nest_task(uuid, uuid) to authenticated;
grant execute on function public.promote_subtask(uuid, date, uuid, double precision) to authenticated;
grant execute on function public.move_subtask(uuid, uuid, double precision) to authenticated;
grant execute on function public.restore_task(jsonb) to authenticated;
grant execute on function public.restore_subtask(jsonb, uuid) to authenticated;
grant execute on function public.restore_rollover(jsonb) to authenticated;
grant execute on function public.rollover_open_tasks(uuid, boolean, boolean) to authenticated;
grant execute on function public.search_tasks(text, text, uuid[], boolean, boolean, date, date, boolean, integer) to authenticated;
