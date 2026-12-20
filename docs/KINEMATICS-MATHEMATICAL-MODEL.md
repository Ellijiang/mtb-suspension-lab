# Kinematics Mathematical Model

**Scope:** 0.7.0 initial planar solvers  
**Units:** millimetres for coordinates and lengths; radians for angles  
**Reference frame:** fixed front-triangle side-view frame  
**Positive vertical wheel travel:** upward rear-axle displacement from the reference pose  
**Shock convention:** a conventional push shock compresses when eye-to-eye length decreases

This document records the equations used by the current engine. It does not claim that any manufacturer frame has been reconstructed.

## 1. Planar single pivot

Let the fixed main pivot be P, the reference axle point be E0, and the moving shock eye be M0. For input rotation θ:

`E(θ) = P + R(θ)(E0 − P)`

`M(θ) = P + R(θ)(M0 − P)`

where R(θ) is the standard 2D rotation matrix. With fixed shock eye S:

`L(θ) = ||M(θ) − S||`

`shockCompression(θ) = L(0) − L(θ)`

For a rotating point, its angular derivative is the 90-degree counter-clockwise rotation of its radius vector. The engine uses this analytic derivative to calculate local vertical leverage and path motion ratio.

## 2. Planar four-bar closure

The four-bar model contains fixed frame pivots A and B, a crank of length a, a coupler of length b, and a rocker of length c.

The crank endpoint is:

`C(θ) = A + a[cos(θ), sin(θ)]`

The rocker endpoint D satisfies:

`||D − C|| = b`, `||D − B|| = c`

Let d = ||B − C||, e = (B − C)/d, and e-perpendicular = (-e_y, e_x). Then:

`q = (b² − c² + d²) / (2d)`

`h = sqrt(b² − q²)`

`D = C + q e + σ h e-perpendicular`, where σ is either -1 or +1.

The sign σ is the explicit assembly-branch choice. The solver never silently changes branches. If the circles cannot intersect, the sweep is rejected with an unreachable-configuration diagnostic. At circle tangency, the loop is singular and the solver reports a toggle diagnostic rather than inventing a finite velocity ratio.

## 3. Analytic four-bar velocity

Define u = D − C, v = D − B, and C' = a[-sin(θ), cos(θ)].

Differentiating the rigid coupler and rocker constraints gives:

`u · (D' − C') = 0`

`v · D' = 0`

Therefore:

`[u_x u_y; v_x v_y] [D'_x; D'_y] = [u · C'; 0]`

The coupler-axis unit vector is e_c = u/b. Its derivative is:

`e'_c = ((D' − C') − e_c(e_c · (D' − C'))) / b`

For a coupler-local point r = (r_x, r_y), with local x along the coupler and local y perpendicular to it:

`E = C + r_x e_c + r_y e_c-perpendicular`

`E' = C' + r_x e'_c + r_y e'_c-perpendicular`

The rear axle is represented as a coupler-local point. The moving shock eye can be attached to the crank, coupler or rocker; its local x-axis follows that link's positive construction direction and its local y-axis is perpendicular to the link.

## 4. Instantaneous centre

For a planar four-bar, Kennedy's theorem places the coupler's instantaneous centre relative to the fixed frame at the intersection of the extended crank axis A–C and rocker axis B–D. The engine calculates this line intersection. If the axes are parallel or numerically near-parallel, the centre is reported as undefined/at infinity rather than returning an unstable coordinate.

## 5. Motion ratios

For moving shock eye M, fixed shock eye S, shock length L = ||M − S||, and compression x_s = L_0 − L:

`x'_s = −((M − S) · M') / L`

The local vertical leverage ratio is:

`LR_vertical = E'_y / x'_s`

The path-based motion ratio is:

`MR_path = ||E'|| / x'_s`

These are signed local derivatives. The engine does not take absolute values to disguise a reversed or non-compressing direction. When the shock-compression derivative is near zero, the ratio is returned as null with a diagnostic.

## 6. Numerical and modelling limits

- Rigid-body, two-dimensional side-view model only.
- The four-bar shock moving eye can be attached to the crank, coupler or rocker. The rear axle remains a coupler-local point in this initial model.
- The assembly branch is selected explicitly. A sweep reaching a singular toggle is rejected rather than automatically switching branches.
- Axle path length is the cumulative length of sampled straight segments; it converges with increasing sample density.
- No anti-squat, anti-rise, chain growth, pedal kickback, tire contact, frame flex, bushing compliance, bearing friction, damper force, or 3D motion.
- Generic demonstration coordinates are software fixtures, not OEM geometry or riding recommendations.
- A mathematically valid generic model is not evidence that a real bicycle's geometry has been measured or validated.
