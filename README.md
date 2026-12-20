# MTB Suspension Lab

A local-first mountain-bike geometry and suspension engineering workspace.

## Current releases

- **0.6.0** — [standalone engineering preview](releases/0.6.0/MTB-Suspension-Lab-Preview-0.6.0.html), retained as a historical prototype and audit fixture.
- **0.7.0** — active engineering foundation development on the `0.7.0-engineering-foundation` branch.

## 0.7.0 development

The new application is built with React, TypeScript and Vite. The engineering core is independent of React and browser APIs. The first committed slice is an analytic planar single-pivot solver with shock compression, frame-relative vertical leverage and path motion ratio outputs.

See:
- [Project roadmap](docs/PROJECT-ROADMAP.md)
- [Verified implementation status](docs/IMPLEMENTATION-STATUS.md)
- [V1 technical specification](docs/MTB-Suspension-Lab-V1-Technical-Spec.md)
- [Research and engineering notes](docs/RESEARCH-AND-ENGINEERING-NOTES.md)

## Engineering boundaries

The current demo uses generic coordinates. It is not a COMMENCAL or other manufacturer OEM model. Selecting or naming a bike must never imply that its pivot coordinates have been reconstructed or validated.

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
```

The standalone 0.6.0 HTML is not the source architecture for 0.7.0.
