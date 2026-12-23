# P3 Browser Recovery E2E Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Verify account recovery and sync reliability through a real Chromium browser connected to the ephemeral local Supabase stack used by CI.

**Architecture:** Reuse the existing `database-security` job and its local Supabase stack, adding an isolated Playwright spec that exercises sign-up, private account storage, failed/recovered sync, reload, re-login, fresh-browser recovery, and account separation. Keep all privileged credentials inside the CI runner and expose only the local Supabase URL plus publishable key to the Vite browser process.

**Tech Stack:** React 19, TypeScript, Vite 7, Supabase JS 2.121.0, Playwright 1.55+, Supabase CLI v3, PostgreSQL 17, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-23-p3-browser-recovery-design.md`

## Global Constraints

- Work only on `p3-browser-recovery-e2e`; do not merge, release, deploy, or modify `main`.
- Keep Sync now user-triggered; do not add background workers, timers, or Realtime.
- Use the existing Bike Profile v1 / AnalysisRun v1 contracts and account-partitioned IndexedDB repositories.
- Do not expose `SECRET_KEY`, `SERVICE_ROLE_KEY`, `ADMIN_API_KEY`, or `ADMIN_JWT` to Vite or Playwright browser pages.
- Do not use a hosted Supabase project or production user data.
- Do not broaden the solver or add new product modules in this task.
- Report Chromium viewport/browser evidence separately from physical iOS Safari and hosted-cloud acceptance.

## Review Focus

- Supabase signup configured without email confirmation must return a browser session; the test must wait for the authenticated state, not assume the click completed.
- An aborted PostgREST pull must leave the profile visible locally and its outbox pending; after reconnect, the same operation must be acknowledged exactly once.
- A full page reload must restore the Supabase session while the Bike Garage still requires an explicit switch from device storage to private account storage.
- A fresh browser context must not inherit the first context's localStorage/session, but must recover the account's remote profile after a UI sign-in and Sync now.
- A different user in a separate context must not receive the first account's profile after a successful pull.

---

### Task 1: Authenticated browser recovery and isolation coverage

**Files:**
- Create: `e2e/account-recovery.spec.ts`
- Modify: `.github/workflows/ci.yml`

**Interfaces:**
- Uses the current Bike Garage UI selectors: `.account-access`, `.account-connected`, `.account-sync-message`, `Private account`, `Sync now`, `Profile name *`, `First frame size *`, and `Create bike profile`.
- Uses the existing CI Supabase environment variables `API_URL` and `PUBLISHABLE_KEY`; Vite receives them as `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`.
- No production interface changes are expected. If a failure requires application code, add the regression assertion first and implement only the minimal fix.

- [ ] **Step 1: Add the browser tests first**
  - Test `retains pending account data through a PostgREST outage and restores the session after reload and re-login`:
    - sign up through the UI with a unique email and password;
    - explicitly switch Bike Garage to Private account storage;
    - create a bike profile with a unique name;
    - abort `**/rest/v1/**` requests and click Sync now;
    - assert `Pull not complete`, a remaining pending operation, and the profile still visible;
    - remove the route, click Sync now, and assert `1 of 1 queued changes acknowledged`;
    - reload, open the account panel, assert the authenticated account is restored, choose Private account, and verify the profile remains visible;
    - sign out, select Sign in, sign back in, choose Private account, and verify the profile remains visible.
  - Test `recovers a synced bike in a fresh browser and keeps it isolated from another account`:
    - create a profile in Account A and Sync now;
    - open a separate browser context, sign into Account A through the UI, select Private account, Sync now, and assert the profile is imported;
    - open another independent context, sign up Account B, select Private account, Sync now, and assert Account A's profile is absent.
  - Use unique test email addresses; do not share browser contexts between accounts.

- [ ] **Step 2: Wire the ephemeral Supabase browser test into CI**
  - Add `'p3-*'` to the workflow push branch filters.
  - In `database-security`, after the existing local Auth/PostgREST API test:
    - install npm 10.9.9;
    - run `npm ci`;
    - run `npx playwright install --with-deps chromium`;
    - run `npm run test:e2e -- e2e/account-recovery.spec.ts` with only `VITE_SUPABASE_URL: ${{ env.API_URL }}` and `VITE_SUPABASE_PUBLISHABLE_KEY: ${{ env.PUBLISHABLE_KEY }}` passed into the step.
  - Keep admin/secret environment variables out of that step's `env` block.

- [ ] **Step 3: Run the red/green integration cycle**
  - Push/commit the test and workflow change on this isolated branch so GitHub Actions executes the new spec.
  - Read the exact browser test output. If a test fails, identify whether it is a test setup defect or an application defect; do not weaken the acceptance assertion to hide a product failure.
  - For an application defect, add a focused failing regression test, then make the smallest fix. Keep the existing UI contract and account isolation rules intact.
  - Re-run the dedicated browser scenario and the complete workflow after fixes.

- [ ] **Step 4: Verify all existing gates**
  - Expected: the full workflow passes: TypeScript typecheck, all Vitest unit tests, production build, existing Chromium E2E tests, local Supabase migrations, pgTAP assertions, dual-account Auth/PostgREST HTTP integration, and the new authenticated browser-recovery scenarios.
  - Expected: browser test environment contains the local URL/publishable key only; no admin key appears in Vite startup or Playwright step environment.

- [ ] **Step 5: Commit the verified implementation**
  - Commit message: `test: cover authenticated browser recovery and account isolation`

### Task 2: Synchronize the project status and next milestone documents

**Files:**
- Modify: `docs/IMPLEMENTATION-STATUS.md`
- Modify: `docs/EXECUTION-PLAN-NEXT-MILESTONES.md`
- Modify: `docs/PROJECT-ROADMAP.md` only if its P3-R completion language needs updating.

**Interfaces:**
- Evidence: exact GitHub Actions run, head SHA, job conclusions, and Playwright test counts from Task 1.
- Preserve the distinction between local Supabase CI and hosted production acceptance.

- [ ] **Step 1: Update current evidence**
  - Record the exact green run that includes the new browser-recovery tests.
  - Add the browser scenarios and actual test count to the verification section.
  - Update stale P3-R paragraphs that still say conflict field-merge / history UI or all E2E recovery checks are unimplemented.
- [ ] **Step 2: Keep the outstanding gates explicit**
  - Hosted Supabase two-account verification, account export/delete, production backup/restore, Hangzhou target-network latency, real iPhone/iPad Safari, and multi-tab/browser-crash acceptance remain open unless independently verified.
  - Do not label the local CI result production-ready.
- [ ] **Step 3: Commit documentation**
  - Commit message: `docs: record authenticated browser recovery verification`

