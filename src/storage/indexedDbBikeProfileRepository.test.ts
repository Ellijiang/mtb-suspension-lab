import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { syntheticSinglePivotProfile } from '../domain/fixtures/syntheticBikeProfiles'
import { BikeProfileRevisionConflictError } from './bikeProfileRepository'
import { IndexedDbBikeProfileRepository } from './indexedDbBikeProfileRepository'

let repository: IndexedDbBikeProfileRepository
let databaseSequence = 0

beforeEach(() => {
  databaseSequence += 1
  repository = new IndexedDbBikeProfileRepository(
    'mtb-suspension-lab-bike-profile-test-' + databaseSequence,
  )
})

afterEach(async () => {
  await repository.close()
})

describe('IndexedDbBikeProfileRepository', () => {
  it('creates a profile at revision 1 and reads its contents back', async () => {
    const saved = await repository.save(syntheticSinglePivotProfile, null)
    expect(saved.revision).toBe(1)
    expect(saved.profile).toEqual(syntheticSinglePivotProfile)
    expect(await repository.get(syntheticSinglePivotProfile.id)).toEqual(saved)
  })

  it('updates only against the expected revision and increments the revision', async () => {
    const first = await repository.save(syntheticSinglePivotProfile, null)
    const updatedProfile = {
      ...syntheticSinglePivotProfile,
      name: 'Renamed synthetic bike',
      updatedAt: '2026-12-22T01:00:00.000Z',
    }
    const second = await repository.save(updatedProfile, first.revision)

    expect(second.revision).toBe(2)
    expect(second.profile.name).toBe('Renamed synthetic bike')
  })

  it('rejects stale writes without overwriting the current profile', async () => {
    const first = await repository.save(syntheticSinglePivotProfile, null)
    const updated = {
      ...syntheticSinglePivotProfile,
      name: 'Current copy',
      updatedAt: '2026-12-22T01:00:00.000Z',
    }
    await repository.save(updated, first.revision)

    await expect(
      repository.save({ ...syntheticSinglePivotProfile, name: 'Stale copy' }, first.revision),
    ).rejects.toBeInstanceOf(BikeProfileRevisionConflictError)

    expect((await repository.get(syntheticSinglePivotProfile.id))?.profile.name).toBe('Current copy')
  })

  it('serializes simultaneous creates and allows only one writer to claim a new profile id', async () => {
    const outcomes = await Promise.allSettled([
      repository.save(syntheticSinglePivotProfile, null),
      repository.save({ ...syntheticSinglePivotProfile, name: 'Concurrent duplicate' }, null),
    ])

    expect(outcomes.filter((item) => item.status === 'fulfilled')).toHaveLength(1)
    const rejection = outcomes.find((item) => item.status === 'rejected')
    expect(rejection?.status).toBe('rejected')
    if (rejection?.status === 'rejected') {
      expect(rejection.reason).toBeInstanceOf(BikeProfileRevisionConflictError)
    }
    expect((await repository.get(syntheticSinglePivotProfile.id))?.revision).toBe(1)
  })

  it('lists profiles in most recently updated order', async () => {
    const older = {
      ...syntheticSinglePivotProfile,
      id: 'synthetic-older',
      name: 'Older',
      updatedAt: '2026-12-20T00:00:00.000Z',
    }
    const newer = {
      ...syntheticSinglePivotProfile,
      id: 'synthetic-newer',
      name: 'Newer',
      updatedAt: '2026-12-21T00:00:00.000Z',
    }
    await repository.save(older, null)
    await repository.save(newer, null)

    expect((await repository.list()).map((record) => record.profile.id)).toEqual([
      'synthetic-newer',
      'synthetic-older',
    ])
  })

  it('deletes only when the supplied revision matches', async () => {
    const saved = await repository.save(syntheticSinglePivotProfile, null)
    await expect(repository.delete(syntheticSinglePivotProfile.id, saved.revision + 1))
      .rejects.toBeInstanceOf(BikeProfileRevisionConflictError)
    expect(await repository.get(syntheticSinglePivotProfile.id)).not.toBeNull()

    await repository.delete(syntheticSinglePivotProfile.id, saved.revision)
    expect(await repository.get(syntheticSinglePivotProfile.id)).toBeNull()
  })

  it('rejects invalid profile documents before opening a write transaction', async () => {
    const invalid = {
      ...syntheticSinglePivotProfile,
      schemaVersion: 2,
    } as unknown as typeof syntheticSinglePivotProfile

    await expect(repository.save(invalid, null)).rejects.toThrow(
      'Stored bike profile failed validation:',
    )
  })
})
