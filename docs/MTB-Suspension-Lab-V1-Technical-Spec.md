# MTB Suspension Lab V1.0 — Technical Architecture & Kinematics Engine Specification

**Document status:** Engineering specification draft for review  
**Version:** 0.4  
**Prepared:** 2026-12-20  
**Product:** MTB Suspension Lab  
**Decision owner:** Project lead (Alex), under the product direction delegated by Elliot  
**Implementation status:** No new product code has been written under this specification.

---

## 1. Executive decision

MTB Suspension Lab will be rebuilt as a **local-first, responsive web application with a framework-independent engineering calculation core**. The previous standalone HTML prototype is a useful proof of concept and a source of migration fixtures, but it is not the long-term architecture.

The first release will plan all five product areas and deliver a coherent baseline in each. Engineering depth is concentrated in the Kinematics Lab. The initial professional calculation scope is:

- Single-pivot rear suspension.
- Planar four-bar mechanisms, including rear-axle-on-coupler layouts and linkage-driven single-pivot layouts.
- Continuous suspension position simulation through a validated travel sweep.
- Rear axle path, shock displacement, vertical leverage ratio and path-based motion ratio.
- Model diagnostics, reproducible analysis snapshots and data export.

**Anti-squat, anti-rise, complete drivetrain chain-growth modelling, six-bar/slider mechanisms, full-bike ground-reference dynamics and damper-valving simulation are not declared V1.0 capabilities.** They remain planned extensions behind explicit input and model-validation requirements. The interface may explain these concepts, but it must not display unsupported numerical values.

## 2. Product intent and fixed decisions

### 2.1 Product intent

MTB Suspension Lab is a mountain-bike geometry and suspension engineering platform. It must serve curious riders without forcing them to learn engineering terminology first, while allowing advanced users to inspect exact geometry, model assumptions, data provenance and numerical diagnostics.

The five product areas are planned as one system:

1. **Home** — project hub, recent work and guided entry.
2. **Geometry Lab** — frame geometry, configuration and controlled geometry changes.
3. **Kinematics Lab** — linkage construction, motion simulation and kinematic analysis.
4. **Suspension Lab** — spring, sag, wheel force and wheel-rate analysis.
5. **Learn & Explore** — interactive experiments and progressive explanations.

All areas share the same bike profile, suspension configuration, unit system, project storage and calculation engine.

### 2.2 Fixed product decisions from the user

- Desktop and mobile are both first-class targets.
- The visual direction is premium sports technology with a predominantly white engineering interface.
- Suspension models use ready-made templates and expert custom editing.
- Data is local-first; cloud synchronization may be added later.
- Kinematics uses a hybrid workspace: linked editing/simulation/analysis plus focused detailed views.
- Analysis offers both a combined overview and individual metric detail.
- A bike profile can own multiple configurations and independent analysis runs; standalone research models are also allowed.
- The assistant owns ordinary product and engineering decisions. Escalation is reserved for major direction changes, destructive data changes or decisions with material compatibility consequences.

### 2.3 Non-goals for V1.0

- User accounts, team collaboration or server-side project storage.
- A public manufacturer database containing guessed or unsourced geometry.
- A full vehicle dynamics simulator or finite-element structural analysis.
- Claims that an idealized planar linkage model predicts real trail feel by itself.
- Full 3D linkage, flexure, bushing compliance, tire deformation or frame compliance modelling.
- Unsupported anti-squat/anti-rise percentages.

## 3. Approaches considered

### Approach A — Continue extending the single-file HTML prototype

**Advantages:** Lowest short-term migration cost; current page and solver already run locally.  
**Disadvantages:** UI, model definitions, numerical methods and persistence are tightly coupled; test isolation and future five-module development become increasingly difficult. The single file also encourages new calculations to be added without independent domain contracts.

### Approach B — Rebuild as a modular local-first SPA with an isolated engineering core

**Advantages:** Separates UI from mathematics; enables focused tests, typed model schemas, data migrations, responsive layouts and future solver upgrades. Can still run entirely in the browser.  
**Disadvantages:** Requires deliberate migration and a new application shell; short-term work is larger than patching the prototype.

