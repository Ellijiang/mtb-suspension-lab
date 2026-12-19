# MTB Suspension Lab 0.6.0 — Research & Engineering Notes

Research baseline: 20 December 2026 (Asia/Singapore). This file records the sources and engineering decisions used for the 0.6.0 standalone preview. It is not a substitute for reading the product-specific owner manual before changing suspension internals or pressure.

## 1. Executive summary

The 0.6.0 iteration concentrates on two product slices requested by the user:

1. **Interactive kinematics sandbox:** direct drag of linkage points, numeric coordinate editing, immediate planar single-pivot recalculation, synchronized leverage-ratio and axle-path visualizations, and local project save/rename/open/delete/import/export.
2. **Suspension Setup Advisor:** manual-backed initial settings for a limited exact set of FOX 2025/2027 products, while explicitly withholding recommendations when model year, damper architecture, component ID or shock tune is uncertain.

The data/research result is deliberately conservative:
- There are 16 bike-library entries, but 14 are names-only seed entries awaiting verification.
- COMMENCAL Supreme DH V5.2 and Meta SX V5 have sourced reference information, but neither currently has a reconstructable, independently validated OEM pivot-coordinate model.
- The preview's linkage editor operates on a generic single-pivot sandbox. Selecting a bike only records the parent reference; it does not load OEM coordinates.
- The Setup Advisor is a limited FOX data slice, not a full brand/model database.

## 2. COMMENCAL model research

### 2.1 COMMENCAL Supreme DH V5.2 — 2027

**Official model/year and configuration**

- The 2027 Supreme DH V5.2 Signature complete-bike listing identifies the 2027 model, 200mm front travel, 220mm rear travel and 29/27.5 wheel format. Its equipment text lists FOX 40 Factory and FOX Float X2 Factory.
- The official frame page specifies 220mm rear travel, 250×75mm shock, recommended SAG 20–25% / 15–19mm, 29/27.5 wheels and four shock-anchor adjustment positions.
- The 15–19mm figure is consistent with 20–25% of the 75mm shock stroke. It is a **shock-stroke SAG** reference, not 20–25% of 220mm rear-wheel travel.

**Two different adjustment systems must remain separate**

1. **Four-position shock-anchor / HVCS kinematics adjustment:** COMMENCAL's settings guide says the shock anchor has four settings. Moving the anchor forward makes the suspension more linear; rearward makes it more progressive. This modifies the leverage characteristic and must be stored as a discrete configuration parameter in any future OEM model.
2. **Lower shock-mount geometry flip chip:** COMMENCAL's landing page describes a separate flip chip that changes BB height, head angle, reach and chainstay. It is a geometry configuration, not the same setting as the four-position shock-anchor kinematics adjustment.

The UI/data model must not collapse these into one `flipChip` boolean. A future Supreme preset needs a clear configuration tuple, including the frame-size/geometry setting and the selected one of four shock-anchor positions.

**Available evidence and remaining gaps**

- Official pages confirm the product generation, travel, shock dimension, wheel format, frame SAG and the existence/meaning of the adjustment systems.
- The official 2027 complete bike provides an exact component family for a Signature build (FOX 40 Factory / FLOAT X2 Factory), which is why the app uses matching 2027 FOX manual entries for this named build reference.
- The complete-bike listing shows a 200mm FOX 40 and two factory-installed volume spacers. The 2027 FOX 40 manual only lists spacer rows for 190mm and 203mm travel. The app therefore displays the OEM-listed two installed spacers but does **not** invent a 200mm maximum compatibility count.
- The 2027 FLOAT X2 manual describes a ribbed XV air sleeve system whose spacer count depends on the exact sleeve; no fixed count is inferred from 250×75mm alone.
- The public material reviewed does not provide a complete dimensioned pivot drawing / CAD data sufficient to determine all fixed pivots, moving pivots, axle point, and shock mounts at engineering precision. Therefore the real bike is still a Reference Profile, not a Reconstructed Linkage or Validated Kinematic Model.

**Engineering action**

Future Supreme linkage records need one model per relevant size/configuration and one model per shock-anchor position (or an explicitly parameterized geometry that can represent all four positions). The separate geometry flip chip needs its own parameter and source. No coordinate reconstruction should start from an unscaled marketing image and be called OEM.

