# Planner

A calm, lightweight daily planner. Empty your head into lists on the left (starting with **Brain Dump**), then drag tasks onto day columns on the right.

Next.js 16 (App Router, Cache Components) · React 19 · Tailwind v4 · Supabase (Google SSO, Postgres + RLS) · Tiptap · dnd-kit.

## Features

- **Lists panel**: a per-user default *Brain Dump* list (cannot be renamed or deleted) plus your own lists with an emoji and a soft colour. The panel shows the selected list's unscheduled tasks.
- **A task is either in a list or on a day, never both.** Only unscheduled tasks belong to a list; scheduling a task takes it out of its list (`list_id` is null), and unscheduling files it into a list (the list panel you drop it on, the list picked in the menu, or Brain Dump for rollover). Deleting a list deletes its unscheduled tasks; scheduled tasks are unaffected.
- **Days**: horizontally scrolling day columns (snap scrolling, today at the left edge) that load two more weeks whenever you approach either edge. Each column has an "Add a task" row and a done/total count.
- **Drag and drop** between lists and days and within them (mouse, long-press on touch, keyboard via the grip handle), with fractional positions and optimistic updates. Every card also has a **⋯** menu (Today, Tomorrow, pick a date, any list, open details, and a two-step *Delete*: tap, then "Tap again to delete"; repeating tasks then ask *This task only / All future*). **Right-clicking** a card (or Shift+F10 / the menu key on a focused card) opens the same menu at the pointer; fields and the card's subtask rows keep the browser's own menu, and touch uses **⋯** (long-press stays the drag).
- **Nest by dragging**: drop a task on another task and the pointer position inside the target card decides: the top quarter inserts above (a thin accent line), the bottom quarter inserts below, and the middle half **nests** it as a subtask (a soft ring and an "Add as subtask" label). The task's title and done state become a new subtask, its notes are appended to the parent's notes under a bold title line (nothing is added when it has no notes), its own subtasks are flattened into the parent's, and the task is deleted. Repeating tasks can't be nested (the drop is refused with a toast). On touch the same zones work with the long-press drag, and the **⋯** menu has *Make subtask of…*, a searchable list of open tasks.
- **Subtasks on the card**: a chevron next to the `2/5` progress expands the subtask list (remembered per task, collapsed by default). Rows have a check (no need to open the modal) and a grip that appears on hover or focus (always visible on touch). Drag a row inside the card to reorder, **out onto a day, the list panel, between tasks or an empty column to promote it** to a task at that spot, or onto the middle of another task to move it there. The details modal has the same reordering plus a *Promote to task* button on each row (Today, a date, or a list).
- **Undo**: Cmd/Ctrl+Z reverts the latest change (a stack of the last 30) unless focus is in a text field or the notes editor, where the browser's own text undo applies. A small toast with an **Undo** button (about 6 s, paused on hover and focus, announced politely) follows deleting a task or subtask, nesting, promoting, moving a subtask, moving a task to another day/list/Brain Dump (drag or menu), Close day / rollover and completing a list task into today. Checks and in-column reorders are quiet but still on the stack. There is no redo. Undo history lives in memory and ends with the page.
- **Completing** a task turns it soft green without striking it through. Checking an *unscheduled* task completes it and moves it out of its list to today.
- **Task details**: a centered modal (full-screen sheet on mobile) with title, rich-text notes (bold, italic, underline, strike, nested bullet/numbered lists with Tab/Shift+Tab, links with ⌘/Ctrl+K), subtasks (reorderable, with a `2/5` progress badge on the card), list (unscheduled tasks) or date with *Unschedule to…*, repeat and a two-step delete.
- **Rollover**: "Close day" on today is always there (with a preview: "3 open tasks → Mon 24 Nov (next working day)"). *Auto rollover* (off by default) also closes ended days on load/focus, skipping days you already closed by hand. Open tasks move to the *next day*, the *next working day* or *Brain Dump*. Rolled-over tasks show `↻ n`; at 3 or more the task details gently ask whether the task is still relevant.
- **Work days**: pick your work days in Settings (Mon–Fri by default). They drive the "Work days" repeat, the "next working day" rollover, and a slightly muted header on days off. **Show work days only** (off by default, right below the work days in Settings) hides the other days from the board and the mobile day strip: the day arrows, the *Today* button and the week jumps skip them (a hidden target lands on the next visible day; a week jump on the week's first visible day). Tasks on hidden days aren't lost: the column before them shows a small muted note such as "+2 on Sat–Sun", and opening a search hit on a hidden day scrolls to the next visible day and offers "Show all days" in a toast. Focus mode ignores the setting.
- **Week starts on**: any weekday (Monday by default) in Settings. Every calendar follows it: the date picker (header labels, first column, leading/trailing days), the work-day and repeat weekday chips, and the date pickers of the filter range and the repeat end. In the picker, arrows move by day/week, Home/End jump to the start/end of the week, PageUp/PageDown change the month (Shift: year). The day board and the mobile day strip scroll by day (by visible day with *Show work days only*) and don't depend on it.
- **Repeating tasks**: daily, work days, weekly on chosen days, monthly, or every N days/weeks/months, with an optional end date. "Work days" saves the days you have at that moment; changing the setting later doesn't rewrite existing series.
- **Focus mode**: the *Focus* button in the header shows only today, in one calm centered column (add, check, reorder, ⋯ menu, details, Close day all work as usual). *Exit focus* (top right) or Esc leaves it. It survives a refresh (`?focus=1` + localStorage). *Quick dump* (button or `Q`) files a thought as an unscheduled task in a list (Brain Dump by default, the last choice is remembered) without putting it on today.
- **Search & filter**: press `/` to search titles, notes and subtask titles. Filter by status, list, has-subtasks, recurring, date range or unscheduled. The state is mirrored in the URL.
- **Mobile**: a Lists | Days tab bar, one full-width day at a time with a week strip, a full-screen task sheet, 16px inputs and 44px tap targets.
- **Theme**: System / Light / Dark (warm paper / soft charcoal, sage accent).

## Setup

1. **Install**: `npm install`
2. **Supabase project**: create one at [supabase.com](https://supabase.com).
3. **Database**: apply the migrations in `supabase/migrations/` in order, either with `supabase db push` (Supabase CLI, linked project) or by pasting each file into the SQL editor. `0001_init.sql` creates the tables, RLS policies, triggers and RPCs, and backfills existing users. `0002_task_list_nullable.sql` makes `tasks.list_id` nullable for scheduled tasks (data fix, then the `tasks_list_xor_scheduled` check) and updates the triggers, policies and RPCs accordingly. `0003_workdays_rollover.sql` adds `work_days`, `auto_rollover` (backfilled from the old `rollover_mode`, which it drops) and `last_closed_date`, allows the `next_working_day` destination, and replaces `rollover_open_tasks` with a 3-argument version. `0004_nest_promote.sql` adds the RPCs `nest_task`, `promote_subtask`, `move_subtask` and the undo helpers `restore_task`, `restore_subtask`, `restore_rollover`, and extends `rollover_open_tasks` so it also returns the tasks it moved (without 0004 everything still works, but Close day can't be undone). `0005_week_start.sql` adds `user_settings.week_start` (ISO weekday 1–7, default 1, with a check constraint); without it the planner still loads (Monday weeks) but saving the setting fails with an error toast. `0006_work_days_only.sql` adds `user_settings.work_days_only` (boolean, default false), the "Show work days only" display setting; without it the planner shows every day and saving the setting fails with an error toast.
4. **Google sign-in**:
   - In Google Cloud Console create an OAuth client (type *Web application*). Add the Authorized redirect URI `https://<project-ref>.supabase.co/auth/v1/callback`.
   - In Supabase → Authentication → Providers → Google, enable the provider and paste the client ID and secret.
   - In Supabase → Authentication → URL Configuration, set the Site URL (e.g. `http://localhost:3000`) and add `http://localhost:3000/auth/callback` (plus your production `https://your-domain/auth/callback`) to the Redirect URLs.
5. **Environment**: copy `.env.example` to `.env.local` and fill in:

   | Variable | Description |
   | --- | --- |
   | `NEXT_PUBLIC_SUPABASE_URL` | Project URL (Settings → API) |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | anon / publishable key |
   | `NEXT_PUBLIC_DEMO_MODE` | optional, `1` = demo mode (see below) |

6. `npm run dev` and open http://localhost:3000.

## Demo mode (no Google login)

```bash
NEXT_PUBLIC_DEMO_MODE=1 npm run dev
```

The app then skips auth (the proxy doesn't gate, and a fake "Demo User" is shown). It uses the in-memory `localStore`, which persists to `localStorage` and is seeded with sample lists, tasks, subtasks and repeating tasks. The demo store implements the same rules as the database: rollover, check-moves-to-today, recurrence, nesting, promoting, restoring (undo) and search. In the account menu, *Reset demo data* clears it.

`NEXT_PUBLIC_*` variables are inlined at build time. **A production build made without `NEXT_PUBLIC_DEMO_MODE=1` contains no demo code path**: the demo store is behind a dynamic import that's dead code in that build. Never set it on a real deployment.

## Architecture

```
src/
  proxy.ts                    session refresh + gating (Next 16's "middleware")
  app/
    page.tsx                  sync page: <Suspense> around PlannerGate
    planner-gate.tsx          async server component: reads the session, renders the client app
    login/                    Google sign-in
    auth/callback/route.ts    exchangeCodeForSession
  lib/
    supabase/{client,server}.ts   browser / server Supabase clients (never shared)
    data/store.ts             PlannerStore interface (the only data-access API)
    data/supabase-store.ts    real adapter (PostgREST + RPCs)
    data/local-store.ts       demo adapter (memory + localStorage) + seed.ts
    rules.ts                  shared planner rules (containers, ordering, completion, nesting, rollover plan)
    drop-intent.ts            drop zones and the explicit drop intent (before / after / nest / end)
    dates.ts                  calendar-day math in the user's timezone
    recurrence.ts             repeat config ↔ RRULE, occurrences (rrule lib)
    search.ts, notes.ts, position.ts, browser.ts (URL/keyboard helpers)
  hooks/planner/              client state: reducer + external store, optimistic actions, provider
  components/
    planner/                  shell, top bar, list panel, days board, focus view, quick dump, cards, dnd, settings
    task/                     details modal, Tiptap notes editor, subtasks, repeat picker
    search/                   search box, results, filters
    ui/                       popover, date picker, buttons, toaster
```

- **Auth with Cache Components**: `page.tsx` is synchronous and renders a static skeleton. The request-time session read (`cookies()`) happens in `PlannerGate` inside `<Suspense>`, so the route is partially prerendered. In demo mode the page is fully static.
- **State**: `PlannerProvider` holds a tiny external store (`useSyncExternalStore`) so actions can read the latest state synchronously. Mutations are applied optimistically and rolled back with a toast on error. Positions are floats (midpoint of the neighbours), and a container is re-spread only when the gap runs out.
- **Drop intents**: `collisionDetection` (`components/planner/drop-collision.ts`) turns the pointer position into one explicit intent, `{ kind: 'before' | 'after' | 'nest', targetId }` (or `end` for an empty column, `subBefore` / `subAfter` for subtask rows), and returns it as the collision's `data`. The card under the pointer is split into 25 / 50 / 25 % zones (edges at least 10 px; cards under 44 px use 30 / 40 / 30); between cards the column slot is used. The drop indicator (`drop-indicator.ts`, a tiny external store so only the target re-renders) and `onDragEnd` read the same intent, so the preview is exactly what the drop does. Cards don't shuffle while dragging (`noShift`). Keyboard drags have no pointer: they only reorder (nesting has the ⋯ menu). Positions are still the midpoint of the neighbours (`slotPosition`).
- **Nest / promote / move subtask**: `nest_task(p_task, p_parent, p_notes, p_notes_text)` runs in one transaction (new subtask, flattened subtasks, parent notes, delete); the client merges the notes (`appendNestedNotes`) and passes the result. `promote_subtask(p_subtask, p_scheduled_date, p_list_id, p_position)` creates the task (a date means no list, otherwise a list or Brain Dump) and deletes the subtask. `move_subtask(p_subtask, p_parent, p_position)` reparents. All are `SECURITY INVOKER` (RLS plus explicit `auth.uid()` ownership checks), take the per-user advisory lock and are granted to `authenticated` only. The demo store applies the same rules (`planNest`, recurring rejection, placement normalisation).
- **Undo**: `hooks/planner/undo.ts` is a stack of `{ label, undo }` (max 30). Each action records its entry only after the change was saved, with a snapshot of what it touched: previous day/list/position (and series link) for moves, `done`/placement for checks, the full task with its subtasks for delete and nest (re-inserted with the **original ids** by `restore_task`, which also removes the created subtasks and reverts the parent's notes), the original subtask row plus the promoted task's id for promote (`restore_subtask`), the previous parent and position for reparenting, and for Close day / rollover the moved tasks' previous date/list/position/`rolled_over_count` plus the previous `last_closed_date` / `last_rollover_date` (returned by `rollover_open_tasks`, restored atomically by `restore_rollover`). Undo is optimistic like the action and reports an error toast if it fails.
- **Dates**: all dates are `date` / `YYYY-MM-DD`, never shifted timestamps. "Today" is the user's local date in `user_settings.timezone`, shifted back by `rollover_time`. So with "day ends at 04:00", 01:30 still counts as yesterday. It is computed after mount (no hydration mismatch), every minute, and on focus. The timezone is taken from the browser on first login.
- **Rollover**: `rollover_open_tasks(p_user, p_dry_run, p_manual)` (plpgsql, security invoker + RLS, `pg_advisory_xact_lock` per user).
  - *Manual* (`p_manual = true`, the "Close day" button, regardless of the auto setting): open tasks on days ≤ today move to the destination computed from today, and `last_closed_date` becomes today.
  - *Auto* (`p_manual = false`, on load and focus): a no-op unless `auto_rollover` is on. It runs at most once per planner day (`last_rollover_date`) and closes every ended day (< today) that is after `last_closed_date`, so a day you closed by hand is never closed again. The destination is computed from yesterday, so tasks from several missed days all land on today (next day), the first work day from today on (next working day), or Brain Dump.
  - *Next working day* is the first date after the closed day whose ISO weekday is in `work_days` (`nextWorkingDay` in `dates.ts`, the same loop in SQL).
  - Moving to a day keeps `list_id` null; moving to Brain Dump unschedules the task into the default list.
  - Each moved task gets `rolled_over_count + 1`. Recurring instances never roll; they are labelled *missed*.
  - A dry run does the real work, then raises a custom SQLSTATE that an inner `BEGIN … EXCEPTION` block catches. The changes roll back but the computed JSON survives, and it feeds the "Close day" preview.
- **List placement**: the check `(scheduled_date is null) = (list_id is not null)` enforces the list-or-day rule. A `tasks_normalize_placement` trigger clears `list_id` when a task is scheduled and files list-less unscheduled tasks into Brain Dump, so older clients keep working; the app sends the right shape itself (`placementPatch`, `completionPatch`, `planRollover` in `rules.ts`), and the demo store asserts it.
- **Recurrence**: `recurrences` stores the rule (`FREQ/INTERVAL/BYDAY/BYMONTHDAY`), `dtstart`, `until`, `exdates` and the task template. Its `list_id` is only a template default; instances are scheduled and therefore have no list.
  - `materialize_recurrences(p_from, p_to)` creates instances in SQL for the visible window, from today onwards. It is idempotent via `UNIQUE(recurrence_id, scheduled_date)` and `ON CONFLICT DO NOTHING`.
  - Moving an instance off its day detaches it from the series and records an exdate (trigger). Deleting "this only" also records an exdate. "All future" ends the series and deletes the open future instances.
  - Content edits ask *This task only / This and future*. The second option updates the template and the open future instances. Changing the rule always applies from this occurrence on.
  - The demo store computes the same occurrences with the `rrule` library.
- **Search**: `search_tasks(q, filters…)` does a case-insensitive `ILIKE` on title, `notes_text` and subtask titles (wildcards escaped), combined with the filters and protected by RLS. The list filter only matches unscheduled tasks (scheduled ones have no list); results show the list for unscheduled tasks and the date otherwise. Notes are stored as Tiptap JSON (`notes`) plus derived plain text (`notes_text`).
- **Security**: RLS on every table (`auth.uid() = user_id`, plus ownership checks on referenced list/task/recurrence; a null `list_id` passes). Notes render only through Tiptap; links are restricted to http(s)/mailto and open in a new tab with `rel="noopener noreferrer nofollow"`. There are no native `confirm`/`alert`/`prompt` dialogs.
