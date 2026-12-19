-- Daily Map board hardening: one best time per player per day.
-- Evan: run this once in the Supabase SQL editor for the same
-- project as supabase-migration-daily.sql, AFTER that migration
-- (daily_times must exist; it is live). Safe to re-run.
--
-- Why: the board used to append every submission and read the
-- fastest 500 raw rows before keeping each player's best, so
-- 500 spam rows under one name could push every other player
-- off the board. The server now upserts through
-- upsert_daily_time() below and pages its read until it holds
-- 50 distinct players, so the board is already spam-proof
-- before this runs — this migration makes the storage itself
-- one-row-per-player so the table cannot grow spam at all.
-- Until it runs, the server detects the missing RPC and falls
-- back to appending (degrades gracefully, board still correct).
--
-- What it does, in order:
--   1. Deletes duplicate rows, keeping each (day, lower(name))
--      player's fastest time (earliest submission wins ties).
--   2. Adds player_name_key = lower(player_name) as a generated
--      column with a unique index on (day, player_name_key), so
--      'Yaya' and 'yaya' are one runner in storage, matching
--      the board's case-insensitive dedupe.
--   3. Adds check (char_length(player_name) <= 24), mirroring
--      the API's name cap at the database boundary.
--   4. Creates upsert_daily_time(day, name, time): inserts, or
--      replaces the stored row only when the new time is
--      faster. A slower resubmit changes nothing.

begin;

-- 1. Keep only the best row per (day, lower(player_name)).
delete from public.daily_times d
using (
  select id,
         row_number() over (
           partition by day, lower(player_name)
           order by time_seconds asc, created_at asc, id asc
         ) as rn
  from public.daily_times
) ranked
where d.id = ranked.id and ranked.rn > 1;

-- 2. Case-insensitive identity, unique per day.
alter table public.daily_times
  add column if not exists player_name_key text
  generated always as (lower(player_name)) stored;

create unique index if not exists daily_times_day_player_key_idx
  on public.daily_times (day, player_name_key);

-- 3. Name length cap at the DB boundary (API already enforces).
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'daily_times_player_name_len'
      and conrelid = 'public.daily_times'::regclass
  ) then
    alter table public.daily_times
      add constraint daily_times_player_name_len
      check (char_length(player_name) <= 24);
  end if;
end $$;

-- 4. Best-time upsert. security definer is unnecessary (the
-- service key calls it and bypasses RLS); keep it invoker and
-- lock execution down to the service role.
create or replace function public.upsert_daily_time(
  p_day date,
  p_player_name text,
  p_time_seconds double precision
) returns void
language sql
as $$
  insert into public.daily_times (day, player_name, time_seconds)
  values (p_day, p_player_name, p_time_seconds)
  on conflict (day, player_name_key) do update
    set player_name = excluded.player_name,
        time_seconds = excluded.time_seconds,
        created_at = now()
    where excluded.time_seconds < public.daily_times.time_seconds;
$$;

revoke all on function public.upsert_daily_time(date, text, double precision)
  from public, anon, authenticated;
grant execute on function public.upsert_daily_time(date, text, double precision)
  to service_role;

commit;
