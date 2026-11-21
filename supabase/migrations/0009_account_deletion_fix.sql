-- Account deletion fix.
--   Deleting an auth user cascades to their subtasks. That runs the
--   subtasks_sync_parent trigger as GoTrue's own database role, which may not execute
--   apply_subtask_rule (granted to `authenticated` only), so "Database error deleting
--   user" aborted the whole deletion. The rule only matters for a signed-in user's own
--   edits: skip it when the statement has no JWT subject (a cascade, an admin or a
--   maintenance session). Reads the setting directly instead of auth.uid(), which that
--   role may not be allowed to call either.
-- Safe to re-run: create or replace.

create or replace function public.subtasks_sync_parent()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(current_setting('app.skip_subtask_guard', true), '') = 'on' then
    return null;
  end if;
  if coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
              nullif(current_setting('request.jwt.claims', true), '')) is null then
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
