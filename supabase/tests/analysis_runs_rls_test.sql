begin;

create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, email) values
  ('123e4567-e89b-12d3-a456-426614174000', 'analysis-owner-a@test.local'),
  ('987fcdeb-51a2-43d7-9012-345678901234', 'analysis-owner-b@test.local');

insert into public.bike_profiles (owner_id, id, display_name, profile_json) values
  (
    '123e4567-e89b-12d3-a456-426614174000',
    'bike-a',
    'Account A bike',
    jsonb_build_object(
      'documentType', 'mtb-suspension-lab/bike-profile',
      'schemaVersion', 1,
      'id', 'bike-a',
      'name', 'Account A bike'
    )
  ),
  (
    '987fcdeb-51a2-43d7-9012-345678901234',
    'bike-b',
    'Account B bike',
    jsonb_build_object(
      'documentType', 'mtb-suspension-lab/bike-profile',
      'schemaVersion', 1,
      'id', 'bike-b',
      'name', 'Account B bike'
    )
  );

insert into public.analysis_runs (
  owner_id,
  id,
  source_profile_id,
  source_profile_revision,
  solver_revision,
  run_json
) values
  (
    '123e4567-e89b-12d3-a456-426614174000',
    'run-a',
    'bike-a',
    1,
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    jsonb_build_object(
      'documentType', 'mtb-suspension-lab/analysis-run',
      'schemaVersion', 1,
      'id', 'run-a',
      'source', jsonb_build_object('profileId', 'bike-a', 'profileRevision', 1),
      'solver', jsonb_build_object('solverRevision', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')
    )
  ),
  (
    '987fcdeb-51a2-43d7-9012-345678901234',
    'run-b',
    'bike-b',
    1,
    'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    jsonb_build_object(
      'documentType', 'mtb-suspension-lab/analysis-run',
      'schemaVersion', 1,
      'id', 'run-b',
      'source', jsonb_build_object('profileId', 'bike-b', 'profileRevision', 1),
      'solver', jsonb_build_object('solverRevision', 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb')
    )
  );

select ok(
  (select c.relrowsecurity
   from pg_class c
   join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname = 'analysis_runs'),
  'RLS is enabled on analysis_runs'
);

select ok(
  not has_table_privilege('anon', 'public.analysis_runs', 'select'),
  'anon has no SELECT grant on analysis_runs'
);

select ok(
  not has_table_privilege('authenticated', 'public.analysis_runs', 'update'),
  'authenticated has no UPDATE grant on immutable analysis_runs'
);

-- Anonymous access must fail at the grant boundary.
set local role anon;
set local request.jwt.claim.sub = '';

select throws_ok(
  $$select id from public.analysis_runs$$,
  '42501',
  null,
  'anon cannot read private analysis runs'
);

select throws_ok(
  $$insert into public.analysis_runs (
      owner_id, id, solver_revision, run_json
    ) values (
      '123e4567-e89b-12d3-a456-426614174000',
      'anon-run',
      'cccccccccccccccccccccccccccccccccccccccc',
      jsonb_build_object(
        'documentType', 'mtb-suspension-lab/analysis-run',
        'schemaVersion', 1,
        'id', 'anon-run',
        'source', jsonb_build_object('profileId', null, 'profileRevision', null),
        'solver', jsonb_build_object('solverRevision', 'cccccccccccccccccccccccccccccccccccccccc')
      )
    )$$,
  '42501',
  null,
  'anon cannot create an analysis run'
);

select throws_ok(
  $$update public.analysis_runs set id = 'anon-update' where id = 'run-a'$$,
  '42501',
  null,
  'anon cannot update analysis runs'
);

select throws_ok(
  $$delete from public.analysis_runs where id = 'run-a'$$,
  '42501',
  null,
  'anon cannot delete analysis runs'
);

reset role;

-- Account A sees and creates only snapshots belonging to A.
set local role authenticated;
set local request.jwt.claim.sub = '123e4567-e89b-12d3-a456-426614174000';

select results_eq(
  $$select id from public.analysis_runs order by id$$,
  $$values ('run-a'::text)$$,
  'account A can read only its own analysis snapshots'
);

select is_empty(
  $$select id from public.analysis_runs where id = 'run-b'$$,
  'account A cannot read account B analysis snapshot'
);

select lives_ok(
  $$insert into public.analysis_runs (
      owner_id,
      id,
      source_profile_id,
      source_profile_revision,
      solver_revision,
      run_json
    ) values (
      '123e4567-e89b-12d3-a456-426614174000',
      'run-a-second',
      'bike-a',
      1,
      'dddddddddddddddddddddddddddddddddddddddd',
      jsonb_build_object(
        'documentType', 'mtb-suspension-lab/analysis-run',
        'schemaVersion', 1,
        'id', 'run-a-second',
        'source', jsonb_build_object('profileId', 'bike-a', 'profileRevision', 1),
        'solver', jsonb_build_object('solverRevision', 'dddddddddddddddddddddddddddddddddddddddd')
      )
    )$$,
  'account A can create an analysis run for its own bike'
);

select throws_ok(
  $$insert into public.analysis_runs (
      owner_id,
      id,
      source_profile_id,
      source_profile_revision,
      solver_revision,
      run_json
    ) values (
      '123e4567-e89b-12d3-a456-426614174000',
      'run-cross-parent',
      'bike-b',
      1,
      'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
      jsonb_build_object(
        'documentType', 'mtb-suspension-lab/analysis-run',
        'schemaVersion', 1,
        'id', 'run-cross-parent',
        'source', jsonb_build_object('profileId', 'bike-b', 'profileRevision', 1),
        'solver', jsonb_build_object('solverRevision', 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee')
      )
    )$$,
  '42501',
  null,
  'account A cannot attach an analysis run to account B bike'
);

select throws_ok(
  $$insert into public.analysis_runs (
      owner_id,
      id,
      solver_revision,
      run_json
    ) values (
      '987fcdeb-51a2-43d7-9012-345678901234',
      'run-owner-spoof',
      'ffffffffffffffffffffffffffffffffffffffff',
      jsonb_build_object(
        'documentType', 'mtb-suspension-lab/analysis-run',
        'schemaVersion', 1,
        'id', 'run-owner-spoof',
        'source', jsonb_build_object('profileId', null, 'profileRevision', null),
        'solver', jsonb_build_object('solverRevision', 'ffffffffffffffffffffffffffffffffffffffff')
      )
    )$$,
  '42501',
  null,
  'account A cannot create a run owned by account B'
);

select throws_ok(
  $$update public.analysis_runs set id = 'run-mutated' where id = 'run-a'$$,
  '42501',
  null,
  'analysis snapshots cannot be updated, even by their owner'
);

select is_empty(
  $$delete from public.analysis_runs where id = 'run-b' returning id$$,
  'account A cannot delete account B analysis snapshot'
);

-- Delete the source bike. Its immutable analysis snapshot must remain exportable.
select lives_ok(
  $$delete from public.bike_profiles where id = 'bike-a'$$,
  'account A can delete its source bike profile'
);

select results_eq(
  $$select id from public.analysis_runs where id = 'run-a'$$,
  $$values ('run-a'::text)$$,
  'analysis snapshot survives source bike deletion'
);

select lives_ok(
  $$delete from public.analysis_runs where id = 'run-a'$$,
  'account A can delete its own analysis snapshot'
);

reset role;

-- Account B retains access to its own history.
set local role authenticated;
set local request.jwt.claim.sub = '987fcdeb-51a2-43d7-9012-345678901234';

select results_eq(
  $$select id from public.analysis_runs order by id$$,
  $$values ('run-b'::text)$$,
  'account B can read only its own analysis snapshot'
);

reset role;

select * from finish();
rollback;
