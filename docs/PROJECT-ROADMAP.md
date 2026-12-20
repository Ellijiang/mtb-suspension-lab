# MTB Suspension Lab — Project Roadmap

**Updated:** 2026-12-21  
**Current development line:** 0.7.0 Engineering Foundation  
**Current public preview:** 0.6.0 standalone HTML

## Product direction

Build a local-first, responsive mountain-bike geometry and suspension engineering workspace. The product uses a predominantly light, restrained engineering interface. Beginners should be able to explore without first mastering engineering terminology; advanced users must be able to inspect assumptions, units, model topology, data provenance and numerical diagnostics.

The five long-term product areas remain:

1. Home — projects and guided entry.
2. Geometry Lab — frame geometry and configurations.
3. Kinematics Lab — linkage construction, simulation and kinematic analysis.
4. Suspension Lab — spring, sag, wheel-force and wheel-rate analysis.
5. Learn & Explore — interactive learning and experiments.

## Release plan

### 0.6.0 — Standalone preview (completed)

- Self-contained HTML prototype retained under `releases/0.6.0/`.
- Generic planar single-pivot sandbox and local project workflow.
- Limited FOX setup-advisor reference data.
- The preview's 41/41 Chromium checks belong only to this HTML artifact; they are not tests of the new application.
- Bike names/reference profiles are not validated OEM linkage models.

### 0.7.0 — Engineering Foundation (in progress)

**Goal:** establish the real application repository and a trustworthy engineering core before expanding product breadth.

Work sequence:

1. Create the React + TypeScript + Vite application shell.
2. Define canonical units, coordinate conventions, typed domain models and validation errors.
3. Implement and independently verify the single-pivot solver.
4. Implement an initial planar four-bar solver using circle closure, explicit assembly-branch selection, crank/coupler/rocker shock attachments and analytically differentiated loop constraints.
5. Expose both mechanisms in the Kinematics Lab with editable four-bar parameters, live axle-path and motion-metric updates.
6. Add versioned project documents and IndexedDB Save/Load for the active workspace.
7. Add typecheck/unit/browser-test/build automation, mathematical documentation and a verified implementation-status record.
8. Preserve 0.6.0 as a read-only reference; do not silently migrate unverified bike geometry.

**0.7.0 acceptance gates:**

- The app starts and builds from a clean install using documented commands.
- Engineering calculations run in Node tests without React or browser APIs.
- All public calculation outputs use millimetres, radians internally, and explicit sign/reference conventions.
- Single-pivot and initial four-bar position, shock compression, vertical leverage and path motion ratio have analytic or independently checked expected values.
- Four-bar link closure is checked at every sample, assembly branch is explicit and the shock moving eye can be attached to any of the three moving links.
- Instantaneous-centre coordinates and parallel-axis singular diagnostics are exposed.
- Vertical leverage and path motion-ratio curves are plotted against wheel travel.
- Unreachable/toggle/over-stroke geometry returns structured diagnostics; it does not produce plausible-looking fabricated metrics.
- UI values are derived from the same engine output tested in isolation.
- Active single-pivot and four-bar workspaces can be saved and restored from local IndexedDB using a versioned schema.
- Automated CI runs typecheck, unit tests, production build and Chromium browser interaction tests.
- No OEM bike model is labelled validated unless its geometry is sourced and independently checked.

### 0.8.0 — Geometry & Bike Data

- Multi-project library, project import/export and schema migration.
- Frame geometry model and coordinate transforms.
- Bike profiles separated from validated linkage models.
- Multiple frame sizes and discrete frame/linkage configurations.
- Source registry, confidence level, measurement method and uncertainty per geometry record.
- Import/export schema versioning.

### 0.9.0 — Kinematics Lab

- Interactive linkage editor with constrained pivot/link geometry and clear invalid-state feedback.
- Richer four-bar modelling with additional point attachments, constrained graphical editing and robust branch-continuity workflows.
- Axle path, shock displacement, vertical leverage, path motion ratio, instant-centre and progression analysis.
- Reproducible analysis snapshots and export.
- Expanded branch-continuity, singularity and independent numeric regression fixtures.

### 1.0.0 — Stable Core Release

- Complete V1 workflows across Home, Geometry, Kinematics, Suspension foundations and Learn.
- Project persistence and migration.
- Accessibility, responsive behavior, browser compatibility and performance QA.
- Documentation of equations, assumptions, limitations and data provenance.

### 1.1.0+ — Suspension Setup & Advanced Models

Revisit the setup-advisor product slice only after the geometry/kinematics foundation is stable:

- Spring/air-spring force models and measured force curves.
- Sag workflow and component-specific setup guidance.
- Wheel force and wheel-rate analysis.
- Damping models only where reliable force-velocity data exists.

## Explicitly deferred from the current 0.7.0 mainline

- FOX pressure, rebound and compression setup recommendations.
- Sag recommendation workflows and setup-advisor expansion.
- Full damper-valving or damping-force simulation.
- Anti-squat, anti-rise, chain growth and pedal kickback.
- Six-bar, sliding and 3D linkage solvers.
- Cloud accounts and synchronization.

**Important distinction:** shock eye-to-eye length and shock compression are basic kinematic outputs and remain in scope. Deferring the setup advisor does not defer calculating how a shock moves as the linkage moves.

## Current repository truth

At the start of this roadmap, the remote repository contained the 0.6.0 HTML preview, README and two research/specification documents. It did not contain a React/Vite source tree. Earlier prose claiming an implemented TypeScript core and an 18-test suite was not supported by the repository tree and is superseded by the implementation-status document. No implementation is considered complete until its source and tests are committed and verified.

## Release discipline

- Work on a dedicated version branch; keep `main` stable.
- Never claim a feature is implemented based on a plan, mockup or uncommitted local artifact.
- Record test scope and environment next to every test result.
- Preserve the old preview and its historical test record.
- Treat source uncertainty and model uncertainty as first-class product data.
