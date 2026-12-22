# Supabase local security proof of concept

**Status:** Local pgTAP plus Auth/PostgREST two-account integration has passed through CI Run #284; hosted production verification remains open.  
**Branch:** `0.8.0-domain-foundation`  
**Scope:** private account-backed Bike Garage only. No hosted project is linked or provisioned.

## Run locally

Requirements: Node.js 20+ (for the Supabase CLI) and a Docker-compatible container runtime.

From the repository root:

```bash
supabase start
supabase db reset --local
supabase test db --local
node --test supabase/tests/api/private_garage_api.test.mjs
```

The committed CLI configuration is `supabase/config.toml`; the local project uses PostgreSQL 17. The CLI v3 setup is pinned to the v3 major in GitHub Actions. The CI workflow starts a local stack, applies migrations to the local database, and runs pgTAP. It does not run `supabase link`, `db push --remote`, deploy functions, or use hosted credentials.

## Application repository adapters

The first provider adapter slice is implemented in `src/storage/` and is covered by the application unit-test suite:

- `supabaseRestClient.ts` sends only the public publishable key and the current authenticated user's access token. It has no admin endpoint or service-role credential.
- `supabaseBikeProfileRepository.ts` implements the existing `BikeProfileRepository` contract. It validates incoming and returned Bike Profile documents and uses owner-scoped revision compare-and-swap.
- `supabaseAnalysisRunRepository.ts` implements the existing create-only `AnalysisRunRepository` contract. It validates complete snapshots, supports profile-filtered history and never issues UPDATE requests.
- A `SupabaseSessionProvider` interface injects the current user ID and access token. A real Supabase Auth session provider and account/login UI are not yet wired.
- The adapters are not connected to Bike Garage yet. IndexedDB remains the active repository. There is no automatic cloud/local sync, offline outbox or conflict resolver yet.

Run #284 includes tests for key/JWT usage, Auth session-provider mapping, required-session denial, profile create/read/list/revision-CAS/delete, AnalysisRun create/read/list/delete and duplicate create-only behavior, plus Ajv full-schema validation and sync-contract tests. Those unit tests use a mocked PostgREST surface; the separate two-user integration test verifies the real local Auth/PostgREST behavior.

## Data boundary

### `public.bike_profiles`

One row is a versioned Bike Profile aggregate:

- `owner_id`: authenticated account UUID.
- `id`: stable domain profile ID (text; matches the JSON document).
- `display_name`, `schema_version`, `revision`.
- `profile_json`: full Bike Profile document.
- `created_at`, `updated_at`.

The composite primary key `(owner_id, id)` scopes IDs per account. A database trigger makes owner and ID immutable, increments revision and updates the server timestamp. The client must update using both owner/profile ID and its expected revision; a stale compare-and-swap update affects zero rows. The trigger does not trust client-supplied revision or timestamps.

### `public.analysis_runs`

One row stores one immutable analysis snapshot:

- `owner_id`, `id`, `schema_version`.
- Optional `source_profile_id` and `source_profile_revision`.
- `solver_revision`: exact 40-character Git commit SHA.
- `run_json`, `created_at`.

There is intentionally no foreign key from AnalysisRun to BikeProfile. A saved analysis must remain available when the source bike is renamed or deleted. On INSERT, RLS verifies that a non-null source profile belongs to the same authenticated user. After creation, clients can SELECT or DELETE their own analysis runs, but cannot UPDATE them.

## Access matrix

| Operation | anon | Authenticated owner | Authenticated other account |
|---|---|---|---|
| Bike Profile SELECT | Denied at grant | Own rows | No rows |
| Bike Profile INSERT | Denied at grant | Own owner_id only | Cannot claim another owner |
| Bike Profile UPDATE | Denied at grant | Own row; expected revision; server increments revision | No rows |
| Bike Profile DELETE | Denied at grant | Own rows | No rows |
| AnalysisRun SELECT | Denied at grant | Own rows | No rows |
| AnalysisRun INSERT | Denied at grant | Own run; source bike must belong to same owner or be detached | Cannot claim another owner or attach another user's bike |
| AnalysisRun UPDATE | Denied at grant | Denied (immutable) | Denied |
| AnalysisRun DELETE | Denied at grant | Own rows | No rows |

RLS policies name the `authenticated` role explicitly. No policy includes an `auth.uid() IS NULL` allowance. Table grants are revoked from `anon` and `authenticated` first, then only required operations/columns are granted. Row policies and SQL grants are both part of the security boundary.

## pgTAP coverage

- Anonymous requests cannot SELECT, INSERT, UPDATE or DELETE private bike profiles or AnalysisRuns.
- Two test accounts cannot read, update or delete each other's rows.
- Account A cannot INSERT a profile or analysis under account B's `owner_id`.
- Account A cannot attach an AnalysisRun to account B's bike.
- A Bike Profile owner can update their own row, and the database trigger increments revision.
- A stale expected revision produces no updated row.
- An existing bike row cannot be transferred to another owner.
- AnalysisRuns cannot be updated even by their owner.
- Deleting a source bike does not delete its immutable AnalysisRun.

The test files run in transactions and roll back their fixture users and data. CI runs them against a newly started local Supabase stack, not a hosted account.

## Verified local CI result

