import type {
  KinematicSample,
  KinematicsDiagnostic,
  KinematicsResult,
  Point2,
} from './types'

export type AssemblyBranch = 1 | -1
export type FourBarMovingLink = 'crank' | 'coupler' | 'rocker'

export interface FourBarAttachment {
  readonly link: FourBarMovingLink
  /** Local coordinates on the selected moving link, millimetres. */
  readonly local: Point2
}

export interface FourBarModel {
  readonly id: string
  readonly name: string
  /** Fixed crank pivot in the front-triangle frame, millimetres. */
  readonly crankPivot: Point2
  /** Fixed rocker pivot in the front-triangle frame, millimetres. */
  readonly rockerPivot: Point2
  readonly crankLengthMm: number
  readonly couplerLengthMm: number
  readonly rockerLengthMm: number
  /** Input crank angle at the reference/top-out pose, radians. */
  readonly startAngleRad: number
  /** Final input crank angle, radians. */
  readonly endAngleRad: number
  /** Selects one of the two circle-intersection assembly branches. */
  readonly assemblyBranch: AssemblyBranch
  /** Rear axle point in coupler-local coordinates: x along crank-to-rocker, y perpendicular, mm. */
  readonly axleOnCoupler: Point2
  /** Moving shock eye attached to the crank, coupler or rocker. */
  readonly shockMount: FourBarAttachment
  /** Fixed shock eye in the front-triangle frame, mm. */
  readonly fixedShockEye: Point2
  readonly shockStrokeMm: number
  readonly sampleCount: number
}

export interface FourBarSample extends KinematicSample {
  readonly crankEnd: Point2
  readonly rockerEnd: Point2
  readonly couplerAngleRad: number
  readonly rockerAngleRad: number
  readonly instantCenter: Point2 | null
  readonly closureResidualMm: number
}

export interface FourBarResult extends Omit<KinematicsResult, 'samples'> {
  readonly samples: readonly FourBarSample[]
}

interface Pose {
  readonly crankEnd: Point2
  readonly rockerEnd: Point2
  readonly axle: Point2
  readonly shockEye: Point2
  readonly shockLengthMm: number
  readonly dAxleDTheta: Point2
  readonly dShockEyeDTheta: Point2
  readonly couplerAngleRad: number
  readonly rockerAngleRad: number
  readonly instantCenter: Point2 | null
  readonly closureResidualMm: number
}

const subtract = (a: Point2, b: Point2): Point2 => ({ x: a.x - b.x, y: a.y - b.y })
const add = (a: Point2, b: Point2): Point2 => ({ x: a.x + b.x, y: a.y + b.y })
const scale = (a: Point2, k: number): Point2 => ({ x: a.x * k, y: a.y * k })
const dot = (a: Point2, b: Point2): number => a.x * b.x + a.y * b.y
const cross = (a: Point2, b: Point2): number => a.x * b.y - a.y * b.x
const length = (a: Point2): number => Math.hypot(a.x, a.y)
const perpendicular = (point: Point2): Point2 => ({ x: -point.y, y: point.x })
const rotate = (point: Point2, angle: number): Point2 => ({
  x: point.x * Math.cos(angle) - point.y * Math.sin(angle),
  y: point.x * Math.sin(angle) + point.y * Math.cos(angle),
})

/**
 * Solves a planar four-bar linkage with two fixed frame pivots.
 *
 * The crank endpoint is driven by the input angle. The rocker endpoint is
 * selected by intersecting the coupler and rocker circles, with an explicit
 * signed assembly branch. The axle and moving shock eye are rigidly attached
 * to the coupler using coupler-local coordinates.
 *
 * All lengths/coordinates are millimetres; angles are radians.
 */