### Approach C — Cloud-backed platform from the beginning

**Advantages:** Enables accounts, collaboration and shared bike databases earlier.  
**Disadvantages:** Adds authentication, API, security, hosting and synchronization complexity before the core engineering model is proven. Conflicts with the selected local-first product direction.

**Decision:** Approach B. The application will be a local-first SPA. The old prototype will be retained as a read-only audit fixture and migration source, not overwritten in place.

## 4. Technical stack decision

| Concern | V1.0 decision | Reason |
|---|---|---|
| UI | React + TypeScript | Componentized product UI, typed interactions and broad ecosystem |
| Build | Vite | Lean client-side development and production build pipeline |
| Routing | React Router, declarative SPA mode | Five clear product areas and deep-linkable workspaces |
| Engineering core | Framework-independent TypeScript modules | Math can be tested in Node without a browser or React |
| Linkage drawing | Native SVG rendered from React | Precise vector geometry, responsive scaling and accessible labels |
| Charts | Native SVG chart primitives in V1 | Linked cursor, overlays and controlled axis definitions without a large charting dependency |
| Local persistence | IndexedDB through `idb` | Typed project records, indexes and schema upgrades |
| Unit tests | Vitest | Vite-native TypeScript test configuration |
| Browser QA | Playwright | Chromium, Firefox, WebKit and mobile viewport automation |
| 3D | Deferred; Three.js only after a separate need is proven | V1 is a 2D planar kinematics product |

The exact dependency versions will be selected and locked at implementation time against the latest stable official documentation. No unverified version number is frozen in this document.

### 4.1 Runtime dependency policy

- The kinematics core must not import React, DOM APIs, charting code or browser storage.
- Use native SVG before introducing a visualization framework.
- Use a small, explicit dependency set. A general matrix/SVD package such as `ml-matrix` is a candidate only when the solver grows beyond the closed-form V1 linkage family; it is not required for the first analytic four-bar solver.
- Keep the calculation engine deterministic for identical model input, engine version and solver options.

## 5. Application architecture

```text
React UI
  ├── Home
  ├── Geometry Lab
  ├── Kinematics Lab
  ├── Suspension Lab
  └── Learn & Explore
        │
Application / Project Layer
  ├── Bike Profile Manager
  ├── Configuration Manager
  ├── Analysis Run Manager
  ├── Validation and Provenance
  └── Import / Export / Migration
        │
Engineering Domain Layer (no UI dependency)
  ├── Coordinate & Unit System
  ├── Geometry Calculations
  ├── Linkage Model / Topology
  ├── Kinematics Solver
  ├── Derivative & Metric Calculations
  ├── Spring / Wheel-Force Models
  └── Diagnostics
        │
Persistence Layer
  └── IndexedDB (projects, configurations, templates, analysis snapshots)
```

### 5.1 Recommended source layout

```text
src/
  app/
    routes/
    layouts/
    providers/
  features/
    home/
    geometry/
    kinematics/
    suspension/
    learn/
  domain/
    units/
    geometry/
    bike/
    suspension-model/
    analysis/
  engine/
    kinematics/
      topology/
      solvers/
      derivatives/
      metrics/
      diagnostics/
    springs/
  persistence/
    db.ts
    repositories/
    migrations/
  shared/
    components/
    charts/
    format/
  tests/
    fixtures/
    oracles/
```

## 6. Coordinate system, units and definitions

This section is normative. All calculations, graph labels, project files and help content must use the same definitions.

### 6.1 V1 frame coordinate system

- Two-dimensional side-view plane.
- Origin: bottom bracket centre (BB) by default.
- `+X`: toward the front wheel.
- `+Y`: upward.
- Positive angular rotation: counter-clockwise.
- Position inputs: millimetres.
- Internal angles: radians; display angles may be degrees.
- Suspension reference pose: full extension / top-out unless a model explicitly declares otherwise.
- The front triangle is fixed for V1 rear-linkage kinematics.

