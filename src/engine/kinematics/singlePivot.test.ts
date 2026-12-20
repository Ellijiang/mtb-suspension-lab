import { describe, expect, it } from 'vitest'
import { solveSinglePivot } from './singlePivot'
import type { SinglePivotModel } from './types'

const model: SinglePivotModel = {
  id: 'fixture-single-pivot',
  name: 'Analytic fixture',
  pivot: { x: 0, y: 0 },
  axleAtTopOut: { x: 420, y: 20 },
  shockMountAtTopOut: { x: 220, y: 70 },
  fixedShockEye: { x: 100, y: 260 },
  shockStrokeMm: 75,
  sweepEndRad: 0.3,
  sampleCount: 101,
}

describe('solveSinglePivot', () => {
  it('preserves the axle radius around the main pivot', () => {
    const result = solveSinglePivot(model)
    expect(result.valid).toBe(true)
    for (const sample of result.samples) {
      expect(Math.hypot(sample.axle.x, sample.axle.y)).toBeCloseTo(Math.hypot(420, 20), 8)
    }
  })

  it('uses top-out as zero shock compression and zero vertical travel', () => {
    const result = solveSinglePivot(model)
    expect(result.samples[0].shockCompressionMm).toBeCloseTo(0, 10)
    expect(result.samples[0].verticalWheelTravelMm).toBeCloseTo(0, 10)
    expect(result.samples[0].axlePathMm).toBeCloseTo(0, 10)
  })

  it('calculates positive compression and finite local ratios for the fixture', () => {
    const result = solveSinglePivot(model)
    expect(result.samples.at(-1)!.shockCompressionMm).toBeGreaterThan(0)
    expect(result.samples.at(-1)!.verticalLeverageRatio).toBeGreaterThan(0)
    expect(result.samples.at(-1)!.pathMotionRatio).toBeGreaterThan(0)
  })

  it('integrates a non-decreasing axle path', () => {
    const result = solveSinglePivot(model)
    for (let i = 1; i < result.samples.length; i += 1) {
      expect(result.samples[i].axlePathMm).toBeGreaterThanOrEqual(result.samples[i - 1].axlePathMm)
    }
  })

  it('rejects a sweep that exceeds the declared shock stroke', () => {
    const result = solveSinglePivot({ ...model, shockStrokeMm: 1 })
    expect(result.valid).toBe(false)
    expect(result.diagnostics.some((item) => item.code === 'shock-over-travel')).toBe(true)
  })

  it('returns a structured error for invalid sample counts', () => {
    const result = solveSinglePivot({ ...model, sampleCount: 2 })
    expect(result.valid).toBe(false)
    expect(result.diagnostics[0].code).toBe('invalid-sample-count')
  })

  it('matches an independent central-difference leverage oracle', () => {
    const result = solveSinglePivot(model)
    const index = 50
    const sample = result.samples[index]
    const h = 1e-6
    const pose = (angle: number) => {
      const c = Math.cos(angle)
      const s = Math.sin(angle)
      const axle = { x: 420 * c - 20 * s, y: 420 * s + 20 * c }
      const shockEye = { x: 220 * c - 70 * s, y: 220 * s + 70 * c }
      const shockLength = Math.hypot(shockEye.x - 100, shockEye.y - 260)
      return { axle, compression: Math.hypot(120, -190) - shockLength }
    }
    const before = pose(sample.angleRad - h)
    const after = pose(sample.angleRad + h)
    const finiteDifferenceRatio =
      (after.axle.y - before.axle.y) / (after.compression - before.compression)
    expect(sample.verticalLeverageRatio).toBeCloseTo(finiteDifferenceRatio, 5)
  })
})
