# MTB Suspension Lab

A local-first mountain-bike geometry and suspension engineering workspace.

## Current releases

- **0.6.0** — [standalone engineering preview](releases/0.6.0/MTB-Suspension-Lab-Preview-0.6.0.html), retained as a historical prototype and audit fixture.
- **0.7.0** — active engineering foundation development on the `0.7.0-engineering-foundation` branch.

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