A frame-fixed reference system is intentionally used for the first release. A ground/world reference result requires a complete vehicle pose model, including front-end travel and the frame pitch/translation assumptions. The V1 rear-linkage solver must not label frame-relative outputs as ground-reference outputs.

### 6.2 Travel variables

Let `q` be the selected independent linkage coordinate (normally the input-link angle), with `q0` at top-out.

- Rear axle position: `A(q) = [xA(q), yA(q)]`.
- Vertical axle displacement: `Wv(q) = yA(q) - yA(q0)` (signed, frame-relative).
- Cumulative axle-path distance: `Wp(q) = ∫ ||dA/dq|| dq` from top-out to `q` (non-negative along the sweep).
- Shock eye-to-eye length: `L(q) = ||Q(q) - S(q)||`.
- Shock compression for a conventional push shock: `Scomp(q) = L(q0) - L(q)`.
- Pull-shock behavior must be explicitly declared and uses the opposite length sign convention.

### 6.3 Leverage and motion ratios

V1 will display distinct, named quantities instead of one ambiguous `LR` number:

- **Vertical leverage ratio:** `LRv = dWv / dScomp`.
- **Path motion ratio:** `MRpath = dWp / dScomp`.
- **Inverse vertical motion ratio:** `MRv = dScomp / dWv`, where defined.
- **Average vertical leverage ratio:** total vertical axle displacement divided by total shock compression, with the sign convention stated.
- **Average path motion ratio:** total axle-path distance divided by total shock compression.

The default headline curve is **Vertical Leverage Ratio (frame reference)**. The path-based ratio is a separate selectable metric. This distinction matters because professional tools expose more than one travel axis and coordinate reference. The curve definition and axis must always be visible in the chart title or axis label.

### 6.4 Progression

For the selected leverage definition:

`Progression(q) = 100 × (LRstart - LR(q)) / LRstart`.

The headline end-of-travel progression is computed from clearly specified start and end windows (default: mean local ratio over the first and last 5% of vertical wheel travel). The UI must show that window definition and must not silently substitute a single noisy endpoint derivative. If shock compression or vertical wheel travel reverses direction within the selected sweep, retain the curve and signed samples but withhold the scalar progression summary.

## 7. Kinematics model representation

### 7.1 Bodies and joints

The model is represented as a graph:

- One fixed `frame` body.
- One or more moving rigid bodies (`link-1`, `link-2`, `link-3`, etc.).
- Revolute joints connecting two bodies at coincident physical pivot locations.
- Named attachments such as rear axle, shock eye, BB, idler and brake mount, each assigned to a body.

The V1 solver input stores attachment points as absolute frame-reference coordinates in the full-extension / top-out pose. Each attachment also identifies its owning rigid body. The solver derives the body's top-out transform from its pivots and applies that transform through the sweep. A future editor may offer local-coordinate editing, but it must convert to this solver contract explicitly; the top-out global coordinates must not be mislabeled as body-local coordinates.

### 7.2 V1 supported topologies

1. **Single pivot:** frame + one swingarm/body, rear axle attached to swingarm.
2. **Four-bar, rear wheel on coupler:** frame + three moving links; rear axle attached to the coupler/rear triangle. This can represent standard Horst-style and twin-link/VPP-like planar mechanisms when the supplied pivot geometry actually matches those mechanisms.
3. **Linkage-driven single pivot:** axle attached to the main swingarm; shock eye may be attached to another link in a four-bar shock-driving mechanism.

The topology name shown to users describes the kinematic graph, not a brand's marketing name. A model must not be identified as a specific proprietary system merely from a few pivot points.

### 7.3 Deferred topologies

- Six-bar and higher-order linkages.
- Sliding joints and rails.
- Non-planar / 3D linkages.
- Floating brake arms and complex brake mount systems.
- Idler and lower-chain guides as full drivetrain path objects.

The data model should not block these additions, but V1 solver acceptance applies only to the three supported topology forms above.

### 7.4 Shock attachment

Each shock endpoint is a point attached to a body. At least one endpoint must move relative to the other. Shock eye-to-eye length must remain positive. A declared shock stroke limit is a hard validation boundary for usable travel; the solver may expose an over-travel region as invalid/unavailable, but must not count it as usable travel.

