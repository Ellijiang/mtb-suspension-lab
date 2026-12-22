import { describe, expect, it } from 'vitest'
import type { FourBarModel } from '../engine/kinematics/fourBar'
import type { SinglePivotModel } from '../engine/kinematics/types'
import type { ProjectDocument } from '../storage/projectSchema'
import {
  isStandaloneStudyDocument,
  migrateProjectV1ToStandaloneStudy,
} from './standaloneStudy'

const singlePivot: SinglePivotModel = {
  id: 'legacy-single-pivot',
  name: 'Legacy single pivot study',
  pivot: { x: 0, y: 0 },
  axleAtTopOut: { x: 420, y: 20 },
  shockMountAtTopOut: { x: 220, y: 70 },
  fixedShockEye: { x: 100, y: 260 },
  shockStrokeMm: 75,
  sweepEndRad: 0.3,
  sampleCount: 101,
}

const fourBar: FourBarModel = {
  id: 'legacy-four-bar',
  name: 'Legacy four-bar study',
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

const makeProject = (
  mechanism: ProjectDocument['mechanism'],
  model: ProjectDocument['model'],
): ProjectDocument => ({
  schemaVersion: 1,
  id: 'legacy-project-001',
  name: 'Legacy project',
  createdAt: '2026-12-20T10:00:00.000Z',
  updatedAt: '2026-12-21T10:00:00.000Z',
  mechanism,
  sweepDegrees: 17.2,
  model,
})

describe('ProjectDocument v1 migration', () => {
  it('migrates a single-pivot workspace to a standalone study without creating a bike profile', () => {
    const legacy = makeProject('single-pivot', singlePivot)
    const result = migrateProjectV1ToStandaloneStudy(legacy)

    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.study.documentType).toBe('mtb-suspension-lab/standalone-study')
    expect(result.study.id).toBe('standalone-study:legacy-project-001')
    expect(result.study.mechanism).toBe('single-pivot')
    expect(result.study.model).toEqual(singlePivot)
    expect(result.study.legacySnapshot).toEqual(legacy)
    expect('bikeProfile' in result.study).toBe(false)
    expect(isStandaloneStudyDocument(result.study)).toBe(true)
  })

  it('preserves four-bar assembly branch, attachments and numerical inputs exactly', () => {
    const legacy = makeProject('four-bar', fourBar)
    const result = migrateProjectV1ToStandaloneStudy(legacy)

    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.study.model).toEqual(fourBar)
    expect(result.study.legacySnapshot).toEqual(legacy)
    expect(isStandaloneStudyDocument(result.study)).toBe(true)
  })

  it('rejects malformed or unknown legacy versions without returning a partial document', () => {
    const legacy = makeProject('single-pivot', singlePivot)
    const invalid = { ...legacy, schemaVersion: 2 }
    const result = migrateProjectV1ToStandaloneStudy(invalid)

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.issues.length).toBeGreaterThan(0)
  })

  it('detects a changed migrated payload rather than accepting an inconsistent snapshot', () => {
    const result = migrateProjectV1ToStandaloneStudy(makeProject('single-pivot', singlePivot))
    expect(result.ok).toBe(true)
    if (!result.ok) return

    const tampered = {
      ...result.study,
      sweepDegrees: 30,
    }
    expect(isStandaloneStudyDocument(tampered)).toBe(false)
  })
})
