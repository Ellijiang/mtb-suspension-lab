import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createKinematicAnalysisRun } from '../domain/analysisRun'
import { syntheticSinglePivotProfile } from '../domain/fixtures/syntheticBikeProfiles'
import { IndexedDbAccountWorkspaceRepository } from './indexedDbAccountWorkspaceRepository'
import { IndexedDbAccountAnalysisRunRepository } from './indexedDbAccountAnalysisRunRepository'

const accountA = 'account-analysis-a'
const accountB = 'account-analysis-b'

let workspace: IndexedDbAccountWorkspaceRepository
let databaseName: string

beforeEach(() => {
  databaseName = 'mtb-suspension-lab-account-analysis-test-' + crypto.randomUUID()
  workspace = new IndexedDbAccountWorkspaceRepository({ databaseName })
})

afterEach(async () => {
  await workspace.close()
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(databaseName)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error ?? new Error('Unable to clean account analysis test DB.'))
    request.onblocked = () => reject(new Error('Account analysis test DB cleanup was blocked.'))
  })
})

describe('IndexedDbAccountAnalysisRunRepository', () => {
  it('stores immutable analysis runs in the matching account partition and queues sync atomically', async () => {
    const source = syntheticSinglePivotProfile
    const bike = await workspace.saveBikeProfile(source, null, accountA)
    const created = createKinematicAnalysisRun(source, bike.revision, 'config-m-low', {
      id: 'account-analysis-run-a',
      name: 'Account A analysis',
      solverRevision: 'a'.repeat(40),
      sweepDegrees: 10,
      sampleCount: 101,
    })
    if (!created.ok) throw new Error(created.issues.join('; '))

    const repoA = new IndexedDbAccountAnalysisRunRepository(accountA, workspace)
    const repoB = new IndexedDbAccountAnalysisRunRepository(accountB, workspace)
    const stored = await repoA.create(created.run)

    expect(stored.run).toEqual(created.run)
    expect(await repoA.get(created.run.id)).toEqual(stored)
    expect(await repoB.get(created.run.id)).toBeNull()
    expect(await repoA.list(source.id)).toEqual([stored])
    expect(await repoB.list()).toEqual([])

    const ready = await workspace.listOutbox(accountA)
    expect(ready.map((operation) => operation.entityType + '/' + operation.action))
      .toEqual(['bike-profile/upsert'])

    const queued = await workspace.listAllOutbox(accountA)
    expect(queued.map((operation) => operation.entityType + '/' + operation.action))
      .toEqual(['bike-profile/upsert', 'analysis-run/create'])
  })

  it('preserves a deleted snapshot as a tombstone until its remote create and delete are acknowledged', async () => {
    const source = syntheticSinglePivotProfile
    const bike = await workspace.saveBikeProfile(source, null, accountA)
    const profileOperation = (await workspace.listOutbox(accountA))[0]
    await workspace.acknowledgeProfileUpsert(accountA, profileOperation.operationId, 1)

    const created = createKinematicAnalysisRun(source, bike.revision, 'config-m-low', {
      id: 'account-analysis-delete-run',
      name: 'Delete analysis safely',
      solverRevision: 'b'.repeat(40),
      sweepDegrees: 10,
      sampleCount: 101,
    })
    if (!created.ok) throw new Error(created.issues.join('; '))

    const repo = new IndexedDbAccountAnalysisRunRepository(accountA, workspace)
    await repo.create(created.run)
    await repo.delete(created.run.id)

    expect(await repo.list(source.id)).toEqual([])
    expect(await repo.get(created.run.id)).not.toBeNull()
    const createOperation = (await workspace.listOutbox(accountA))[0]
    expect(createOperation).toMatchObject({ entityType: 'analysis-run', action: 'create' })
    await workspace.acknowledgeAnalysisRunCreate(accountA, createOperation.operationId)

    const deleteOperation = (await workspace.listOutbox(accountA))[0]
    expect(deleteOperation).toMatchObject({ entityType: 'analysis-run', action: 'delete' })
    await workspace.acknowledgeAnalysisRunDelete(accountA, deleteOperation.operationId)

    expect(await repo.get(created.run.id)).toBeNull()
    expect(await repo.list()).toEqual([])
  })
})