### 7.5 Degree-of-freedom validation

Before solving, calculate or verify the mechanism's mobility under the supported joint set. The V1 target is one independent degree of freedom after fixing the frame. Mechanisms with zero mobility, multiple unconstrained degrees of freedom, redundant constraints or missing attachments must be rejected with actionable diagnostics.

## 8. Position solver

### 8.1 V1 algorithm

- Single pivot: closed-form rigid rotation.
- Four-bar: analytic two-circle intersection for the coupler joint, driven by the input-link coordinate.
- Rigid body attachment points: transform using the solved body's translation and rotation.

For the four-bar, the moving joint `C` is the intersection of:

- A circle centred at the frame pivot `R`, radius equal to link `RC`.
- A circle centred at the moving input joint `B`, radius equal to coupler length `BC`.

The two possible circle intersections are two assembly branches. The initial top-out pose chooses the assembly branch. The branch is tracked by its signed orientation relative to the line joining the circle centres, not by nearest-point distance alone. The sweep solver also solves the analytic circle-tangency roots over the full input interval before stepping, so a toggle between adjacent samples cannot be skipped silently.

### 8.2 Continuity and singularity behavior

- Branch identity is invariant across the valid sweep.
- At a circle tangency / toggle position, the branch orientation approaches zero and the mechanism Jacobian becomes singular or ill-conditioned.
- The solver must stop or explicitly mark the sweep boundary at a toggle; it must not silently jump to the other assembly branch.
- An unreachable circle intersection is a structured `unreachable-configuration` result, not a `NaN` or a generic crash.
- Sweep direction and the valid compression interval are determined from the top-out reference and explicit input range.

### 8.3 General constraint formulation for future expansion

For future multi-link topologies, a revolute joint between bodies `i` and `j` enforces equality of the two world-space pivot positions:

`p_i + R(θ_i) r_i = p_j + R(θ_j) r_j`.

The resulting nonlinear constraint system may be solved with a damped Newton method, continuation from the previous valid pose and a scaled Jacobian. Any generalized solver must have a separate validation plan and cannot inherit V1.0 acceptance merely by being added to the same interface.

## 9. Velocity and derivative calculations

### 9.1 Primary method

The displayed local leverage ratios must not depend solely on a coarse chart sampling interval.

For a constraint system `F(q, u) = 0`, where `q` is the independent input and `u` are dependent coordinates:

`J_u · du/dq = -∂F/∂q`.

Use the solved dependent-coordinate velocity to calculate `dA/dq`, `dQ/dq`, `dL/dq`, `dWv/dq` and `dWp/dq`. Then:

`LRv = (dWv/dq) / (dScomp/dq)`.

For the V1 circle-intersection four-bar, the velocity equations can be solved directly from the differentiated circle constraints. Singular/near-singular configurations are flagged when the relevant Jacobian loses rank or becomes ill-conditioned.

### 9.2 Independent derivative verification

A five-point finite-difference calculation on the position solution is maintained as an independent test oracle. It is used to compare the primary derivative result at multiple sample densities and step sizes. It is not the authoritative displayed derivative around a singularity.

### 9.3 Undefined derivatives

Return a typed undefined metric with a reason when:

- Shock compression derivative is near zero.
- The wheel-travel derivative is undefined for the selected axis.
- The constraint Jacobian is singular or ill-conditioned.
- The mechanism has reached a toggle or cannot continue on its selected branch.

Never emit infinity, silent zero or a plausible-looking placeholder as if it were a valid leverage value.

## 10. V1 analysis outputs

