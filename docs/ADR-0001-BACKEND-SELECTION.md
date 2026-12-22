# ADR-0001 — Private account backend for Bike Garage

**Status:** Supabase local security POC passed; production backend remains gated by hosted verification  
**Date:** 2026-12-22  
**Scope:** 0.8.0 private account-backed Bike Garage  
**Decision owner:** Product/engineering

## Context

Bike Garage stores a domain aggregate with multiple frame sizes, suspension models, configurations, installed components and measurement provenance. Analysis runs need immutable input snapshots, independent export and ownership isolation. Browser IndexedDB remains useful for local work, but it cannot provide account identity, cross-device storage or server-enforced privacy.

The initial release is private per account. Public catalog/community sharing is explicitly out of scope.

## Decision

Use **Supabase (PostgreSQL + Auth + Row Level Security + Storage)** as the first implementation candidate, subject to the proof-of-concept gates below. Build against a provider-neutral repository interface. Do not let Supabase SDK types leak into the domain model.

The intended first persistence shape is a hybrid aggregate:

- bike_profiles: relational ownership and query columns (id, owner_id, schema_version, revision, display name, timestamps) plus a versioned profile_json JSONB aggregate.
- analysis_runs: separate rows referencing a profile where applicable; immutable input_snapshot JSONB, solver/version metadata, result payload and owner_id.
- media objects: private storage bucket for calibrated reference images; object ownership follows the same account policy.
- child data remains inside the versioned profile aggregate at first. Normalize only when query, reporting or concurrency requirements justify it.

This avoids duplicating the same profile structure across SQL child tables and exported JSON, while keeping account ownership, revision checks, parent references and analysis history relational. Database migrations remain the source of truth for the server schema.

## Why Supabase is the current lead

1. PostgreSQL is a direct fit for relationships between users, bikes, frame sizes, configurations, components and analysis records. Supabase provides a full Postgres database rather than only an application-specific document abstraction.
2. JSONB is appropriate for the versioned domain aggregate and its extension fields. It should not be used indiscriminately for every searchable/indexed field.
3. RLS is enforced by Postgres at the data layer. Policies can use auth.uid() and be tested for SELECT, INSERT, UPDATE and DELETE, including anonymous access. Supabase documents pgTAP-based policy tests.
4. SQL migrations, ordinary Postgres tools and data export improve portability. The app can keep a provider-neutral repository boundary.
5. Current official region options include Tokyo and Singapore. There is no mainland-China region in the published region list; the actual region must be selected only after latency and reachability measurements from the intended networks.

## Candidate comparison

| Criterion | Supabase | Appwrite | Firebase / Firestore |
|---|---|---|---|
| Data shape | Native PostgreSQL; JSONB plus relational constraints | TablesDB relational API, DocumentsDB, and native PostgreSQL/MySQL options | Document/collection model |
| Private-row access | PostgreSQL RLS policies per operation | Table and row permissions; row security must be enabled | Security Rules based on request.auth |
| Offline web | Use app-owned IndexedDB and an explicit outbox | Use app-owned IndexedDB and an explicit outbox | Firestore SDK supports web offline persistence, but multiple updates to one document are last-write-wins |
| Region evidence | Tokyo and Singapore are listed | Singapore is listed among current Cloud regions | Multiple Asia regions; exact database location and product availability must be validated separately |
| Backup evidence | Daily backups on paid plans; free projects should arrange their own exports | Managed backup features vary by plan; Pro/Enterprise backup automation documented | Managed service; export/restore approach depends on product and project configuration |
| Portability | Strongest fit through standard Postgres tooling | Improved in Appwrite 2.0, including managed native databases; platform APIs/permissions still add abstraction | Highest migration friction if application logic and data shape become Firestore-specific |

## Local proof-of-concept result — 2026-12-22

A local-only Supabase CLI v3 / PostgreSQL 17 proof of concept is now committed under `supabase/`:

