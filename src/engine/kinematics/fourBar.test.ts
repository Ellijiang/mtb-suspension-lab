import { describe, expect, it } from 'vitest'
import { solveFourBar } from './fourBar'
import type { FourBarModel } from './fourBar'

const model: FourBarModel = {
  id: 'fixture-four-bar',
  name: 'Analytic four-bar fixture',
  crankPivot: { x: 0, y: 0 },
  rockerPivot: { x: 120, y: 0 },
  crankLengthMm: 45,
  couplerLengthMm: 150,
  rockerLengthMm: 100,
  startAngleRad: Math.PI / 3,
  endAngleRad: Math.PI / 3 + 0.2,
  assemblyBranch: -1,
  axleOnCoupler: { x: 80, y: 20 },
  shockMount: { link: 'coupler', local: { x: 70, y: 45 } },
  fixedShockEye: { x: 80, y: 110 },
  shockStrokeMm: 80,
  sampleCount: 101,
}

const independentPose = (angleRad: number, source = model) => {
  const crankEnd = {
    x: source.crankPivot.x + source.crankLengthMm * Math.cos(angleRad),
    y: source.crankPivot.y + source.crankLengthMm * Math.sin(angleRad),
  }
  const centerVector = {
    x: source.rockerPivot.x - crankEnd.x,
    y: source.rockerPivot.y - crankEnd.y,
  }
  const centerDistance = Math.hypot(centerVector.x, centerVector.y)
  const axis = { x: centerVector.x / centerDistance, y: centerVector.y / centerDistance }
  const normal = { x: -axis.y, y: axis.x }
  const along = (
    source.couplerLengthMm ** 2 -
    source.rockerLengthMm ** 2 +
    centerDistance ** 2
  ) / (2 * centerDistance)
  const height = Math.sqrt(source.couplerLengthMm ** 2 - along ** 2)
  const rockerEnd = {
    x: crankEnd.x + along * axis.x + source.assemblyBranch * height * normal.x,
    y: crankEnd.y + along * axis.y + source.assemblyBranch * height * normal.y,
  }
  const couplerAngle = Math.atan2(rockerEnd.y - crankEnd.y, rockerEnd.x - crankEnd.x)
  const rotate = (p: { x: number; y: number }) => ({
    x: p.x * Math.cos(couplerAngle) - p.y * Math.sin(couplerAngle),
    y: p.x * Math.sin(couplerAngle) + p.y * Math.cos(couplerAngle),
  })
  const axleOffset = rotate(source.axleOnCoupler)
  const rockerAngle = Math.atan2(rockerEnd.y - source.rockerPivot.y, rockerEnd.x - source.rockerPivot.x)
  const shockOrigin = source.shockMount.link === 'crank'
    ? source.crankPivot
    : source.shockMount.link === 'coupler'
      ? crankEnd
      : source.rockerPivot
  const shockAngle = source.shockMount.link === 'crank'
    ? angleRad
    : source.shockMount.link === 'coupler'
      ? couplerAngle
      : rockerAngle
  const rotatedShockOffset = {
    x: source.shockMount.local.x * Math.cos(shockAngle) - source.shockMount.local.y * Math.sin(shockAngle),
    y: source.shockMount.local.x * Math.sin(shockAngle) + source.shockMount.local.y * Math.cos(shockAngle),
  }
  return {
    crankEnd,
    rockerEnd,
    axle: { x: crankEnd.x + axleOffset.x, y: crankEnd.y + axleOffset.y },
    shockEye: { x: shockOrigin.x + rotatedShockOffset.x, y: shockOrigin.y + rotatedShockOffset.y },
  }
}

