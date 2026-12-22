# MTB Suspension Lab

A local-first mountain-bike geometry and suspension engineering workspace.

## Release and development status

- **0.6.0** — [standalone engineering preview](releases/0.6.0/MTB-Suspension-Lab-Preview-0.6.0.html), retained as a historical prototype and audit fixture.
- **0.7.0 Engineering Foundation** — stable development base on `0.7.0-engineering-foundation`.
- **0.8.0 Domain Foundation** — active development on [`0.8.0-domain-foundation`](https://github.com/Ellijiang/mtb-suspension-lab/tree/0.8.0-domain-foundation). This is a development branch, not a published release.


## 0.8.0 domain foundation

The active development branch now contains a working local-first Bike Garage and reusable bicycle domain layer:

- Versioned Bike Profile documents with multiple frame sizes, per-size coordinate systems, suspension topology, configurations, components and geometry provenance.
- Runtime validation plus portable JSON Schemas for Bike Profile v1 and AnalysisRun v1.
- A responsive Bike Garage UI to create/edit bikes, add frame sizes, import/export profiles and manage local records.
- A Suspension Setup editor for the implemented Single Pivot and initial four-bar coupler-axle models. User-entered geometry is clearly marked unverified.
- An explicit bridge from selected profile configurations to the tested kinematics solvers.
- Immutable AnalysisRun snapshots with exact Git commit SHA, solver adapter, metric-definition version, inputs, results and diagnostics; local history and JSON export are available.
- Revision-aware IndexedDB persistence for bike profiles and create-only AnalysisRun history.
- Loss-preserving migration of legacy ProjectDocument v1 into standalone studies.

**Verified CI:** Latest Run #253 (ID `51110568054`) passed on commit `5a1303a820dd0233b7cd2bea519370f0de08e279`: typecheck, 89 unit tests across 13 files, production build, 10 Chromium E2E tests, 2 pgTAP files / 36 assertions and a local Auth + PostgREST two-account HTTP integration test. Earlier Run #230 (ID `51106834907`) established the two-account HTTP gate; Run #253 reran it with the new repository adapters included. Latest Run #253 (ID `51110568054`) passed 89 unit tests / 13 files, 10 Chromium E2E, 36 pgTAP assertions and the same two-account HTTP integration test. Run #230 (ID `51106834907`) passed the full application pipeline plus local Auth + PostgREST HTTP integration with two temporary accounts: separate sign-in/JWTs, per-account profile CRUD isolation, revision CAS, anonymous denial, owner/source tampering, immutable AnalysisRun and source-bike deletion survival.

The local Supabase proof of concept lives in `supabase/`. Two temporary Auth accounts exercise the local Auth + PostgREST API. The app now contains a least-privilege PostgREST client, a structural Auth session-provider adapter, a revision-aware Bike Profile repository and a create-only AnalysisRun repository, each with unit tests. These cloud repositories are **not yet connected to Bike Garage**; the UI still uses IndexedDB, and the POC is not a hosted project.

**Important limits:** this is still a development branch, not a published 0.8.0 release. Bike Garage data is stored locally in the current browser only; there is no account/cloud sync yet. Synthetic fixtures and user-entered geometry are not OEM-verified bicycle models. Real iPhone/iPad Safari, cloud authorization and dynamic whole-bike simulation remain future work.

See:
- [Bike Profile data model v1](docs/DATA-MODEL-V1.md)
- [Backend selection ADR and security gates](docs/ADR-0001-BACKEND-SELECTION.md)
- [Local-first sync and conflict-resolution proposal](docs/ADR-0002-LOCAL-FIRST-SYNC.md)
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
