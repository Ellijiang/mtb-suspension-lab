# ADR-0001 — Private account backend for Bike Garage

**Status:** Recommended; implementation gated by a live proof of concept  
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

## Required proof of concept

Before committing the production backend integration:

- Create two throwaway accounts and a minimal BikeProfile fixture.
- Verify each account can create, list, read, update, export and delete only its own records.
- Attempt cross-user read/write/delete by changing IDs and owner_id values.
- Verify anonymous read/write denial.
- Verify parent-child and AnalysisRun ownership checks.
- Verify revision conflict behavior under two simultaneous editors.
- Verify private file storage policies for reference images.
- Export, delete and restore test data.
- Measure DNS, TLS, login and CRUD latency (median and p95) from the target networks, including mainland-China mobile and fixed broadband paths where possible.
- Record exact deployment region. Supabase region cannot be changed in place, so region selection is a migration decision, not a casual setting.

## Cost and operational caveats

As checked on 2026-12-22, Supabase Free lists 500 MB database storage and pauses projects after one week of inactivity; Pro starts at USD 25/month and includes daily backups retained for seven days. This is sufficient for an early prototype but not a substitute for an independent export/backup routine.

Appwrite Free currently advertises a generous request and database-read/write allowance but also pauses projects after one week of inactivity. Its published Pro tier starts at USD 25/month; managed backup and dedicated database options depend on plan/feature. Appwrite 2.0 was announced in August 2026, so the current product is materially newer than older Appwrite tutorials. Validate the exact current Cloud product and feature contract rather than copying legacy Collections/Document instructions.

Firebase remains a viable option if the product becomes document-centric. Its official Firestore web offline guide says multiple changes to the same document synchronize with last-write-wins. That behavior is not acceptable as the sole conflict policy for geometry and analysis records.

Prices and plan limits are snapshots, not long-term promises. Re-check before provisioning a paid service.

## Exit criteria

Supabase becomes the production backend only after all security tests pass and the measured network path is acceptable. If it cannot be reached reliably from target users' networks, compare Appwrite Singapore and self-hosted options before storing real user profiles. The domain schema and repository interface must remain exportable and portable either way.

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