- `supabase/migrations/20261223000000_private_bike_garage.sql` creates owner-scoped Bike Profile and immutable AnalysisRun tables.
- Bike Profile updates use server-managed revisions; clients perform compare-and-swap using an expected revision filter.
- AnalysisRun has no foreign key to the source Bike Profile so a snapshot survives source-profile deletion. Its insert policy verifies that a non-null source profile belongs to the same authenticated owner.
- `anon` grants are revoked. Policies explicitly target `authenticated`, and permissions are granted by operation/column.
- AnalysisRun has no UPDATE grant or UPDATE policy.
- pgTAP tests simulate anonymous access and two independent authenticated JWT subjects.

GitHub Actions Run #214 (workflow run ID `51103944619`) passed on commit `85677820e138a31bef72b94493c583ad00e5a2a5`: the local Supabase stack started, the migration applied, and **2 pgTAP files / 36 assertions passed**.

The next slice added a Node HTTP integration test at `supabase/tests/api/private_garage_api.test.mjs`. It creates two temporary Auth users in the local stack, signs each in to obtain separate JWTs, and exercises the actual PostgREST API. GitHub Actions **Run #230** (workflow run ID `51106834907`) passed on commit `1acdf59880b2a7629d94f5c8cba082dc3c8e8be0`:

- Local Supabase CLI v3 stack startup, PostgreSQL 17 migration apply and pgTAP: passed (2 files / 36 assertions).
- Local Auth admin user creation and password sign-in for two separate accounts: passed.
- PostgREST per-account Bike Profile insert/read/update/delete isolation: passed.
- Server-managed revision increment and stale compare-and-swap no-op: passed.
- Anonymous read denial, owner_id spoof rejection and cross-account update/delete isolation: passed.
- AnalysisRun insert for an owned bike, rejection of another user's source bike, rejection of AnalysisRun UPDATE, and history survival after source-bike deletion: passed.
- Temporary test users are removed in a `finally` cleanup using only the ephemeral local runner's admin credentials.

The same Run #230 also passed the full application pipeline: TypeScript typecheck, 81 unit tests, production build and 10 Chromium E2E tests.

This is stronger than a SQL-only test: it exercises local Auth and the actual PostgREST HTTP surface. It is still a local proof of concept, not a production provider approval. It does not test a hosted Supabase project, real user sessions on separate browser devices, regional network quality, production backups or restore. No hosted project is linked and no secret key is present in the browser.

## Latest CI baseline — 2026-12-23

GitHub Actions Run #284 (workflow run ID `51118428911`) passed on commit `9fbef04b62b8034a5b9bf16d1dd6828cd6e30d41`:

- 109 unit tests across 16 files, TypeScript, production build and 10 Chromium E2E tests.
- Local Supabase CLI v3 / PostgreSQL 17 migration and pgTAP: 2 files / 36 assertions.
- Local Auth + PostgREST two-account HTTP integration: 1 passed / 0 failed.
- Ajv 2020-12 full-schema fixture validation and sync metadata/outbox contract tests are included in the unit test count.

The new sync metadata/outbox code is only a validated domain contract. It is not a durable IndexedDB outbox, sync engine, account switch flow or conflict-resolution UI. Supabase repository adapters remain disconnected from Bike Garage.

## Security design requirements

The following are mandatory before any real private user data is stored:

1. Enable RLS on every exposed table. Revoke unnecessary grants for anon and authenticated; policies do not automatically remove grants.
2. Use separate, explicit policies for SELECT, INSERT, UPDATE and DELETE, scoped to authenticated users.
3. On INSERT, require owner_id = auth.uid(). On UPDATE, require the existing row owner to match auth.uid() and the resulting owner_id to remain unchanged. SELECT and DELETE must use the same owner check.
4. Child/analysis records must be authorized by their own owner_id and verified parent ownership. Never rely on a browser-supplied owner_id or a UI-only filter.
5. Anonymous requests must not read or mutate private profiles. There must be no policy branch that treats auth.uid() being null as permission.
6. The browser may contain only the publishable client key. Secret/service-role keys must not appear in the frontend bundle, source control or exported project files.
7. Use optimistic concurrency with revision: an update succeeds only when the stored revision equals the caller's base revision; increment revision atomically. Return a conflict instead of silent last-write-wins.
8. Add automated database authorization tests using two independent test users and an anonymous role. Test direct queries, not only application screens.
9. Verify account data export, deletion, backup and restore. The user must be able to export full profile and analysis documents independently of the provider.

