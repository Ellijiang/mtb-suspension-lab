# Implementation Status

**As of:** 2026-12-21  
**Active branch:** `0.7.0-engineering-foundation`

## Verified baseline

| Area | Status | Evidence |
|---|---|---|
| 0.6.0 standalone HTML preview | Complete historical artifact | `releases/0.6.0/MTB-Suspension-Lab-Preview-0.6.0.html` |
| 0.6.0 Chromium preview checks | 41/41 reported passed | Historical research notes; localStorage shim caveat applies |
| React + TypeScript + Vite scaffold | Committed on 0.7.0 branch | `package.json`, `vite.config.ts`, `src/main.tsx`, `src/App.tsx` |
| Independent single-pivot engine | Initial implementation committed | `src/engine/kinematics/singlePivot.ts` |
| Single-pivot unit tests | 7 tests authored; CI passed on the tested source snapshot | `src/engine/kinematics/singlePivot.test.ts` |
| Initial planar four-bar solver | Implemented and CI-verified | `src/engine/kinematics/fourBar.ts`; explicit assembly branch, analytic loop-constraint derivatives and singularity diagnostics |
| IndexedDB persistence | Not implemented | Planned follow-up |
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
- Added seven single-pivot tests and ten four-bar tests, including link-closure invariants, branch separation, unreachable configurations, over-travel and independent central-difference checks.
- Implemented the initial planar four-bar solver with explicit circle-intersection assembly branch, coupler-mounted axle and shock eye, analytic loop-constraint derivatives, closure residuals and toggle/unreachable diagnostics.
- Added an interactive mechanism switch, four-bar linkage diagram, rear-axle trajectory, sweep slider and live solver-derived metrics.
- Added GitHub Actions CI for typecheck, unit tests and production build.
- Updated the V1 specification and README to match the actual committed state.

### Verification state

- Source files and configuration have been committed to the development branch.
- Seventeen unit tests are present across two test files: seven single-pivot tests and ten four-bar tests.
- The four-bar engine and initial regression suite passed GitHub Actions on commit `33ba140b5eb1bca959e1cab29280409b13adc9ce`.
- The interactive single-pivot/four-bar UI and linkage diagram passed CI on commit `4b4e2f81cf74c69954e12cd6e332e0e004d9a773`.
- The expanded four-bar suite, including exact toggle-singularity and invalid-sample-count tests, passed CI on commit `ff310f7b79cd5bdf40d7e4288921fb77fad17c0d`; `npm install`, `npm run typecheck`, `npm test` and `npm run build` all passed.
- Production build completed with Vite 7.3.8.
- Initial CI attempts exposed an unused helper and a result-type mismatch; both were corrected before the green solver run.
- The demonstration coordinates are illustrative only and are not a manufacturer/OEM model.

## Known constraints and next steps

1. Extend the four-bar model to support shock attachment to crank, coupler or rocker.
2. Improve branch-continuity and near-toggle diagnostics for user-defined sweeps.
3. Build editable linkage geometry with parameter constraints and validation feedback.
4. Add progression curves, instant-centre analysis and exportable data tables.
5. Add versioned local project persistence and import/export.
6. Keep geometry provenance, uncertainty and validation status visible.
7. Do not expand FOX setup advice or sag recommendations in this milestone.

## Numerical contract

- Coordinates and distances: millimetres.
- Internal angles: radians.
- Reference: fixed front-triangle side-view frame, bottom bracket origin convention documented in the technical specification.
- Positive vertical wheel travel: upward axle movement from top-out.
- Conventional push-shock compression: reduction in eye-to-eye length.
- Undefined derivatives are represented as `null` with a diagnostic, not Infinity or a guessed number.
