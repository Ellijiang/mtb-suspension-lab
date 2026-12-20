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
| Four-bar solver | Not implemented | Planned follow-up |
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
- Added seven unit tests covering pivot radius, top-out reference, compression/ratios, path monotonicity, over-travel, invalid sample count and an independent central-difference derivative oracle.
- Added a responsive light-interface Kinematics Lab view using generic demonstration coordinates, with an interactive sweep slider and live solver-derived metrics.
- Added GitHub Actions CI for typecheck, unit tests and production build.
- Updated the V1 specification and README to match the actual committed state.

### Verification state

- Source files and configuration have been committed to the development branch.
- Seven unit tests passed in GitHub Actions: 1 test file / 7 tests passed.
- The interactive sweep UI, CSS refinement and implementation-status snapshot were verified together on commit `8925758bc425d7cd30d2617a4698d0b56d318afa`; CI passed `npm install`, `npm run typecheck`, `npm test` and `npm run build`.
- Production build completed with Vite 7.3.8.
- Initial CI attempts stopped before install because npm caching was configured without a lockfile; the cache option was removed and the corrected workflow passed.
- The demonstration coordinates are illustrative only and are not a manufacturer/OEM model.

## Known constraints and next steps

1. Confirm CI for the interactive UI refinement.
2. Implement and validate the planar four-bar solver, including assembly branch continuity and toggle detection.
3. Add model editing and linked visual analysis.
4. Add versioned local project persistence and import/export.
5. Keep geometry provenance, uncertainty and validation status visible.
6. Do not expand FOX setup advice or sag recommendations in this milestone.

## Numerical contract

- Coordinates and distances: millimetres.
- Internal angles: radians.
- Reference: fixed front-triangle side-view frame, bottom bracket origin convention documented in the technical specification.
- Positive vertical wheel travel: upward axle movement from top-out.
- Conventional push-shock compression: reduction in eye-to-eye length.
- Undefined derivatives are represented as `null` with a diagnostic, not Infinity or a guessed number.
