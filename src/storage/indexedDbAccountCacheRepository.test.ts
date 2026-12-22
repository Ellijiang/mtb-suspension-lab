import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createKinematicAnalysisRun } from '../domain/analysisRun'
import {
  syntheticSinglePivotProfile,
} from '../domain/fixtures/syntheticBikeProfiles'
import { InvalidAccountCacheRecordError, IndexedDbAccountCacheRepository } from './indexedDbAccountCacheRepository'

const accountA = 'account-a'
const accountB = 'account-b'
const databaseName = 'mtb-suspension-lab-account-cache-test'
const fixedNow = '2026-12-23T12:00:00.000Z'

function makeRun(id = 'same-analysis-id') {
  const result = createKinematicAnalysisRun(
    syntheticSinglePivotProfile,
    2,
    'config-m-low',
    {
      id,
      name: 'Account cache fixture',
      solverRevision: 'a'.repeat(40),
      sweepDegrees: 10,
      sampleCount: 101,
      createdAt: fixedNow,
    },
  )
  if (!result.ok) throw new Error(result.issues.join('; '))
  return result.run
}

let repository: IndexedDbAccountCacheRepository

beforeEach(() => {
  repository = new IndexedDbAccountCacheRepository(databaseName, () => fixedNow)
})

afterEach(async () => {
  await repository.close()
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(databaseName)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error ?? new Error('Unable to clean account cache database.'))
    request.onblocked = () => reject(new Error('Account cache database cleanup was blocked.'))
  })
})

describe('IndexedDbAccountCacheRepository', () => {
  it('partitions profiles with the same domain ID by account and remote revision', async () => {
    const profileA = {
      ...syntheticSinglePivotProfile,
      name: 'Account A version',
    }
    const profileB = {
      ...syntheticSinglePivotProfile,
      name: 'Account B version',
    }

    await repository.putBikeProfile(accountA, profileA, 4)
    await repository.putBikeProfile(accountB, profileB, 9)

    expect((await repository.getBikeProfile(accountA, profileA.id))?.profile.name)
      .toBe('Account A version')
    expect((await repository.getBikeProfile(accountB, profileB.id))?.profile.name)
      .toBe('Account B version')
    expect((await repository.getBikeProfile(accountA, profileA.id))?.remoteRevision).toBe(4)
    expect((await repository.getBikeProfile(accountB, profileB.id))?.remoteRevision).toBe(9)
    expect((await repository.listBikeProfiles(accountA)).map((record) => record.accountId))
      .toEqual([accountA])
    expect((await repository.listBikeProfiles(accountB)).map((record) => record.accountId))
      .toEqual([accountB])
  })

  it('deletes only the selected account profile cache entry', async () => {
    await repository.putBikeProfile(accountA, syntheticSinglePivotProfile, 1)
    await repository.putBikeProfile(accountB, syntheticSinglePivotProfile, 2)

    expect(await repository.deleteBikeProfile(accountA, syntheticSinglePivotProfile.id)).toBe(true)
    expect(await repository.getBikeProfile(accountA, syntheticSinglePivotProfile.id)).toBeNull()
    expect(await repository.getBikeProfile(accountB, syntheticSinglePivotProfile.id)).not.toBeNull()
    expect(await repository.deleteBikeProfile(accountA, syntheticSinglePivotProfile.id)).toBe(false)
  })

  it('refuses invalid account IDs and invalid remote revisions', async () => {
    await expect(repository.putBikeProfile('', syntheticSinglePivotProfile, 1))
      .rejects.toThrow('Account ID is required')
    await expect(repository.putBikeProfile(accountA, syntheticSinglePivotProfile, 0))
      .rejects.toThrow('Remote revision must be positive')
    await expect(repository.putBikeProfile(accountA, {
      ...syntheticSinglePivotProfile,
      schemaVersion: 99,
    } as unknown as typeof syntheticSinglePivotProfile, 1))
      .rejects.toBeInstanceOf(InvalidAccountCacheRecordError)
  })

  it('partitions immutable AnalysisRun snapshots by account', async () => {
    const run = makeRun()
    const savedA = await repository.putAnalysisRun(accountA, run)
    const savedB = await repository.putAnalysisRun(accountB, run)

    expect(savedA.accountId).toBe(accountA)
    expect(savedB.accountId).toBe(accountB)
    expect((await repository.getAnalysisRun(accountA, run.id))?.run).toEqual(run)
    expect((await repository.getAnalysisRun(accountB, run.id))?.run).toEqual(run)
    expect((await repository.listAnalysisRuns(accountA)).map((item) => item.accountId))
      .toEqual([accountA])
  })

  it('deletes only the selected account AnalysisRun cache entry', async () => {
    const run = makeRun()
    await repository.putAnalysisRun(accountA, run)
    await repository.putAnalysisRun(accountB, run)

    expect(await repository.deleteAnalysisRun(accountA, run.id)).toBe(true)
    expect(await repository.getAnalysisRun(accountA, run.id)).toBeNull()
    expect(await repository.getAnalysisRun(accountB, run.id)).not.toBeNull()
  })

  it('rejects invalid AnalysisRun snapshots before writing them', async () => {
    const invalid = {
      ...makeRun(),
      schemaVersion: 9,
    }
    await expect(repository.putAnalysisRun(accountA, invalid as never))
      .rejects.toBeInstanceOf(InvalidAccountCacheRecordError)
  })
})