| Output | V1.0 status | Definition / rule |
|---|---|---|
| Linkage animation | Included | Rigid body poses through validated sweep |
| Rear axle path | Included | `A(q)` and relative X/Y displacement |
| Vertical axle displacement | Included | Frame-relative signed `ΔY` |
| Cumulative axle path | Included | Integrated path length |
| Shock length and compression | Included | Eye-to-eye distance and declared compression direction |
| Vertical leverage curve | Included | Local derivative `dWv/dScomp` |
| Path motion ratio | Included | Local derivative `dWp/dScomp` |
| Average leverage | Included | Explicitly labelled total-displacement ratio |
| Progression curve and end value | Included | Windowed definition in §6.4 |
| Instant centre (four-bar) | Included | Intersection of the two relevant link axes; undefined at parallel/near-parallel condition |
| Chain growth / pedal kickback | Deferred | Full sprocket wrap and chain-route treatment required |
| Anti-squat | Deferred | Requires drivetrain, ground reference, geometry and combined rider+bike mass/COG assumptions |
| Anti-rise | Deferred | Requires ground reference and brake-caliper/brake-arm reaction model |
| Wheel force / wheel rate | Basic model in V1.0 | Requires an explicit shock spring force curve; see §11 |
| Damping force | Deferred | Requires force-velocity or validated damper model data |

## 11. Suspension Lab boundary

### 11.1 V1 spring models

- Linear coil spring with rate and preload.
- Optional imported measured shock force-vs-stroke curve (CSV), with source metadata and units.
- Basic wheel-force and wheel-rate calculations using the selected, explicitly named leverage curve.

For a conservative quasi-static model with `LR = dW/dS`, wheel force is derived from shock spring force by virtual work:

`Fwheel = Fshock / LR`.

Wheel rate is the local slope of wheel force against the selected wheel-travel axis. Every chart states whether the axis is vertical travel or path distance.

### 11.2 Sag handling

V1 may convert **measured shock sag** or a user-selected shock-stroke percentage into the corresponding wheel displacement using the kinematics model. It must not claim to predict actual sag from rider mass alone. A credible static sag prediction also needs the sprung mass distribution / rear-wheel load, spring model, preload and setup assumptions.

### 11.3 Deferred force models

- Simplified air spring only after chamber volumes, effective areas, positive/negative chamber assumptions and pressure conventions are explicit.
- Damping force only with validated force-velocity data or a documented approximation model.
- No claim of reproducing FOX, RockShox or other proprietary damper valving without measured or manufacturer-supplied parameters.

## 12. Geometry Lab boundary

V1 provides static geometry records and controlled changes to key parameters such as fork length, wheel size, rear centre, BB position, reach, stack, head angle and wheelbase where the required source dimensions are available.

A change to fork length can alter head angle, BB position and wheelbase; results must be derived from the declared frame/fork geometry, not from an unexplained generic percentage.

Full dynamic geometry under both front and rear suspension movement is deferred until a front-end model and whole-bike pose constraints are available. Rear linkage travel alone does not justify ground-referenced full-bike pitch or dynamic geometry claims.

## 13. Data model and persistence

### 13.1 Domain records

- `BikeProfile`: identity, frame size, geometry values, wheels, fork/shock baseline, provenance.
- `SuspensionConfiguration`: topology graph, body/joint definitions, attachment points, top-out pose, input sweep and shock limits.
- `SetupProfile`: spring assumptions, measured sag, setup metadata.
- `AnalysisRun`: immutable input snapshot, engine version, metric definition IDs, results, warnings and validation report.
- `LearningProgress`: completed experiments and explanations viewed; does not gate engineering tools.

A standalone kinematics study may exist without a `BikeProfile`.

### 13.2 Project schema

- Schema is explicitly versioned (`mtb-suspension-lab.project.v2` or later).
- Store units and coordinate-system identifier on every project.
- Store model topology, point/body attachments, source/provenance, uncertainty notes, solver options and engine version.
- Analysis results store the immutable model snapshot and metric-definition version so they can be reproduced later.
- Migrations are pure functions with fixtures and round-trip tests.

### 13.3 Legacy V1.0 migration

The archived standalone V1.0 format records `x = rearward-positive`, `y = upward-positive`, with its geometry generally measured relative to the main pivot. New projects use `x = forward-positive`, `y = upward-positive`, and BB as the default origin.

Migration must:

