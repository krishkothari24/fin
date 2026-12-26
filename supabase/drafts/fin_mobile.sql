-- Fin's mobile service. No public API schema, balance or activity tables.
-- Only the Edge Function's server-side database role should access this schema.
begin;
create schema fin_mobile;
revoke all on schema fin_mobile from public, anon, authenticated;
alter default privileges in schema fin_mobile revoke all on tables from public, anon, authenticated;

create table fin_mobile.members (
  id uuid primary key references auth.users(id) on delete cascade,
  active_session uuid not null,
  can_link boolean not null default false,
  planning boolean not null default false,
  deleting boolean not null default false,
  imported_at timestamptz,
  apple_grant text,
  created_at timestamptz not null default now()
);

create table fin_mobile.connections (
  id uuid primary key,
  owner uuid not null references fin_mobile.members(id) on delete restrict,
  item_hash text not null unique,
  kind text not null check (kind in ('bank','brokerage')),
  sealed text not null,
  removing boolean not null default false,
  from_mac boolean not null default false,
  created_at timestamptz not null default now()
);
create index connections_owner on fin_mobile.connections(owner);

-- The Trial limit applies to the whole Plaid team. Existing use is a floor.
-- Deleting a user or a bank must never increment the available count.
create table fin_mobile.capacity (
  id boolean primary key default true check (id),
  environment text not null check (environment in ('sandbox','production')),
  client_hash text not null,
  already_used integer not null check (already_used >= 0),
  new_items integer not null default 0 check (new_items >= 0)
);
create table fin_mobile.handoffs (
  id uuid primary key,
  owner uuid not null references fin_mobile.members(id) on delete cascade,
  session_id uuid not null,
  kind text not null check (kind in ('bank','brokerage','mac')),
  secret text not null,
  expires_at timestamptz not null,
  unique(owner,kind)
);
-- Invites only unlock new bank connections. No invite grants account access.
create table fin_mobile.invitations (
  issuer uuid primary key references fin_mobile.members(id) on delete cascade,
  digest text not null unique,
  expires_at timestamptz not null
);
create table fin_mobile.usage (
  id uuid primary key,
  owner uuid references fin_mobile.members(id) on delete set null,
  model text not null,
  period text not null,
  reserved bigint not null check (reserved>0),
  actual bigint check (actual>=0),
  input_tokens integer,
  output_tokens integer,
  provider_id text,
  created_at timestamptz not null default now()
);
create index usage_owner on fin_mobile.usage(period,owner);
create table fin_mobile.subscriptions (
  owner uuid primary key references fin_mobile.members(id) on delete cascade,
  original text not null unique,
  expires bigint not null,
  checked_at timestamptz not null default now()
);
create table fin_mobile.requests (
  owner uuid primary key references fin_mobile.members(id) on delete cascade,
  bucket timestamptz not null,
  requests int not null
);
create table fin_mobile.events (
  event text not null,
  created_at timestamptz not null default now()
);

alter table fin_mobile.members enable row level security;
alter table fin_mobile.connections enable row level security;
alter table fin_mobile.capacity enable row level security;
alter table fin_mobile.handoffs enable row level security;
alter table fin_mobile.invitations enable row level security;
alter table fin_mobile.usage enable row level security;
alter table fin_mobile.subscriptions enable row level security;
alter table fin_mobile.requests enable row level security;
alter table fin_mobile.events enable row level security;
revoke all on all tables in schema fin_mobile from public, anon, authenticated;
commit;