### 2.2 COMMENCAL Meta SX V5

**Official frame technical data**

- COMMENCAL's Meta SX V5 technical page lists 165mm rear travel, 230×65mm shock length/stroke and recommended rear SAG 27–30% / 18–20mm.
- The 18–20mm range is the shock-stroke measurement: 27–30% of 65mm is approximately 17.6–19.5mm. It is not 27–30% of the 165mm rear-wheel travel.
- The page's technical parts list identifies a META V5 lower link and a META V5 SX upper link, confirming a multi-link rear suspension assembly. The list does not provide pivot coordinates or dimensioned hole locations.

**Specific Essential Clear Silver build reference**

The product page's detailed specification table lists:
- META SX V5 frame, 165mm rear travel, 29/27.5 wheel format.
- FOX Float X2 Performance, 230×65mm, two-position lever, LSC/LSR, 0.3 spacer ×2.
- FOX 38 Performance, 170mm, FIT GRIP damper, three positions, rebound, two spacers.

However, the marketing description on the same page calls the shock a “Float X Performance”, while the detailed specification section calls it “Float X2 Performance”. The page also does not expose the serial number / four-digit shock ID or the exact FOX manual year for the specific component. Therefore 0.6.0 does **not** auto-assign a 2025/2027 FOX manual when the user selects Meta SX V5. It keeps the frame-level SAG target visible but leaves the component model set to Unknown until the exact hardware identification is entered.

**Available evidence and remaining gaps**

- The official sources confirm the frame travel, shock size, wheel format, SAG target, and the existence of upper/lower links.
- The referenced Essential build provides useful component information, but its marketing/spec wording is inconsistent for the shock model, and its manual year/serial is not visible.
- Publicly reviewed information does not give enough dimensioned geometry to recreate all linkage pivot coordinates. No OEM coordinate model is included.

**Engineering action**

Before a future Meta preset can auto-map an exact FOX Setup Advisor model, collect the component serial / ID and identify the applicable air-spring and damper generation. Before a Kinematics preset can be computed, obtain an appropriate dimensioned frame/link drawing or establish a measurement protocol with recorded uncertainty.

## 3. FOX manual research and implementation rules

### 3.1 Fork chart mass vs SAG measurement mass

FOX 2025 / 2027 fork manuals label their lookup tables **Rider Weight**. Separately, their SAG procedure instructs the rider to be “dressed to ride”, including a filled hydration pack where applicable, and to adopt a normal riding position.

The preview follows this distinction:
- Pressure and rebound chart lookup use the rider body-weight input only, because that is the lookup field printed on the manual table.
- Equipped mass (rider + gear) is displayed separately for the rider's own record and for dressed-to-ride SAG context.
- Final pressure is adjusted to actual measured SAG; the table is an initial starting point, not a guarantee.

This distinction is important at chart boundaries: adding 10–15kg of gear to the Rider Weight lookup would move a user into a different manufacturer table row even though the manual labels the row as rider weight.

### 3.2 FOX 40 2027

The FOX 40 FLOAT 2027 manual states:
- Sag range: 15–20% of fork travel, measured dressed to ride.
- Maximum air pressure: 120psi.
- Suggested starting pressure table is keyed by Rider Weight.
- Rebound table differs by damper: FOX 40 GRIP has one rebound value; GRIP X2 has LSR/HSR.
- GRIP X2 compression starting setup: HSC 5 / LSC 10 clicks, counted out from fully closed.
- The volume-spacer table lists 190mm (3 factory / 7 max) and 203mm (2 factory / 5 max) rows only.

The Supreme 2027 complete bike specifies 200mm front travel. Since the official 40mm manual has no 200mm spacer row, the app will not interpolate the maximum quantity from 190mm or 203mm. The complete-bike listing's two factory-installed spacers are shown as source-specific build information, with maximum compatibility left unknown.

### 3.3 FOX 38 2027

The FOX 38 FLOAT 2027 manual page provides:
- 15–20% SAG, measured dressed to ride.
- A 2027 38 FLOAT/E-Bike+ starting-pressure table keyed by Rider Weight.
- Different rebound tables for GRIP, GRIP X and GRIP X2.
- GRIP uses a 3-position OPEN / MEDIUM / FIRM compression lever and one rebound setting.
- GRIP X2 compression baseline: HSC 5 / LSC 10 clicks out from fully closed.
- Exact 38 FLOAT volume spacer rows: 180mm 1 factory / 4 max; 170mm 2 / 5; 160mm 3 / 6; 150mm 4 / 6.