## Offline/sync model

IndexedDB remains the local cache and outbox. Each queued mutation records a stable operation id, entity id, base revision and document payload. The client presents truthful Local only / Syncing / Synced / Conflict / Error states.

The first sync implementation must not silently overwrite a cloud revision with a stale local revision. On a conflict, preserve both versions and require a deterministic merge or user choice. Avoid claiming Firestore's default last-write-wins semantics as equivalent to conflict-aware synchronization.

## Remaining proof of concept before production integration

The local database-level and local Auth/PostgREST gates have passed. These production-level gates remain:

- Repeat the two-account test against a hosted candidate using separate browser sessions, publishable keys in the browser and server-only admin credentials kept off the client.
- Verify each account can create, list, read, update, export and delete only its own records through the actual API.
- Attempt cross-user read/write/delete and owner/source ID tampering via direct HTTP requests, not only UI controls.
- Verify anonymous read/write denial against the hosted API.
- Verify parent-child ownership checks and stale-write conflicts with two concurrent clients.
- Verify account export/delete, independent backup and restore.
- Verify private object-storage policies if calibrated reference images are introduced.
- Measure DNS, TLS, signup/login and CRUD latency (median and p95) from the target networks, including mainland-China mobile and fixed broadband paths.
- Record the exact deployment region and test connectivity from intended networks before choosing a paid plan. Supabase region cannot be changed in place, so region selection is a migration decision, not a casual setting.

## Cost and operational caveats

As checked on 2026-12-22, Supabase Free lists 500 MB database storage and pauses projects after one week of inactivity; Pro starts at USD 25/month and includes daily backups retained for seven days. This is sufficient for an early prototype but not a substitute for an independent export/backup routine.

Appwrite Free currently advertises a generous request and database-read/write allowance but also pauses projects after one week of inactivity. Its published Pro tier starts at USD 25/month; managed backup and dedicated database options depend on plan/feature. Appwrite 2.0 was announced in August 2026, so the current product is materially newer than older Appwrite tutorials. Validate the exact current Cloud product and feature contract rather than copying legacy Collections/Document instructions.

Firebase remains a viable option if the product becomes document-centric. Its official Firestore web offline guide says multiple changes to the same document synchronize with last-write-wins. That behavior is not acceptable as the sole conflict policy for geometry and analysis records.

Prices and plan limits are snapshots, not long-term promises. Re-check before provisioning a paid service.

## Exit criteria

Supabase becomes the production backend only after the hosted API authorization tests, recovery/export checks and target-network latency checks pass. If it cannot be reached reliably from target users' networks, compare Appwrite Singapore and self-hosted options before storing real user profiles. The domain schema and repository interface must remain exportable and portable either way.

## Official references

- [Supabase PostgreSQL RLS](https://supabase.com/docs/guides/database/postgres/row-level-security)
- [Supabase JSON/JSONB](https://supabase.com/docs/guides/database/json)
- [Supabase available regions](https://supabase.com/docs/guides/platform/regions)
- [Supabase pricing](https://supabase.com/pricing)
- [Supabase database backups](https://supabase.com/docs/guides/platform/backups)
- [Appwrite TablesDB permissions](https://appwrite.io/docs/products/databases/tablesdb/permissions)
- [Appwrite regions](https://appwrite.io/docs/products/network/regions)
- [Appwrite pricing](https://appwrite.io/pricing)
- [Appwrite 2.0 announcement](https://appwrite.io/blog/post/announcing-appwrite-2)
- [Firestore offline persistence](https://firebase.google.com/docs/firestore/manage-data/enable-offline)
- [Firestore security rules](https://firebase.google.com/docs/firestore/security/rules-conditions)