1. Read the legacy schema as legacy coordinates; never assume new convention.
2. Translate coordinates so the legacy BB becomes the new origin when a valid BB point is present.
3. Reflect X to change rearward-positive into forward-positive.
4. Transform sweep direction and any signed orientation values consistently with that reflection.
5. Recalculate the assembly branch from the migrated top-out geometry.
6. Preserve original values in a migration record or backup.
7. Run model validation and a result-difference report after conversion.

If the legacy BB datum is absent, retain the original datum explicitly (for example `legacy-main-pivot`) rather than inventing a BB origin.

### 13.4 Persistence

IndexedDB is the primary local store. Autosave is debounced and accompanied by visible saved/unsaved state. Provide manual export/import of project JSON and analysis CSV. The app must explain that local browser data can be cleared by the user/device; exports are the portable backup.

## 14. UI interaction contract

### 14.1 Kinematics workspace

Desktop:

- Left: model tree, topology, coordinates and attachment properties.
- Centre: scalable SVG mechanism view with named pivots, links, axle, shock and travel ghost.
- Right or lower dock: linked metric cards and charts.
- Bottom or compact rail: travel slider, play/pause, step, reset and export.

Mobile:

- SVG mechanism view takes the main viewport.
- A bottom sheet or tabbed drawer exposes model, metrics and settings.
- Slider, play/pause and selected metric remain reachable without scrolling the entire page.
- No tiny desktop sidebar compressed into a phone-width column.

### 14.2 Linked interactions

A travel slider update synchronizes:

- Linkage pose.
- Rear axle position.
- Shock length and compression.
- Selected values in metric cards.
- Cursor position on the active chart.

All charts use explicit axis labels, units, coordinate reference and metric definition. The user can switch between Explore, Analyze and Engineering information depth without changing the underlying model.

### 14.3 Input editing

- Numeric coordinate inputs support keyboard entry and validation.
- Dragging a pivot updates its owning model parameter and triggers a solve.
- Invalid edits preserve the last valid result while clearly marking the current model as invalid; the UI must not silently display stale results as current.
- Units and decimal precision are visible and consistent.

## 15. Model input quality and provenance

Each measured geometry point should record one of:

- Manufacturer source / drawing.
- Direct physical measurement.
- Calibrated photograph / tracing.
- User-supplied coordinates.
- Synthetic demonstration fixture.

Photo calibration is a measurement aid, not automatic proof of engineering-grade coordinates. It assumes a side-on, near-orthographic image and a valid known reference length. V1 must allow source notes and uncertainty estimates, and must warn that perspective, camera angle and parallax can distort point locations.

Synthetic examples must be explicitly labelled synthetic. No preset may look like a real brand/model unless its geometry is sourced and verified.

## 16. Verification and quality gates

### 16.1 Mathematical fixtures

At minimum:

1. Single pivot with analytic axle and shock position/velocity solution.
2. Symmetric/parallelogram four-bar with analytically predictable coupler orientation.
3. General non-parallelogram four-bar with independently verified loop constraints.
4. Linkage-driven single pivot with shock point on a rocker.
5. Floating rear triangle with axle and shock point attached to coupler.
6. Near-toggle / branch-coalescence fixture.
7. Unreachable configuration and invalid input fixtures.

### 16.2 Required invariants

- Rigid-body attachment distances remain constant.
- Every revolute joint's two world-space pivot positions coincide within tolerance.
- Frame body remains fixed.
- Selected assembly branch does not change without an explicit toggle boundary.
- Shock length remains positive and declared stroke limits are respected for usable travel.
- Identical input snapshots produce identical output snapshots within defined numeric tolerance.
- Metric definitions are dimensionally and sign-consistent.
- `LRv × (dS/dq)` agrees with `dWv/dq` within tolerance.
- Independent finite-difference derivatives agree with primary derivatives over a set of sample positions.

### 16.3 Numerical targets for V1 acceptance

Initial acceptance targets, to be verified on the canonical fixture set:

- Analytic four-bar joint closure residual: `≤ 1e-7 mm`.
- Rigid-body attachment length drift: `≤ 1e-7 mm` on canonical fixtures.
- Relative error between primary derivative and independent finite-difference oracle: `≤ 1e-5` in well-conditioned mid-stroke regions; endpoint and near-toggle tolerances are separately reported.
- Near-singular points are flagged before output becomes numerically unstable.
- No solver failure may be converted into a plausible numeric result.

