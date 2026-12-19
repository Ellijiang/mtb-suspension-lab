# MTB Suspension Lab

A browser-based mountain-bike suspension engineering workspace.

## Current release

**0.6.0 — standalone engineering preview**

- [Open / view the standalone preview HTML](releases/0.6.0/MTB-Suspension-Lab-Preview-0.6.0.html)
- [V1 technical specification](docs/MTB-Suspension-Lab-V1-Technical-Spec.md)
- [Research and engineering notes](docs/RESEARCH-AND-ENGINEERING-NOTES.md)

The 0.6.0 preview is a self-contained HTML application. Download the HTML file and open it in a modern browser to run it locally. GitHub's file viewer is not the application runtime.

## Important engineering scope

The current linkage editor uses a generic planar single-pivot sandbox. Selecting a bike profile does not load OEM pivot coordinates. The included COMMENCAL reference profiles are not validated, reconstructable OEM kinematic models.

The 0.6.0 release includes a limited FOX setup-advisor data set. It does not claim to cover every FOX product or suspension component.

See the research notes for source references, validation results, known limitations and next engineering gaps.

## V1 direction

The planned V1 is a local-first responsive web app with a framework-independent TypeScript engineering core, React, Vite, IndexedDB, and test coverage. The standalone 0.6.0 HTML is retained as a legacy preview and audit/migration reference; it is not the V1 source architecture.

## Repository layout

- `releases/0.6.0/` — standalone browser preview
- `docs/` — product specification and research records
