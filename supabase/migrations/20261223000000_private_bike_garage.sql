-- Private Bike Garage proof of concept.
-- This migration is intentionally local-first: it creates no hosted project,
-- secrets, service-role access, or public/community sharing surface.

create table public.bike_profiles (
  owner_id uuid not null references auth.users (id) on delete cascade,
  id text not null,
  display_name text not null,
  schema_version smallint not null default 1,
  revision integer not null default 1,
  profile_json jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bike_profiles_pk primary key (owner_id, id),
  constraint bike_profiles_id_nonempty check (length(btrim(id)) > 0),
  constraint bike_profiles_display_name_nonempty check (length(btrim(display_name)) > 0),
  constraint bike_profiles_revision_positive check (revision > 0),
  constraint bike_profiles_schema_v1 check (
    schema_version = 1
    and coalesce(jsonb_typeof(profile_json) = 'object', false)
    and coalesce(profile_json ->> 'documentType' = 'mtb-suspension-lab/bike-profile', false)
    and coalesce(profile_json ->> 'schemaVersion' = '1', false)
    and coalesce(profile_json ->> 'id' = id, false)
    and coalesce(profile_json ->> 'name' = display_name, false)
  )
);

create index bike_profiles_owner_updated_idx
  on public.bike_profiles (owner_id, updated_at desc);

comment on table public.bike_profiles is
  'Private per-account Bike Profile aggregate. Domain document format is schema v1.';

create function public.enforce_bike_profile_revision()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.owner_id is distinct from old.owner_id
     or new.id is distinct from old.id then
    raise exception 'Bike profile ownership and id are immutable'
      using errcode = '42501';
  end if;

  -- Revision is server-managed. Clients perform compare-and-swap by adding
  -- the expected revision to the UPDATE filter; concurrent stale updates
  -- affect zero rows after the first writer increments the revision.
  new.revision := old.revision + 1;
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function public.enforce_bike_profile_revision() from public, anon, authenticated;

create trigger bike_profiles_revision_before_update
before update on public.bike_profiles
for each row
execute function public.enforce_bike_profile_revision();

create table public.analysis_runs (
  owner_id uuid not null references auth.users (id) on delete cascade,
  id text not null,
  schema_version smallint not null default 1,
  source_profile_id text,
  source_profile_revision integer,
  solver_revision text not null,
  run_json jsonb not null,
  created_at timestamptz not null default now(),
  constraint analysis_runs_pk primary key (owner_id, id),
  constraint analysis_runs_id_nonempty check (length(btrim(id)) > 0),
  constraint analysis_runs_schema_v1 check (
    schema_version = 1
    and coalesce(jsonb_typeof(run_json) = 'object', false)
    and coalesce(run_json ->> 'documentType' = 'mtb-suspension-lab/analysis-run', false)
    and coalesce(run_json ->> 'schemaVersion' = '1', false)
    and coalesce(run_json ->> 'id' = id, false)
  ),
  constraint analysis_runs_solver_sha check (solver_revision ~ '^[0-9a-fA-F]{40}$'),
  constraint analysis_runs_solver_sha_matches_document check (
    solver_revision = run_json #>> '{solver,solverRevision}'
  ),
  constraint analysis_runs_source_matches_document check (
    source_profile_id is not distinct from (run_json #>> '{source,profileId}')
    and source_profile_revision is not distinct from
      nullif(run_json #>> '{source,profileRevision}', '')::integer
  ),
  constraint analysis_runs_source_revision_positive check (
    source_profile_revision is null or source_profile_revision > 0
  ),
  constraint analysis_runs_detached_source check (
    source_profile_id is not null or source_profile_revision is null
  )
);

create index analysis_runs_owner_created_idx
  on public.analysis_runs (owner_id, created_at desc);

create index analysis_runs_owner_source_idx
  on public.analysis_runs (owner_id, source_profile_id, created_at desc);

comment on table public.analysis_runs is
  'Immutable per-account kinematics snapshots. No foreign key to bike_profiles: history survives profile deletion.';

-- RLS and grants are configured together. Do not depend on Supabase project
-- defaults: default privileges may otherwise grant anon/authenticated access.
alter table public.bike_profiles enable row level security;
alter table public.analysis_runs enable row level security;

revoke all on table public.bike_profiles from anon, authenticated;
revoke all on table public.analysis_runs from anon, authenticated;

grant select, delete on table public.bike_profiles to authenticated;
grant insert (owner_id, id, display_name, schema_version, profile_json)
  on table public.bike_profiles to authenticated;
grant update (display_name, schema_version, profile_json)
  on table public.bike_profiles to authenticated;

grant select, delete on table public.analysis_runs to authenticated;
grant insert (
  owner_id,
  id,
  schema_version,
  source_profile_id,
  source_profile_revision,
  solver_revision,
  run_json
) on table public.analysis_runs to authenticated;
-- No UPDATE grant or UPDATE policy: analysis snapshots are create-only.

create policy bike_profiles_select_own
  on public.bike_profiles
  for select
  to authenticated
  using ((select auth.uid()) = owner_id);

create policy bike_profiles_insert_own
  on public.bike_profiles
  for insert
  to authenticated
  with check ((select auth.uid()) = owner_id);

create policy bike_profiles_update_own
  on public.bike_profiles
  for update
  to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

create policy bike_profiles_delete_own
  on public.bike_profiles
  for delete
  to authenticated
  using ((select auth.uid()) = owner_id);

create policy analysis_runs_select_own
  on public.analysis_runs
  for select
  to authenticated
  using ((select auth.uid()) = owner_id);

create policy analysis_runs_insert_own_and_owned_source
  on public.analysis_runs
  for insert
  to authenticated
  with check (
    (select auth.uid()) = owner_id
    and (
      source_profile_id is null
      or exists (
        select 1
        from public.bike_profiles as source_bike
        where source_bike.owner_id = (select auth.uid())
          and source_bike.id = source_profile_id
      )
    )
  );

create policy analysis_runs_delete_own
  on public.analysis_runs
  for delete
  to authenticated
  using ((select auth.uid()) = owner_id);
