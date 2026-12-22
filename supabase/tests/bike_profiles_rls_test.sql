begin;

create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, email) values
  ('123e4567-e89b-12d3-a456-426614174000', 'garage-owner-a@test.local'),
  ('987fcdeb-51a2-43d7-9012-345678901234', 'garage-owner-b@test.local');

insert into public.bike_profiles (owner_id, id, display_name, profile_json) values
  (
    '123e4567-e89b-12d3-a456-426614174000',
    'bike-alice',
    'Alice DH Bike',
    jsonb_build_object(
      'documentType', 'mtb-suspension-lab/bike-profile',
      'schemaVersion', 1,
      'id', 'bike-alice',
      'name', 'Alice DH Bike',
      'recordKind', 'custom-build'
    )
  ),
  (
    '987fcdeb-51a2-43d7-9012-345678901234',
    'bike-bob',
    'Bob Enduro Bike',
    jsonb_build_object(
      'documentType', 'mtb-suspension-lab/bike-profile',
      'schemaVersion', 1,
      'id', 'bike-bob',
      'name', 'Bob Enduro Bike',
      'recordKind', 'custom-build'
    )
  );

select ok(
  (select c.relrowsecurity
   from pg_class c
   join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname = 'bike_profiles'),
  'RLS is enabled on bike_profiles'
);

select ok(
  not has_table_privilege('anon', 'public.bike_profiles', 'select'),
  'anon has no SELECT grant on bike_profiles'
);

-- Unauthenticated callers have no direct table grants at all.
set local role anon;
set local request.jwt.claim.sub = '';

select throws_ok(
  $$select id from public.bike_profiles$$,
  '42501',
  null,
  'anon cannot read private bike profiles'
);

select throws_ok(
  $$insert into public.bike_profiles (owner_id, id, display_name, profile_json)
    values (
      '123e4567-e89b-12d3-a456-426614174000',
      'anon-bike',
      'Anon Bike',
      jsonb_build_object(
        'documentType', 'mtb-suspension-lab/bike-profile',
        'schemaVersion', 1,
        'id', 'anon-bike',
        'name', 'Anon Bike'
      )
    )$$,
  '42501',
  null,
  'anon cannot create a bike profile'
);

select throws_ok(
  $$update public.bike_profiles set display_name = 'Anon takeover' where id = 'bike-alice'$$,
  '42501',
  null,
  'anon cannot update a bike profile'
);

select throws_ok(
  $$delete from public.bike_profiles where id = 'bike-alice'$$,
  '42501',
  null,
  'anon cannot delete a bike profile'
);

reset role;

-- Account A sees only its own record.
set local role authenticated;
set local request.jwt.claim.sub = '123e4567-e89b-12d3-a456-426614174000';

select results_eq(
  $$select id from public.bike_profiles order by id$$,
  $$values ('bike-alice'::text)$$,
  'account A can read its own profile and not account B profile'
);

select is_empty(
  $$select id from public.bike_profiles where id = 'bike-bob'$$,
  'account A cannot directly read account B profile'
);

select lives_ok(
  $$insert into public.bike_profiles (owner_id, id, display_name, profile_json)
    values (
      '123e4567-e89b-12d3-a456-426614174000',
      'bike-alice-second',
      'Alice Second Bike',
      jsonb_build_object(
        'documentType', 'mtb-suspension-lab/bike-profile',
        'schemaVersion', 1,
        'id', 'bike-alice-second',
        'name', 'Alice Second Bike'
      )
    )$$,
  'account A can create its own profile'
);

select throws_ok(
  $$insert into public.bike_profiles (owner_id, id, display_name, profile_json)
    values (
      '987fcdeb-51a2-43d7-9012-345678901234',
      'spoofed-bob-bike',
      'Spoofed Bob Bike',
      jsonb_build_object(
        'documentType', 'mtb-suspension-lab/bike-profile',
        'schemaVersion', 1,
        'id', 'spoofed-bob-bike',
        'name', 'Spoofed Bob Bike'
      )
    )$$,
  '42501',
  null,
  'account A cannot insert a profile with account B as owner'
);

select lives_ok(
  $$update public.bike_profiles
    set display_name = 'Alice DH Bike v2',
        profile_json = jsonb_set(profile_json, '{name}', '"Alice DH Bike v2"'::jsonb)
    where owner_id = '123e4567-e89b-12d3-a456-426614174000'
      and id = 'bike-alice'
      and revision = 1$$,
  'account A can update its own profile using the expected revision'
);

select is(
  (select revision from public.bike_profiles where id = 'bike-alice'),
  2,
  'profile trigger increments the revision server-side'
);

select is_empty(
  $$update public.bike_profiles
    set display_name = 'Stale overwrite',
        profile_json = jsonb_set(profile_json, '{name}', '"Stale overwrite"'::jsonb)
    where id = 'bike-alice' and revision = 1
    returning id$$,
  'stale compare-and-swap update changes no rows'
);

select throws_ok(
  $$update public.bike_profiles
    set owner_id = '987fcdeb-51a2-43d7-9012-345678901234'
    where id = 'bike-alice'$$,
  '42501',
  null,
  'account A cannot transfer ownership of an existing profile'
);

select is_empty(
  $$update public.bike_profiles
    set display_name = 'Cross-account edit'
    where id = 'bike-bob'
    returning id$$,
  'account A cannot update account B profile'
);

select is_empty(
  $$delete from public.bike_profiles where id = 'bike-bob' returning id$$,
  'account A cannot delete account B profile'
);

reset role;

-- Account B can access its own record, not A's.
set local role authenticated;
set local request.jwt.claim.sub = '987fcdeb-51a2-43d7-9012-345678901234';

select results_eq(
  $$select id from public.bike_profiles order by id$$,
  $$values ('bike-bob'::text)$$,
  'account B sees only its own profile'
);

select lives_ok(
  $$delete from public.bike_profiles where id = 'bike-bob'$$,
  'account B can delete its own profile'
);

reset role;

select * from finish();
rollback;
