import { describe, expect, it } from 'vitest'
import { solveFourBar } from '../engine/kinematics/fourBar'
import { solveSinglePivot } from '../engine/kinematics/singlePivot'
import { buildKinematicsModel } from './buildKinematicsModel'
import {
  syntheticFourBarProfile,
  syntheticSinglePivotProfile,
} from './fixtures/syntheticBikeProfiles'

describe('Bike Profile to solver adapter', () => {
  it('builds and solves a Single Pivot model from a selected size/configuration', () => {
    const built = buildKinematicsModel(syntheticSinglePivotProfile, 'config-m-low', {
      sweepDegrees: 17.2,
    })

    expect(built.ok).toBe(true)
    if (!built.ok || built.mechanism !== 'single-pivot') return

    expect(built.model.shockStrokeMm).toBe(65)
    expect(built.frameSizeId).toBe('size-m')
    const result = solveSinglePivot(built.model)
    expect(result.valid).toBe(true)
    expect(result.samples.length).toBe(101)
  })

  it('builds and solves a Four-bar model using the explicit coupler-axle adapter', () => {
    const built = buildKinematicsModel(syntheticFourBarProfile, 'config-demo', {
      sweepDegrees: 10,
      sampleCount: 151,
    })

    expect(built.ok).toBe(true)
    if (!built.ok || built.mechanism !== 'four-bar') return

    expect(built.model.shockStrokeMm).toBe(65)
    expect(built.model.sampleCount).toBe(151)
    const result = solveFourBar(built.model)
    expect(result.valid).toBe(true)
    expect(result.samples).toHaveLength(151)
  })

  it('does not solve an unsupported topology', () => {
    const profile = {
      ...syntheticFourBarProfile,
      suspensionModels: syntheticFourBarProfile.suspensionModels.map((model) => ({
        ...model,
        topology: {
          type: 'unsupported' as const,
          solverAdapter: null,
          label: 'Virtual pivot',
        },
      })),
    }
    const built = buildKinematicsModel(profile, 'config-demo', { sweepDegrees: 10 })

    expect(built.ok).toBe(false)
    if (built.ok) return
    expect(built.issues[0]).toContain('no compatible kinematics solver')
  })

  it('refuses unknown shock stroke and non-top-out reference states', () => {
    const missingStroke = {
      ...syntheticSinglePivotProfile,
      configurations: syntheticSinglePivotProfile.configurations.map((config) =>
        config.id === 'config-m-low'
          ? {
              ...config,
              components: [{
                ...config.components[0],
                specifications: {},
              }],
            }
          : config,
      ),
    }
    const noStroke = buildKinematicsModel(missingStroke, 'config-m-low', { sweepDegrees: 10 })
    expect(noStroke.ok).toBe(false)
    if (!noStroke.ok) expect(noStroke.issues[0]).toContain('known, positive strokeMm')

    const wrongReference = {
      ...syntheticSinglePivotProfile,
      suspensionModels: syntheticSinglePivotProfile.suspensionModels.map((model) => ({
        ...model,
        referencePose: 'user-defined' as const,
      })),
    }
    const referenceResult = buildKinematicsModel(wrongReference, 'config-m-low', { sweepDegrees: 10 })
    expect(referenceResult.ok).toBe(false)
    if (!referenceResult.ok) expect(referenceResult.issues[0]).toContain('top-out reference pose')
  })

  it('rejects a configuration id that does not belong to the selected bike', () => {
    const result = buildKinematicsModel(syntheticSinglePivotProfile, 'not-a-config', {
      sweepDegrees: 10,
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.issues[0]).toContain('does not exist')
  })
})
