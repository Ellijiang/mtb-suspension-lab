# P3 Multi-tab and Crash Recovery — Implementation Plan

**Goal:** Make user-triggered account sync safe across tabs and recoverable when the server commits but the browser loses the response. Add explicit IndexedDB upgrade lifecycle behavior.

**Design:** `docs/superpowers/specs/2026-12-23-p3-multitab-crash-recovery-design.md`

**Working branch:** `p3-multitab-crash-recovery`  
**Base:** `b45ff35b9dfa9b9aab5c20494bbb9e17e27eda3e`

## Constraints

- Do not change the Supabase Auth client's deprecated lock option.
- Keep the explicit, user-triggered Sync now contract.
- Keep the lock around the whole coordinator run, including pull and local reconciliation.
- Use a global same-origin sync lock because all tabs share the same Supabase browser session storage; keep the existing per-operation account ID/session pinning.
- Fail closed for browser sync where Web Locks is unavailable; do not silently fall back to uncoordinated network writes.
- No admin/service-role key in browser environment.
- No production hosted Supabase account or user data.
- Do not merge, release, deploy or alter main.

## Task 1 — Cross-tab lock primitive and coordinator coverage

**Files likely to change:**
- Create `src/storage/browserCrossTabSyncLock.ts` and `src/storage/browserCrossTabSyncLock.test.ts`.
- Modify `src/storage/accountSyncCoordinator.ts` and tests.
- Modify `src/storage/createSupabaseAccountSyncRuntime.ts` and tests if composition needs an injected lock.

Steps:
1. Define a small injectable exclusive-lock contract.
2. Implement a browser Web Locks adapter using one stable project-level lock name and `ifAvailable: true`.
3. Return a typed busy error when another tab owns the lock; return a typed unavailable error in an insecure/unsupported browser.
4. Preserve same-instance `running` guard.
5. Add tests proving a second independent coordinator sharing a lock provider cannot enter at the same time and that lock release happens on resolve/reject.
6. Make browser runtime use this adapter; keep unit tests explicit about their lock provider.

## Task 2 — Real same-context multi-tab browser test

**File:** `e2e/account-recovery.spec.ts` (or a dedicated `e2e/multitab-sync.spec.ts`).

1. Sign up Account A, select account storage and create one Bike Profile.
2. Open a second page in the same BrowserContext; wait for session propagation and choose the same account workspace.
3. Stall the first tab's profile POST after it reaches the local Supabase service.
4. Start Sync now from tab 1, then request Sync now in tab 2.
5. Assert tab 2 receives the busy state and never issues a second profile write.
6. Release tab 1; assert one remote profile, one acknowledged outbox operation and no unresolved conflict.
7. Switch/sign out from tab 2 and verify account state propagates to tab 1; sign into Account B and verify A's local/remote profile is not visible.

## Task 3 — Ambiguous remote commit recovery in a real browser

1. Create a new account and a profile.
2. Intercept the profile POST with `route.fetch()` so PostgREST completes the remote write, then abort the response back to the page.
3. Assert the browser reports a transient failure and the durable outbox remains pending while the server has accepted the profile.
4. Reload or close/reopen the page in the same BrowserContext.
5. Retry Sync now. The coordinator must detect the matching existing remote create, acknowledge the original queued snapshot and not create a duplicate or conflict.
6. Assert one remote row, no pending operations and a successful UI summary.

## Task 4 — IndexedDB blocked/versionchange lifecycle

**Files likely to change:**
- `src/storage/workspaceDatabase.ts` and tests.
- `src/storage/indexedDbAccountWorkspaceRepository.ts` and tests.
- A small typed error/event or UI refresh-required state if the repository must stop serving a stale schema.

Steps:
1. Add a deterministic test for an open request that enters `blocked`, then succeeds after the other connection closes.
2. Ensure the request is not treated as permanently failed while it can still complete; if a bounded user-facing wait state is added, it must not orphan a later successful handle.
3. Invalidate the repository's cached database handle on versionchange and explicitly mark the page as needing a reload; do not silently re-open a newer schema with old code.
4. Verify fresh repositories after reload can open the upgraded schema and preserve existing profile/outbox data.
5. Verify repeated blocked/failure attempts do not retain a dead cached Promise or leak an opened handle.

## Task 5 — CI, documentation and exact-HEAD verification

1. Run the new unit and Chromium tests against the ephemeral local Supabase stack.
2. Run TypeScript, all unit tests, production build, standard E2E, pgTAP, dual-account Auth/PostgREST integration and authenticated browser E2E.
3. Update `docs/ADR-0002-LOCAL-FIRST-SYNC.md`, `docs/IMPLEMENTATION-STATUS.md`, `docs/EXECUTION-PLAN-NEXT-MILESTONES.md` and `docs/PROJECT-ROADMAP.md` only with exact verified results.
4. Record physical iOS Safari, other engines, hosted Supabase, production backups and target-network latency as still open unless separately verified.
5. Stop before merge/release/deploy.

## Review checklist — current implementation acceptance passed in Run #602

- [x] No unprotected duplicate sync path remains in the browser runtime; the full coordinator run is guarded by the Web Locks provider.
- [x] A busy tab never clears or mutates another tab's outbox state; two-tab browser E2E asserts only one profile writer.
- [x] Session/account identity remains checked after lock acquisition and during each operation; same-context A/B account switching and partition isolation pass.
- [x] A lost response after successful remote commit is recoverable without duplicate records; both page-reopen and full persistent-profile relaunch E2E pass after an accepted HTTP 201.
- [x] No data is removed to “fix” a failed test; retry backoff and durable outbox semantics are preserved.
- [x] IndexedDB blocked/versionchange lifecycle tests prove delayed upgrade completion, old repository invalidation, data preservation and reload-required UI notice.
- [x] CI green for implementation commit `7ce7240f43e0c1407691165eecad59b0ed5d9d29` in [Run #602](https://github.com/Ellijiang/mtb-suspension-lab/actions/runs/51333606305): 215 unit tests, 17 standard Chromium E2E, 8 authenticated browser E2E, 36 pgTAP assertions and 1 dual-account Auth/PostgREST integration.
- [x] Documentation evidence records the exact run and keeps hosted, physical-device and forced-crash limitations explicit.

## Follow-up outside this slice

- [x] Force-kill the Chromium process group on Linux; after relaunching the same profile, explicitly sign in again and verify account Bike Profile/outbox recovery with exactly one remote row (Run #602).
- [ ] Simulate OS-level crash, power loss or storage-device corruption; these are distinct from killing browser processes.
- [ ] Real iOS Safari/iPadOS Safari, Firefox and WebKit acceptance.
- [ ] Hosted Supabase two-account Auth/Data API security and account export/delete/backup/restore.
- [ ] Measure DNS, TLS, sign-in and profile/AnalysisRun CRUD p95 on the target China/Hangzhou networks.
