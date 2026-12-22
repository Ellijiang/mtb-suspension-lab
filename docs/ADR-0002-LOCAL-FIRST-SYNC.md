# ADR-0002 — Local-first synchronization for private Bike Garage

**Status:** Proposed sync architecture; the Auth/PostgREST session and repository adapter foundation is implemented, but sync itself is not.  
**Date:** 2026-12-23  
**Scope:** 0.8.0 account-backed Bike Garage and AnalysisRun history.  
**Depends on:** ADR-0001 and the local Supabase database/Auth/PostgREST proof of concept.

## Context

Bike Garage already stores private profiles locally in IndexedDB. Supabase PostgREST repositories have been implemented and unit-tested, and a local two-account Auth/API test verifies the database permission boundary. However, the UI still uses IndexedDB only. A direct switch from local repositories to remote repositories would remove offline continuity and would not solve concurrent edits or account switching.

The domain model contains two different persistence types:

- Bike Profile is mutable and uses an optimistic revision.
- AnalysisRun is an immutable snapshot and uses create-only semantics.

A sync layer must preserve those semantics and must not mutate exported domain JSON with local-only metadata.

## Decision proposal

Keep IndexedDB as the local working store. Treat the cloud repository as a per-account remote replica. Introduce a separate local sync metadata/outbox layer instead of embedding sync state into Bike Profile or AnalysisRun JSON documents.

The first sync mode should be explicit push/pull synchronization when the app starts, returns to the foreground, or the user requests sync. Do not make realtime subscriptions a prerequisite for the first account-backed release.

## Local persistence model

### sync_metadata

Keyed by (account_id, entity_type, entity_id):

- account_id: the authenticated user identity that owns this local cache.
- entity_type: bike_profile or analysis_run.
- entity_id: domain record ID.
- local_revision: IndexedDB revision or local immutable snapshot identity.
- remote_revision: last server revision successfully downloaded or accepted; null before first upload.
- sync_state: local-only, pending-upload, synced, pending-delete, or conflict.
- last_synced_at, last_error_code, last_error_message.

This metadata is local-only. It must never appear in Bike Profile or AnalysisRun exports.

### sync_outbox

An append/update queue keyed by an operation ID:

- account ID, entity type and entity ID.
- operation: upsert-profile, delete-profile, or create-analysis-run.
- local revision / immutable payload snapshot.
- base_remote_revision: the exact remote version the operation expects to modify or delete.
- creation time, attempt count, retry-after timestamp and last failure.

Outbox writes and local profile changes must be committed in the same IndexedDB transaction. The UI must not report an offline edit as remotely synchronized.

## Push/pull behavior

### Bike Profile create

1. Save the profile locally.
2. Store an outbox upsert-profile with base_remote_revision = null.
3. On sync, insert through the authenticated user's Supabase repository.
4. On success, store the returned remote revision and mark synced.
5. On duplicate ID / already-existing row, fetch the remote profile and mark conflict; do not silently overwrite.

### Bike Profile update

1. Save a new local revision and outbox operation with the last known base_remote_revision.
2. PATCH only when owner_id, profile ID and expected remote revision match.
3. On success, store the new remote revision.
4. If no row is returned, fetch the current remote row and enter conflict state.
5. Never retry a stale revision with the newly fetched revision without user-visible conflict resolution.

### Bike Profile delete

Do not hard-delete the local record before the server acknowledges the delete. Write a tombstone and pending-delete state, hide the item from the normal active list, and retain its payload until the remote delete succeeds or the user cancels the operation.

The remote delete must use the last known revision. A changed or missing remote record is resolved explicitly rather than silently treated as a successful delete.

### AnalysisRun create

AnalysisRun is create-only. Queue the complete validated snapshot and insert it with the exact source profile ID/revision and solver commit SHA.

- Existing ID means an idempotency collision or conflict; never UPDATE the stored run.
- If the run references a profile that is still pending upload, upload the profile first.
- If the source Bike Profile is pending deletion, upload the AnalysisRun before deleting the source profile. The database intentionally has no foreign key so the saved run survives afterwards.
- Detached studies with null profile source can upload independently.

### Pull and account partitioning

