# Implementation Status

**As of:** 2026-12-22  
**Active development branch:** `0.8.0-domain-foundation`  
**Stable baseline branch:** `0.7.0-engineering-foundation`  
**Public release:** `0.6.0` standalone HTML preview; no 0.8.0 release has been published.

## 0.8.0 domain foundation — current work

### Implemented in source

- Added `BikeProfileDocument v1` with identity, coordinate systems, frame sizes, suspension models/topologies, configurations, installed components and geometry provenance.
- Added a runtime validator with path-specific issues, reference checks, explicit unit/coordinate conventions, solver capability gating and preservation of unknown extension fields.
- Added a JSON Schema draft 2020-12 document at `schemas/bike-profile.v1.schema.json`.
- Added synthetic fixtures for a two-size Single Pivot example and a Four-bar coupler-axle example. These are test data only, not manufacturer specifications.
- Added an explicit bridge from Bike Profile configurations to the current Single Pivot/Four-bar solvers. The adapter requires one rear shock with a known positive stroke and refuses unsupported topology or non-top-out references.
- Added validated Bike Profile JSON import/export.
- Added an IndexedDB repository for multiple private local bike profiles. It uses compare-and-swap revisions for create/update/delete so stale local edits cannot silently overwrite newer records.
- Added ProjectDocument v1 migration to a standalone study document. The migration preserves a complete legacy snapshot and does not fabricate a Bike Profile.
- Added initial automated tests for schema constraints, multi-size/configuration relationships, solver mapping, migration, import/export and revision conflicts.

### Verification

- GitHub Actions Run #136 (workflow run ID `51091772734`) passed typecheck, unit tests, production build and all five Chromium E2E tests on commit `0b9089cedfa200e13bef382ffcd11f2ab6910d42`. That run reported 58 unit tests and 5 E2E tests.
- The solver-adapter code, revision-aware IndexedDB repository, import/export path and regression tests passed GitHub Actions Run #139 (workflow run ID `51092133108`) on commit `45d7366a29df6a9996ff2759107d1ab0c07d8f6c`: typecheck, 63 unit tests, production build and all 5 Chromium E2E tests completed successfully.
- The current local IndexedDB repository is private to the browser profile only. It is not account-backed cloud storage.
- The Bike Garage UI, account authentication, cloud sync, two-account RLS tests, AnalysisRun persistence, full dynamic ride simulation and real-device iOS Safari QA are not implemented yet.
- `main` remains unchanged; no PR or merge has been opened.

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