These are proposed engineering gates, not test results. They may be tightened or calibrated after the independent test fixtures exist.

### 16.4 Software QA

- Unit tests for pure domain and solver modules.
- Deterministic seeded randomized mechanism tests within bounded valid geometry ranges.
- Regression tests for every fixed bug and imported legacy model.
- Import/export/migration round-trip tests.
- Playwright end-to-end checks in Chromium, Firefox and WebKit; mobile viewport projects include iPhone-like and Android-like dimensions.
- Manual iPhone Safari smoke test before release. Browser emulation is not a substitute for a physical-device check.
- Accessibility pass for keyboard navigation, control labels, chart descriptions and error announcements.

### 16.5 Release gate

A feature is not complete until:

1. Its behavior is implemented.
2. Its automated tests pass.
3. Its relevant failure cases are tested.
4. Its UI has been checked at desktop and mobile sizes.
5. Its result definitions and limitations are documented.
6. Any unverified platform-specific behavior is disclosed.

## 17. Legacy prototype audit record

### 17.1 Source artifact

- File: `legacy-v1.0.0-standalone.html`
- Original file size reported by Files: 97,988 bytes.
- Local SHA-256: `5b7b5bac4cacf8be74a148094f140854689cab0555e850c36b720da43c66b1ed`
- Runtime used for audit: Node.js `v22.16.0`.

### 17.2 Tests executed in this audit

- Embedded legacy self-test suite: **11 / 11 passed** in Node.js.
- Floating four-bar fixture, 361 samples: maximum link-length drift across PB, RC and BC: `1.14e-13 mm`.
- Linkage-driven single-pivot fixture, 361 samples: maximum link-length drift across PB, RC and BC: `5.68e-14 mm`.
- Independent analytic derivative check for a single-pivot fixture: relative error at mid-stroke improved from `1.22e-5` at 60 samples to `2.11e-8` at 1,440 samples. At 360 samples, observed mid-stroke relative error was `3.38e-7`.

These results demonstrate good baseline geometry and derivative behavior for the specific tested fixtures. They do **not** prove correctness for all possible geometries, all suspension topologies, anti-squat/anti-rise, full bicycle dynamics, browser interactions or physical-bike measurements.

### 17.3 Keep / refactor / defer

| Area | Decision | Notes |
|---|---|---|
| Vector operations and rigid transforms | Reuse concepts; re-test | Good foundation |
| Circle intersection four-bar position solution | Reuse concept; strengthen branch tracking | Explicit assembly sign and singular diagnostics required |
| Single-pivot analytic geometry | Reuse | Add independent closed-form tests |
| Finite-difference local LR | Keep as oracle only | Primary derivative should use differentiated constraints |
| `nearestBranch` only branch heuristic | Replace | Can fail around branch coalescence / large steps |
| Frame-relative axle path | Keep and clarify labels | Make frame reference explicit |
| Anti-squat/anti-rise simplified force-line metrics | Defer and re-derive | Must not ship as validated V1 engineering metrics |
| Chain-growth based only on upper tangent span | Defer and re-derive | Must account for the actual chain route / wrap and idler configuration |
| Project schema v1 | Migrate | Coordinate convention and origin must be transformed explicitly |
| Single-file UI | Replace incrementally | Retain as immutable legacy fixture |

## 18. V1 delivery milestones

| Milestone | Deliverable | Acceptance focus |
|---|---|---|
| M0 — Audit & specification | This specification, legacy audit, migration rules and test fixtures plan | Architecture and math definitions are unambiguous |
| M1 — Application foundation | Five-area navigation, white design system, project records and IndexedDB | Local-first workflows and responsive base shell |
| M2 — Geometry Lab baseline | Static geometry model, source/provenance and controlled parameter changes | Geometry calculations and units validated |
| M3 — Kinematics Engine | Single-pivot and four-bar solver, derivatives, curves and diagnostics | Mathematical acceptance gates in §16 |
| M4 — Kinematics Workspace | Linked editor, simulation, metric charts and data export | Desktop/mobile interaction acceptance |
| M5 — Suspension Lab baseline | Linear coil and measured spring curve, sag conversion, wheel force/rate | Correct force definitions and assumptions |
| M6 — Learn & Explore baseline | Guided experiments using the same calculation core | No duplicate or simplified calculation engine |
| M7 — Release QA | Cross-browser/mobile, data migration, help content and reports | Release gate in §16.5 |

