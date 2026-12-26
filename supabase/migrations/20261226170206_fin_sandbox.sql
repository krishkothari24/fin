-- Only the authenticated Edge worker uses this schema, via the pooler.
-- No financial history, production credentials or production tables here.
create schema fin_sandbox;
revoke all on schema fin_sandbox from public, anon, authenticated, service_role;

create table fin_sandbox.connections (
  id uuid primary key,
  owner uuid not null references auth.users(id) on delete restrict,
  grant_id uuid unique not null references vault.secrets(id) on delete restrict,
  demo boolean not null,
  removing boolean not null default false,
  created_at timestamptz not null default now()
);
create index sandbox_owner on fin_sandbox.connections (owner, created_at);
create unique index one_demo_per_user on fin_sandbox.connections (owner) where demo;

-- One short-lived Link attempt per user. Only a digest of the Link token
-- is needed to bind the native callback to its original Supabase session.
create table fin_sandbox.handoffs (
  owner uuid primary key references auth.users(id) on delete cascade,
  session_id uuid not null,
  digest text not null,
  expires_at timestamptz not null
);

create table fin_sandbox.limits (
  owner uuid primary key references auth.users(id) on delete cascade,
  started_at timestamptz not null default now(),
  calls integer not null
);

alter table fin_sandbox.connections enable row level security;
alter table fin_sandbox.handoffs enable row level security;
alter table fin_sandbox.limits enable row level security;
revoke all on all tables in schema fin_sandbox from public, anon, authenticated, service_role;
