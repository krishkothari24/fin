-- Private owner-only relay for already linked Production Items. The grant
-- contains the existing token and account mapping, encrypted in Vault.
-- The app has no grants on these tables and cannot enroll itself.
create schema fin_live;
revoke all on schema fin_live from public, anon, authenticated, service_role;
create table fin_live.imports (
  owner uuid primary key references auth.users(id) on delete restrict,
  expected smallint not null check (expected between 1 and 10),
  verifier text unique check (verifier ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz not null,
  key_id uuid unique references vault.secrets(id) on delete restrict,
  imported_at timestamptz,
  constraint one_shot check (
    (verifier is not null and imported_at is null and key_id is null) or
    (verifier is null and imported_at is not null and key_id is not null)
  )
);
create table fin_live.connections (
  id uuid primary key,
  owner uuid not null references fin_live.imports(owner) on delete restrict,
  item_digest text unique not null check (item_digest ~ '^[a-f0-9]{64}$'),
  grant_id uuid unique not null references vault.secrets(id) on delete restrict,
  kind text not null check (kind in ('bank', 'brokerage'))
);
create index live_owner_connections on fin_live.connections(owner, id);
create table fin_live.limits (
  owner uuid primary key references fin_live.imports(owner) on delete cascade,
  started_at timestamptz not null default now(),
  calls int not null
);
alter table fin_live.imports enable row level security;
alter table fin_live.connections enable row level security;
alter table fin_live.limits enable row level security;
revoke all on all tables in schema fin_live from public, anon, authenticated, service_role;
-- Deny all API access, including future permissive policy additions.
create policy backend_only on fin_live.imports as restrictive for all to public using (false) with check (false);
create policy backend_only on fin_live.connections as restrictive for all to public using (false) with check (false);
create policy backend_only on fin_live.limits as restrictive for all to public using (false) with check (false);
