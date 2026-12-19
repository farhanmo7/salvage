-- Salvage Hour: paste this into Supabase > SQL Editor > New query, then Run.
create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  name text not null default 'Player' check (char_length(name) <= 16),
  skin jsonb not null default '{}'::jsonb,
  credits integer not null default 0,
  wins integer not null default 0,
  kills integer not null default 0,
  games integer not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
-- each player can only read and write their own row
create policy "own profile read" on public.profiles for select using (auth.uid() = id);
create policy "own profile insert" on public.profiles for insert with check (auth.uid() = id);
create policy "own profile update" on public.profiles for update using (auth.uid() = id);