- Pull remote Bike Profiles and AnalysisRuns for the signed-in user; persist them into the local cache with their remote revisions.
- Initial sync is paginated; never assume all history fits in one REST response.
- Cache records are namespaced by account ID. Signing out clears authenticated UI state; switching accounts must never show the previous account's cached bikes or AnalysisRuns.
- A local record created before sign-in is not silently assigned to the next signed-in user. The user must explicitly import/claim it or keep it in an unclaimed local workspace.

## Conflict policy

No automatic last-write-wins merge for geometry or suspension coordinates.

For a profile conflict, show:

- Local version and local edit timestamp.
- Remote version and server revision.
- Changed fields, including geometry points, component specs and configuration states.
- Actions: keep local (rebase only after explicit confirmation), keep remote, or export both copies for manual reconciliation.

A conflict must preserve both versions until the user decides. Unknown fields and provenance metadata must survive reconciliation. AnalysisRuns are immutable and are never merged.

## Session and request lifecycle

The current PostgREST client accepts a SupabaseSessionProvider. A structural SupabaseAuthSessionProvider adapter is now implemented: it maps the official Auth client's getSession result to the repository session contract and propagates refresh/session errors. Production integration must supply a real Supabase Auth client and handle sign-out events. The official SDK's getSession path refreshes sessions when necessary; the custom HTTP client receives a current access token for every operation. It must never store, import or accept a service-role/secret key. The Auth provider adapter is unit-tested, but no login UI or Supabase Auth SDK instance is currently wired into the application.

The Supabase JavaScript client currently documents automatic refresh through autoRefreshToken and session refresh through getSession / refreshSession. A hand-written adapter must not assume access tokens remain valid indefinitely.

## Realtime decision

Do not add Realtime to the first sync release.

- Initial/pull-on-focus synchronization is enough for a personal garage with a small number of records.
- Postgres Changes re-checks read authorization for each subscriber and has different scaling characteristics from broadcast.
- A later realtime feature can notify another device that a remote revision changed; the actual record must still be fetched and validated through the user's normal repository.
- Realtime notifications are hints, not the source of truth and not a substitute for revision compare-and-swap.

## Failure handling

- Network/DNS/TLS timeout: preserve local changes and retry with bounded exponential backoff.
- Expired/invalid session: pause sync and request re-authentication; never fall back to an admin credential.
- RLS 401/403: permanent authorization error; do not retry indefinitely.
- Revision mismatch: mark conflict and stop pushing that entity until resolved.
- JSON/schema validation failure: quarantine the payload and show a diagnostic; do not drop fields or silently downgrade.
- Duplicate AnalysisRun ID: treat as create-only conflict; verify the existing snapshot before deciding it is the same operation.

## Acceptance gates before UI integration

1. Account-partitioned local cache tests prevent profile/AnalysisRun leakage after account switch.
2. Outbox crash recovery: terminate between local commit, remote request and acknowledgement; replay must be idempotent.
3. Create/update/delete profile round trips pass online and offline.
4. Stale revision produces a durable conflict containing both local and remote versions.
5. AnalysisRun is uploaded before a pending deletion of its source profile.
6. Pagination covers more than the configured PostgREST page size without duplicates or gaps.
7. Sign-out and account switch clear authenticated in-memory state and never relabel unclaimed local records.
8. Exports include all local records and clearly identify pending/conflicted synchronization state.
9. No service-role/secret key appears in the client bundle or browser storage.
10. Hosted two-account tests and target-network DNS/TLS/latency checks pass before enabling the production cloud option.

## Research references checked 2026-12-23

- [Supabase Auth getSession](https://supabase.com/docs/reference/javascript/auth-getsession) — returns the session and refreshes it when necessary.
- [Supabase Auth sessions](https://supabase.com/docs/guides/auth/sessions) — access tokens are short-lived; the official JS client refreshes them automatically by default and emits token-refresh events.
- [Supabase Realtime Postgres Changes](https://supabase.com/docs/guides/realtime/postgres-changes) — subscriptions require publication membership, read grants and RLS policies; each change is authorized per subscriber.
- [Supabase Realtime benchmarks](https://supabase.com/docs/guides/realtime/benchmarks) — Postgres Changes has per-subscriber authorization cost and ordered single-thread processing.
- [Appwrite offline sync](https://appwrite.io/docs/products/databases/tablesdb/offline) — describes local storage, push/pull synchronization and an explicit conflict-resolution stage; Appwrite remains a comparison candidate, not a production choice.
