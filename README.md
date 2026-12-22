# MTB Suspension Lab

A local-first mountain-bike geometry and suspension engineering workspace.

## Release and development status

- **0.6.0** — [standalone engineering preview](releases/0.6.0/MTB-Suspension-Lab-Preview-0.6.0.html), retained as a historical prototype and audit fixture.
- **0.7.0 Engineering Foundation** — stable development base on `0.7.0-engineering-foundation`.
- **0.8.0 Domain Foundation** — active development on [`0.8.0-domain-foundation`](https://github.com/Ellijiang/mtb-suspension-lab/tree/0.8.0-domain-foundation). This is a development branch, not a published release.


## 0.8.0 domain foundation

The current development slice adds the first reusable bicycle domain layer:

- Versioned Bike Profile documents with frame sizes, coordinate systems, suspension topology, configurations, components and geometry provenance.
- Runtime validation and a portable JSON Schema.
- Explicit mapping from supported Single Pivot and four-bar Bike Profiles into the existing solvers. Unsupported topology can be saved as a draft but cannot be calculated.
- Multi-profile local IndexedDB persistence with revision conflict protection.
- Validated JSON import/export.
- Loss-preserving migration of legacy ProjectDocument v1 workspaces into standalone studies.

The profile fixtures are synthetic test data, not manufacturer-verified models. The local repository is not a user account or cloud sync service. Personal Garage UI, authentication, cloud storage/RLS, and dynamic whole-bike ride simulation remain future milestones.

See:
- [Bike Profile data model v1](docs/DATA-MODEL-V1.md)
- [Backend selection ADR and security gates](docs/ADR-0001-BACKEND-SELECTION.md)
- [Implementation status](docs/IMPLEMENTATION-STATUS.md)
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
