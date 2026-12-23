import { describe, expect, it } from 'vitest'
import {
  collectBikeProfileConflictDifferences,
  mergeBikeProfileConflict,
} from './bikeProfileConflictMerge'
import { syntheticSinglePivotProfile } from './fixtures/syntheticBikeProfiles'

const timestamp = '2026-12-23T12:00:00.000Z'

describe('Bike Profile conflict field merge', () => {
  it('exposes nested scalar differences and treats arrays as atomic sections', () => {
    const local = {
      ...syntheticSinglePivotProfile,
      name: 'Local name',
      identity: { ...syntheticSinglePivotProfile.identity, manufacturer: 'Local manufacturer' },
      frameSizes: [
        { ...syntheticSinglePivotProfile.frameSizes[0], geometry: {
          ...syntheticSinglePivotProfile.frameSizes[0].geometry,
          reachMm: 455,
        } },
        syntheticSinglePivotProfile.frameSizes[1],
      ],
    }
    const remote = {
      ...syntheticSinglePivotProfile,
      name: 'Remote name',
      identity: { ...syntheticSinglePivotProfile.identity, manufacturer: 'Remote manufacturer' },
      frameSizes: [
        { ...syntheticSinglePivotProfile.frameSizes[0], geometry: {
          ...syntheticSinglePivotProfile.frameSizes[0].geometry,
          reachMm: 460,
        } },
        syntheticSinglePivotProfile.frameSizes[1],
      ],
    }

    const differences = collectBikeProfileConflictDifferences(local, remote)
    expect(differences.map((item) => item.pointer)).toContain('/name')
    expect(differences.map((item) => item.pointer)).toContain('/identity/manufacturer')
    expect(differences.map((item) => item.pointer)).toContain('/frameSizes')
    expect(differences.map((item) => item.pointer)).not.toContain('/frameSizes/0/geometry/reachMm')
  })

  it('merges independently selected fields and validates the final document', () => {
    const local = {
      ...syntheticSinglePivotProfile,
      name: 'Local name',
      identity: { ...syntheticSinglePivotProfile.identity, manufacturer: 'Local manufacturer' },
    }
    const remote = {
      ...syntheticSinglePivotProfile,
      name: 'Remote name',
      identity: { ...syntheticSinglePivotProfile.identity, manufacturer: 'Remote manufacturer' },
    }
    const differences = collectBikeProfileConflictDifferences(local, remote)
    const result = mergeBikeProfileConflict(local, remote, {
      '/name': 'local',
      '/identity/manufacturer': 'remote',
    }, timestamp)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.profile.name).toBe('Local name')
    expect(result.profile.identity.manufacturer).toBe('Remote manufacturer')
    expect(result.profile.updatedAt).toBe(timestamp)
    expect(result.profile.id).toBe(local.id)
    expect(result.differences).toEqual(differences)
  })

  it('requires a choice for every differing field and rejects stale field pointers', () => {
    const local = { ...syntheticSinglePivotProfile, name: 'Local' }
    const remote = { ...syntheticSinglePivotProfile, name: 'Remote' }

    expect(mergeBikeProfileConflict(local, remote, {}, timestamp)).toMatchObject({
      ok: false,
      reason: 'missing-selections',
      missingPointers: ['/name'],
    })
    expect(mergeBikeProfileConflict(local, remote, {
      '/removed/field': 'remote',
    }, timestamp)).toMatchObject({
      ok: false,
      reason: 'unknown-selection',
      unknownPointers: ['/removed/field'],
    })
  })

  it('rejects a merged document when individually selected fields break cross-object references', () => {
    const local = {
      ...syntheticSinglePivotProfile,
      configurations: [],
    }
    const remote = {
      ...syntheticSinglePivotProfile,
      suspensionModels: [],
    }
    const differences = collectBikeProfileConflictDifferences(local, remote)
    const selections = Object.fromEntries(differences.map((item) => [
      item.pointer,
      item.pointer === '/configurations' ? 'local' : 'remote',
    ])) as Record<string, 'local' | 'remote'>

    const result = mergeBikeProfileConflict(local, remote, selections, timestamp)
    expect(result).toMatchObject({ ok: false, reason: 'invalid-profile' })
    if (result.ok) return
    expect(result.issues.some((item) => item.path.includes('suspensionModelId'))).toBe(true)
  })

  it('rejects documents with different Bike Profile IDs', () => {
    expect(() => collectBikeProfileConflictDifferences(
      syntheticSinglePivotProfile,
      { ...syntheticSinglePivotProfile, id: 'different-bike' },
    )).toThrow('same ID')
  })
})