**Maximum pressure ambiguity**: the 2027 manual page's maximum-pressure text explicitly says “2026 38 FLOAT/E-Bike+ maximum air pressure is 140psi”. That is not a 2027-labeled limit. 0.6.0 does not transfer that maximum to a 2027 fork. It can show the 2027 starting-pressure chart, but tells the user to confirm the exact serial-specific air-spring limit before inflation. The separate 2025 38mm manual explicitly lists 2025 38 FLOAT/E-Bike+ maximum pressure as 140psi, which is valid for that manual generation.

### 3.4 FOX FLOAT X2 2027

The FOX 2027 FLOAT X2 manual specifies:
- Maximum shock air pressure: 350psi.
- Generic shock SAG starting reference: approximately 30% of shock travel; its 55/65/75mm examples are 17/19/22mm.
- Initial pressure: start with PSI approximately matching the rider's body weight in pounds; the manual also instructs equalizing the positive and negative air chambers as pressure is added.
- The four-digit shock body ID can be used to look up exact shock information such as travel.
- After setting sag by adjusting pressure, use the **actual measured pressure** in the damper setting table.
- The damper table has a `<100` row and 100–300psi bands, ending at 280–300psi. There is no 300–350psi damper row.
- Clicks are counted out from fully closed (full clockwise). HSR/HSC are available only on Factory Series shocks; Performance is limited to LSR/LSC.
- The 2027 XV air sleeve's ribbed construction affects spacer compatibility; the exact sleeve must be identified rather than assuming a universal count from stroke length.

The 0.6.0 app separates the 350psi mechanical pressure ceiling from the 300psi damper chart coverage. If the user enters a measured pressure above 300psi, it suppresses damper clicks instead of extrapolating.

For air-chamber equalization, the manual says to slowly cycle through about 25% of shock travel 10–20 times after every 50psi addition. It also warns against releasing pressure too quickly. The interface includes this as a workflow reminder; the full current service manual remains the governing instruction.

### 3.5 FOX FLOAT X2 2025

The FOX 2025 FLOAT X2 manual specifies:
- Maximum pressure: 300psi.
- Generic shock SAG reference: approximately 30% of shock stroke.
- Initial pressure: rider body weight in pounds as a PSI starting point.
- Damper lookup based on pressure after SAG has been set; table values span 90–300psi.
- Clicks are counted out from fully closed; HSR/HSC are Factory-only.
- Spacer compatibility is listed by exact shock size. The manual table lists 230×65 maximum spacer quantity 4 and 250×75 maximum 5.

Those quantities are compatibility ceilings, not setup targets. Do not add spacers merely because the table permits them.

## 4. Setup Advisor calculation/interpretation rules

1. The rider body mass is used for the manual fields explicitly labelled Rider Weight and for X2 initial body-weight-to-PSI mapping.
2. Gear mass is stored and displayed separately. Actual SAG measurement is done with riding kit and the normal riding position.
3. Fork SAG: FOX's 15–20% published range is displayed. The style preference selects 15% for Race/Firm, 17.5% for Balanced and 20% for Plush/Traction. This is an application-selected point within the published range, not a brand-endorsed discipline setting.
4. Supreme frame SAG: 20–25% of its 75mm stroke. Style preference selects a point within that published range (20 / 22.5 / 25%).
5. Meta frame SAG: 27–30% of its 65mm stroke. Style preference selects a point within that published range (27 / 28.5 / 30%).
6. Generic FOX FLOAT X2 uses its manual's approximately 30% shock SAG reference; the app does not invent a style-specific range where the manual only states an approximate value.
7. Damper clicks require measured shock pressure after sag. Initial theoretical pressure is not substituted for the actual measurement.
8. Manual chart ranges are not interpolated or extrapolated outside documented coverage. Spacer rows require exact travel matches; 170.4mm is not rounded to a 170mm row.
9. If bike year, component version, serial ID or Tune ID is unknown, the app displays the known frame SAG (if available) but withholds component-specific pressure/damping results.
10. A starting point is not the “best” setting. Rebound and compression must be iterated based on actual fork/shock response, terrain and rider feedback.