Anti-squat, anti-rise, full drivetrain chain-growth and six-bar solver are separate post-V1 work packages, not hidden acceptance requirements.

## 19. Key risks and mitigations

| Risk | Mitigation |
|---|---|
| Measured pivot coordinates are inaccurate | Provenance, point uncertainty and photo-calibration caveats |
| A model is misclassified by a marketing name | Store actual body/joint topology; derive labels from geometry graph |
| A solver jumps to another assembly branch | Signed branch invariant, continuation, toggle boundary tests |
| Derivative values explode near singularities | Jacobian conditioning, typed undefined outputs and warnings |
| Frame-relative values are mistaken for trail/world values | Metric names and coordinate-system labels on every chart |
| Old projects change meaning after axis conversion | Versioned migration, original backup and migration report |
| User believes a simplified spring model equals a proprietary shock | Explicit model assumptions and no unsupported valving claims |
| Local storage is lost | Export/import, visible persistence state and backup guidance |

## 20. External references consulted

- syn.bike, **Kinematics Definitions** — coordinate systems, travel axes, leverage, progression, chain growth and anti metrics: https://syn.bike/docs/definitions
- syn.bike, **Creating Linkages** — single pivot, four-bar and six-bar topology, component attachments and point definitions: https://syn.bike/docs/creating-linkages
- BikeRadar, **Mountain bike rear suspension: the ultimate guide** (published 2024-12-13) — axle path, leverage curves, anti-squat and anti-rise assumptions: https://www.bikeradar.com/advice/buyers-guides/the-ultimate-guide-to-mountain-bike-rear-suspension-systems
- Cannondale, **Proportional Response** — combined rider+bike centre of gravity and suspension design inputs: https://www.cannondale.com/en/technology/proportional-response
- ENDURO Mountainbike Magazine, **Understanding MTB suspension** (2019-02-03) — rear suspension, leverage and wheel-rate context: https://enduro-mtb.com/en/mtb-suspension-kinematics/
- React official documentation: https://react.dev/
- Vite official documentation: https://vite.dev/
- Vitest official documentation: https://vitest.dev/
- `idb` documentation: https://github.com/jakearchibald/idb
- Playwright official documentation: https://playwright.dev/

---

**Review status:** This document defines the intended V1 engineering baseline. It is a specification, not evidence that every described solver or product area has been implemented. See `docs/IMPLEMENTATION-STATUS.md` and `docs/PROJECT-ROADMAP.md` for the verified repository state.


## 21. Implementation status snapshot (2026-12-21)

At the start of the 0.7.0 development line, the remote `main` branch contained no React/Vite source tree or TypeScript kinematics engine. The 0.7.0 branch now contains the React/TypeScript/Vite application, an analytic single-pivot solver, and an initial analytic planar four-bar solver with explicit circle-intersection branch selection and differentiated loop-closure velocities. The Kinematics Lab exposes both generic mechanisms with a live sweep control. The current four-bar model attaches the rear axle to the coupler and allows the moving shock eye to be attached to the crank, coupler or rocker. It is not yet a full constrained graphical linkage editor and is not validated against any OEM bicycle. Thirty-two unit tests across the two kinematics solvers and IndexedDB project storage, plus five Chromium Playwright browser tests covering mechanism editing and local Save/Load, and GitHub Actions typecheck/test/build/e2e runs have passed on the recorded source snapshots. A first versioned IndexedDB active-project Save/Load slice and direct-manipulation geometry editing are now implemented. A multi-project library, import/export, bike-data validation, spring models and setup recommendations remain future work. See `docs/IMPLEMENTATION-STATUS.md` for exact commit and CI evidence.