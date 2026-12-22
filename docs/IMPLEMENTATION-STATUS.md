# Implementation Status

**As of:** 2026-12-23  
**Active development branch:** `0.8.0-domain-foundation`  
**Stable baseline branch:** `0.7.0-engineering-foundation`  
**Public release:** `0.6.0` standalone HTML preview; no 0.8.0 release has been published.

## 0.8.0 domain foundation — current work

### Implemented in source

- **Bike Profile v1 domain contract**: identity, multiple frame sizes, coordinate systems, frame geometry, suspension topologies, configurations, components and per-field geometry provenance.
- **Versioned schemas**: Bike Profile JSON Schema at `schemas/bike-profile.v1.schema.json` and immutable AnalysisRun schema at `schemas/analysis-run.v1.schema.json`; both use JSON Schema draft 2020-12 and are validated in CI against full Single Pivot/Four-bar fixtures using Ajv 2020-12 plus format validation.
- **Runtime validation**: path-specific errors, cross-object references, units and coordinate-system consistency, unique configuration state selections, unsupported topology gating and extension-field preservation.
- **Bike Garage UI**: create/rename/edit multiple bike profiles, add frame sizes, view geometry fields, import/export Bike Profile JSON and delete with revision protection. Profiles are clearly labelled local-only.
- **Suspension setup**: enter Single Pivot or the currently supported four-bar coupler-axle geometry, choose frame size, add a rear-shock stroke and save the model/configuration. Manually entered geometry and shock data are marked unverified.
- **Solver bridge**: selected Bike Profile configurations map into the existing Single Pivot and Four-bar solvers. Missing shock stroke, unsupported topology and non-top-out reference states are refused rather than guessed.
- **AnalysisRun v1**: create an immutable analysis snapshot containing the selected bike revision, frame size, configuration, suspension geometry, observations, solver inputs, solver adapter/source SHA, metric definitions, samples and diagnostics.
- **Analysis history and exchange**: local IndexedDB create-only AnalysisRun repository, profile-filtered history, validated JSON import/export and downloadable `.analysis.json` files.
- **Legacy migration**: ProjectDocument v1 becomes a standalone study with a full retained legacy snapshot; it is not mislabelled as a complete Bike Profile.
- **Local Supabase security POC**: private Bike Profile and immutable AnalysisRun tables, owner-scoped RLS, explicit grants, compare-and-swap revision trigger, and cross-account source-bike checks. Local Auth + PostgREST two-account HTTP test passes; no hosted project is linked.
- **Supabase storage adapters (not wired into the UI)**: publishable-key + current-user-JWT PostgREST client, revision-aware Bike Profile repository, and create-only AnalysisRun repository. Both adapters validate server-returned JSON/domain snapshots before returning them. A structural `SupabaseAuthSessionProvider` maps the official Auth client's `getSession()` result; no actual Supabase Auth SDK instance/login UI has been connected yet.
- **Sync domain contracts (not persistent or orchestrated yet)**: `src/domain/sync.ts` defines account-scoped SyncMetadata and discriminated outbox operations for profile upsert/delete and AnalysisRun create/delete, with runtime validators. Unclaimed local records cannot be marked pending-upload or assigned to a signed-in account implicitly; profile deletes require a known remote revision; immutable AnalysisRun records do not carry revisions. These are pure contracts only; no sync metadata/outbox IndexedDB stores, atomic enqueue integration, sync planner or conflict-resolution UI exists.
- **CI provenance**: both the production build and Playwright Vite server receive the exact Git commit SHA. An AnalysisRun cannot be created if a build does not provide a valid 40-character hexadecimal SHA.

### Verification

- Latest fully green GitHub Actions **Run #284** (workflow run ID `51118428911`) passed on commit `9fbef04b62b8034a5b9bf16d1dd6828cd6e30d41`. Both `verify` and `database-security` jobs completed successfully.
- Application job: TypeScript typecheck, **109 unit tests across 16 test files**, production build with exact source revision and **10 Chromium Playwright E2E tests** all passed.
- Portable schema gate: Ajv draft 2020-12 with format validation checked complete synthetic Single Pivot and Four-bar Bike Profile documents, both AnalysisRun result branches, and invalid payload/SHA rejection.
- Sync-contract gate: unit tests validate account partition keys, unclaimed-local restrictions, profile revision metadata, immutable AnalysisRun metadata, profile create/update/delete outbox payloads, create-only AnalysisRun payloads and payload/entity-ID consistency.
- Database-security job: local Supabase CLI v3 stack startup, PostgreSQL 17 migration, **2 pgTAP files / 36 assertions** passed.
- Local Auth + PostgREST: **1 Node integration test passed / 0 failed**. It creates two temporary Auth users, obtains distinct JWTs, and tests owner-scoped profile CRUD, revision CAS/stale-write no-op, owner spoof rejection, anonymous denial, cross-account source-profile rejection, immutable AnalysisRun and source-bike deletion survival. Temporary users are cleaned up after testing.
- Cloud repository adapter unit tests cover publishable-key/current-user-JWT request boundary, signed-out denial, Bike Profile create/list/get/revision-CAS/delete, AnalysisRun create/get/list/delete, duplicate create-only rejection and Auth session-provider mapping/error handling.
- Browser coverage includes profile creation/editing, frame-size management, Bike Profile import/export, Single Pivot setup, solver execution, immutable AnalysisRun save/export, existing Four-bar editor flows and a 390px mobile viewport overflow check.
- The local HTTP test exercises local Auth/PostgREST only; it is not a hosted Supabase deployment. Separate hosted account sessions, production backup/recovery and target-network latency remain open.
- The mobile test is a Chromium responsive-viewport check; it is not physical iPhone/iPad Safari or touch-hardware acceptance.

### Explicitly not implemented / not yet verified

- No hosted account authentication, account-backed cloud storage, cross-device sync or production Supabase/Appwrite deployment. The Supabase PostgREST storage adapters and structural Auth session provider are implemented and unit-tested but are not connected to the Bike Garage UI. IndexedDB remains the only active app repository.
- No hosted two-account Data API permission test, hosted production signup/login, actual Auth SDK instance/token-refresh lifecycle integration, persistent sync metadata/outbox, crash-safe atomic enqueue, background/pull-push sync planner, conflict resolution, account export/delete/restore flow, production backup recovery or target-network latency verification. Sync domain types and validators do not mean the sync feature is implemented. The successful Auth + PostgREST test is against the local CLI stack only.
- No manufacturer-verified OEM pivot-coordinate model. Synthetic fixtures and user-entered suspension geometry are not manufacturer data.
- No complete front-fork model, world/ground-frame whole-bike simulation, tyre contact solver or force-based dynamic ride simulation.
- No real-device iOS Safari/iPadOS touch validation or full desktop browser matrix.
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