export function solveFourBar(model: FourBarModel): FourBarResult {
  const fail = (
    code: KinematicsDiagnostic['code'],
    message: string,
    sampleIndex?: number,
  ): FourBarResult => ({
    modelId: model.id,
    samples: [],
    diagnostics: [{ code, severity: 'error', message, ...(sampleIndex === undefined ? {} : { sampleIndex }) }],
    valid: false,
  })

  const scalarValues = [
    model.crankPivot.x, model.crankPivot.y,
    model.rockerPivot.x, model.rockerPivot.y,
    model.crankLengthMm, model.couplerLengthMm, model.rockerLengthMm,
    model.startAngleRad, model.endAngleRad,
    model.axleOnCoupler.x, model.axleOnCoupler.y,
    model.shockMount.local.x, model.shockMount.local.y,
    model.fixedShockEye.x, model.fixedShockEye.y,
    model.shockStrokeMm,
  ]
  if (!scalarValues.every(Number.isFinite)) {
    return fail('invalid-model', 'All four-bar coordinates, lengths and angles must be finite.')
  }
  if (![model.crankLengthMm, model.couplerLengthMm, model.rockerLengthMm].every((v) => v > 0)) {
    return fail('invalid-link-length', 'Crank, coupler and rocker lengths must be positive.')
  }
  if (model.crankLengthMm <= 1e-9 || model.couplerLengthMm <= 1e-9 || model.rockerLengthMm <= 1e-9) {
    return fail('invalid-link-length', 'Link lengths are too small for a stable geometric solution.')
  }
  if (model.shockStrokeMm <= 0) {
    return fail('invalid-shock-stroke', 'Shock stroke must be a positive finite length.')
  }
  if (!Number.isInteger(model.sampleCount) || model.sampleCount < 3 || model.sampleCount > 2001) {
    return fail('invalid-sample-count', 'Sample count must be an integer between 3 and 2001.')
  }
  if (model.assemblyBranch !== 1 && model.assemblyBranch !== -1) {
    return fail('invalid-model', 'Assembly branch must be either +1 or -1.')
  }
  if (!['crank', 'coupler', 'rocker'].includes(model.shockMount.link)) {
    return fail('invalid-model', 'Shock mount link must be crank, coupler or rocker.')
  }
  if (length(subtract(model.rockerPivot, model.crankPivot)) <= 1e-9) {
    return fail('invalid-model', 'The two fixed frame pivots must be distinct.')
  }

  const initialAngle = model.startAngleRad

  const solvePose = (angleRad: number, sampleIndex: number): Pose | KinematicsDiagnostic => {
    const crankEnd = add(model.crankPivot, {
      x: model.crankLengthMm * Math.cos(angleRad),
      y: model.crankLengthMm * Math.sin(angleRad),
    })
    const baseVector = subtract(model.rockerPivot, crankEnd)
    const baseDistance = length(baseVector)
    const minReach = Math.abs(model.couplerLengthMm - model.rockerLengthMm)
    const maxReach = model.couplerLengthMm + model.rockerLengthMm
    const reachTolerance = 1e-9 * Math.max(maxReach, baseDistance, 1)

    if (baseDistance > maxReach + reachTolerance || baseDistance < minReach - reachTolerance) {
      return {
        code: 'unreachable-configuration',
        severity: 'error',
        sampleIndex,
        message: 'The coupler and rocker circles do not intersect at this crank angle.',
      }
    }
    if (baseDistance <= 1e-12) {
      return {
        code: 'invalid-model',
        severity: 'error',
        sampleIndex,
        message: 'The driven crank endpoint coincides with the fixed rocker pivot.',
      }
    }

    const along = (
      model.couplerLengthMm ** 2 - model.rockerLengthMm ** 2 + baseDistance ** 2
    ) / (2 * baseDistance)
    const heightSquared = model.couplerLengthMm ** 2 - along ** 2
    if (heightSquared <= (1e-10 * Math.max(model.couplerLengthMm, model.rockerLengthMm, 1)) ** 2) {
      return {
        code: 'toggle-singularity',
        severity: 'error',
        sampleIndex,
        message: 'The four-bar is at or too close to a circle-tangency toggle; local motion is singular.',
      }
    }

    const axis = scale(baseVector, 1 / baseDistance)
    const offset = scale(perpendicular(axis), model.assemblyBranch * Math.sqrt(heightSquared))
    const rockerEnd = add(crankEnd, add(scale(axis, along), offset))
    const couplerVector = subtract(rockerEnd, crankEnd)
    const couplerAxis = scale(couplerVector, 1 / model.couplerLengthMm)
    const couplerNormal = perpendicular(couplerAxis)
    const axle = add(crankEnd, add(
      scale(couplerAxis, model.axleOnCoupler.x),
      scale(couplerNormal, model.axleOnCoupler.y),
    ))
    const rockerVector = subtract(rockerEnd, model.rockerPivot)
    const couplerAngleRad = Math.atan2(couplerAxis.y, couplerAxis.x)
    const rockerAngleRad = Math.atan2(rockerVector.y, rockerVector.x)
    const shockMountOrigin =
      model.shockMount.link === 'crank'
        ? model.crankPivot
        : model.shockMount.link === 'coupler'
          ? crankEnd
          : model.rockerPivot
    const shockMountAngle =
      model.shockMount.link === 'crank'
        ? angleRad
        : model.shockMount.link === 'coupler'
          ? couplerAngleRad
          : rockerAngleRad
    const shockEye = add(shockMountOrigin, rotate(model.shockMount.local, shockMountAngle))
    const shockVector = subtract(shockEye, model.fixedShockEye)
    const shockLengthMm = length(shockVector)
    if (shockLengthMm <= 1e-9) {
      return {
        code: 'invalid-model',
        severity: 'error',
        sampleIndex,
        message: 'The moving and fixed shock eyes coincide; shock length is undefined.',
      }
    }

    // Differentiate the two loop-closure constraints:
    // u·(D' - C') = 0 and v·D' = 0.
    const crankDerivative = {
      x: -model.crankLengthMm * Math.sin(angleRad),
      y: model.crankLengthMm * Math.cos(angleRad),
    }
    const u = couplerVector
    const v = subtract(rockerEnd, model.rockerPivot)
    const determinant = cross(u, v)
    const determinantScale = model.couplerLengthMm * model.rockerLengthMm
    if (Math.abs(determinant) <= 1e-10 * determinantScale) {
      return {
        code: 'toggle-singularity',
        severity: 'error',
        sampleIndex,
        message: 'The differentiated loop-closure system is singular at this pose.',
      }
    }
    const rhs = dot(u, crankDerivative)
    const rockerDerivative = {
      x: rhs * v.y / determinant,
      y: -rhs * v.x / determinant,
    }
    const couplerDerivative = subtract(rockerDerivative, crankDerivative)
    const axisDerivative = scale(
      subtract(couplerDerivative, scale(couplerAxis, dot(couplerAxis, couplerDerivative))),
      1 / model.couplerLengthMm,
    )
    const normalDerivative = perpendicular(axisDerivative)
    const axleDerivative = add(crankDerivative, add(
      scale(axisDerivative, model.axleOnCoupler.x),
      scale(normalDerivative, model.axleOnCoupler.y),
    ))
    const couplerAngularRate = cross(couplerVector, couplerDerivative) / model.couplerLengthMm ** 2
    const rockerAngularRate = cross(rockerVector, rockerDerivative) / model.rockerLengthMm ** 2
    const shockAngularRate =
      model.shockMount.link === 'crank'
        ? 1
        : model.shockMount.link === 'coupler'
          ? couplerAngularRate
          : rockerAngularRate
    const shockOriginVelocity =
      model.shockMount.link === 'coupler' ? crankDerivative : { x: 0, y: 0 }
    const rotatedShockOffset = rotate(model.shockMount.local, shockMountAngle)
    const shockEyeDerivative = add(
      shockOriginVelocity,
      scale(perpendicular(rotatedShockOffset), shockAngularRate),
    )

    const instantCenterDenominator = cross(
      subtract(crankEnd, model.crankPivot),
      subtract(rockerEnd, model.rockerPivot),
    )
    const instantCenter =
      Math.abs(instantCenterDenominator) <= 1e-10 * model.crankLengthMm * model.rockerLengthMm
        ? null
        : (() => {
            const crankAxis = subtract(crankEnd, model.crankPivot)
            const rockerAxis = subtract(rockerEnd, model.rockerPivot)
            const offset = subtract(model.rockerPivot, model.crankPivot)
            const t = cross(offset, rockerAxis) / instantCenterDenominator
            return add(model.crankPivot, scale(crankAxis, t))
          })()
    const closureResidualMm = Math.max(
      Math.abs(length(couplerVector) - model.couplerLengthMm),
      Math.abs(length(v) - model.rockerLengthMm),
    )
    return {
      crankEnd,
      rockerEnd,
      axle,
      shockEye,
      shockLengthMm,
      dAxleDTheta: axleDerivative,
      dShockEyeDTheta: shockEyeDerivative,
      couplerAngleRad,
      rockerAngleRad,
      instantCenter,
      closureResidualMm,
    }
  }

  const initialPose = solvePose(initialAngle, 0)
  if ('code' in initialPose) {
    return fail(initialPose.code, initialPose.message, 0)
  }
  const initialShockLength = initialPose.shockLengthMm
  const diagnostics: KinematicsDiagnostic[] = []
  const raw: Array<{
    angleRad: number
    axle: Point2
    shockLengthMm: number
    shockCompressionMm: number
    verticalWheelTravelMm: number
    dAxleYdAngle: number
    dShockCompressionDangle: number
    axleSpeedMmPerRad: number
    crankEnd: Point2
    rockerEnd: Point2
    couplerAngleRad: number
    rockerAngleRad: number
    instantCenter: Point2 | null
    closureResidualMm: number
  }> = []

  for (let i = 0; i < model.sampleCount; i += 1) {
    const t = i / (model.sampleCount - 1)
    const angleRad = model.startAngleRad + (model.endAngleRad - model.startAngleRad) * t
    const pose = solvePose(angleRad, i)
    if ('code' in pose) {
      return fail(pose.code, pose.message, i)
    }
    const shockVector = subtract(pose.shockEye, model.fixedShockEye)
    const dShockLengthDTheta = dot(shockVector, pose.dShockEyeDTheta) / pose.shockLengthMm
    const dShockCompressionDTheta = -dShockLengthDTheta
    raw.push({
      angleRad,
      axle: pose.axle,
      shockLengthMm: pose.shockLengthMm,
      shockCompressionMm: initialShockLength - pose.shockLengthMm,
      verticalWheelTravelMm: pose.axle.y - initialPose.axle.y,
      dAxleYdAngle: pose.dAxleDTheta.y,
      dShockCompressionDangle: dShockCompressionDTheta,
      axleSpeedMmPerRad: length(pose.dAxleDTheta),
      crankEnd: pose.crankEnd,
      rockerEnd: pose.rockerEnd,
      couplerAngleRad: pose.couplerAngleRad,
      rockerAngleRad: pose.rockerAngleRad,
      instantCenter: pose.instantCenter,
      closureResidualMm: pose.closureResidualMm,
    })
    if (pose.instantCenter === null) {
      diagnostics.push({
        code: 'undefined-instant-centre',
        severity: 'warning',
        sampleIndex: i,
        message: 'The crank and rocker axes are parallel or nearly parallel; the instantaneous centre is at or near infinity.',
      })
    }
    if (pose.closureResidualMm > 1e-7) {
      diagnostics.push({
        code: 'invalid-model',
        severity: 'error',
        sampleIndex: i,
        message: 'Four-bar loop-closure residual exceeded the numerical tolerance.',
      })
    }
  }

  let cumulativePath = 0
  const samples: FourBarSample[] = raw.map((point, index) => {
    if (index > 0) cumulativePath += length(subtract(point.axle, raw[index - 1].axle))
    const derivative = point.dShockCompressionDangle
    const derivativeIsDefined = Math.abs(derivative) > 1e-8
    if (!derivativeIsDefined) {
      diagnostics.push({
        code: 'undefined-derivative',
        severity: 'warning',
        sampleIndex: index,
        message: 'Shock compression derivative is near zero; local ratios are undefined here.',
      })
    }
    return {
      angleRad: point.angleRad,
      axle: point.axle,
      crankEnd: point.crankEnd,
      rockerEnd: point.rockerEnd,
      couplerAngleRad: point.couplerAngleRad,
      rockerAngleRad: point.rockerAngleRad,
      instantCenter: point.instantCenter,
      closureResidualMm: point.closureResidualMm,
      shockLengthMm: point.shockLengthMm,
      shockCompressionMm: point.shockCompressionMm,
      verticalWheelTravelMm: point.verticalWheelTravelMm,
      axlePathMm: cumulativePath,
      verticalLeverageRatio: derivativeIsDefined
        ? point.dAxleYdAngle / derivative
        : null,
      pathMotionRatio: derivativeIsDefined
        ? point.axleSpeedMmPerRad / derivative
        : null,
    }
  })

  const overTravelIndex = samples.findIndex(
    (sample) => sample.shockCompressionMm > model.shockStrokeMm + 1e-6,
  )
  if (overTravelIndex >= 0) {
    diagnostics.push({
      code: 'shock-over-travel',
      severity: 'error',
      sampleIndex: overTravelIndex,
      message: 'The requested sweep exceeds the declared shock stroke.',
    })
  }
  if (samples.every((sample) => sample.shockCompressionMm <= 1e-8)) {
    diagnostics.push({
      code: 'shock-not-compressing',
      severity: 'warning',
      message: 'The selected sweep does not produce positive shock compression.',
    })
  }

  return {
    modelId: model.id,
    samples,
    diagnostics,
    valid: !diagnostics.some((diagnostic) => diagnostic.severity === 'error'),
  }
}