describe('solveFourBar', () => {
  it('closes the three moving links at every sample', () => {
    const result = solveFourBar(model)
    expect(result.valid).toBe(true)
    expect(result.samples).toHaveLength(model.sampleCount)
    for (const sample of result.samples) {
      expect(Math.hypot(
        sample.crankEnd.x - model.crankPivot.x,
        sample.crankEnd.y - model.crankPivot.y,
      )).toBeCloseTo(model.crankLengthMm, 8)
      expect(Math.hypot(
        sample.rockerEnd.x - model.rockerPivot.x,
        sample.rockerEnd.y - model.rockerPivot.y,
      )).toBeCloseTo(model.rockerLengthMm, 8)
      expect(Math.hypot(
        sample.rockerEnd.x - sample.crankEnd.x,
        sample.rockerEnd.y - sample.crankEnd.y,
      )).toBeCloseTo(model.couplerLengthMm, 8)
      expect(sample.closureResidualMm).toBeLessThan(1e-8)
    }
  })

  it('uses the start pose as zero wheel travel, shock compression and path length', () => {
    const result = solveFourBar(model)
    expect(result.samples[0].verticalWheelTravelMm).toBeCloseTo(0, 10)
    expect(result.samples[0].shockCompressionMm).toBeCloseTo(0, 10)
    expect(result.samples[0].axlePathMm).toBeCloseTo(0, 10)
  })

  it('produces positive compression and finite local motion ratios for this fixture', () => {
    const result = solveFourBar(model)
    const last = result.samples.at(-1)!
    expect(last.shockCompressionMm).toBeGreaterThan(0)
    expect(last.verticalLeverageRatio).not.toBeNull()
    expect(Number.isFinite(last.verticalLeverageRatio)).toBe(true)
    expect(last.pathMotionRatio).not.toBeNull()
    expect(Number.isFinite(last.pathMotionRatio)).toBe(true)
  })

  it('matches an independent central-difference derivative oracle', () => {
    const result = solveFourBar(model)
    const sample = result.samples[47]
    const h = 1e-6
    const before = independentPose(sample.angleRad - h)
    const after = independentPose(sample.angleRad + h)
    const axleYRate = (after.axle.y - before.axle.y) / (2 * h)
    const beforeLength = Math.hypot(
      before.shockEye.x - model.fixedShockEye.x,
      before.shockEye.y - model.fixedShockEye.y,
    )
    const afterLength = Math.hypot(
      after.shockEye.x - model.fixedShockEye.x,
      after.shockEye.y - model.fixedShockEye.y,
    )
    const compressionRate = -(afterLength - beforeLength) / (2 * h)
    expect(sample.verticalLeverageRatio).toBeCloseTo(axleYRate / compressionRate, 5)
  })

  it('matches the independently reconstructed axle position', () => {
    const result = solveFourBar(model)
    for (const sample of result.samples) {
      const expected = independentPose(sample.angleRad)
      expect(sample.axle.x).toBeCloseTo(expected.axle.x, 8)
      expect(sample.axle.y).toBeCloseTo(expected.axle.y, 8)
    }
  })

  it('keeps the selected assembly branch deterministic', () => {
    const positive = solveFourBar({ ...model, assemblyBranch: 1 })
    const negative = solveFourBar({ ...model, assemblyBranch: -1 })
    expect(positive.samples).toHaveLength(model.sampleCount)
    expect(negative.samples).toHaveLength(model.sampleCount)
    expect(Math.abs(positive.samples[50].axle.y - negative.samples[50].axle.y)).toBeGreaterThan(1)
  })

  it('returns a structured error when the linkage cannot close', () => {
    const result = solveFourBar({ ...model, crankLengthMm: 500, endAngleRad: model.startAngleRad })
    expect(result.valid).toBe(false)
    expect(result.samples).toHaveLength(0)
    expect(result.diagnostics[0].code).toBe('unreachable-configuration')
  })

  it('rejects zero or negative link lengths', () => {
    const result = solveFourBar({ ...model, couplerLengthMm: 0 })
    expect(result.valid).toBe(false)
    expect(result.diagnostics[0].code).toBe('invalid-link-length')
  })

  it('flags shock over-travel instead of silently accepting it', () => {
    const result = solveFourBar({ ...model, shockStrokeMm: 1 })
    expect(result.valid).toBe(false)
    expect(result.diagnostics.some((item) => item.code === 'shock-over-travel')).toBe(true)
  })

  it('integrates a non-decreasing sampled axle path', () => {
    const result = solveFourBar(model)
    for (let i = 1; i < result.samples.length; i += 1) {
      expect(result.samples[i].axlePathMm).toBeGreaterThanOrEqual(result.samples[i - 1].axlePathMm)
    }
  })

  it('flags an exact circle-tangency toggle as singular', () => {
    const toggleModel: FourBarModel = {
      ...model,
      rockerPivot: { x: 95, y: 0 },
      startAngleRad: 0,
      endAngleRad: 0,
    }
    const result = solveFourBar(toggleModel)
    expect(result.valid).toBe(false)
    expect(result.samples).toHaveLength(0)
    expect(result.diagnostics[0].code).toBe('toggle-singularity')
  })

  it('rejects invalid sample counts', () => {
    const result = solveFourBar({ ...model, sampleCount: 2 })
    expect(result.valid).toBe(false)
    expect(result.diagnostics[0].code).toBe('invalid-sample-count')
  })

  it('supports shock eyes attached to the crank and rocker with analytic derivatives', () => {
    const cases = [
      { link: 'crank' as const, local: { x: 15, y: 35 } },
      { link: 'rocker' as const, local: { x: 40, y: 20 } },
    ]
    for (const shockMount of cases) {
      const configured = { ...model, shockMount }
      const result = solveFourBar(configured)
      expect(result.valid).toBe(true)
      const sample = result.samples[47]
      const h = 1e-6
      const before = independentPose(sample.angleRad - h, configured)
      const after = independentPose(sample.angleRad + h, configured)
      const axleYRate = (after.axle.y - before.axle.y) / (2 * h)
      const beforeLength = Math.hypot(
        before.shockEye.x - configured.fixedShockEye.x,
        before.shockEye.y - configured.fixedShockEye.y,
      )
      const afterLength = Math.hypot(
        after.shockEye.x - configured.fixedShockEye.x,
        after.shockEye.y - configured.fixedShockEye.y,
      )
      const compressionRate = -(afterLength - beforeLength) / (2 * h)
      expect(sample.verticalLeverageRatio).toBeCloseTo(axleYRate / compressionRate, 5)
    }
  })

  it('places the instantaneous centre on both crank and rocker axes', () => {
    const result = solveFourBar(model)
    const sample = result.samples[47]
    expect(sample.instantCenter).not.toBeNull()
    const instant = sample.instantCenter!
    const crankAxis = {
      x: sample.crankEnd.x - model.crankPivot.x,
      y: sample.crankEnd.y - model.crankPivot.y,
    }
    const rockerAxis = {
      x: sample.rockerEnd.x - model.rockerPivot.x,
      y: sample.rockerEnd.y - model.rockerPivot.y,
    }
    const fromCrankPivot = {
      x: instant.x - model.crankPivot.x,
      y: instant.y - model.crankPivot.y,
    }
    const fromRockerPivot = {
      x: instant.x - model.rockerPivot.x,
      y: instant.y - model.rockerPivot.y,
    }
    const crankCross = fromCrankPivot.x * crankAxis.y - fromCrankPivot.y * crankAxis.x
    const rockerCross = fromRockerPivot.x * rockerAxis.y - fromRockerPivot.y * rockerAxis.x
    expect(crankCross).toBeCloseTo(0, 7)
    expect(rockerCross).toBeCloseTo(0, 7)
  })

  it('reports an undefined instantaneous centre when crank and rocker axes are parallel', () => {
    const parallelModel: FourBarModel = {
      ...model,
      crankLengthMm: 45,
      couplerLengthMm: 120,
      rockerLengthMm: 45,
      startAngleRad: Math.PI / 2,
      endAngleRad: Math.PI / 2,
      assemblyBranch: 1,
    }
    const result = solveFourBar(parallelModel)
    expect(result.valid).toBe(true)
    expect(result.samples[0].instantCenter).toBeNull()
    expect(result.diagnostics.some((item) => item.code === 'undefined-instant-centre')).toBe(true)
  })
})
