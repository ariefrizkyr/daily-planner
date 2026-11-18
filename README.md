# Daily Planner

A calm, lightweight daily planner. Empty your head into lists on the left (starting with **Brain Dump**), then drag tasks onto day columns on the right.

Next.js 16 (App Router, Cache Components) · React 19 · Tailwind v4 · Supabase (Google SSO, Postgres + RLS) · Tiptap · dnd-kit.

## Features

- **Lists panel**: a per-user default *Brain Dump* list (cannot be renamed or deleted) plus your own lists with an emoji and a soft colour. The panel shows the selected list's unscheduled tasks.
- **A task is either in a list or on a day, never both.** Only unscheduled tasks belong to a list; scheduling a task takes it out of its list (`list_id` is null), and unscheduling files it into a list (the list panel you drop it on, the list picked in the menu, or Brain Dump for rollover). Deleting a list deletes its unscheduled tasks; scheduled tasks are unaffected.
- **Days**: horizontally scrolling day columns (snap scrolling, today at the left edge) that load two more weeks whenever you approach either edge. Each column has an "Add a task" row and a done/total count.
- **Drag and drop** between lists and days and within them (mouse, long-press on touch, keyboard via the grip handle), with fractional positions and optimistic updates. Every card also has a **⋯** menu (Today, Tomorrow, pick a date, any list, open details, and a two-step *Delete*: tap, then "Tap again to delete"; repeating tasks then ask *This task only / All future*).
- **Completing** a task turns it soft green without striking it through. Checking an *unscheduled* task completes it and moves it out of its list to today.
- **Task details**: a centered modal (full-screen sheet on mobile) with title, rich-text notes (bold, italic, underline, strike, nested bullet/numbered lists with Tab/Shift+Tab, links with ⌘/Ctrl+K), subtasks (reorderable, with a `2/5` progress badge on the card), list (unscheduled tasks) or date with *Unschedule to…*, repeat and a two-step delete.
- **Rollover**: manual ("Close day" on today, with a preview) or automatic (on load/focus). Rolled-over tasks show `↻ n`; at 3 or more the task details gently ask whether the task is still relevant.
- **Repeating tasks**: daily, weekdays, weekly on chosen days, monthly, or every N days/weeks/months, with an optional end date.
- **Search & filter**: press `/` to search titles, notes and subtask titles. Filter by status, list, has-subtasks, recurring, date range or unscheduled. The state is mirrored in the URL.
- **Mobile**: a Lists | Days tab bar, one full-width day at a time with a week strip, a full-screen task sheet, 16px inputs and 44px tap targets.
- **Theme**: System / Light / Dark (warm paper / soft charcoal, sage accent).

## Setup

1. **Install**: `npm install`
2. **Supabase project**: create one at [supabase.com](https://supabase.com).
3. **Database**: apply the migrations in `supabase/migrations/` in order, either with `supabase db push` (Supabase CLI, linked project) or by pasting each file into the SQL editor. `0001_init.sql` creates the tables, RLS policies, triggers and RPCs, and backfills existing users. `0002_task_list_nullable.sql` makes `tasks.list_id` nullable for scheduled tasks (data fix, then the `tasks_list_xor_scheduled` check) and updates the triggers, policies and RPCs accordingly.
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

The app then skips auth (the proxy doesn't gate, and a fake "Demo User" is shown). It uses the in-memory `localStore`, which persists to `localStorage` and is seeded with sample lists, tasks, subtasks and repeating tasks. The demo store implements the same rules as the database: rollover, check-moves-to-today, recurrence and search. In the account menu, *Reset demo data* clears it.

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
    rules.ts                  shared planner rules (containers, ordering, completion, rollover plan)
    dates.ts                  calendar-day math in the user's timezone
    recurrence.ts             repeat config ↔ RRULE, occurrences (rrule lib)
    search.ts, notes.ts, position.ts
  hooks/planner/              client state: reducer + external store, optimistic actions, provider
  components/
    planner/                  shell, top bar, list panel, days board, cards, dnd, settings
    task/                     details modal, Tiptap notes editor, subtasks, repeat picker
    search/                   search box, results, filters
    ui/                       popover, date picker, buttons, toaster
```

- **Auth with Cache Components**: `page.tsx` is synchronous and renders a static skeleton. The request-time session read (`cookies()`) happens in `PlannerGate` inside `<Suspense>`, so the route is partially prerendered. In demo mode the page is fully static.
- **State**: `PlannerProvider` holds a tiny external store (`useSyncExternalStore`) so actions can read the latest state synchronously. Mutations are applied optimistically and rolled back with a toast on error. Positions are floats (midpoint of the neighbours), and a container is re-spread only when the gap runs out.
- **Dates**: all dates are `date` / `YYYY-MM-DD`, never shifted timestamps. "Today" is the user's local date in `user_settings.timezone`, shifted back by `rollover_time`. So with "day ends at 04:00", 01:30 still counts as yesterday. It is computed after mount (no hydration mismatch), every minute, and on focus. The timezone is taken from the browser on first login.
- **Rollover**: `rollover_open_tasks(p_user, p_dry_run)` (plpgsql, security invoker + RLS, `pg_advisory_xact_lock` per user).
  - *Manual*: "Close day" moves open tasks on days ≤ today to tomorrow, or to Brain Dump.
  - *Auto*: on load and focus, open tasks on days that have ended move to today (or Brain Dump). This runs at most once per planner day, tracked by `last_rollover_date`.
  - Moving to the next day keeps `list_id` null; moving to Brain Dump unschedules the task into the default list.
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
