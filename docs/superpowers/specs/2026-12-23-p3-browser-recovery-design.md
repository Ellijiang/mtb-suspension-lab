# P3 Browser Recovery E2E — Design

**Date:** 2026-12-23  
**Status:** Approved for execution under the user's delegated engineering authority  
**Branch:** `p3-browser-recovery-e2e`

## Intent

Prove the account and synchronization workflow through a real browser connected to an ephemeral local Supabase stack. The objective is to catch failures at the boundary between the visible application, Supabase Auth, PostgREST, and the account-partitioned IndexedDB workspace before enabling any hosted service.

## Current state

The development branch already has email sign-up/sign-in, persisted Supabase sessions, account-partitioned IndexedDB storage, a durable outbox, explicit pull-then-push sync, retryable transport errors, and conflict-safe reconciliation. Existing CI verifies these through unit tests, Chromium tests without Supabase configuration, local pgTAP, and a Node HTTP test using two Auth users. It does not yet drive the browser through authenticated flows against Supabase.

## Goals

1. Register through the actual account UI and create a Bike Profile in the private account workspace.
2. Interrupt PostgREST requests, verify the profile remains locally available and pending, restore connectivity, and verify Sync now acknowledges it.
3. Reload the page and verify the saved Auth session is restored and the account workspace can be reopened.
4. Sign out and sign back in through the UI, then verify the account's profile is still available.
5. Use a fresh browser context to sign in to the same account, pull the remote profile, and verify cross-browser recovery.
6. Use a different account in another fresh context and verify that the first account's profile is not visible.
7. Run these tests only against a local, disposable Supabase stack in CI.

## Non-goals

- No hosted Supabase project, production credentials, or real user data.
- No automatic/background synchronization, Realtime, or changes to the current user-triggered Sync now contract.
- No production provider/region decision, backup implementation, account export/delete workflow, or claim of production readiness.
- No expansion of solver topology, dynamic simulation, or broad UI redesign.
- No service-role/admin key in browser-visible Vite environment variables.

## Approaches considered

1. **Extend the existing database-security CI job with browser integration tests (chosen).** It already starts a local Supabase stack and runs migration/RLS/Auth/PostgREST checks. Reuse that ephemeral stack, install the app's locked dependencies and Chromium, then run a dedicated Playwright spec with only the local API URL and publishable key exposed to the browser. This avoids duplicate Supabase stacks and keeps the security and browser evidence on the same database state.
2. **Create a separate browser-auth CI job.** This isolates responsibilities but repeats the local Supabase startup, migrations, and Docker resource cost.
3. **Mock Auth/PostgREST in Playwright.** Faster, but it would not verify the real SDK's persisted session, token lifecycle, PostgREST authorization, or server reconciliation. Rejected for this milestone.

## Design

- Add `e2e/account-recovery.spec.ts` with two end-to-end scenarios:
  - PostgREST interruption → local data preserved → reconnect and sync → page reload/session restore → sign-out/sign-in recovery.
  - One account syncs a bike; a fresh browser context logs in and retrieves it; a different account cannot see it.
- Generate unique test identities for each scenario. The CI Supabase stack is reset at job start and is disposable; no production or shared hosted account is used.
- Extend `.github/workflows/ci.yml` so the existing database-security job pins npm, runs `npm ci`, installs Chromium and runs only the new account-recovery spec against the local Supabase API.
- Inject `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` only into the Playwright step; keep admin/secret credentials out of the browser process.
- Enable push CI for the `p3-*` development-branch family so this branch receives automatic verification.
- Change application code only if the new browser test exposes a reproducible product defect; each such fix must have a test-first regression.

## Acceptance

- The new Playwright scenarios pass in Chromium against the ephemeral local Supabase stack.
- Existing typecheck, unit tests, production build, existing Playwright suite, pgTAP, and two-account Auth/PostgREST integration test remain green.
- The browser never receives an admin/service-role key.
- Status and execution-plan documents distinguish the new local browser evidence from hosted/real-device acceptance, which remains open.
- No merge, release, or deployment is performed.
