import type {
  KinematicSample,
  KinematicsDiagnostic,
  KinematicsResult,
  Point2,
  SinglePivotModel,
} from './types'

const distance = (a: Point2, b: Point2): number =>
  Math.hypot(a.x - b.x, a.y - b.y)

const rotateAround = (point: Point2, pivot: Point2, angle: number): Point2 => {
  const x = point.x - pivot.x
  const y = point.y - pivot.y
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  return {
    x: pivot.x + x * c - y * s,
    y: pivot.y + x * s + y * c,
  }
}

const rotateDerivative = (point: Point2, pivot: Point2, angle: number): Point2 => {
  const x = point.x - pivot.x
  const y = point.y - pivot.y
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  return {
    x: -x * s - y * c,
    y: x * c - y * s,
  }
}

/**
 * Deterministic planar single-pivot sweep.
 *
 * Coordinates are frame-relative millimetres. The input angle is radians.
 * Positive vertical wheel travel is defined as axle movement upward from top-out.
 * A conventional push shock is assumed: decreasing eye-to-eye length is compression.
 */
export function solveSinglePivot(model: SinglePivotModel): KinematicsResult {
  const diagnostics: KinematicsDiagnostic[] = []
  const fail = (code: KinematicsDiagnostic['code'], message: string): KinematicsResult => ({
    modelId: model.id,
    samples: [],
    diagnostics: [{ code, severity: 'error', message }],
    valid: false,
  })

  if (![model.pivot.x, model.pivot.y, model.axleAtTopOut.x, model.axleAtTopOut.y,
    model.shockMountAtTopOut.x, model.shockMountAtTopOut.y, model.fixedShockEye.x,
    model.fixedShockEye.y, model.sweepEndRad].every(Number.isFinite)) {
    return fail('invalid-model', 'All coordinates and the sweep angle must be finite numbers.')
  }
  if (!Number.isFinite(model.shockStrokeMm) || model.shockStrokeMm <= 0) {
    return fail('invalid-shock-stroke', 'Shock stroke must be a positive finite length.')
  }
  if (!Number.isInteger(model.sampleCount) || model.sampleCount < 3 || model.sampleCount > 2001) {
    return fail('invalid-sample-count', 'Sample count must be an integer between 3 and 2001.')
  }

  const axleRadius = distance(model.axleAtTopOut, model.pivot)
  const shockMountRadius = distance(model.shockMountAtTopOut, model.pivot)
  if (axleRadius <= 0 || shockMountRadius <= 0) {
    return fail('invalid-model', 'The axle and moving shock eye must not coincide with the main pivot.')
  }

  const initialShockLength = distance(model.shockMountAtTopOut, model.fixedShockEye)
  if (initialShockLength <= 0) {
    return fail('invalid-model', 'The two shock eyes must not occupy the same point at top-out.')
  }

  const raw: Array<{
    angleRad: number
    axle: Point2
    shockLengthMm: number
    shockCompressionMm: number
    verticalWheelTravelMm: number
    dAxleYdAngle: number
    dShockCompressionDangle: number
    axleSpeedMmPerRad: number
  }> = []

  for (let i = 0; i < model.sampleCount; i += 1) {
    const t = i / (model.sampleCount - 1)
    const angleRad = model.sweepEndRad * t
    const axle = rotateAround(model.axleAtTopOut, model.pivot, angleRad)
    const shockEye = rotateAround(model.shockMountAtTopOut, model.pivot, angleRad)
    const shockVector = {
      x: shockEye.x - model.fixedShockEye.x,
      y: shockEye.y - model.fixedShockEye.y,
    }
    const shockLengthMm = Math.hypot(shockVector.x, shockVector.y)
    if (shockLengthMm <= 1e-9) {
      diagnostics.push({
        code: 'invalid-model',
        severity: 'error',
        sampleIndex: i,
        message: 'Shock eye-to-eye length reached zero; this configuration is invalid.',
      })
      continue
    }

    const dAxle = rotateDerivative(model.axleAtTopOut, model.pivot, angleRad)
    const dShockEye = rotateDerivative(model.shockMountAtTopOut, model.pivot, angleRad)
    const dShockLengthDangle =
      (shockVector.x * dShockEye.x + shockVector.y * dShockEye.y) / shockLengthMm
    const dShockCompressionDangle = -dShockLengthDangle

    raw.push({
      angleRad,
      axle,
      shockLengthMm,
      shockCompressionMm: initialShockLength - shockLengthMm,
      verticalWheelTravelMm: axle.y - model.axleAtTopOut.y,
      dAxleYdAngle: dAxle.y,
      dShockCompressionDangle,
      axleSpeedMmPerRad: axleRadius,
    })
  }

  if (raw.length !== model.sampleCount) {
    return { modelId: model.id, samples: [], diagnostics, valid: false }
  }

  let cumulativePath = 0
  const samples: KinematicSample[] = raw.map((point, index) => {
    if (index > 0) cumulativePath += distance(raw[index - 1].axle, point.axle)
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