GitHub Actions Run #214 (workflow run ID `51103944619`) passed the initial local PostgreSQL proof: local Supabase CLI v3 stack startup, migration apply and **2 pgTAP files / 36 assertions**.

GitHub Actions **Run #230** (workflow run ID `51106834907`) then passed the complete POC on commit `1acdf59880b2a7629d94f5c8cba082dc3c8e8be0`:

- Local Supabase CLI v3 stack startup and PostgreSQL 17 migration apply: passed.
- `bike_profiles_rls_test.sql` and `analysis_runs_rls_test.sql`: passed (**2 files / 36 pgTAP assertions**).
- `private_garage_api.test.mjs`: **1 Node integration test passed / 0 failed** against local Auth + PostgREST.
- The API test created two temporary Auth users, obtained two distinct JWTs, exercised own-profile CRUD and cross-account denial, tested revision CAS and stale-write no-op, rejected anonymous access and owner/source tampering, rejected AnalysisRun UPDATE, and verified that an AnalysisRun survives deletion of its source bike. Both temporary users are cleaned up in a finally block.
- The same run passed the application pipeline: typecheck, 81 unit tests, production build and 10 Chromium E2E tests.

This is real HTTP integration against the local Supabase stack, not a hosted project.

## Verified local Auth + PostgREST result

GitHub Actions Run #230 (workflow run ID `51106834907`) passed on commit `1acdf59880b2a7629d94f5c8cba082dc3c8e8be0`. In addition to the local migration and pgTAP suite, CI ran `supabase/tests/api/private_garage_api.test.mjs` against the local Auth and Data API:

- Two temporary users were created through the Auth admin endpoint and signed in through the password token endpoint. Each request used a distinct user JWT.
- Each account inserted and read its own Bike Profile; each account could not read, update or delete the other account's row.
- Account A could update its own profile using revision 1; the database trigger returned revision 2. A second write using stale revision 1 changed no rows.
- Forged owner_id inserts were denied. An anonymous request was denied.
- Account A could create an AnalysisRun attached to its own source bike; attaching account B's bike was denied.
- AnalysisRun UPDATE was denied. Deleting the source bike left its AnalysisRun snapshot readable.
- Both users' own histories were checked, and temporary test users were cleaned up at the end of the test.

Node's test runner reported **1 integration test passed / 0 failed**. This one test contains the sequential two-account HTTP assertions; it is not 1 test per assertion.

The same Run #230 passed the full application pipeline: TypeScript typecheck, 81 unit tests across 11 test files, production build and 10 Chromium E2E tests. The database job also passed both pgTAP files / 36 SQL assertions.

This validates the local Supabase Auth + PostgREST surface. It still does not prove a hosted project, production account sessions on separate devices, China network connectivity, production backup/restore or account deletion workflows.

## Latest combined CI verification — Run #284

GitHub Actions **Run #284** (workflow run ID `51118428911`) passed both jobs on commit `9fbef04b62b8034a5b9bf16d1dd6828cd6e30d41`:

- Application: TypeScript typecheck, **109 unit tests across 16 files**, production build and **10 Chromium E2E tests** passed.
- Database: local Supabase CLI v3 stack, PostgreSQL 17 migration, **2 pgTAP files / 36 assertions** passed.
- Auth/API: **1 local two-account Auth + PostgREST integration test passed / 0 failed**, with temporary users deleted after the test.

The application test increase includes full Ajv draft 2020-12 validation for Single Pivot and Four-bar Bike Profile fixtures, both AnalysisRun result branches, invalid SHA/result rejection, plus sync metadata/outbox contract validation. These sync tests are pure domain tests; they do not imply persistent outbox or synchronization is implemented.

## Production gates — not yet passed

Passing local pgTAP does not establish that a production provider is ready. Before any real user data is moved to cloud storage, still verify:

1. Two actual test accounts using separate browser sessions and the public/publishable client key.
2. Direct API attempts to tamper with IDs, owner IDs and source profile IDs.
3. Account deletion, full export, backup and restore.
4. Revision conflict behavior with two simultaneous clients.
5. Private object-storage policy if calibrated reference images are added.
6. Login, DNS, TLS, read/write, export and p95 latency on intended China Mobile 5G and fixed broadband networks.
7. Exact deployed region and recovery plan.

The frontend must never contain a service-role/secret key. The CI integration test uses the local admin credential only to create and clean up temporary Auth users; user requests use the publishable key plus each user's JWT. The application adapters now exist but are not connected to the UI. Local IndexedDB remains the active app storage; cloud sync, an offline outbox and conflict resolution must be designed and tested before production use.

## Official references checked 2026-12-22

- [Supabase Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security) — grants and RLS are separate checks; explicit per-operation policies; UPDATE needs both USING and WITH CHECK.
- [Test RLS with pgTAP](https://supabase.com/docs/guides/database/postgres/testing-row-level-security) — test with two authenticated user JWT subjects and use returned-row assertions for filtered UPDATE/DELETE.
- [Supabase CLI v3](https://supabase.com/docs/guides/local-development/cli/getting-started) — local stack is separate from a hosted project.
- [Supabase CLI v3 migration](https://supabase.com/docs/guides/local-development/cli/migrating-to-v3) — versioned CLI setup and local-vs-remote command behavior.
