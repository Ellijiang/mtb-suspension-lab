# MTB Suspension Lab — Project Roadmap

**Updated:** 2026-12-23  
**Current development line:** 0.8.0 Domain Foundation with P3 multi-tab/restart hardening (`p3-multitab-crash-recovery`, based on `p3-browser-recovery-e2e` and `0.8.0-domain-foundation`)  
**Current public preview:** [GitHub Pages browser preview](https://ellijiang.github.io/mtb-suspension-lab/) from the separate playable-preview-0.8.0 branch (not the active dev branch)

## Product direction

Build a local-first, responsive mountain-bike geometry and suspension engineering workspace. The product uses a predominantly light, restrained engineering interface. Beginners should be able to explore without first mastering engineering terminology; advanced users must be able to inspect assumptions, units, model topology, data provenance and numerical diagnostics.

The product should grow from a reliable engineering workspace into a personal bike-geometry garage and an interactive suspension simulation environment. Users should be able to define and maintain their own bicycle records privately, reuse them in analysis, and export them at any time. A public community/forum where users publish and share bike profiles is a later-stage possibility, not part of the initial personal-library scope.

The five long-term product areas remain:

1. Home — projects, personal bike library and guided entry.
2. Geometry Lab — frame geometry, bicycle profiles and configurations.
3. Kinematics Lab — linkage construction, simulation and kinematic analysis.
4. Suspension Lab — spring, sag, wheel-force, wheel-rate and suspension-response analysis.
5. Learn & Explore — interactive learning, demonstrations and experiments.

## Release plan

### 0.6.0 — Standalone preview (completed)

- Self-contained HTML prototype retained under `releases/0.6.0/`.
- Generic planar single-pivot sandbox and local project workflow.
- Limited FOX setup-advisor reference data.
- The preview's 41/41 Chromium checks belong only to this HTML artifact; they are not tests of the new application.
- Bike names/reference profiles are not validated OEM linkage models.

### 0.7.0 — Engineering Foundation (implemented base; reliability follow-up remains)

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

### 0.7.x — Engineering reliability and interaction finish

Complete this focused hardening slice before expanding into the next product area:

- Improve four-bar assembly-branch continuity across full sweeps and handle near-toggle configurations robustly.
- Improve geometric constraints, invalid-state feedback and numerical edge-case diagnostics.
- Verify every draggable geometry handle and add touch-friendly interaction.
- Test real responsive behavior on mobile Safari and desktop browsers.
- Keep solver regressions and UI interaction tests in CI.
- Do not expand setup recommendations in this slice.

### 0.8.0 — Personal Bike Garage, Geometry & Data

**Goal:** let each user create, organize, reuse and export their own bicycle geometry records.

**Current implementation progress (verified 2026-12-23):**

- Bike Profile v1 domain types, runtime validator and portable JSON Schema cover identity, frame sizes, coordinate systems, suspension topology, configuration states, components and geometry provenance.
- Bike Garage supports create/edit of multiple bike profiles, all 11 modeled frame geometry dimensions, per-size data isolation, import/export, Unicode export filenames and explicit delete confirmation.
- Suspension Setup is connected to Bike Garage. Supported Single Pivot and Four-bar coupler-axle models can be created and edited in place; manual coordinates/shock stroke remain explicitly unverified. Changing frame size in a new draft clears coordinate fields, and editing an existing setup locks its frame size to prevent accidental coordinate-system mixing.
- Topology-aware point provenance prevents stale single-pivot point IDs from surviving a switch to four-bar (and vice versa). Previously saved AnalysisRun snapshots remain immutable after source edits.
- Supported profiles are mapped into actual solvers; unsupported topology, missing shock stroke and non-top-out reference states are refused.
- Immutable AnalysisRun snapshots preserve source profile revision, geometry/component snapshots, observations, solver input, exact Git source SHA, metric definitions, result samples and diagnostics. Device-local/account-scoped history and validated JSON import/export are implemented.
- Legacy ProjectDocument v1 is migrated to StandaloneStudy with the original payload retained; no missing bicycle identity or coordinates are invented.
- Supabase local database + Auth/PostgREST POC passes local CLI v3 / PostgreSQL 17 migrations, two pgTAP files / 36 assertions and two-user JWT API integration tests.
- The UI supports Supabase email sign-up/sign-in and session restore when project URL and publishable key are configured. Account data is partitioned locally by authenticated user; profile and AnalysisRun writes atomically enqueue durable sync metadata/outbox operations.
- Manual Sync now is implemented: pull/reconcile remote snapshots first, then push dependency-ready queued operations. Idempotent recovery, session/account guards, bounded retries, delete tombstones and durable conflict records are covered by tests. Same-revision Bike Profile payload mismatches and immutable AnalysisRun ID/payload mismatches are persisted as reviewable conflicts rather than aborting the entire pull.
- Reproducible dependency installation is established with a committed npm v3 lockfile, `.nvmrc` Node 22.24.0, npm 10.9.9 and CI `npm ci`; the clean CI runner passes all application and database gates.
- Conflicts are preserved and displayed (entity/reason). The account panel now supports Keep local / Keep remote for Bike Profiles and the safe immutable-copy choices for AnalysisRuns. Resolution updates the local entity, sync metadata, outbox and conflict history atomically. Resolved records remain in local history, while the unresolved list only shows outstanding conflicts.
- An AnalysisRun local choice with an existing remote copy leaves the remote snapshot under its original ID and queues the local snapshot under a new ID; an AnalysisRun is never overwritten or field-merged.
- Unresolved conflicts can export validated local and remote snapshots independently as JSON; a missing remote copy is shown as missing rather than offered as an empty export.
- Bike Profile field-by-field merge and the resolved-conflict history panel are implemented and covered by CI. If a remote Bike Profile changes after a user merges locally but before the upload reaches the server, revision-CAS rejects the stale upload and records a fresh conflict while preserving the queued local merge; this race has a regression test. There is no background sync, foreground timer or realtime sync.
- PostgREST and Supabase Auth SDK network requests have a configurable 30-second total deadline covering response-body reads; timeout aborts, body-stream failures enter the transient retry path and SDK-provided cancellation signals propagate. Auth refresh failures are classified separately: transient network errors defer the queued operation, while expired/reused refresh tokens request sign-in without discarding it. The outer `getSession()` work that reads local session storage is not separately wrapped in a Promise deadline.
- Local browser recovery E2E validates offline reload/session restoration, sync retry, re-login, fresh-browser retrieval and cross-account isolation against the disposable CI Supabase stack. This remains local CI evidence, not hosted production evidence.
- Application-level `Sync now` is serialized across same-origin tabs by the Web Locks API for the complete pull/reconcile/push operation. The app lock is separate from Supabase Auth token-refresh coordination; unsupported browsers fail closed for remote sync instead of allowing uncoordinated writes.
- Chromium E2E validates two-tab Sync now contention (one writer only), account A/B sign-out/sign-in propagation and private Bike Profile isolation, plus an ambiguous commit where PostgREST accepts HTTP 201 but the browser response is dropped; retry after the normal backoff recognizes the remote record and acknowledges one outbox operation without a duplicate.
- IndexedDB upgrade lifecycle now treats `blocked` as non-terminal, closes older connections on `versionchange`, invalidates the old repository and shows a refresh-required notice. Unit tests preserve existing Bike Profile/outbox data through an upgrade; a browser test confirms the old tab receives the notice.
- A graceful persistent Chromium profile close/relaunch restores the Auth session, local Bike Profile and durable outbox. A separate Linux-only E2E now sends `SIGKILL` to every Chromium process using the dedicated profile, relaunches the same profile and explicitly signs in again because the Auth localStorage session key is absent after the kill; the test confirms the original Bike Profile and pending outbox survive and retry converges to exactly one remote row with no conflict. This is process-level browser termination, not OS crash or power-loss simulation.
- The public Pages preview is deployed from the separate playable-preview-0.8.0 branch and does not have a hosted Supabase project configured; it currently runs device-only. The local two-account CI test is not a hosted production test.

**Latest fully verified implementation CI:** [Run #602](https://github.com/Ellijiang/mtb-suspension-lab/actions/runs/51333606305), commit `7ce7240f43e0c1407691165eecad59b0ed5d9d29`: Node 22.24.0 / npm 10.9.9, `npm ci`, TypeScript, production build, **215 unit tests / 27 files**, **17 standard Chromium E2E**, **8 authenticated browser E2E**, 2 pgTAP files / 36 assertions and 1 local dual-account Auth/PostgREST integration all passed. The eight authenticated browser flows cover offline reload/re-login recovery, same-account fresh-context retrieval, two-tab sync mutex, cross-tab account switching and private-data isolation, lost-response-after-HTTP-201 recovery, graceful persistent-profile restart, IndexedDB upgrade notice, and Linux process-level `SIGKILL` followed by re-login and recovery of the original Bike Profile/outbox with exactly one remote row.

**Remaining 0.8.0 gates:** hosted Supabase Auth/Data API verification, account export/delete and production backup/restore, target-network latency measurement, OS-level crash/power-loss/storage-corruption recovery, physical iPhone/iPad Safari/touch QA and full desktop browser matrix. Same-origin multi-tab coordination, account-switch isolation, ambiguous commit recovery, graceful full-profile browser restart, Linux Chromium process-level `SIGKILL` with explicit re-login and IndexedDB upgrade notice now pass E2E against a disposable local Supabase stack; the hard-kill test does not prove Auth session auto-restoration or OS/power-loss durability and is not hosted production acceptance. OEM pivot-coordinate verification remains separate from manufacturer-published frame geometry; front-fork/ground-frame/tire contact and dynamic whole-bike simulation remain future work.

**Personal bike creation and editing**

- Provide a guided template/wizard for creating a bike profile, plus an advanced manual-entry path.
- Support common geometry structures, including frame reference geometry, front fork/wheel data, rear axle, main pivot and supported linkage pivots/attachments.
- Start with the supported planar mechanisms (single-pivot and initial four-bar); clearly mark unsupported or incomplete mechanisms rather than accepting geometry the solver cannot interpret.
- Separate bicycle identity/profile data (brand, model, year, frame size and configuration) from measured geometric coordinates and from a validated kinematic model.
- Allow users to create, rename, duplicate, edit, archive and delete multiple private bike records.
- Allow a saved bike to be selected as the source model for a Kinematics Lab analysis.
- Provide portable JSON import/export with schema versioning and validation. Consider CSV for tabular measurements where it adds real value.
- Preserve units, coordinate conventions, measurement notes, source references, uncertainty and per-field confidence through save/export/import.

**Private storage and account ownership**

- The first usable Personal Bike Garage is intended to be private and account-backed: a signed-in user can access their own bike records across devices. This is part of the 0.8.0 target, not a public-forum feature.
- The development implementation currently uses Supabase Auth/PostgREST behind repository adapters, but final hosted provider/region selection remains provisional until hosted security, backup/recovery and target-network latency gates pass.
- Enforce owner isolation at the backend/database layer; test cross-user reads, writes, deletes, export and unauthenticated access. Hiding UI controls is not a security boundary.
- Keep IndexedDB as a local cache/offline workspace and use a repository abstraction so local and cloud storage share the same BikeProfile schema.
- Treat sync conflicts, retry behavior, backups and account deletion/export as explicit requirements.
- Make full JSON export available regardless of whether the record is stored locally or in the user's account.
- If cloud sync is not yet available in a development build, label the storage clearly as local-only. Do not describe local device storage as account-backed cloud storage.

**Geometry and provenance**

- Add a frame geometry model and explicit coordinate transforms.
- Support multiple frame sizes and discrete frame/linkage configurations.
- Keep bike catalogue profiles separate from validated linkage geometry.
- Build a source registry and record measurement method, source date, confidence level and uncertainty for each important geometry record.
- Distinguish manufacturer-published values, independently measured values, user-entered values and inferred/estimated values.
- Never label inferred coordinates as verified OEM data.

### 0.9.0 — Kinematics & Interactive Suspension Demonstration

**Goal:** turn static kinematic plots into an understandable, inspectable two-dimensional suspension demonstration.

**2D demonstration experience**

- Add a dedicated Demonstration/Simulation entry point for supported suspension models.
- Show the bicycle in a side-view 2D scene, including wheels, frame, fork, rear linkage and shock.
- Provide selectable, documented terrain/obstacle profiles (for example a rounded bump, step-like obstacle and repeated bumps) and a controllable playback timeline.
- Animate wheel contact and suspension movement over the input profile, with pause, play, reset, slow motion and frame-by-frame inspection.
- Show front and rear suspension movement together where the model supports it, with readable travel/shock-stroke indicators and synchronized plots.
- Allow users to adjust relevant front and rear suspension parameters during or between runs and compare the resulting response.
- Link the demonstration to the same bike geometry and kinematics data used elsewhere in the application; do not create a disconnected decorative animation.

**Model fidelity and engineering honesty**

- Separate a kinematic playback mode from a physics-based dynamic response mode.
- Kinematic playback can demonstrate linkage position and shock displacement for a prescribed wheel/terrain input, but must not pretend that spring or damping adjustments change a physically calculated response if those forces are not modelled.
- For dynamic response, research and implement a documented model that can account, at an appropriate level of complexity, for bike/rider mass distribution, front/rear suspension geometry, spring or air-spring force curves, damping force-velocity behavior, tire compliance, obstacle profile and travel speed.
- Decide whether to begin with a reduced-order model (such as coupled front/rear vertical and pitch response) before attempting a full multibody simulation.
- Expose model assumptions, input ranges, limitations and numerical warnings in the UI. A simplified model must be identified as simplified.
- Validate the model against published component curves, measured data or reproducible reference cases where available.
- Do not fabricate physical behavior merely to make an animation look convincing.

**Advanced kinematics**

- Continue the constrained linkage editor with clear invalid-state feedback.
- Improve branch-continuity and singularity handling.
- Add richer axle-path, shock-displacement, vertical-leverage, path-motion-ratio, instant-centre and progression analysis.
- Add reproducible analysis snapshots and exportable data tables.

### Cross-cutting product quality — throughout 0.8.0 and 0.9.0

**Professional and intuitive UI**

- Establish a consistent professional visual system for navigation, data entry, units, charts, diagnostics, empty states and help.
- Improve information hierarchy and make common workflows discoverable without hiding advanced controls.
- Use progressive disclosure: approachable defaults for new users, detailed numerical and engineering controls for advanced users.
- Keep the predominantly light, restrained visual direction.

**Desktop, tablet and mobile**

- Design responsive layouts intentionally for desktop and touch screens rather than merely shrinking desktop panels.
- Verify geometry editing, charts, project management and simulation controls at mobile and desktop breakpoints.
- Ensure touch targets, gestures, scrolling and interactive charts work reliably on real devices.
- Include mobile Safari and desktop browser checks in the release QA plan.

**Chinese localization**

- Make Simplified Chinese a fully supported interface language.
- Establish a terminology glossary for suspension, geometry and engineering concepts; keep labels, help text, diagnostics, units and documentation consistent.
- Separate UI strings from code and support future additional languages without rewriting components.
- Review translations for technical accuracy, not just literal wording.

**Real-bike data research**

- Prioritize manufacturer manuals, technical drawings, patents, service documents and other primary/public sources.
- When exact linkage coordinates are not published, investigate credible third-party measurement sources and comparable suspension-analysis software/websites to understand established workflows, data formats, modelling methods and presentation conventions.
- Use external tools as research and benchmarking references; do not copy proprietary source code, paid datasets, protected assets or imply that another tool's output is verified OEM data.
- Record the provenance and confidence of every imported, measured or inferred record, and keep uncertain geometry clearly marked.
- Build a repeatable verification process before adding a bike model to any catalogue of validated geometry.

### 1.0.0 — Stable Core Release

- Complete V1 workflows across Home, Geometry, Kinematics, Suspension foundations and Learn.
- Stable private account-backed bike library, local offline cache and project persistence, with dependable import/export and schema migration.
- Complete Chinese localization and responsive desktop/mobile workflows.
- Verified calculation, simulation assumptions and data provenance.
- Accessibility, browser compatibility, performance and real-device QA.
- Documentation of equations, assumptions, limitations and data sources.
- Public release only after acceptance tests pass.

### 1.1.0+ — Suspension Setup, Community & Advanced Models

Revisit broader suspension setup and community capabilities only after the personal geometry and engineering foundations are stable:

- Spring/air-spring force models and measured force curves.
- Sag workflow and component-specific setup guidance.
- Wheel force and wheel-rate analysis.
- Damping models only where reliable force-velocity data exists.
- Optional public community/forum: user-published bike profiles, sharing permissions, versioning, attribution, reporting/moderation and a clear distinction between user submissions and validated engineering data.
- Additional linkage families, sliding and 3D models where justified by real use cases and validated mathematics.

## Explicitly deferred from the current 0.7.0 mainline

- FOX pressure, rebound and compression setup recommendations.
- Sag recommendation workflows and setup-advisor expansion.
- Full damper-valving or damping-force simulation until reliable force data and a validated dynamic model are available.
- Anti-squat, anti-rise, chain growth and pedal kickback.
- Six-bar, sliding and 3D linkage solvers.
- Public forum/community publishing.
- Hosted production cloud accounts and cross-device synchronization until hosted Auth/Data API security, backup/recovery, account export/delete and target-network latency gates pass. The development branch already contains an account-partitioned local workspace and user-triggered sync; the public preview remains device-only without a hosted Supabase project.

**Important distinctions:**

- Shock eye-to-eye length and shock compression are basic kinematic outputs and remain in scope. Deferring setup advice does not defer calculating how a shock moves as the linkage moves.
- A two-dimensional animation is not automatically a dynamic simulation. The UI must state whether it is showing prescribed kinematic motion or a force-based predicted response.
- Private personal bike storage is an earlier product priority than public community sharing.
- Local IndexedDB storage is not cloud account storage; any account-sync feature must be implemented and verified as such.

## Execution plan

- Detailed next-milestone plan: [EXECUTION-PLAN-NEXT-MILESTONES.md](EXECUTION-PLAN-NEXT-MILESTONES.md). It defines P0–P8, 0.7.x hardening, 0.8.0 private account garage, 0.9.0 kinematic playback and dynamic-model validation, cross-cutting UI/localization/QA, risks and acceptance gates.
- Local-first account sync ADR and implementation status: [ADR-0002](ADR-0002-LOCAL-FIRST-SYNC.md). Account-partitioned local persistence, durable outbox/tombstones, revision-CAS conflict preservation, user-facing conflict resolution and explicit pull/push sync are implemented on the development branch; hosted production enablement remains open.
- Backend region comparison: [ADR-0003](ADR-0003-BACKEND-REGION-EVALUATION.md). It compares current Supabase/Appwrite/Firebase region footprints, auth/data geography, offline semantics and a Hangzhou China Mobile/fixed-broadband benchmark gate.
- P0 data contracts and the P3 account-sync slice are in source: Bike Profile v1, AnalysisRun v1, JSON Schemas, fixtures, legacy migration, runtime validators, Supabase Auth UI, account-partitioned IndexedDB, durable outbox, explicit Sync now, durable conflict resolution, Bike Profile field merge and resolved-history browsing. The provider adapters are wired into the development UI. CI validates the local Supabase CLI stack, not a hosted deployment. Remaining gates include hosted Auth/Data API/security verification, account export/delete/restore and production backup/recovery, offline/reload/re-login recovery acceptance, target-network latency, physical touch QA and the full desktop browser matrix.

## Research records

- First product/architecture research report: [RESEARCH-2026-12-22-PRODUCT-AND-ARCHITECTURE.md](RESEARCH-2026-12-22-PRODUCT-AND-ARCHITECTURE.md). This records the 0.7.0 repository audit, competitor comparison (Linkage X3, syn Linkage Designer, Kinema, BikeCAD), Bike Profile data-model proposal, private garage/backend options, two-tier suspension demonstration model, and real-bike data/provenance workflow.
- The report is a research baseline, not a final implementation specification. Backend choice, dynamic equations, schema details and solver generalization remain open until proof-of-concept and validation work is complete.

## Current repository truth

At the start of the engineering audit, the remote `main` branch contained the 0.6.0 HTML preview and documentation but no React/Vite source tree. The 0.7.0 engineering foundation was subsequently built on its own branch, and the 0.8.0 domain foundation now has a separate development branch. `main` remains untouched. Earlier unsupported claims about a TypeScript core and an 18-test suite were withdrawn; the implementation-status document records the actual source, test counts and CI evidence. No implementation is considered complete until its source and tests are committed and verified.

## Release discipline

- Work on a dedicated version branch; keep `main` stable.
- Never claim a feature is implemented based on a plan, mockup or uncommitted local artifact.
- Record test scope and environment next to every test result.
- Preserve the old preview and its historical test record.
- Treat source uncertainty and model uncertainty as first-class product data.
- Research competing tools for product patterns and technical methods, but independently validate every engineering model and respect proprietary code and assets.
