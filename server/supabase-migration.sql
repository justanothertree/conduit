-- Community maps schema for Conduit (Supabase Postgres).
-- Evan: run this once in the Supabase SQL editor for the dedicated
-- project, then set SUPABASE_URL + SUPABASE_SERVICE_KEY in the
-- Render service env. The server is the only client (service key);
-- RLS is enabled with no public policies, so the anon/public key
-- can read and write nothing.

create table if not exists public.maps (
  code        text primary key,
  title       text not null,
  author      text not null default 'anonymous',
  json        jsonb not null,
  route_tiles double precision not null default 0,
  plays       integer not null default 0,
  hidden      boolean not null default false,
  needs_review boolean not null default false,
  mode        text not null default 'adventure'
              check (mode in ('adventure', 'race', 'boss')),
  created_at  timestamptz not null default now()
);

create table if not exists public.map_times (
  id           bigint generated always as identity primary key,
  map_code     text not null references public.maps(code) on delete cascade,
  player_name  text not null default 'anonymous',
  time_seconds double precision not null,
  created_at   timestamptz not null default now()
);

create index if not exists maps_created_at_idx
  on public.maps (created_at desc) where not hidden;
create index if not exists maps_plays_idx
  on public.maps (plays desc, created_at desc) where not hidden;
create index if not exists map_times_map_time_idx
  on public.map_times (map_code, time_seconds asc);

alter table public.maps enable row level security;
alter table public.map_times enable row level security;
-- No policies on purpose: only the service key (which bypasses RLS)
-- may touch these tables, and it lives only in Render env vars.

-- Atomic play counter (server calls this via PostgREST RPC).
create or replace function public.increment_map_plays(p_code text)
returns void
language sql
as $$
  update public.maps set plays = plays + 1
  where code = p_code and not hidden;
$$;

-- Hide a map (Evan, in the SQL editor):  update public.maps set hidden = true where code = 'ABC123';

-- Beat-it-to-publish (2026-12-05): maps accepted on a playtest
-- clear that the reachability BFS couldn't verify. Safe to re-run
-- the whole file; this line covers tables created before the column.
alter table public.maps
  add column if not exists needs_review boolean not null default false;
-- Review queue: select code, title, author, created_at from
-- public.maps where needs_review and not hidden;

-- Author delete tokens (2026-12-07): sha256 of the one-time token
-- returned at publish; the token itself is never stored.
alter table public.maps
  add column if not exists delete_token_hash text;

-- Race mode (2026-12-08): map mode from the Tiled 'mode' property
-- ('adventure' default, 'race' = no enemies/bosses, 'boss').
alter table public.maps
  add column if not exists mode text not null default 'adventure'
  check (mode in ('adventure', 'race', 'boss'));