## 5. QA and repeatability

The 0.6.0 test harness runs Chromium headless and checks:
- Initial sandbox solve, travel slider, chart cursor and linked numeric outputs.
- Dragging the primary pivot and editing numeric coordinates, followed by recalculation.
- Save, rename, reopen, delete, JSON export and JSON import.
- Invalid geometry guard and recovery.
- Geometry field editing and responsive screenshots.
- FOX 2025/2027 fork and shock exact variant mapping.
- Rider Weight versus dressed-to-ride mass separation.
- X2 starting PSI versus measured pressure for damping clicks.
- 2025/2027 pressure ceilings, damper table coverage, Factory/Performance adjuster differences and spacer tables.
- Supreme/Meta bike-specific frame SAG targets and serial/year caveats.
- Chinese/English switch, 16-profile Bike Library filtering and responsive viewport sweep.
- No console or page runtime errors during the automation run.

Latest automated result: **41/41 Chromium checks passed**. Viewport sweep widths: 360, 375, 390, 768, 1024 and 1440 CSS pixels.

Important test limitation: the main harness uses a test-only localStorage shim because it loads HTML through `page.set_content` (opaque origin). This validates application project lifecycle logic but not browser-origin persistence. A real localhost HTTP-origin persistence check was attempted, but browser automation was blocked by the environment (`ERR_BLOCKED_BY_ADMINISTRATOR`), so persistence after a real-origin page reload remains unverified in this package. Neither check substitutes for testing Safari, Firefox, WebKit or physical devices.

## 6. Source registry

### COMMENCAL

- Supreme DH V5.2 2027 Signature build: https://www.commencal.com/us/en/commencal-supreme-dh-v5-2-pure-black-dh-race-bike/BT7SUPV52SGEU1S.html?lang=en_US
- Supreme DH V5.2 2027 frame specifications: https://www.commencal.com/us/en/downhill-frame-commencal-supreme-dh-v5-2-pure-white/FT7SUPV521S.html?lang=en_US
- Supreme DH V5.2 suspension settings guide (four shock-anchor positions): https://www.commencal.com/uk/en/suspension-settings-supreme-dh-v52.html
- Supreme DH V5.2 geometry flip-chip overview: https://www.commencal.com/uk/en/landing-supreme-dh-v52.html
- Meta SX V5 technical page: https://www.commencal.com/en/tech-meta-sx-v5.html
- Meta SX V5 Essential Clear Silver build specs: https://www.commencal.com/us/en/commencal-meta-sx-v5-essential-clear-silver-enduro-mountain-bike-us/23METASXE2.html?lang=en_US

### FOX

- FOX 40 2025 manual: https://tech.ridefox.com/bike/owners-manuals/2980/fork--2025-40mm
- FOX 36/38 2025 manual: https://tech.ridefox.com/bike/owners-manuals/2979/fork--2025-36mm-or-38mm
- FOX FLOAT X2 2025 manual: https://tech.ridefox.com/bike/owners-manuals/2984/shock--2025-float-x2
- FOX 40 2027 manual: https://tech.ridefox.com/bike/owners-manuals/3167/fork--2027-40mm
- FOX 38 2027 manual: https://tech.ridefox.com/bike/owners-manuals/3166/fork--2027-38mm
- FOX FLOAT X2 2027 manual: https://tech.ridefox.com/bike/owners-manuals/3183/shock--2027-float-x2

## 7. Release status and next engineering gap

`0.6.0` is a standalone engineering preview package. It has not been deployed to the remote MagicPath preview channel; that public link still shows the earlier 0.3.0 component. The current MagicPath external-agent API quota was exhausted at the last inspection, so this iteration is delivered as standalone HTML/ZIP artifacts unless an alternate deployment channel becomes available.

The next major technical tasks are still:
1. Build a TypeScript shared model schema that connects the browser to the independent kinematics solver.
2. Implement a real topology-aware multi-linkage editor, constraints, branches and invalid-state diagnostics.
3. Add real, sourced and independently validated bike linkage models; Supreme's four shock-anchor positions must be configuration-aware.
4. Replace localStorage with versioned IndexedDB project persistence and formal import/export migrations.
5. Expand the setup component database beyond the current selected FOX models, only after matching exact product manuals/IDs.