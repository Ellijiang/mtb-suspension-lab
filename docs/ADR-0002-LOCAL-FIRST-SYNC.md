# ADR-0002 — Local-first synchronization for private Bike Garage

**Status:** Adopted; account-scoped local persistence, explicit manual push/pull sync, user-facing conflict resolution, same-origin multi-tab sync serialization, ambiguous-commit recovery and IndexedDB upgrade lifecycle handling are implemented and Chromium/local-Supabase CI-verified. Hosted production enablement remains open.  
**Date:** 2026-12-23  
**Scope:** 0.8.0 account-backed Bike Garage and AnalysisRun history.  
**Depends on:** ADR-0001 and the local Supabase database/Auth/PostgREST proof of concept.

## Context

Bike Garage uses device-local IndexedDB for unclaimed device records and a separate account-partitioned IndexedDB workspace for authenticated accounts. When a Supabase project is configured, the UI provides email sign-up/sign-in, restores the Auth session, and offers an explicit Sync now action. Account-mode profile and AnalysisRun changes are committed atomically with sync metadata and durable outbox snapshots. A local two-account Auth/PostgREST test verifies the database permission boundary. The public Pages preview has no hosted Supabase project configured, so it remains device-only. A successful local CLI test is not evidence of a hosted production deployment.

The domain model contains two different persistence types:

- Bike Profile is mutable and uses an optimistic revision.
- AnalysisRun is an immutable snapshot and uses create-only semantics.

A sync layer must preserve those semantics and must not mutate exported domain JSON with local-only metadata.

## Decision

Keep IndexedDB as the local working store. Treat the cloud repository as a per-account remote replica. Introduce a separate local sync metadata/outbox layer instead of embedding sync state into Bike Profile or AnalysisRun JSON documents.

The implemented first sync mode is explicit and user-triggered: the user chooses Sync now, which pulls/reconciles the remote account snapshot first and then pushes ready outbox operations in dependency order. It does not start automatically at app launch or foreground, and does not use realtime subscriptions. This keeps the first version inspectable and avoids silently moving user data.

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

**Implemented behavior:** a revision mismatch or immutable AnalysisRun ID collision is stored as a durable conflict containing the local payload, the observed remote payload (when available), base/observed revisions and a reason. The account panel displays unresolved conflict counts, entity IDs, reasons and revision context. Users can keep local or remote for Bike Profiles; keeping local queues a revision-CAS write against the observed remote revision, while a missing remote copy only permits a local create retry. Bike Profiles also support explicit field-by-field merge: plain objects are compared recursively, arrays remain atomic groups, all differing values require an explicit side selection, and the resulting profile must pass full domain validation before a CAS-based upsert is queued. Resolved records remain browsable in local history with both original JSON payloads exportable. AnalysisRuns are immutable: users can keep remote or preserve the remote ID and create a new local copy; field merge is prohibited. The coordinator blocks automatic overwrites and preserves both copies.

**Still missing:** broader offline/reload/re-login recovery acceptance, a real-device UI acceptance pass and hosted-service validation. Unresolved conflicts remain preserved and blocked until an explicit user action; they are not silently rebased or discarded.

Current account-panel behavior:

- Local and remote conflict snapshots are preserved and can be exported independently as JSON.
- Base and observed remote revisions are shown for review.
- Bike Profile field merge presents each differing object field and requires a local/remote selection; arrays are selected as a whole so linked records stay together.
- The complete merged profile is validated before a revision-aware upload is queued; resolved history remains browsable and exportable.

AnalysisRuns remain immutable and are never merged. If two different snapshots collide on the same ID, preserve both payloads in the conflict record and require an explicit user decision.

## Session and request lifecycle

The account panel is wired to the official Supabase JavaScript client when the browser has a project URL and publishable key configured:

- Email/password sign-up and sign-in use the Supabase Auth client.
- Initial session restoration uses getSession(); onAuthStateChange updates the in-memory account identity.
- “Sign out on this device” uses local sign-out scope so other device sessions are not implicitly revoked.
- The structural SupabaseAuthSessionProvider adapts the current SDK session to the repository contract.
- The PostgREST client sends the publishable key plus the current user's access token. Account-scoped repositories pin operations to the expected user ID and refuse to send queued data if the session changes to another account.

