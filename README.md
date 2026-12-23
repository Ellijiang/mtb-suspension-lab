# MTB Suspension Lab

A local-first mountain-bike geometry and suspension engineering workspace.

## Release and development status

- **0.6.0** — [standalone engineering preview](releases/0.6.0/MTB-Suspension-Lab-Preview-0.6.0.html), retained as a historical prototype and audit fixture.
- **0.7.0 Engineering Foundation** — stable development base on `0.7.0-engineering-foundation`.
- **0.8.0 Domain Foundation** — active development on [`0.8.0-domain-foundation`](https://github.com/Ellijiang/mtb-suspension-lab/tree/0.8.0-domain-foundation). This is a development branch, not a published release.
- **Public browser preview** — [open MTB Suspension Lab](https://ellijiang.github.io/mtb-suspension-lab/), deployed from the separate playable-preview-0.8.0 branch. It is a preview snapshot, not an auto-deploy of the active development branch; hosted Supabase is not configured there, so account sync is unavailable on the public site.


## 0.8.0 domain foundation

The active development branch contains a local-first Bike Garage, measured geometry records and reusable bicycle/analysis domain layer:

- Versioned Bike Profile documents with multiple frame sizes, per-size coordinate systems, suspension topology, configurations, components and geometry provenance.
- Portable JSON Schemas for Bike Profile v1 and AnalysisRun v1, plus path-specific runtime validation.
- Bike Garage workflows to create, rename and edit bikes, add frame sizes, edit the 11 modeled frame geometry dimensions, import/export JSON and delete only after explicit confirmation.
- Suspension Setup workflows for supported Single Pivot and four-bar coupler-axle models, including editing an existing saved setup in place without changing its record identifiers.
- A tested bridge from selected profiles/configurations to the existing kinematics solvers.
- Immutable AnalysisRun snapshots with exact Git commit SHA, solver adapter, metric-definition version, inputs, results and diagnostics. Editing a suspension setup does not mutate previously saved analysis snapshots.
- Device-local IndexedDB repositories and account-scoped repositories for Bike Profiles and AnalysisRuns. Account-mode writes, sync metadata and immutable outbox payloads are committed atomically.
- An explicit account sync coordinator that pulls/reconciles remote snapshots and pushes ready operations when the user selects **Sync now**. Sync is user-triggered, not background/automatic.
- Local Supabase PostgreSQL 17 / RLS / Auth / PostgREST proof-of-concept migrations and two-account API integration tests.

**Verification:** the development CI runs TypeScript checks, unit tests, production build with the exact Git SHA, Chromium Playwright browser tests, local Supabase migrations, pgTAP authorization tests and a two-account Auth + PostgREST integration test. [View CI workflow history](https://github.com/Ellijiang/mtb-suspension-lab/actions/workflows/ci.yml).

The Supabase proof of concept lives in `supabase/`. When configured with a Supabase project, the account panel supports authentication and account-partitioned local workspaces with an explicit sync action. The public GitHub Pages preview has no hosted Supabase project configured and therefore operates in device-only mode. The two-account Auth + PostgREST test runs against the local CLI stack; it does not prove a hosted production deployment.

**Important limits:** this is a development branch, not a published 0.8.0 release. Sync is user-triggered; there is no background sync. Conflict records are preserved and displayed, but the user-facing conflict-resolution workflow is not complete. The public preview has not completed hosted database, production backup/recovery or real-device iPhone/iPad Safari acceptance. Synthetic fixtures and user-entered geometry are not OEM-verified bicycle models. Dynamic whole-bike simulation is not implemented.

See:
- [Bike Profile data model v1](docs/DATA-MODEL-V1.md)
- [Backend selection ADR and security gates](docs/ADR-0001-BACKEND-SELECTION.md)
- [Local-first sync architecture and current implementation status](docs/ADR-0002-LOCAL-FIRST-SYNC.md)
- [Backend and region evaluation for mainland-China connectivity](docs/ADR-0003-BACKEND-REGION-EVALUATION.md)
- [Implementation status and CI evidence](docs/IMPLEMENTATION-STATUS.md)
- [Execution plan](docs/EXECUTION-PLAN-NEXT-MILESTONES.md)

## 0.7.0 development

The application uses React, TypeScript and Vite. Its engineering core is independent of React and browser APIs.

The Kinematics Lab currently includes:
- Analytic planar single-pivot sweep.
- Initial analytic planar four-bar sweep with explicit circle-intersection assembly branch and shock mounting on the crank, coupler or rocker.
- Rear-axle trajectory, shock eye-to-eye compression, vertical leverage and path motion ratio.
- Instantaneous-centre coordinates from the crank/rocker axis intersection, including parallel-axis diagnostics.
- Vertical leverage and path motion ratio curves plotted against wheel travel.
- Structured diagnostics for unreachable geometry, invalid dimensions, toggle singularities, undefined ratios and shock over-travel.
- Interactive mechanism selection and sweep control using the same tested solver modules.
- Direct-manipulation four-bar editing by dragging pivots, linkage joints, axle and shock eyes, alongside numeric parameter inputs.
- Local IndexedDB Save/Load for the active project, with a versioned project schema and validation.

See:
- [Project roadmap](docs/PROJECT-ROADMAP.md)
- [Verified implementation status](docs/IMPLEMENTATION-STATUS.md)
- [Kinematics mathematical model](docs/KINEMATICS-MATHEMATICAL-MODEL.md)
- [V1 technical specification](docs/MTB-Suspension-Lab-V1-Technical-Spec.md)
- [Research and engineering notes](docs/RESEARCH-AND-ENGINEERING-NOTES.md)

## Engineering boundaries

The current interface uses generic demonstration coordinates. It is not a COMMENCAL or other manufacturer OEM model. Selecting or naming a bike must never imply that its pivot coordinates have been reconstructed or validated.

The current four-bar solver is a planar rigid-link model with a selected assembly branch and configurable shock attachment to the crank, coupler or rocker. The UI includes editable link lengths, pivot spacing and attachment coordinates. It does not yet provide a full constrained linkage editor, frame flex, 3D kinematics or drivetrain analysis.

The 0.6.0 preview's limited FOX setup-advisor data is historical. Setup recommendations, pressure/rebound workflows and sag guidance are deferred from the 0.7.0 mainline. Kinematic shock length and compression remain core mechanical outputs.

## Run locally

Requirements: Node.js and npm.

```bash
npm install
npm run dev
```

Quality checks:

```bash
npm run typecheck
npm test
npm run build
npx playwright install chromium  # first time only
npm run test:e2e
```

The standalone 0.6.0 HTML is not the source architecture for 0.7.0. Browser-level interaction tests currently run in Chromium; physical touch-device and mobile Safari validation remain outstanding.
