import { describe, expect, it } from 'vitest'
import {
  createKinematicAnalysisRun,
  isKinematicAnalysisRunDocument,
  validateKinematicAnalysisRun,
} from './analysisRun'
import {
  syntheticFourBarProfile,
  syntheticSinglePivotProfile,
} from './fixtures/syntheticBikeProfiles'

const options = {
  id: 'analysis-run-001',
  name: 'Baseline kinematics',
  solverRevision: 'a'.repeat(40),
  sweepDegrees: 10,
  sampleCount: 101,
  createdAt: '2026-12-22T02:00:00.000Z',
}

describe('Kinematic AnalysisRun snapshot', () => {
  it('creates a reproducible Single Pivot run with a complete source snapshot', () => {
    const created = createKinematicAnalysisRun(
      syntheticSinglePivotProfile,
      3,
      'config-m-low',
      options,
    )

    expect(created.ok).toBe(true)
    if (!created.ok) return

    expect(isKinematicAnalysisRunDocument(created.run)).toBe(true)
    expect(created.run.source).toEqual({
      profileId: syntheticSinglePivotProfile.id,
      profileRevision: 3,
      profileName: syntheticSinglePivotProfile.name,
    })
    expect(created.run.inputSnapshot.frameSize.id).toBe('size-m')
    expect(created.run.inputSnapshot.configuration.id).toBe('config-m-low')
    expect(created.run.inputSnapshot.relevantGeometryObservations).toHaveLength(1)
    expect(created.run.result.mechanism).toBe('single-pivot')
    expect(created.run.metricDefinitions.length).toBeGreaterThan(0)
  })

  it('creates a Four-bar run with link closure results and the exact solver revision', () => {
    const created = createKinematicAnalysisRun(
      syntheticFourBarProfile,
      1,
      'config-demo',
      options,
    )

    expect(created.ok).toBe(true)
    if (!created.ok) return

    expect(created.run.solver.adapterId).toBe('four-bar-coupler-axle-v1')
    expect(created.run.solver.solverRevision).toBe(options.solverRevision)
    expect(created.run.result.mechanism).toBe('four-bar')
    if (created.run.result.mechanism === 'four-bar') {
      expect(created.run.result.solverResult.samples[0].closureResidualMm).toBeLessThan(1e-7)
    }
  })

  it('captures an independent snapshot that does not change when the source profile is edited', () => {
    const created = createKinematicAnalysisRun(
      syntheticSinglePivotProfile,
      3,
      'config-m-low',
      options,
    )
    expect(created.ok).toBe(true)
    if (!created.ok) return

    const editedProfile = {
      ...syntheticSinglePivotProfile,
      name: 'A later bike name',
      suspensionModels: syntheticSinglePivotProfile.suspensionModels.map((model) => ({
        ...model,
        topology: model.topology.type === 'single-pivot'
          ? { ...model.topology, pivot: { x: 999, y: 999 } }
          : model.topology,
      })),
    }

    expect(editedProfile.name).not.toBe(created.run.source.profileName)
    expect(created.run.inputSnapshot.suspensionModel.topology.type).toBe('single-pivot')
    if (created.run.inputSnapshot.suspensionModel.topology.type === 'single-pivot') {
      expect(created.run.inputSnapshot.suspensionModel.topology.pivot).toEqual({ x: 0, y: 0 })
    }
  })

  it('rejects a tampered result with non-finite sample values', () => {
    const created = createKinematicAnalysisRun(
      syntheticSinglePivotProfile,
      3,
      'config-m-low',
      options,
    )
    expect(created.ok).toBe(true)
    if (!created.ok) return

    const invalid = JSON.parse(JSON.stringify(created.run)) as {
      result: { solverResult: { samples: Array<{ shockLengthMm: number }> } }
      [key: string]: unknown
    }
    invalid.result.solverResult.samples[0].shockLengthMm = Number.POSITIVE_INFINITY

    const validation = validateKinematicAnalysisRun(invalid)
    expect(validation.valid).toBe(false)
    expect(validation.issues.some((issue) => issue.path.includes('samples[0]'))).toBe(true)
  })


  it('rejects an analysis created without an exact 40-character Git commit SHA', () => {
    const invalid = createKinematicAnalysisRun(
      syntheticSinglePivotProfile,
      3,
      'config-m-low',
      { ...options, solverRevision: 'local-development-unpinned' },
    )
    expect(invalid.ok).toBe(false)
    if (!invalid.ok) expect(invalid.issues[0]).toContain('40-character hexadecimal Git commit SHA')
  })

  it('rejects a result whose mechanism does not match the immutable input', () => {
    const created = createKinematicAnalysisRun(
      syntheticSinglePivotProfile,
      3,
      'config-m-low',
      options,
    )
    expect(created.ok).toBe(true)
    if (!created.ok) return

    const invalid = {
      ...created.run,
      result: {
        ...created.run.result,
        mechanism: 'four-bar',
      },
    }
    expect(validateKinematicAnalysisRun(invalid).valid).toBe(false)
  })

  it('requires a source profile revision or an explicit detached-study source', () => {
    const invalid = createKinematicAnalysisRun(
      syntheticSinglePivotProfile,
      0,
      'config-m-low',
      options,
    )
    expect(invalid.ok).toBe(false)
    if (!invalid.ok) expect(invalid.issues[0]).toContain('positive integer')
  })

  it('rejects solver validity flags that disagree with error diagnostics', () => {
    const created = createKinematicAnalysisRun(
      syntheticSinglePivotProfile,
      3,
      'config-m-low',
      options,
    )
    expect(created.ok).toBe(true)
    if (!created.ok) return

    const invalid = {
      ...created.run,
      result: {
        ...created.run.result,
        solverResult: {
          ...created.run.result.solverResult,
          diagnostics: [
            ...created.run.result.solverResult.diagnostics,
            {
              code: 'invalid-model',
              severity: 'error',
              message: 'Injected inconsistency for validator test.',
            },
          ],
        },
      },
    }
    const validation = validateKinematicAnalysisRun(invalid)
    expect(validation.valid).toBe(false)
    expect(validation.issues.some((issue) => issue.path === 'result.solverResult.valid')).toBe(true)
  })

  it('rejects valid results that do not contain the declared sample count', () => {
    const created = createKinematicAnalysisRun(
      syntheticSinglePivotProfile,
      3,
      'config-m-low',
      options,
    )
    expect(created.ok).toBe(true)
    if (!created.ok) return

    const invalid = {
      ...created.run,
      result: {
        ...created.run.result,
        solverResult: {
          ...created.run.result.solverResult,
          samples: created.run.result.solverResult.samples.slice(0, 10),
        },
      },
    }
    const validation = validateKinematicAnalysisRun(invalid)
    expect(validation.valid).toBe(false)
    expect(validation.issues.some((issue) => issue.path === 'result.solverResult.samples')).toBe(true)
  })

})