The official SDK handles token refresh. The coordinator obtains a current session for the pull and refreshes/checks account identity between pushed operations. No service-role or admin credential is accepted in browser variables.

**Deployment boundary:** no hosted Supabase project is configured in the public Pages preview. The real Auth UI and sync path are available in a configured local/development environment, and CI tests the local Supabase CLI stack. Hosted signup, hosted RLS/Data API permissions, account recovery and target-network behavior remain unverified.

## Cross-tab coordination and IndexedDB schema lifecycle

### Application sync mutex

`Sync now` is serialized across same-origin browser tabs with the Web Locks API.

- The lock name is `mtb-suspension-lab:account-sync:v1`; it is a single origin-wide exclusive lock, deliberately not one lock per account.
- It covers the complete coordinator run: remote pull, local reconciliation, and outbox push. Locking only the POST phase would still permit duplicate pulls/reconciliation races.
- `ifAvailable: true` makes a second tab receive a typed busy result rather than queueing another sync run or issuing a second write.
- The lock is independent of Supabase Auth's own session-refresh coordination. Do not restore the deprecated Supabase Auth custom `lock` option; Auth state propagation remains the responsibility of the official SDK.
- Existing account/session identity checks remain mandatory after lock acquisition and before each operation/request. The global lock prevents two coordinators from racing; it does not replace authorization or account pinning.
- A browser without Web Locks fails closed for cloud Sync now and keeps local editing/storage available. No uncoordinated fallback is allowed.

CI uses two pages in the same Playwright BrowserContext. The test holds Tab A's profile POST, requests Sync now in Tab B, verifies that Tab B gets the busy response and emits no second profile write, then releases Tab A and confirms one acknowledged outbox operation.

### Ambiguous remote commit

An HTTP request can be committed by PostgREST while the response never reaches the page. The durable outbox must remain the source of retry truth.

A browser E2E intercepts the request with `route.fetch()`, allows PostgREST to return HTTP 201, then aborts the response back to the application. The browser is closed and reopened, the operation retries after its normal bounded backoff, the coordinator detects the identical remote profile and acknowledges the original outbox operation. Acceptance requires exactly one remote row, no unresolved conflict and no lost local payload.

### IndexedDB upgrade lifecycle

- An IndexedDB `blocked` event is informational, not terminal. The open request remains alive and can succeed after the old connection closes.
- Existing connections handle `versionchange` by emitting an application event and closing. This allows the newer tab's upgrade to proceed.
- An older repository is invalidated and refuses further operations with `WorkspaceDatabaseVersionChangedError`; it must not transparently open a newer schema with stale in-memory application code.
- The old tab receives a visible refresh-required notice. The user can reload into the new application/database schema.
- Failed open promises are evicted from the repository cache so a subsequent open can retry.
- Unit and browser tests verify blocked-then-success, existing Bike Profile/outbox preservation, old-tab refusal/notice and version bump.

### Verified evidence and limits

