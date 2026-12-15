-- Daily Map best-times board for Conduit (Supabase Postgres).
-- Evan: run this once in the Supabase SQL editor for the same
-- project as supabase-migration.sql. No new env vars — the server
-- reuses SUPABASE_URL + SUPABASE_SERVICE_KEY. Safe to re-run.
--
-- Until this runs, GET/POST /api/daily answer 503
-- daily_board_unavailable and the client degrades gracefully:
-- the daily map still plays (it is derived client-side from the
-- UTC date seed, identical for every player) and finishes still
-- record a local best on the device; only the shared board waits.
--
-- Why a new table instead of reusing an existing one:
--   * map_times.map_code FKs to a published maps row — a synthetic
--     daily map row would pollute the community browser.
--   * The JSONBin score store caps at 64 levels total, so a
--     board-per-day there would crowd out real levels within
--     weeks, and it has no per-day reset.
-- One row per submitted time; the server reads fastest-first and
-- keeps each player's best for the board. Old days are kept, so
-- past boards stay readable (GET /api/daily?date=YYYY-MM-DD).

create table if not exists public.daily_times (
  id           bigint generated always as identity primary key,
  day          date not null,
  player_name  text not null default 'anonymous',
  time_seconds double precision not null
               check (time_seconds >= 15 and time_seconds <= 86400),
  created_at   timestamptz not null default now()
);

create index if not exists daily_times_day_time_idx
  on public.daily_times (day, time_seconds asc);

alter table public.daily_times enable row level security;
-- No policies on purpose: only the service key (which bypasses RLS)
-- may touch this table, and it lives only in Render env vars —
-- same as maps / map_times.

-- Optional housekeeping (manual, only if the table ever grows
-- unwieldy — a day of submissions is tiny):
--   delete from public.daily_times where day < current_date - 365;
