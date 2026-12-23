# P3 Multi-tab and Crash Recovery — Design

**Date:** 2026-12-23  
**Status:** Implemented and CI-verified on `p3-multitab-crash-recovery`; latest implementation evidence: [Run #602](https://github.com/Ellijiang/mtb-suspension-lab/actions/runs/51333606305)  
**Branch:** `p3-multitab-crash-recovery`  
**Parent:** `p3-browser-recovery-e2e` at `b45ff35b9dfa9b9aab5c20494bbb9e17e27eda3e`

## Intent

Extend P3 from single-tab browser recovery to same-origin multi-tab synchronization, account-session transitions, ambiguous server commit recovery, and IndexedDB upgrade lifecycle safety. Keep the current contract: local-first storage, user-triggered Sync now, no automatic sync, no Realtime, no hosted project or production credentials.

## Findings

1. `AccountSyncCoordinator.running` is instance-local. Two tabs create independent coordinators.
2. `listOutbox` obtains a readonly snapshot; it does not atomically claim an operation before the HTTP request. Two tabs can therefore select the same queued operation.
3. Remote CAS/create-only behavior protects remote data and can detect an already-committed matching snapshot, but local acknowledgement methods currently require the outbox operation to still exist. A competing tab can acknowledge and remove it first, leaving the second tab's acknowledgement/failure path to throw.
4. The locked dependency is `@supabase/supabase-js` / `@supabase/auth-js` 2.121.0. Auth session-refresh coordination is deliberately lockless by default since auth-js 2.107.0; the release source uses BroadcastChannel for session state notifications across tabs. Do not reintroduce the deprecated Auth `lock` option. Application-level outbox synchronization is a separate concurrency problem.
5. IndexedDB `blocked` is a progress event for a pending open/upgrade request, not a terminal failure. The request may later succeed once old connections close. The current helper rejects immediately on `blocked`, while leaving the request alive.
6. The repository caches its opened `IDBDatabase` Promise. On `versionchange`, the shared helper closes the connection; the repository may continue handing out the closed handle. An old application tab needs an explicit refresh-required state rather than using a closed connection or trying to operate on a newer schema with stale code.
7. Existing browser tests simulate a PostgREST outage before a request is accepted. Unit tests cover some server-committed / local-acknowledgement recovery, but a real browser test for an accepted remote write whose response is lost is missing.

## Decisions

### A. Serialize application sync, not Supabase Auth

Use Web Locks API with a stable, origin-wide exclusive lock name such as `mtb-suspension-lab:account-sync:v1`, covering the complete pull/reconcile/push run. Use `ifAvailable: true` so a second tab receives a clear “another tab is already syncing” result instead of silently launching a duplicate run. A single global lock is intentional: Supabase Auth session storage is shared across tabs on this origin and account identity may change while a task is queued. Keep the existing per-operation account/session pinning as the data-integrity boundary.

On supported browsers this lock is scoped to the same origin, works across windows/tabs/workers, and is automatically released when the async callback settles or its execution context is terminated. The application must fail closed for browser environments without Web Locks rather than silently claiming cross-tab-safe synchronization. Node/unit tests use an injected deterministic lock or the existing same-instance guard; production browser runtime must use the browser lock.

### B. Keep local acknowledgement and remote operations recoverable

Preserve revision-CAS for Bike Profiles and create-only semantics for AnalysisRuns. Test both:
- same outbox work requested by two tabs at once; only one tab may run the coordinator;
- server accepts a profile create but its response is lost before the browser can acknowledge it; after reload, the retry must recognize the identical remote snapshot and clear the durable local outbox without creating a duplicate or conflict.

If a local acknowledgement is made idempotent, its no-op path must prove that the expected entity metadata/cache is already in the acknowledged state. Never treat a missing outbox row as success without checking the account, entity, revision and payload semantics.

### C. Verify Auth broadcasts and account switching

Use two pages in the same Playwright BrowserContext so they share the same origin's localStorage, BroadcastChannel and IndexedDB. Verify that Auth changes in one page update the other page's visible account state, and that an account switch never exposes the previous account's private Bike Profiles or AnalysisRuns. Do not use two isolated BrowserContexts for this test; those intentionally do not share the session.

### D. Handle IndexedDB upgrade lifecycle explicitly

Add regression coverage for:
- a blocked open request that later succeeds after the blocker closes;
- an old connection receiving `versionchange` and being closed;
- repository behavior after its connection is closed;
- no orphaned database connections and no permanently cached failed/closed connection.

The old page must be told that a new application version/database schema is ready and that it needs a page reload. Do not transparently re-open a newer schema using stale in-memory application code. An upgrade request's `blocked` event should not be treated as a terminal failure if the request remains active.

## Scope and non-goals

**In scope:** browser-level contention, sync lock adapter, account-switch tests, ambiguous commit recovery, IndexedDB connection/versionchange handling, CI and status docs.

**Out of scope:** hosted Supabase activation, background/timer sync, Supabase Realtime, a new backend provider decision, account deletion/export/production backup, dynamic simulation, new kinematic solvers, merging to main, release or deployment.

## Acceptance — verified in Run #602 (2026-12-23)

- Two tabs sharing one browser context cannot run duplicate push flows; only one writer reaches the remote profile create endpoint for the queued profile.
- A concurrent second-tab Sync now reports the lock state without corrupting local state.
- Auth session changes propagate across tabs; account B never sees account A's private local or remote records after the switch.
- A committed remote create with a lost browser response recovers after reload with exactly one remote record and zero pending operations.
- IndexedDB blocked/versionchange tests prove the open promise and cached connection cannot leak or leave the old application tab using a closed connection silently.
- Full typecheck, 215 unit tests / 27 files, production build, 17 standard Chromium E2E, local Supabase RLS/Auth/PostgREST tests, and 8 authenticated browser E2E pass on implementation commit `7ce7240f43e0c1407691165eecad59b0ed5d9d29`.
- A Linux-only E2E sends `SIGKILL` to every Chromium process using the unique persistent profile after an accepted remote write; on relaunch, the test explicitly signs in again because Auth localStorage session persistence is not guaranteed under forced termination. The original account Bike Profile and pending outbox are recovered, and retry leaves exactly one remote row without conflict.
- The status documents continue to distinguish Chromium/local-Supabase CI evidence from physical Safari, hosted service, OS-crash/power-loss and production recovery evidence.
- No merge, release or deployment occurs.

## References checked 2026-12-23

- Supabase JS release `v2.121.0`: https://github.com/supabase/supabase-js/releases/tag/v2.121.0
- Supabase Auth lockless-coordination migration: https://github.com/supabase/supabase-js/blob/v2.121.0/packages/core/auth-js/migrations/lockless-coordination.md
- Supabase Auth GoTrueClient BroadcastChannel implementation: https://github.com/supabase/supabase-js/blob/v2.121.0/packages/core/auth-js/src/GoTrueClient.ts
- MDN Web Locks API: https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API
- W3C IndexedDB 3.0: https://www.w3.org/TR/IndexedDB/
- MDN IndexedDB versionchange and transaction lifecycle: https://developer.mozilla.org/en-US/docs/Web/API/IDBDatabase/versionchange_event and https://developer.mozilla.org/en-US/docs/Web/API/IDBDatabase/transaction

## Implementation evidence and remaining boundaries

Implemented files include `src/storage/browserCrossTabSyncLock.ts`, its tests, `src/storage/accountSyncCoordinator.ts`, the coordinator test suite, `src/storage/workspaceDatabase.ts`, `src/storage/indexedDbAccountWorkspaceRepository.ts`, their tests, `src/App.tsx`, `src/styles.css`, and `e2e/account-recovery.spec.ts`.

Run #602 passed these eight authenticated browser scenarios against the disposable local Supabase stack:
1. Offline PostgREST recovery after reload and re-login.
2. Same-account fresh browser-context retrieval and second-account isolation.
3. Same-context two-tab Sync now contention with one remote writer.
4. Cross-tab Auth account switching and private-bike partition isolation.
5. Remote profile insert accepted (HTTP 201), browser response dropped, tab reopened and outbox retry idempotently reconciles one remote row.
6. Entire Chromium persistent profile gracefully closed and relaunched; Auth session, IndexedDB Bike Profile and pending outbox recover.
7. A newer tab upgrades the IndexedDB schema and older tab receives a refresh-required UI notice.
8. Chromium is force-killed on Linux and relaunched with the same profile; after explicit re-login, the original Bike Profile and durable outbox remain available and retry converges to one remote row with no conflict. The Auth localStorage session itself was not restored by the forced kill.

Unit tests additionally confirm a blocked database open request waits for the old connection to close, and a repository invalidated by versionchange cannot keep writing through a stale cached connection; pre-upgrade Bike Profile and outbox rows remain present.

Not proven: OS-level crash, power loss, disk corruption, physical iOS Safari/iPadOS Safari, Firefox/WebKit matrix, hosted Supabase, production backup/restore or target-network latency. The Linux Chromium process-level `SIGKILL` test passes only with explicit re-login; automatic Auth session restoration after forced termination is not claimed. No merge/release/deployment was performed.