Run [#602](https://github.com/Ellijiang/mtb-suspension-lab/actions/runs/51333606305) on `7ce7240f43e0c1407691165eecad59b0ed5d9d29` passed 215 unit tests across 27 files, 17 standard Chromium E2E, 8 authenticated Chromium E2E, two pgTAP files / 36 assertions and one local Auth/PostgREST dual-account integration test. The authenticated tests include same-origin multi-tab locking, cross-tab account switching/partition isolation, lost-response recovery, graceful persistent-profile close/relaunch, IndexedDB upgrade notice, and Linux Chromium process-group `SIGKILL` followed by explicit re-login and recovery of the original account Bike Profile/outbox with exactly one remote row and no conflict.

This is disposable local Supabase + Chromium evidence, not hosted production evidence. The Linux `SIGKILL` scenario confirms the account's IndexedDB Bike Profile and outbox can be recovered after the user signs in again, but the Supabase Auth localStorage session key is absent after the forced termination; automatic sign-in restoration is not guaranteed. The test does not prove OS crash, power loss, disk corruption, physical iOS Safari or Firefox/WebKit compatibility, or production backups. The app still performs only user-triggered sync; no background sync or Realtime is enabled.

## Automatic sync and Realtime decision

The current release deliberately uses only the user-triggered Sync now action.

- No automatic sync at page load or foreground.
- No timer/background worker.
- No Supabase Realtime subscription.
- Pull is authoritative for the current remote account snapshot; local edits and queued operations are reconciled before eligible pushes proceed.
- A future realtime feature may notify another device that a remote revision changed; the record must still be fetched and validated through the user's normal repository.

Realtime notifications are hints, not the source of truth and not a substitute for revision compare-and-swap.

## Failure handling

- Network/DNS/TLS timeout: preserve local changes and retry with bounded exponential backoff.
- Every PostgREST request is bounded by a configurable total deadline (30 seconds by default), including response-body consumption. A stalled fetch is aborted; fetch and body-stream failures are normalized to a transient transport error, so the local outbox payload remains pending and follows bounded retry policy. The deadline begins after Auth session lookup returns; hosted-network latency and Auth SDK session-refresh deadlines remain separate acceptance work.
- Expired/invalid session: pause sync and request re-authentication; never fall back to an admin credential.
- RLS 401/403: permanent authorization error; do not retry indefinitely.
- Revision mismatch: mark conflict and stop pushing that entity until resolved.
- JSON/schema validation failure: quarantine the payload and show a diagnostic; do not drop fields or silently downgrade.
- Duplicate AnalysisRun ID: treat as create-only conflict; verify the existing snapshot before deciding it is the same operation.

## Acceptance gates before hosted production enablement

| Gate | Current state |
|---|---|
| Account-partitioned local cache prevents Bike Profile / AnalysisRun leakage | Implemented and unit-tested |
| Atomic local save + sync metadata + outbox enqueue | Implemented and unit-tested |
| Outbox ordering, source-profile dependency and delete tombstones | Implemented and unit-tested |
| Idempotent recovery after repeated profile/AnalysisRun writes | Implemented and unit-tested |
| Local snapshot pull, reconciliation and paginated remote AnalysisRun reads | Implemented; pagination tests exceed 500 records |
| Durable conflict record preserves local and remote payloads | Implemented and unit-tested |
| User-facing keep-local / keep-remote / Bike Profile field merge / immutable AnalysisRun copy resolution | Implemented and CI-verified |
| Sign-out/account-switch guard and unclaimed-local separation | Implemented and unit-tested |
| Local Supabase RLS + Auth + PostgREST two-account HTTP test | Passed in local CLI CI |
| Hosted two-account Data API and Auth test | Not run; no hosted project is linked |
| User export/delete/restore and production backup recovery | Not implemented / not verified |
| Target-network DNS/TLS/login/CRUD latency | Not measured |
| No service-role/secret key in client bundle | Browser adapters only accept publishable key + user JWT; verify again at release |

The current user-facing sync feature is a user-triggered action, not background sync. Do not advertise hosted cross-device sync as live until the hosted gates above pass.

## Research references checked 2026-12-23

- [Supabase Auth getSession](https://supabase.com/docs/reference/javascript/auth-getsession) — returns the session and refreshes it when necessary.
- [Supabase Auth sessions](https://supabase.com/docs/guides/auth/sessions) — access tokens are short-lived; the official JS client refreshes them automatically by default and emits token-refresh events.
- [Supabase Realtime Postgres Changes](https://supabase.com/docs/guides/realtime/postgres-changes) — subscriptions require publication membership, read grants and RLS policies; each change is authorized per subscriber.
- [Supabase Realtime benchmarks](https://supabase.com/docs/guides/realtime/benchmarks) — Postgres Changes has per-subscriber authorization cost and ordered single-thread processing.
- [Appwrite offline sync](https://appwrite.io/docs/products/databases/tablesdb/offline) — describes local storage, push/pull synchronization and an explicit conflict-resolution stage; Appwrite remains a comparison candidate, not a production choice.
