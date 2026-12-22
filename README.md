# MTB Suspension Lab

A local-first mountain-bike geometry and suspension engineering workspace.

## Release and development status

- **0.6.0** — [standalone engineering preview](releases/0.6.0/MTB-Suspension-Lab-Preview-0.6.0.html), retained as a historical prototype and audit fixture.
- **0.7.0 Engineering Foundation** — stable development base on `0.7.0-engineering-foundation`.
- **0.8.0 Domain Foundation** — active development on [`0.8.0-domain-foundation`](https://github.com/Ellijiang/mtb-suspension-lab/tree/0.8.0-domain-foundation). This is a development branch, not a published release.


## 0.8.0 domain foundation

The active development branch contains a working local-first Bike Garage and reusable bicycle domain layer:

- Versioned Bike Profile documents with multiple frame sizes, per-size coordinate systems, suspension topology, configurations, components and geometry provenance.
- Portable JSON Schemas for Bike Profile v1 and AnalysisRun v1, plus domain-specific runtime validation.
- A responsive Bike Garage UI to create/edit bikes, add frame sizes, import/export profiles and manage local records.
- A Suspension Setup editor for supported Single Pivot and initial four-bar coupler-axle models.
- A tested bridge from selected profiles/configurations to the existing kinematics solvers.
- Immutable AnalysisRun snapshots with exact Git commit SHA, solver adapter, metric-definition version, inputs, results and diagnostics.
- Revision-aware IndexedDB persistence for bike profiles and create-only AnalysisRun history.
- Loss-preserving migration of legacy ProjectDocument v1 into standalone studies.
- A local Supabase PostgreSQL 17 / RLS / Auth / PostgREST proof of concept, plus least-privilege provider repositories that are not yet wired into the UI.

**Latest fully verified baseline:** GitHub Actions Run #284 (ID `51118428911`) passed typecheck, 109 unit tests across 16 files, production build, 10 Chromium E2E tests, 2 pgTAP files / 36 assertions and a local two-account Auth + PostgREST HTTP integration test. It also validates the full Bike Profile and AnalysisRun JSON Schemas with Ajv 2020-12 and exercises the new account-scoped sync metadata/outbox domain contracts.

The local Supabase proof of concept lives in `supabase/`. Two temporary Auth accounts exercise local Auth + PostgREST. The application contains a least-privilege PostgREST client, a structural Auth session-provider adapter, a revision-aware Bike Profile repository and a create-only AnalysisRun repository, each covered by tests. These cloud repositories are **not yet connected to Bike Garage**; the UI still uses IndexedDB, and no hosted project is linked.

**Important limits:** this is a development branch, not a published 0.8.0 release. There is no production account/cloud sync yet. Synthetic fixtures and user-entered geometry are not OEM-verified bicycle models. Real iPhone/iPad Safari, hosted cloud authorization and dynamic whole-bike simulation remain future work.

See:
- [Bike Profile data model v1](docs/DATA-MODEL-V1.md)
- [Backend selection ADR and security gates](docs/ADR-0001-BACKEND-SELECTION.md)
- [Local-first sync and conflict-resolution proposal](docs/ADR-0002-LOCAL-FIRST-SYNC.md)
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
