-- Run this once in your Supabase project's SQL Editor
-- (Dashboard -> SQL Editor -> New query -> paste -> Run)

create table if not exists leaderboard (
  id bigint generated always as identity primary key,
  name text not null,
  difficulty_key text not null,
  difficulty_label text not null,
  won boolean not null,
  score integer not null,
  time_seconds integer not null,
  created_at timestamptz not null default now()
);

alter table leaderboard enable row level security;

-- Anyone can read the leaderboard.
create policy "Public can read leaderboard"
  on leaderboard for select
  using (true);

-- Anyone can add their own score. No update/delete policies exist,
-- so scores can never be edited or removed via the public anon key.
create policy "Public can insert scores"
  on leaderboard for insert
  with check (true);
