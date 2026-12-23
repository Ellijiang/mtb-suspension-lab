# Implementation Status

**As of:** 2026-12-23  
**Active development branch:** `p3-multitab-crash-recovery` (based on `p3-browser-recovery-e2e`, itself based on `0.8.0-domain-foundation`)  
**Stable baseline branch:** `0.7.0-engineering-foundation`  
**Public release:** `0.6.0` standalone HTML preview; no 0.8.0 release has been published.

## 0.8.0 domain foundation — current work

### Implemented in source

- **Bike Profile v1 domain contract**: identity, multiple frame sizes, coordinate systems, frame geometry, suspension topologies, configurations, components and per-field geometry provenance.
- **Versioned schemas**: Bike Profile JSON Schema at `schemas/bike-profile.v1.schema.json` and immutable AnalysisRun schema at `schemas/analysis-run.v1.schema.json`; both use JSON Schema draft 2020-12 and are validated in CI against full Single Pivot/Four-bar fixtures using Ajv 2020-12 plus format validation.
- **Runtime validation**: path-specific errors, cross-object references, units and coordinate-system consistency, unique configuration state selections, unsupported topology gating and extension-field preservation.
- **Bike Garage UI**: create/rename/edit multiple bike profiles, add frame sizes, edit all 11 modeled dimensions for existing frame sizes, view geometry/provenance, import/export Bike Profile JSON and delete with revision protection plus explicit confirmation. Export filenames preserve Unicode names.
- **Suspension setup**: create or edit supported Single Pivot and four-bar coupler-axle models in place, choose frame size, enter rear-shock stroke, and preserve existing model/configuration identifiers. Changed point and shock-stroke evidence is replaced with unverified manual-input provenance. Topology changes remove stale point provenance.
- **Solver bridge**: selected Bike Profile configurations map into the existing Single Pivot and Four-bar solvers. Missing shock stroke, unsupported topology and non-top-out reference states are refused rather than guessed.
- **AnalysisRun v1**: create an immutable analysis snapshot containing the selected bike revision, frame size, configuration, suspension geometry, observations, solver inputs, solver adapter/source SHA, metric definitions, samples and diagnostics.
- **Analysis history and exchange**: device-local or account-scoped create-only AnalysisRun repositories, profile-filtered history, validated JSON import/export and downloadable `.analysis.json` files. Existing snapshots stay immutable when source suspension setups are edited; export filenames preserve Unicode.
- **Legacy migration**: ProjectDocument v1 becomes a standalone study with a full retained legacy snapshot; it is not mislabelled as a complete Bike Profile.
- **Local Supabase security POC**: private Bike Profile and immutable AnalysisRun tables, owner-scoped RLS, explicit grants, compare-and-swap revision trigger, and cross-account source-bike checks. Local Auth + PostgREST two-account HTTP test passes; no hosted project is linked.
- **Supabase storage adapters**: publishable-key + current-user-JWT PostgREST client, revision-aware Bike Profile repository and create-only AnalysisRun repository. These are composed into the account sync runtime and used by the account panel when a Supabase project is configured. Both adapters validate server-returned JSON/domain snapshots. The public Pages preview has no hosted Supabase project configured.
- **Account-scoped persistence and manual sync**: `IndexedDbAccountWorkspaceRepository` atomically writes account-partitioned Bike Profiles / AnalysisRuns, sync metadata and immutable outbox payloads. `AccountSyncCoordinator` pulls and reconciles remote snapshots before pushing ready operations, pins requests to the authenticated account session and exposes retry/conflict outcomes. Same-revision Bike Profile payload mismatches, immutable AnalysisRun payload mismatches and uncertain remote-absence cases are stored as durable conflicts with both copies retained. Sync is user-triggered; there is no background worker or automatic sync. Repeated pulls preserve the original conflict rather than duplicating it.
- **Conflict snapshot export**: unresolved conflicts can export the preserved local JSON payload and, when present, the remote JSON payload separately. The export revalidates the conflict and uses the Bike Profile / AnalysisRun serializer; a missing remote copy is explicitly not exported as an empty file.
- **User-facing conflict resolution**: the account panel supports Keep local / Keep remote for Bike Profiles and safe immutable-copy choices for AnalysisRuns. Bike Profile field merge recursively compares plain-object fields, treats arrays as atomic groups, requires an explicit local/remote choice for every difference, validates the complete merged profile and queues a revision-aware upsert against the observed remote revision. AnalysisRuns remain immutable and cannot be field-merged. A resolved-conflict history view lists recent resolved records and keeps both original payloads available for JSON export. Entity cache, metadata, outbox and conflict history are committed in one IndexedDB transaction. Unresolved conflicts remain separately actionable.
- **CI provenance**: both the production build and Playwright Vite server receive the exact Git commit SHA. An AnalysisRun cannot be created if a build does not provide a valid 40-character hexadecimal SHA.

