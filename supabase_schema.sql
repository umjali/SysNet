create table if not exists public.sysnet_players (
  handle text primary key,
  rep integer not null default 100,
  credits integer not null default 80,
  tier integer not null default 1,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.sysnet_players enable row level security;
