-- MCP: DayDitto as a remote MCP server (src/app/mcp, src/lib/mcp).
--   * summary_templates: the user's saved summary formats (name + instructions),
--     read and written by the MCP tools and edited in Settings → MCP.
--   * mcp_activity: every successful MCP write, newest first, with what Undo
--     needs (Settings → MCP → Activity). Only the latest 500 rows per user stay.
--   * subtasks.done_at: when a subtask was last completed (tasks already have
--     done_at), so completion history covers subtasks too.
--   * RPCs, one per MCP write tool, each applying the change and logging it in
--     one transaction: mcp_create_task, mcp_add_subtask, mcp_place_task
--     (schedule_task / move_task_to_list), mcp_schedule_subtask,
--     mcp_complete_task, mcp_complete_subtask, mcp_update_task,
--     mcp_save_summary_template; plus mcp_log and mcp_undo.
--
-- Security: the MCP server calls these with the signed-in user's own access
-- token (an OAuth token issued by Supabase Auth), never with the service role.
-- Everything is SECURITY INVOKER, so RLS applies on top of the explicit
-- auth.uid() checks, and the writes take the same per-user advisory lock as
-- the other planner RPCs. Grants: authenticated only.
--
-- Title check: every write that targets an existing task or subtask takes the
-- title the AI saw and raises SQLSTATE 'MCPTI' ("Task title doesn't match;
-- search again") when it doesn't match the row (case and whitespace ignored).
--
-- Undo snapshots (mcp_activity.undo)
--   { "changes": [ { "kind", "id", "before", "after" }, ... ] }
-- One entry per row the write changed, in the order it changed them.
-- "after" is mcp_snapshot(kind, id) right after the write; "before" the same
-- snapshot right before it, or null for a row the write created.
--   kind                fields in the snapshot
--   task_placement      scheduled_date, list_id, position, recurrence_id
--   task_completion     done, done_at, scheduled_date, list_id, position
--   task_content        title, notes, notes_text
--   task_created        updated_at, [[subtask id, updated_at], ...]   (fingerprint)
--   subtask_schedule    scheduled_date, day_position
--   subtask_completion  done, done_at
--   subtask_created     updated_at                                    (fingerprint)
--   template            name, instructions
-- Per tool:
--   create_task            task_created (before null)
--   add_subtask            subtask_created (before null), plus task_completion of
--                          the parent when the auto-complete rule reopened it
--   schedule_task,
--   move_task_to_list      task_placement
--   schedule_subtask       subtask_schedule
--   complete_task          task_completion
--   complete_subtask       subtask_completion, plus task_completion of the parent
--                          when the auto-complete rule completed or reopened it
--   update_task            task_content
--   save_summary_template  template (before null when it created the format)
-- mcp_undo(activity) first compares every entry's current snapshot with its
-- "after": a row that is gone or differs means it changed since, and nothing is
-- reverted ({ok:false, reason:'gone'|'changed'}). Otherwise it puts every
-- "before" back in reverse order (a null "before" deletes the created row) with
-- app.skip_subtask_guard on, like the restore_* helpers behind the app's Undo:
-- the earlier state comes back exactly, no auto-complete rule runs. A list that
-- no longer exists falls back to Brain Dump; a repeating instance the move
-- detached is re-attached (its exception date dropped from the series).
-- Timestamps in snapshots are UTC text (mcp_ts) so they compare the same in
-- every session.
-- Safe to re-run: every step is idempotent.

-- ---------------------------------------------------------------------------
-- subtasks.done_at
-- ---------------------------------------------------------------------------

alter table public.subtasks add column if not exists done_at timestamptz;

-- Subtasks completed before this migration: their last change is the best guess.
-- The updated_at trigger is paused so the backfill doesn't rewrite it.
alter table public.subtasks disable trigger subtasks_updated_at;
update public.subtasks set done_at = updated_at where done and done_at is null;
alter table public.subtasks enable trigger subtasks_updated_at;

-- Completing sets done_at (unless the writer passes one, e.g. an undo), reopening clears it.
create or replace function public.subtasks_set_done_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not new.done then
    new.done_at := null;
  elsif tg_op = 'INSERT' or not old.done then
    new.done_at := coalesce(new.done_at, now());
  end if;
  return new;
end;
$$;

drop trigger if exists subtasks_set_done_at on public.subtasks;
create trigger subtasks_set_done_at before insert or update of done on public.subtasks
  for each row execute function public.subtasks_set_done_at();

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.summary_templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  instructions text not null check (char_length(btrim(instructions)) between 1 and 4000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists summary_templates_user_name_key
  on public.summary_templates (user_id, lower(name));

drop trigger if exists summary_templates_updated_at on public.summary_templates;
create trigger summary_templates_updated_at before update on public.summary_templates
  for each row execute function public.set_updated_at();

create table if not exists public.mcp_activity (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  -- Display name of the MCP client (from its OAuth registration), "MCP client" when unknown.
  client_name text,
  tool text not null,
  -- One line, e.g. 'Moved “Buy milk” to Mon 24 Nov'.
  summary text not null,
  -- Ids and titles the write touched, for display and debugging.
  details jsonb not null default '{}'::jsonb,
  -- What mcp_undo needs (see the header); null when the write can't be undone.
  undo jsonb,
  undone_at timestamptz
);

create index if not exists mcp_activity_user_created_idx on public.mcp_activity (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------

alter table public.summary_templates enable row level security;
alter table public.mcp_activity enable row level security;

drop policy if exists "summary_templates_select_own" on public.summary_templates;
drop policy if exists "summary_templates_insert_own" on public.summary_templates;
drop policy if exists "summary_templates_update_own" on public.summary_templates;
drop policy if exists "summary_templates_delete_own" on public.summary_templates;
create policy "summary_templates_select_own" on public.summary_templates for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "summary_templates_insert_own" on public.summary_templates for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "summary_templates_update_own" on public.summary_templates for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "summary_templates_delete_own" on public.summary_templates for delete to authenticated
  using ((select auth.uid()) = user_id);

-- Rows are written by mcp_log; the only column that changes afterwards is undone_at (mcp_undo).
drop policy if exists "mcp_activity_select_own" on public.mcp_activity;
drop policy if exists "mcp_activity_insert_own" on public.mcp_activity;
drop policy if exists "mcp_activity_update_own" on public.mcp_activity;
drop policy if exists "mcp_activity_delete_own" on public.mcp_activity;
create policy "mcp_activity_select_own" on public.mcp_activity for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "mcp_activity_insert_own" on public.mcp_activity for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "mcp_activity_update_own" on public.mcp_activity for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "mcp_activity_delete_own" on public.mcp_activity for delete to authenticated
  using ((select auth.uid()) = user_id);

revoke update on public.mcp_activity from anon, authenticated;
grant update (undone_at) on public.mcp_activity to authenticated;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- Titles compare case-insensitively with runs of whitespace collapsed.
create or replace function public.mcp_norm_title(p_title text)
returns text
language sql
immutable
set search_path = ''
as $$
  select lower(regexp_replace(btrim(coalesce(p_title, '')), '\s+', ' ', 'g'));
$$;

-- p_what is 'Task' or 'Subtask'.
create or replace function public.mcp_check_title(p_actual text, p_given text, p_what text default 'Task')
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if public.mcp_norm_title(p_actual) <> public.mcp_norm_title(p_given) then
    raise exception '% title doesn''t match; search again', p_what using errcode = 'MCPTI';
  end if;
end;
$$;

create or replace function public.mcp_quote(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select '“' || case when char_length(p_text) > 60 then left(p_text, 59) || '…' else p_text end || '”';
$$;

-- 'Mon 24 Nov', like the app's toasts.
create or replace function public.mcp_day_label(p_date date)
returns text
language sql
immutable
set search_path = ''
as $$
  select to_char(p_date, 'Dy FMDD Mon');
$$;

-- Timestamps in snapshots: UTC text, independent of the session's TimeZone.
create or replace function public.mcp_ts(p_value timestamptz)
returns text
language sql
immutable
set search_path = ''
as $$
  select to_char(p_value at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"');
$$;

-- The caller's planner day: local date in their timezone, shifted back by rollover_time.
create or replace function public.mcp_today()
returns date
language sql
stable
security invoker
set search_path = ''
as $$
  select ((now() at time zone coalesce(s.timezone, 'UTC')) - (s.rollover_time - time '00:00'))::date
    from public.user_settings s
   where s.user_id = auth.uid();
$$;

-- Position after the last item of a day: tasks and scheduled subtasks share one order.
create or replace function public.mcp_day_end(p_date date)
returns double precision
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(max(p.pos) + 1024, 1024)
    from (
      select t.position as pos from public.tasks t
       where t.user_id = auth.uid() and t.scheduled_date = p_date
      union all
      select s.day_position from public.subtasks s
       where s.user_id = auth.uid() and s.scheduled_date = p_date
    ) p;
$$;

create or replace function public.mcp_list_end(p_list uuid)
returns double precision
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(max(t.position) + 1024, 1024)
    from public.tasks t
   where t.user_id = auth.uid() and t.list_id = p_list;
$$;

-- One of the caller's lists, or Brain Dump when p_list is null.
create or replace function public.mcp_list_or_default(p_list uuid)
returns uuid
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_list uuid;
begin
  if p_list is null then
    select l.id into v_list from public.lists l where l.user_id = auth.uid() and l.is_default;
  else
    select l.id into v_list from public.lists l where l.id = p_list and l.user_id = auth.uid();
    if v_list is null then
      raise exception 'List not found' using errcode = 'no_data_found';
    end if;
  end if;
  return v_list;
end;
$$;

-- The fields of one row that an undo entry of this kind covers (see the header); null when the row is gone.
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
  end;
$$;

-- Puts one snapshot back (p_before null: deletes the row the write created). Used by mcp_undo only.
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
    if p_kind like 'task\_%' then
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

  else
    raise exception 'Unknown snapshot kind %', p_kind using errcode = 'invalid_parameter_value';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: mcp_log
-- ---------------------------------------------------------------------------
-- Records one MCP write and trims the caller's log to the latest 500 rows.
-- Called by the write RPCs below, inside their transaction. Returns the row id.
create or replace function public.mcp_log(
  p_client text,
  p_tool text,
  p_summary text,
  p_details jsonb default '{}'::jsonb,
  p_undo jsonb default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_id uuid;
begin
  if v_user is null then
    raise exception 'Not authenticated' using errcode = 'insufficient_privilege';
  end if;

  insert into public.mcp_activity (user_id, client_name, tool, summary, details, undo)
  values (
    v_user,
    left(coalesce(nullif(btrim(p_client), ''), 'MCP client'), 120),
    left(coalesce(p_tool, ''), 64),
    left(coalesce(p_summary, ''), 500),
    coalesce(p_details, '{}'::jsonb),
    p_undo
  )
  returning id into v_id;

  delete from public.mcp_activity a
   where a.user_id = v_user
     and a.id in (
       select kept.id from public.mcp_activity kept
        where kept.user_id = v_user
        order by kept.created_at desc, kept.id desc
        offset 500
     );
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: mcp_undo
-- ---------------------------------------------------------------------------
-- Reverts one logged write (see the header). Returns
--   {ok: true, summary}                         reverted, undone_at set
--   {ok: false, reason: 'changed' | 'gone'}     something changed since; nothing reverted
--   {ok: false, reason: 'already_undone' | 'not_reversible'}
create or replace function public.mcp_undo(p_activity uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_row public.mcp_activity;
  v_changes jsonb;
  v_change jsonb;
  v_current jsonb;
begin
  if v_user is null then
    raise exception 'Not authenticated' using errcode = 'insufficient_privilege';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_user::text));

  select * into v_row from public.mcp_activity a where a.id = p_activity and a.user_id = v_user for update;
  if not found then
    raise exception 'Activity not found' using errcode = 'no_data_found';
  end if;
  if v_row.undone_at is not null then
    return jsonb_build_object('ok', false, 'reason', 'already_undone');
  end if;

  v_changes := v_row.undo -> 'changes';
  if jsonb_typeof(v_changes) is distinct from 'array' or jsonb_array_length(v_changes) = 0 then
    return jsonb_build_object('ok', false, 'reason', 'not_reversible');
  end if;

  for v_change in select e from jsonb_array_elements(v_changes) as e loop
    v_current := public.mcp_snapshot(v_change ->> 'kind', (v_change ->> 'id')::uuid);
    if v_current is null then
      return jsonb_build_object('ok', false, 'reason', 'gone');
    end if;
    if v_current is distinct from v_change -> 'after' then
      return jsonb_build_object('ok', false, 'reason', 'changed');
    end if;
  end loop;

  perform set_config('app.skip_subtask_guard', 'on', true);

  for v_change in
    select x.e from jsonb_array_elements(v_changes) with ordinality as x(e, n) order by x.n desc
  loop
    perform public.mcp_restore(v_change ->> 'kind', (v_change ->> 'id')::uuid, v_change -> 'before');
  end loop;

  update public.mcp_activity a set undone_at = now() where a.id = p_activity;
  return jsonb_build_object('ok', true, 'summary', v_row.summary);
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: mcp_create_task (create_task)
-- ---------------------------------------------------------------------------
-- A new open task at the end of p_date, or (no date) at the end of p_list or
-- Brain Dump, with optional notes and subtasks (blank titles skipped).
create or replace function public.mcp_create_task(
  p_client text,
  p_title text,
  p_date date default null,
  p_list uuid default null,
  p_notes jsonb default null,
  p_notes_text text default '',
  p_subtasks text[] default '{}'
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_title text := btrim(coalesce(p_title, ''));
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

  perform pg_advisory_xact_lock(hashtext(v_user::text));
  -- A new open task with open subtasks: the auto-complete rule has nothing to do.
  perform set_config('app.skip_subtask_guard', 'on', true);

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

  v_summary := 'Created ' || public.mcp_quote(v_title)
    || case when p_date is null then ' in ' || coalesce(v_list_name, 'Brain Dump') else ' on ' || public.mcp_day_label(p_date) end
    || case when v_count = 0 then '' when v_count = 1 then ' with 1 subtask' else ' with ' || v_count || ' subtasks' end;

  v_activity := public.mcp_log(
    p_client, 'create_task', v_summary,
    jsonb_build_object('task_id', v_id, 'title', v_title, 'scheduled_date', p_date, 'list_id', v_list),
    jsonb_build_object('changes', jsonb_build_array(jsonb_build_object(
      'kind', 'task_created', 'id', v_id, 'before', null, 'after', public.mcp_snapshot('task_created', v_id)
    )))
  );

  return jsonb_build_object(
    'activity_id', v_activity, 'summary', v_summary, 'changed', true,
    'task_id', v_id, 'title', v_title, 'scheduled_date', p_date, 'list_id', v_list, 'list_name', v_list_name,
    'subtasks', v_count
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: mcp_add_subtask (add_subtask)
-- ---------------------------------------------------------------------------
-- An open subtask at the end of the task's subtasks, optionally on its own day
-- (at the end of that day) with notes. The auto-complete rule runs as usual
-- (an open subtask reopens a done parent when the setting is on).
create or replace function public.mcp_add_subtask(
  p_client text,
  p_task uuid,
  p_task_title text,
  p_title text,
  p_date date default null,
  p_notes jsonb default null,
  p_notes_text text default ''
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_title text := btrim(coalesce(p_title, ''));
  v_task public.tasks;
  v_id uuid;
  v_before jsonb;
  v_after jsonb;
  v_changes jsonb;
  v_summary text;
  v_activity uuid;
begin
  if v_user is null then
    raise exception 'Not authenticated' using errcode = 'insufficient_privilege';
  end if;
  if v_title = '' then
    raise exception 'Give the subtask a title' using errcode = 'invalid_parameter_value';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_user::text));

  select * into v_task from public.tasks t where t.id = p_task and t.user_id = v_user for update;
  if not found then
    raise exception 'Task not found' using errcode = 'no_data_found';
  end if;
  perform public.mcp_check_title(v_task.title, p_task_title);
  if p_date is not null and v_task.recurrence_id is not null then
    raise exception 'Subtasks of a repeating task can''t have their own date' using errcode = 'check_violation';
  end if;

  v_before := public.mcp_snapshot('task_completion', p_task);

  insert into public.subtasks (user_id, task_id, title, position, notes, notes_text, scheduled_date, day_position)
  values (
    v_user, p_task, v_title,
    (select coalesce(max(s.position), 0) + 1024 from public.subtasks s where s.task_id = p_task),
    case when jsonb_typeof(p_notes) = 'object' then p_notes end,
    coalesce(p_notes_text, ''),
    p_date,
    case when p_date is null then 0 else public.mcp_day_end(p_date) end
  )
  returning id into v_id;

  v_after := public.mcp_snapshot('task_completion', p_task);
  v_changes := jsonb_build_array(jsonb_build_object(
    'kind', 'subtask_created', 'id', v_id, 'before', null, 'after', public.mcp_snapshot('subtask_created', v_id)
  ));
  if v_after is distinct from v_before then
    v_changes := v_changes || jsonb_build_array(jsonb_build_object(
      'kind', 'task_completion', 'id', p_task, 'before', v_before, 'after', v_after
    ));
  end if;

  v_summary := 'Added subtask ' || public.mcp_quote(v_title) || ' to ' || public.mcp_quote(v_task.title)
    || case when p_date is null then '' else ' on ' || public.mcp_day_label(p_date) end
    || case when (v_before ->> 'done')::boolean and not (v_after ->> 'done')::boolean then ', which reopened it' else '' end;

  v_activity := public.mcp_log(
    p_client, 'add_subtask', v_summary,
    jsonb_build_object('task_id', p_task, 'task_title', v_task.title, 'subtask_id', v_id, 'title', v_title,
                       'scheduled_date', p_date),
    jsonb_build_object('changes', v_changes)
  );

  return jsonb_build_object(
    'activity_id', v_activity, 'summary', v_summary, 'changed', true,
    'task_id', p_task, 'subtask_id', v_id, 'title', v_title, 'scheduled_date', p_date,
    'parent_reopened', (v_before ->> 'done')::boolean and not (v_after ->> 'done')::boolean
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: mcp_place_task (schedule_task, move_task_to_list)
-- ---------------------------------------------------------------------------
-- p_date: schedules the task at the end of that day (it leaves its list).
-- No date: unschedules it into p_list, else the list it's already in, else
-- Brain Dump, at the end. Moving a repeating instance off its day detaches it
-- from the series (tasks_detach_moved_occurrence), like a move in the app.
-- Already there: nothing changes and nothing is logged.
create or replace function public.mcp_place_task(
  p_client text,
  p_tool text,
  p_task uuid,
  p_task_title text,
  p_date date default null,
  p_list uuid default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_task public.tasks;
  v_list uuid;
  v_where text;
  v_before jsonb;
  v_after jsonb;
  v_detached boolean;
  v_summary text;
  v_activity uuid;
begin
  if v_user is null then
    raise exception 'Not authenticated' using errcode = 'insufficient_privilege';
  end if;
  if p_tool not in ('schedule_task', 'move_task_to_list') then
    raise exception 'Unknown tool' using errcode = 'invalid_parameter_value';
  end if;
  if p_date is not null and p_list is not null then
    raise exception 'Pass either a date or a list, not both' using errcode = 'invalid_parameter_value';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_user::text));

  select * into v_task from public.tasks t where t.id = p_task and t.user_id = v_user for update;
  if not found then
    raise exception 'Task not found' using errcode = 'no_data_found';
  end if;
  perform public.mcp_check_title(v_task.title, p_task_title);

  if p_date is null then
    v_list := case
      when p_list is not null then public.mcp_list_or_default(p_list)
      when v_task.scheduled_date is null then v_task.list_id
      else public.mcp_list_or_default(null)
    end;
    select l.name into v_where from public.lists l where l.id = v_list;
  else
    v_where := public.mcp_day_label(p_date);
  end if;

  if (p_date is not null and v_task.scheduled_date = p_date)
     or (p_date is null and v_task.scheduled_date is null and v_task.list_id = v_list) then
    return jsonb_build_object(
      'changed', false, 'task_id', p_task,
      'summary', public.mcp_quote(v_task.title) || ' is already ' || case when p_date is null then 'in ' else 'on ' end || v_where
    );
  end if;

  v_before := public.mcp_snapshot('task_placement', p_task);

  update public.tasks t
     set scheduled_date = p_date,
         list_id = v_list,
         position = case when p_date is null then public.mcp_list_end(v_list) else public.mcp_day_end(p_date) end
   where t.id = p_task;

  v_after := public.mcp_snapshot('task_placement', p_task);
  v_detached := v_before ->> 'recurrence_id' is not null and v_after ->> 'recurrence_id' is null;

  v_summary := case when p_date is null and v_task.scheduled_date is not null then 'Unscheduled ' else 'Moved ' end
    || public.mcp_quote(v_task.title)
    || case when p_date is null and v_task.scheduled_date is not null then ' into ' else ' to ' end || v_where
    || case when v_detached then ' (no longer part of its repeating series)' else '' end;

  v_activity := public.mcp_log(
    p_client, p_tool, v_summary,
    jsonb_build_object('task_id', p_task, 'title', v_task.title,
                       'from', jsonb_build_object('scheduled_date', v_task.scheduled_date, 'list_id', v_task.list_id),
                       'to', jsonb_build_object('scheduled_date', p_date, 'list_id', v_list)),
    jsonb_build_object('changes', jsonb_build_array(jsonb_build_object(
      'kind', 'task_placement', 'id', p_task, 'before', v_before, 'after', v_after
    )))
  );

  return jsonb_build_object(
    'activity_id', v_activity, 'summary', v_summary, 'changed', true,
    'task_id', p_task, 'scheduled_date', p_date, 'list_id', v_list,
    'previous_scheduled_date', v_task.scheduled_date, 'previous_list_id', v_task.list_id,
    'detached_from_series', v_detached
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: mcp_schedule_subtask (schedule_subtask)
-- ---------------------------------------------------------------------------
-- Gives a subtask its own day (at the end of that day) or clears it; it stays
-- under its parent either way. Rejected under a repeating instance.
create or replace function public.mcp_schedule_subtask(
  p_client text,
  p_subtask uuid,
  p_subtask_title text,
  p_date date default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_sub public.subtasks;
  v_task public.tasks;
  v_before jsonb;
  v_after jsonb;
  v_summary text;
  v_activity uuid;
begin
  if v_user is null then
    raise exception 'Not authenticated' using errcode = 'insufficient_privilege';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_user::text));

  select * into v_sub from public.subtasks s where s.id = p_subtask and s.user_id = v_user for update;
  if not found then
    raise exception 'Subtask not found' using errcode = 'no_data_found';
  end if;
  perform public.mcp_check_title(v_sub.title, p_subtask_title, 'Subtask');
  select * into v_task from public.tasks t where t.id = v_sub.task_id;
  if p_date is not null and v_task.recurrence_id is not null then
    raise exception 'Subtasks of a repeating task can''t have their own date' using errcode = 'check_violation';
  end if;

  if v_sub.scheduled_date is not distinct from p_date then
    return jsonb_build_object(
      'changed', false, 'subtask_id', p_subtask,
      'summary', 'Subtask ' || public.mcp_quote(v_sub.title)
        || case when p_date is null then ' has no day' else ' is already on ' || public.mcp_day_label(p_date) end
    );
  end if;

  v_before := public.mcp_snapshot('subtask_schedule', p_subtask);

  update public.subtasks s
     set scheduled_date = p_date,
         day_position = case when p_date is null then s.day_position else public.mcp_day_end(p_date) end
   where s.id = p_subtask;

  v_after := public.mcp_snapshot('subtask_schedule', p_subtask);
  v_summary := case
    when p_date is null then 'Unscheduled subtask ' || public.mcp_quote(v_sub.title) || ' of ' || public.mcp_quote(v_task.title)
    else 'Moved subtask ' || public.mcp_quote(v_sub.title) || ' of ' || public.mcp_quote(v_task.title)
         || ' to ' || public.mcp_day_label(p_date)
  end;

  v_activity := public.mcp_log(
    p_client, 'schedule_subtask', v_summary,
    jsonb_build_object('subtask_id', p_subtask, 'title', v_sub.title, 'task_id', v_task.id, 'task_title', v_task.title,
                       'from', v_sub.scheduled_date, 'to', p_date),
    jsonb_build_object('changes', jsonb_build_array(jsonb_build_object(
      'kind', 'subtask_schedule', 'id', p_subtask, 'before', v_before, 'after', v_after
    )))
  );

  return jsonb_build_object(
    'activity_id', v_activity, 'summary', v_summary, 'changed', true,
    'subtask_id', p_subtask, 'task_id', v_task.id, 'scheduled_date', p_date, 'previous_scheduled_date', v_sub.scheduled_date
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: mcp_complete_task (complete_task)
-- ---------------------------------------------------------------------------
-- Same as checking / unchecking it in the app: completing an unscheduled task
-- also moves it to the end of today (out of its list); with
-- require_subtasks_done on, a task with open subtasks raises SQLSTATE 'SUBOP'
-- ("Finish the subtasks first", tasks_guard_open_subtasks). Reopening keeps
-- its placement.
create or replace function public.mcp_complete_task(
  p_client text,
  p_task uuid,
  p_task_title text,
  p_done boolean default true
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_done boolean := coalesce(p_done, true);
  v_task public.tasks;
  v_today date;
  v_before jsonb;
  v_after jsonb;
  v_moved boolean;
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

  if v_task.done = v_done then
    return jsonb_build_object(
      'changed', false, 'task_id', p_task,
      'summary', public.mcp_quote(v_task.title) || case when v_done then ' is already done' else ' is already open' end
    );
  end if;

  v_before := public.mcp_snapshot('task_completion', p_task);
  v_moved := v_done and v_task.scheduled_date is null;

  if v_moved then
    v_today := public.mcp_today();
    update public.tasks t
       set done = true, done_at = now(), scheduled_date = v_today, list_id = null, position = public.mcp_day_end(v_today)
     where t.id = p_task;
  else
    update public.tasks t
       set done = v_done, done_at = case when v_done then now() end
     where t.id = p_task;
  end if;

  v_after := public.mcp_snapshot('task_completion', p_task);
  v_summary := case when v_done then 'Completed ' else 'Reopened ' end || public.mcp_quote(v_task.title)
    || case when v_moved then ' and moved it to today' else '' end;

  v_activity := public.mcp_log(
    p_client, 'complete_task', v_summary,
    jsonb_build_object('task_id', p_task, 'title', v_task.title, 'done', v_done),
    jsonb_build_object('changes', jsonb_build_array(jsonb_build_object(
      'kind', 'task_completion', 'id', p_task, 'before', v_before, 'after', v_after
    )))
  );

  return jsonb_build_object(
    'activity_id', v_activity, 'summary', v_summary, 'changed', true,
    'task_id', p_task, 'done', v_done, 'moved_to_today', v_moved, 'scheduled_date', v_after ->> 'scheduled_date'
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: mcp_complete_subtask (complete_subtask)
-- ---------------------------------------------------------------------------
-- Checks / unchecks a subtask. The subtasks_sync_parent trigger applies the
-- auto-complete rule to the parent (complete when it was the last open one,
-- reopen a done parent on uncheck) when the user has it on.
create or replace function public.mcp_complete_subtask(
  p_client text,
  p_subtask uuid,
  p_subtask_title text,
  p_done boolean default true
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_done boolean := coalesce(p_done, true);
  v_parent_id uuid;
  v_task public.tasks;
  v_sub public.subtasks;
  v_before jsonb;
  v_after jsonb;
  v_parent_before jsonb;
  v_parent_after jsonb;
  v_changes jsonb;
  v_effect text;
  v_summary text;
  v_activity uuid;
begin
  if v_user is null then
    raise exception 'Not authenticated' using errcode = 'insufficient_privilege';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_user::text));

  select s.task_id into v_parent_id from public.subtasks s where s.id = p_subtask and s.user_id = v_user;
  if not found then
    raise exception 'Subtask not found' using errcode = 'no_data_found';
  end if;
  -- Parent first, the same order as apply_subtask_rule.
  select * into v_task from public.tasks t where t.id = v_parent_id for update;
  select * into v_sub from public.subtasks s where s.id = p_subtask for update;
  perform public.mcp_check_title(v_sub.title, p_subtask_title, 'Subtask');

  if v_sub.done = v_done then
    return jsonb_build_object(
      'changed', false, 'subtask_id', p_subtask,
      'summary', 'Subtask ' || public.mcp_quote(v_sub.title) || case when v_done then ' is already done' else ' is already open' end
    );
  end if;

  v_before := public.mcp_snapshot('subtask_completion', p_subtask);
  v_parent_before := public.mcp_snapshot('task_completion', v_task.id);

  update public.subtasks s set done = v_done where s.id = p_subtask;

  v_after := public.mcp_snapshot('subtask_completion', p_subtask);
  v_parent_after := public.mcp_snapshot('task_completion', v_task.id);
  v_changes := jsonb_build_array(jsonb_build_object(
    'kind', 'subtask_completion', 'id', p_subtask, 'before', v_before, 'after', v_after
  ));
  if v_parent_after is distinct from v_parent_before then
    v_changes := v_changes || jsonb_build_array(jsonb_build_object(
      'kind', 'task_completion', 'id', v_task.id, 'before', v_parent_before, 'after', v_parent_after
    ));
    v_effect := case when (v_parent_after ->> 'done')::boolean then 'completed' else 'reopened' end;
  end if;

  v_summary := case when v_done then 'Completed subtask ' else 'Reopened subtask ' end || public.mcp_quote(v_sub.title)
    || ' of ' || public.mcp_quote(v_task.title)
    || case when v_effect is null then '' else ', which ' || v_effect || ' the task' end;

  v_activity := public.mcp_log(
    p_client, 'complete_subtask', v_summary,
    jsonb_build_object('subtask_id', p_subtask, 'title', v_sub.title, 'task_id', v_task.id, 'task_title', v_task.title,
                       'done', v_done, 'parent', v_effect),
    jsonb_build_object('changes', v_changes)
  );

  return jsonb_build_object(
    'activity_id', v_activity, 'summary', v_summary, 'changed', true,
    'subtask_id', p_subtask, 'task_id', v_task.id, 'done', v_done, 'parent_effect', v_effect
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: mcp_update_task (update_task)
-- ---------------------------------------------------------------------------
-- Renames a task (p_title, trimmed; null keeps it) and/or changes its notes:
-- p_notes_mode 'replace' sets p_notes / p_notes_text, 'append' adds p_notes'
-- blocks after the existing ones (and p_notes_text as new lines), null leaves
-- them. The client converts markdown to the editor's Tiptap JSON and derives
-- notes_text like the app (notesToText). Only this task, never its series.
create or replace function public.mcp_update_task(
  p_client text,
  p_task uuid,
  p_task_title text,
  p_title text default null,
  p_notes jsonb default null,
  p_notes_text text default '',
  p_notes_mode text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_task public.tasks;
  v_title text;
  v_notes jsonb;
  v_text text;
  v_new jsonb := case when jsonb_typeof(p_notes) = 'object' then p_notes end;
  v_before jsonb;
  v_after jsonb;
  v_parts text[] := '{}';
  v_summary text;
  v_activity uuid;
begin
  if v_user is null then
    raise exception 'Not authenticated' using errcode = 'insufficient_privilege';
  end if;
  if p_title is not null and btrim(p_title) = '' then
    raise exception 'A task needs a title' using errcode = 'invalid_parameter_value';
  end if;
  if p_notes_mode is not null and p_notes_mode not in ('replace', 'append') then
    raise exception 'Unknown notes mode' using errcode = 'invalid_parameter_value';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_user::text));

  select * into v_task from public.tasks t where t.id = p_task and t.user_id = v_user for update;
  if not found then
    raise exception 'Task not found' using errcode = 'no_data_found';
  end if;
  perform public.mcp_check_title(v_task.title, p_task_title);

  v_title := coalesce(btrim(p_title), v_task.title);
  v_notes := v_task.notes;
  v_text := v_task.notes_text;
  if p_notes_mode = 'replace' then
    v_notes := v_new;
    v_text := coalesce(p_notes_text, '');
  elsif p_notes_mode = 'append' and v_new is not null then
    v_notes := case
      when jsonb_typeof(v_task.notes -> 'content') = 'array' and jsonb_typeof(v_new -> 'content') = 'array'
        then jsonb_set(v_task.notes, '{content}', (v_task.notes -> 'content') || (v_new -> 'content'))
      else v_new
    end;
    v_text := btrim(concat_ws(E'\n', nullif(v_task.notes_text, ''), nullif(p_notes_text, '')));
  end if;

  if v_title = v_task.title and v_notes is not distinct from v_task.notes and v_text = v_task.notes_text then
    return jsonb_build_object('changed', false, 'task_id', p_task, 'summary', 'Nothing to change on ' || public.mcp_quote(v_task.title));
  end if;

  v_before := public.mcp_snapshot('task_content', p_task);
  update public.tasks t set title = v_title, notes = v_notes, notes_text = v_text where t.id = p_task;
  v_after := public.mcp_snapshot('task_content', p_task);

  if v_title <> v_task.title then
    v_parts := v_parts || ('Renamed ' || public.mcp_quote(v_task.title) || ' to ' || public.mcp_quote(v_title));
  end if;
  if v_notes is distinct from v_task.notes or v_text <> v_task.notes_text then
    v_parts := v_parts || (
      case when p_notes_mode = 'append' then 'Added to the notes of ' else 'Replaced the notes of ' end
      || public.mcp_quote(v_title)
    );
  end if;
  v_summary := array_to_string(v_parts, '; ');

  v_activity := public.mcp_log(
    p_client, 'update_task', v_summary,
    jsonb_build_object('task_id', p_task, 'title', v_title, 'previous_title', v_task.title, 'notes', p_notes_mode),
    jsonb_build_object('changes', jsonb_build_array(jsonb_build_object(
      'kind', 'task_content', 'id', p_task, 'before', v_before, 'after', v_after
    )))
  );

  return jsonb_build_object(
    'activity_id', v_activity, 'summary', v_summary, 'changed', true,
    'task_id', p_task, 'title', v_title, 'notes_changed', p_notes_mode
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: mcp_save_summary_template (save_summary_template)
-- ---------------------------------------------------------------------------
-- Creates a summary format, or replaces the instructions of the one with the
-- same name (case-insensitive; the new spelling of the name wins).
create or replace function public.mcp_save_summary_template(
  p_client text,
  p_name text,
  p_instructions text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_name text := btrim(coalesce(p_name, ''));
  v_instructions text := btrim(coalesce(p_instructions, ''));
  v_template public.summary_templates;
  v_id uuid;
  v_before jsonb;
  v_summary text;
  v_activity uuid;
begin
  if v_user is null then
    raise exception 'Not authenticated' using errcode = 'insufficient_privilege';
  end if;
  if char_length(v_name) not between 1 and 80 then
    raise exception 'Give the format a name of up to 80 characters' using errcode = 'invalid_parameter_value';
  end if;
  if char_length(v_instructions) not between 1 and 4000 then
    raise exception 'Instructions must be 1 to 4000 characters' using errcode = 'invalid_parameter_value';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_user::text));

  select * into v_template from public.summary_templates m
   where m.user_id = v_user and lower(m.name) = lower(v_name)
   for update;

  if found then
    if v_template.name = v_name and v_template.instructions = v_instructions then
      return jsonb_build_object('changed', false, 'template_id', v_template.id, 'name', v_name,
                                'summary', 'The summary format ' || public.mcp_quote(v_name) || ' already says that');
    end if;
    v_id := v_template.id;
    v_before := public.mcp_snapshot('template', v_id);
    update public.summary_templates m set name = v_name, instructions = v_instructions where m.id = v_id;
    v_summary := 'Updated the summary format ' || public.mcp_quote(v_name);
  else
    insert into public.summary_templates (user_id, name, instructions)
    values (v_user, v_name, v_instructions)
    returning id into v_id;
    v_summary := 'Saved the summary format ' || public.mcp_quote(v_name);
  end if;

  v_activity := public.mcp_log(
    p_client, 'save_summary_template', v_summary,
    jsonb_build_object('template_id', v_id, 'name', v_name),
    jsonb_build_object('changes', jsonb_build_array(jsonb_build_object(
      'kind', 'template', 'id', v_id, 'before', v_before, 'after', public.mcp_snapshot('template', v_id)
    )))
  );

  return jsonb_build_object(
    'activity_id', v_activity, 'summary', v_summary, 'changed', true,
    'template_id', v_id, 'name', v_name, 'created', v_before is null
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
-- The helpers are executable by `authenticated` because the RPCs run as the
-- caller (SECURITY INVOKER); calling one directly only reads or changes the
-- caller's own rows (RLS).

revoke execute on function public.mcp_norm_title(text) from public, anon;
revoke execute on function public.mcp_check_title(text, text, text) from public, anon;
revoke execute on function public.mcp_quote(text) from public, anon;
revoke execute on function public.mcp_day_label(date) from public, anon;
revoke execute on function public.mcp_ts(timestamptz) from public, anon;
revoke execute on function public.mcp_today() from public, anon;
revoke execute on function public.mcp_day_end(date) from public, anon;
revoke execute on function public.mcp_list_end(uuid) from public, anon;
revoke execute on function public.mcp_list_or_default(uuid) from public, anon;
revoke execute on function public.mcp_snapshot(text, uuid) from public, anon;
revoke execute on function public.mcp_restore(text, uuid, jsonb) from public, anon;
revoke execute on function public.mcp_log(text, text, text, jsonb, jsonb) from public, anon;
revoke execute on function public.mcp_undo(uuid) from public, anon;
revoke execute on function public.mcp_create_task(text, text, date, uuid, jsonb, text, text[]) from public, anon;
revoke execute on function public.mcp_add_subtask(text, uuid, text, text, date, jsonb, text) from public, anon;
revoke execute on function public.mcp_place_task(text, text, uuid, text, date, uuid) from public, anon;
revoke execute on function public.mcp_schedule_subtask(text, uuid, text, date) from public, anon;
revoke execute on function public.mcp_complete_task(text, uuid, text, boolean) from public, anon;
revoke execute on function public.mcp_complete_subtask(text, uuid, text, boolean) from public, anon;
revoke execute on function public.mcp_update_task(text, uuid, text, text, jsonb, text, text) from public, anon;
revoke execute on function public.mcp_save_summary_template(text, text, text) from public, anon;

grant execute on function public.mcp_norm_title(text) to authenticated;
grant execute on function public.mcp_check_title(text, text, text) to authenticated;
grant execute on function public.mcp_quote(text) to authenticated;
grant execute on function public.mcp_day_label(date) to authenticated;
grant execute on function public.mcp_ts(timestamptz) to authenticated;
grant execute on function public.mcp_today() to authenticated;
grant execute on function public.mcp_day_end(date) to authenticated;
grant execute on function public.mcp_list_end(uuid) to authenticated;
grant execute on function public.mcp_list_or_default(uuid) to authenticated;
grant execute on function public.mcp_snapshot(text, uuid) to authenticated;
grant execute on function public.mcp_restore(text, uuid, jsonb) to authenticated;
grant execute on function public.mcp_log(text, text, text, jsonb, jsonb) to authenticated;
grant execute on function public.mcp_undo(uuid) to authenticated;
grant execute on function public.mcp_create_task(text, text, date, uuid, jsonb, text, text[]) to authenticated;
grant execute on function public.mcp_add_subtask(text, uuid, text, text, date, jsonb, text) to authenticated;
grant execute on function public.mcp_place_task(text, text, uuid, text, date, uuid) to authenticated;
grant execute on function public.mcp_schedule_subtask(text, uuid, text, date) to authenticated;
grant execute on function public.mcp_complete_task(text, uuid, text, boolean) to authenticated;
grant execute on function public.mcp_complete_subtask(text, uuid, text, boolean) to authenticated;
grant execute on function public.mcp_update_task(text, uuid, text, text, jsonb, text, text) to authenticated;
grant execute on function public.mcp_save_summary_template(text, text, text) to authenticated;