### Verification

**Latest complete green CI for the implementation:** [**Run #602**](https://github.com/Ellijiang/mtb-suspension-lab/actions/runs/51333606305) on commit `7ce7240f43e0c1407691165eecad59b0ed5d9d29`; both `verify` and `database-security` jobs completed successfully.
- Application job: TypeScript typecheck, production build with the exact source SHA, **215 unit tests across 27 test files**, and **17 standard Chromium Playwright E2E tests** all passed.
- Authenticated browser job: **8 Chromium Playwright E2E tests** passed against the disposable local Supabase CLI stack. Coverage includes (1) PostgREST outage, page reload and re-login recovery; (2) same-account restore from a fresh browser context and second-account isolation; (3) concurrent Sync now from two tabs, with only one profile write; (4) account A/B sign-out/sign-in propagation across same-origin tabs without exposing the prior private Bike Profile; (5) server accepts a profile create (HTTP 201) but the browser response is dropped, followed by retry and idempotent recovery with exactly one remote row; (6) full Chromium persistent-profile close and relaunch, restoring Auth session, IndexedDB Bike Profile and pending outbox; (7) an IndexedDB schema upgrade from another tab, with the older tab receiving a visible reload-required notice; and (8) Linux Chromium process-group `SIGKILL`, same-profile relaunch, explicit re-login when Auth localStorage is absent, and successful recovery of the original Bike Profile/outbox with exactly one remote row and no conflict.
- IndexedDB unit coverage now includes a blocked upgrade request that remains pending until the older connection closes, and a version-change repository guard that refuses further old-schema operations while preserving the existing Bike Profile and outbox data.
- Cross-tab sync uses a dedicated same-origin Web Locks mutex around the complete pull/reconcile/push operation. The lock is separate from Supabase Auth token-refresh coordination; unsupported browsers fail closed for cloud Sync now rather than falling back to uncoordinated writes. Same-instance duplicate-run protection remains in place.
- Database-security job: local Supabase CLI v3 stack startup, PostgreSQL 17 migration and **2 pgTAP files / 36 assertions** passed; the local Auth + PostgREST dual-account HTTP integration test passed (1/1).
- Local Auth + PostgREST integration creates temporary Auth users with distinct JWTs and tests owner-scoped profile CRUD, revision CAS/stale-write no-op, owner-spoof rejection, anonymous denial, cross-account source-profile rejection, immutable AnalysisRun behavior and source-bike deletion survival. Temporary users are cleaned up after testing.
- Portable schema gate: Ajv draft 2020-12 with format validation checks complete synthetic Single Pivot and Four-bar Bike Profile documents, both AnalysisRun result branches, and invalid payload/SHA rejection.
- Sync-contract unit tests validate account partition keys, unclaimed-local restrictions, profile revision metadata, immutable AnalysisRun metadata, profile create/update/delete outbox payloads, create-only AnalysisRun payloads and payload/entity-ID consistency.
- Cloud repository adapter unit tests cover publishable-key/current-user-JWT request boundary, signed-out denial, Bike Profile create/list/get/revision-CAS/delete, AnalysisRun create/get/list/delete, duplicate create-only rejection and Auth session-provider mapping/error handling. PostgREST and Auth fetch tests cover stalled headers/body, bounded deadlines, abort propagation, caller cancellation and response preservation.
- Browser coverage also includes Bike Garage profile creation/editing, all 11 first-size frame geometry inputs, per-size isolation, Bike Profile import/export, suspension setup creation/editing, topology switching, stale provenance rejection, frame-size coordinate reset, immutable AnalysisRun save/export, four-bar editor flows and a 390px responsive viewport check.
- CI run #602 exercises an ephemeral local Supabase CLI stack only; it is not a hosted Supabase deployment. Hosted Auth/Data API, production backup/restore, account export/delete and target-network latency remain open.
- Chromium has two distinct persistent-profile recovery checks: graceful close/relaunch restores the Auth session automatically; a separate Linux `SIGKILL` test proves that account-scoped IndexedDB Bike Profile and outbox data recover after explicit re-login. The Auth localStorage session key is absent after the forced kill, so automatic sign-in restoration is not claimed. Neither test simulates OS crash, power loss or storage-device failure.
- The mobile check is a Chromium responsive-viewport test; it is not physical iPhone/iPad Safari or touch-hardware acceptance. Explicit desktop/mobile layout override and complete Simplified Chinese localization remain outstanding UI-quality work.

### Explicitly not implemented / not yet verified

- No hosted Supabase project or production credentials are configured for the public GitHub Pages preview. Account-mode auth and scoped local workspaces work only in an environment with a configured Supabase project; the public preview currently runs device-only.
- No hosted two-account Data API permission test, hosted production signup/login and token lifecycle acceptance, account export/delete/restore flow, production backup recovery or target-network latency verification. Browser-level same-origin multi-tab sync, account A/B switching, ambiguous remote-commit recovery, graceful profile close/relaunch, Linux Chromium process-level `SIGKILL` recovery after re-login, and IndexedDB version-change notice now pass against the disposable local CLI stack. Auth auto-restoration after `SIGKILL`, OS-level crash, power loss and storage-device failure are not established. Manual Sync now is implemented; background sync is not.
- No manufacturer-verified OEM pivot-coordinate model. Synthetic fixtures and user-entered suspension geometry are not manufacturer data.
- No complete front-fork model, world/ground-frame whole-bike simulation, tyre contact solver or force-based dynamic ride simulation.
- No real-device iOS Safari/iPadOS touch validation or full desktop browser matrix.
- A committed npm v3 `package-lock.json` now records the resolved dependency tree (175 package records including the root). `.nvmrc` pins Node.js 22.24.0; GitHub Actions pins Node.js 22.24.0 and npm 10.9.9 and runs `npm ci`. The clean GitHub runner successfully installed and validated this lockfile; a separate local `npm ci` run has not been performed in the offline working environment.
- The Supabase REST adapter applies a configurable request deadline (default 30,000 ms) to each PostgREST fetch and complete response-body read. The Supabase browser Auth SDK also uses a 30,000 ms bounded fetch that covers response-body consumption, aborts stalled requests and forwards an SDK-provided AbortSignal. The outer `getSession()` promise is not separately bounded for non-network work such as local session storage.
- Native `fetch` is now bound to `globalThis` before being stored on `SupabaseRestClient`; this fixes the browser `Illegal invocation` error discovered by the authenticated E2E flow. A focused regression test failed on the old implementation and passes after the fix.
- `main` remains unchanged; no PR, merge or 0.8.0 public release has been created.

## Verified baseline

| Area | Status | Evidence |
|---|---|---|
| 0.6.0 standalone HTML preview | Complete historical artifact | `releases/0.6.0/MTB-Suspension-Lab-Preview-0.6.0.html` |
| 0.6.0 Chromium preview checks | 41/41 reported passed | Historical research notes; localStorage shim caveat applies |
| React + TypeScript + Vite scaffold | Committed on 0.7.0 branch | `package.json`, `vite.config.ts`, `src/main.tsx`, `src/App.tsx` |
| Independent single-pivot engine | Initial implementation committed | `src/engine/kinematics/singlePivot.ts` |
| Unit tests | 32 passing across kinematics and project storage | `src/**/*.test.ts` |
| Initial planar four-bar solver | Implemented and CI-verified | `src/engine/kinematics/fourBar.ts`; explicit branch, analytic derivatives, shock attachment to all moving links and instant-centre diagnostics |
| Playwright browser tests | 5 Chromium tests passing | `e2e/kinematics.spec.ts` |
| IndexedDB persistence | Initial active-project save/load implemented | `src/storage/`; schema version 1; single active workspace ID |
| OEM validated bike kinematics | Not available | Existing profiles are references, not reconstructed coordinate models |
| Setup Advisor | Historical 0.6.0 slice only | No 0.7.0 expansion planned |

## 0.7.0 work log

### Repository audit and correction

- Confirmed `main` at `67e81449a71a2378a1275dce2ae5d815f2269c89`.
- Confirmed that the `main` tree had no React/Vite source tree or TypeScript engine.
- Withdrew the unsupported historical claim that a TypeScript core and an 18-test suite were already implemented.
- Created `0.7.0-engineering-foundation`; `main` remains unchanged.

### First engineering slice committed

- Added the React + TypeScript + Vite project scaffold.
- Added canonical 2D point and single-pivot model/result/diagnostic types.
- Implemented a framework-independent analytic single-pivot sweep:
  - Rigid rotation about the main pivot.
  - Shock eye-to-eye length and compression.
  - Frame-relative vertical axle travel.
  - Cumulative sampled axle-path length.
  - Analytic local vertical leverage and path motion ratios.
  - Structured invalid-model, invalid-stroke, undefined-derivative and over-travel diagnostics.
- Added seven single-pivot tests and fifteen four-bar tests, including link-closure invariants, branch separation, unreachable configurations, over-travel, toggle and instant-centre singularities, and independent central-difference checks.
- Implemented the initial planar four-bar solver with explicit circle-intersection assembly branch, coupler-mounted axle, shock attachment on crank/coupler/rocker, analytic loop-constraint derivatives, closure residuals and toggle/unreachable diagnostics.
- Added an interactive mechanism switch, editable four-bar pivot spacing/link lengths/attachment coordinates, shock attachment selection, assembly-branch selection, live linkage diagram, rear-axle trajectory, sweep slider, instantaneous-centre readout and motion-ratio curves.
- Added direct-manipulation SVG handles for the rocker pivot, crank joint, rocker joint, rear axle and both shock eyes; the numeric geometry fields remain available as a precise alternative.
- Added GitHub Actions CI for typecheck, unit tests, production build and Chromium Playwright browser tests.
- Added a version-1 project document schema, IndexedDB storage repository, and local Save/Load controls for the active workspace.
- Updated the V1 specification and README to match the actual committed state.

### Verification state

- Source files and configuration have been committed to the development branch.
- Thirty-two unit tests are present across three test files: seven single-pivot tests, fifteen four-bar tests and ten project-schema/IndexedDB tests. Five Playwright browser tests also pass in Chromium.
- The four-bar engine and regression suite passed GitHub Actions on commit `33ba140b5eb1bca959e1cab29280409b13adc9ce`.
- The expanded suite, including exact toggle-singularity and invalid-sample-count tests, passed CI on commit `ff310f7b79cd5bdf40d7e4288921fb77fad17c0d`.
- The configurable crank/coupler/rocker shock attachment, its independent derivative tests, editable geometry controls and UI linkage diagram passed CI on commit `4924720681e05653f2c1375a30a68ccde110cee2`.
- Instant-centre line intersection and parallel-axis diagnostics passed regression tests on commit `01c81fb4942ca0b124a216994ffa3ebfaf996878`.
- The live vertical-leverage/path-motion-ratio chart and instant-centre readout passed CI on commit `2a7884289774c5b84054f281419be78031ac596d`.
- The direct-manipulation geometry editor passed TypeScript checks, all 22 unit tests and the production build on commit `56bf3c40df76ec9a7d71cc075086483b87c65ad7`.
- The Playwright suite verified actual drag interaction after scrolling the handle into view, as well as saving and restoring a four-bar workspace through browser IndexedDB; all five browser tests passed on commit `f44c8427e011daa10c904b8c3ca30284c67a8371`.
- The strengthened project-schema validation suite and full 32-unit/5-browser-test pipeline passed CI on commit `520936d706d4afb6344bf0da09b99112595e6a40`.
- The current application snapshot, including the corrected type imports and local IndexedDB Save/Load workflow, passed the complete GitHub Actions pipeline on commit `b48eb346b64672f6f8864a8a2884fc38d17ecc54`.
- Project schema and IndexedDB tests cover both mechanism types, validation, overwrite, ordering, retrieval and deletion.
- Physical-device touch behavior and mobile Safari have not yet been validated.
- Production build completed with Vite 7.3.8.
- Initial CI attempts exposed an unused helper and a result-type mismatch; both were corrected before the green solver run.
- The demonstration coordinates are illustrative only and are not a manufacturer/OEM model.

## Known constraints and next steps

1. Improve branch-continuity and near-toggle diagnostics for user-defined sweeps.
2. Expand browser-level coverage to all draggable handles and add touch-device tests; strengthen geometric constraints and error feedback.
3. Add detailed progression analysis, additional kinematic plots and exportable data tables.
4. Expand the single active-project slot into a multi-project library with import/export and migration paths.
5. Keep geometry provenance, uncertainty and validation status visible.
6. Do not expand FOX setup advice or sag recommendations in this milestone.

## Numerical contract

- Coordinates and distances: millimetres.
- Internal angles: radians.
- Reference: fixed front-triangle side-view frame, bottom bracket origin convention documented in the technical specification.
- Positive vertical wheel travel: upward axle movement from top-out.
- Conventional push-shock compression: reduction in eye-to-eye length.
- Undefined derivatives are represented as `null` with a diagnostic, not Infinity or a guessed number.
