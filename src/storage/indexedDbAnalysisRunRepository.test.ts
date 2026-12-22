import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createKinematicAnalysisRun } from '../domain/analysisRun'
import type { KinematicAnalysisRunDocument } from '../domain/analysisRun'
import {
  syntheticFourBarProfile,
  syntheticSinglePivotProfile,
} from '../domain/fixtures/syntheticBikeProfiles'
import { AnalysisRunAlreadyExistsError } from './analysisRunRepository'
import { IndexedDbAnalysisRunRepository } from './indexedDbAnalysisRunRepository'

const createRun = (
  profile = syntheticSinglePivotProfile,
  configurationId = 'config-m-low',
  id = 'analysis-run-a',
): KinematicAnalysisRunDocument => {
  const result = createKinematicAnalysisRun(profile, 1, configurationId, {
    id,
    name: id,
    solverRevision: 'test-source-revision',
    sweepDegrees: 10,
  })
  if (!result.ok) throw new Error(result.issues.join('; '))
  return result.run
}

let repository: IndexedDbAnalysisRunRepository
let databaseSequence = 0

beforeEach(() => {
  databaseSequence += 1
  repository = new IndexedDbAnalysisRunRepository(
    'mtb-suspension-lab-analysis-test-' + databaseSequence,
  )
})

afterEach(async () => {
  await repository.close()
})

describe('IndexedDbAnalysisRunRepository', () => {
  it('creates and retrieves an immutable analysis snapshot', async () => {
    const run = createRun()
    const stored = await repository.create(run)

    expect(stored.run).toEqual(run)
    expect(await repository.get(run.id)).toEqual(stored)
  })

  it('refuses to overwrite an existing run id', async () => {
    const run = createRun()
    await repository.create(run)

    await expect(repository.create({ ...run, name: 'Modified analysis' }))
      .rejects.toBeInstanceOf(AnalysisRunAlreadyExistsError)
    expect((await repository.get(run.id))?.run.name).toBe(run.name)
  })

  it('lists newest analysis runs first and filters by source bike profile', async () => {
    const older = {
      ...createRun(syntheticSinglePivotProfile, 'config-m-low', 'analysis-older'),
      createdAt: '2026-12-20T00:00:00.000Z',
    }
    const newer = {
      ...createRun(syntheticSinglePivotProfile, 'config-m-low', 'analysis-newer'),
      createdAt: '2026-12-21T00:00:00.000Z',
    }
    const otherBike = createRun(syntheticFourBarProfile, 'config-demo', 'analysis-other-bike')

    await repository.create(older)
    await repository.create(newer)
    await repository.create(otherBike)

    expect((await repository.list(syntheticSinglePivotProfile.id)).map((record) => record.run.id))
      .toEqual(['analysis-newer', 'analysis-older'])
    expect((await repository.list()).length).toBe(3)
  })

  it('deletes a run without modifying the source bike profile', async () => {
    const run = createRun()
    await repository.create(run)
    await repository.delete(run.id)

    expect(await repository.get(run.id)).toBeNull()
    expect(run.inputSnapshot.frameSize.id).toBe('size-m')
  })

  it('rejects invalid or mismatched solver snapshots', async () => {
    const run = createRun()
    const invalid = {
      ...run,
      schemaVersion: 4,
    } as unknown as KinematicAnalysisRunDocument

    await expect(repository.create(invalid)).rejects.toThrow(
      'Analysis Run failed validation:',
    )
  })
})
