import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createKinematicAnalysisRun } from '../domain/analysisRun'
import { syntheticSinglePivotProfile } from '../domain/fixtures/syntheticBikeProfiles'
import { mergeBikeProfileConflict } from '../domain/bikeProfileConflictMerge'
import { BikeProfileRevisionConflictError } from './bikeProfileRepository'
import {
  AccountWorkspaceConflictError,
  AccountWorkspaceDependencyError,
  IndexedDbAccountWorkspaceRepository,
  WorkspaceDatabaseVersionChangedError,
} from './indexedDbAccountWorkspaceRepository'
import { WORKSPACE_DATABASE_VERSION, WORKSPACE_STORES } from './workspaceDatabase'

const accountA = '123e4567-e89b-12d3-a456-426614174000'
const accountB = '987fcdeb-51a2-43d7-9012-345678901234'
const profile = (id: string, name: string) => ({
  ...syntheticSinglePivotProfile,
  id,
  name,
  updatedAt: '2026-12-23T00:00:00.000Z',
})
const makeRun = (id: string, sourceProfile = syntheticSinglePivotProfile) => {
  const result = createKinematicAnalysisRun(sourceProfile, 1, 'config-m-low', {
    id,
    name: 'Account workspace ' + id,
    solverRevision: 'a'.repeat(40),
    sweepDegrees: 10,
    sampleCount: 101,
    createdAt: '2026-12-23T00:01:00.000Z',
  })
  if (!result.ok) throw new Error(result.issues.join('; '))
  return result.run
}

let repository: IndexedDbAccountWorkspaceRepository
let databaseSequence = 0
let idSequence = 0
let currentDatabaseName = ''
beforeEach(() => {
  databaseSequence += 1
  idSequence = 0
  currentDatabaseName = 'mtb-suspension-lab-account-workspace-test-' + databaseSequence
  repository = new IndexedDbAccountWorkspaceRepository({
    databaseName: currentDatabaseName,
    idFactory: (prefix) => prefix + '-test-' + (++idSequence),
  })
})
afterEach(async () => repository.close())

describe('IndexedDbAccountWorkspaceRepository', () => {

  it('stops using a cached connection after another tab upgrades the workspace schema', async () => {
    const bike = profile('workspace-version-change-bike', 'Preserved across schema upgrade')
    await repository.saveBikeProfile(bike, null, accountA)
    expect(await repository.listOutbox(accountA)).toHaveLength(1)

    const upgraded = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(currentDatabaseName, WORKSPACE_DATABASE_VERSION + 1)
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains('future-schema-probe')) {
          request.result.createObjectStore('future-schema-probe', { keyPath: 'id' })
        }
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error ?? new Error('Unable to complete simulated schema upgrade.'))
    })

    try {
      expect(upgraded.version).toBe(WORKSPACE_DATABASE_VERSION + 1)
      await expect(repository.listOutbox(accountA)).rejects.toBeInstanceOf(
        WorkspaceDatabaseVersionChangedError,
      )

      const retainedProfiles = await new Promise<unknown[]>((resolve, reject) => {
        const request = upgraded.transaction(WORKSPACE_STORES.accountBikeProfiles, 'readonly')
          .objectStore(WORKSPACE_STORES.accountBikeProfiles).getAll()
        request.onsuccess = () => resolve(request.result as unknown[])
        request.onerror = () => reject(request.error ?? new Error('Unable to inspect retained profile data.'))
      })
      const retainedOutbox = await new Promise<unknown[]>((resolve, reject) => {
        const request = upgraded.transaction(WORKSPACE_STORES.syncOutbox, 'readonly')
          .objectStore(WORKSPACE_STORES.syncOutbox).getAll()
        request.onsuccess = () => resolve(request.result as unknown[])
        request.onerror = () => reject(request.error ?? new Error('Unable to inspect retained outbox data.'))
      })

      expect(retainedProfiles).toHaveLength(1)
      expect(retainedOutbox).toHaveLength(1)
    } finally {
      upgraded.close()
    }
  })

  it('stores identical profile IDs in separate account partitions with independent outboxes', async () => {
    const id = 'same-bike-id'
    await repository.saveBikeProfile(profile(id, 'Account A Bike'), null, accountA)
    await repository.saveBikeProfile(profile(id, 'Account B Bike'), null, accountB)

    expect((await repository.getBikeProfile(accountA, id))?.profile.name).toBe('Account A Bike')
    expect((await repository.getBikeProfile(accountB, id))?.profile.name).toBe('Account B Bike')
    expect((await repository.listBikeProfiles(accountA)).map((item) => item.profile.name))
      .toEqual(['Account A Bike'])
    expect((await repository.listBikeProfiles(accountB)).map((item) => item.profile.name))
      .toEqual(['Account B Bike'])
    expect(await repository.listBikeProfiles('account-with-no-records')).toEqual([])

    await repository.createAnalysisRun(makeRun('same-run-id', profile(id, 'Account A Bike')), accountA)
    await repository.createAnalysisRun(makeRun('same-run-id', profile(id, 'Account B Bike')), accountB)
    expect((await repository.listAnalysisRuns(accountA)).map((item) => item.run.id)).toEqual(['same-run-id'])
    expect((await repository.listAnalysisRuns(accountB)).map((item) => item.run.id)).toEqual(['same-run-id'])
    expect((await repository.getAnalysisRun(accountA, 'same-run-id'))?.run.source.profileId).toBe(id)
    expect((await repository.getAnalysisRun(accountB, 'same-run-id'))?.run.source.profileId).toBe(id)

    expect((await repository.listOutbox(accountA))[0]).toMatchObject({
      accountId: accountA, entityType: 'bike-profile', action: 'upsert',
      baseRemoteRevision: null, payload: { name: 'Account A Bike' },
    })
    expect((await repository.listOutbox(accountB))[0]).toMatchObject({
      accountId: accountB, entityType: 'bike-profile', action: 'upsert',
      baseRemoteRevision: null, payload: { name: 'Account B Bike' },
    })
  })

  it('commits profile revisions and outbox snapshots atomically, then rebases each update after acknowledgement', async () => {
    const source = profile('bike-revision-chain', 'Revision 1')
    const first = await repository.saveBikeProfile(source, null, accountA)
    const firstOperation = (await repository.listOutbox(accountA))[0]
    const second = await repository.saveBikeProfile(
      { ...source, name: 'Revision 2', updatedAt: '2026-12-23T00:02:00.000Z' },
      first.revision,
      accountA,
    )
    expect(second.revision).toBe(2)
    expect((await repository.listOutbox(accountA))[0].operationId).toBe(firstOperation.operationId)

    await repository.acknowledgeProfileUpsert(accountA, firstOperation.operationId, 1)
    const secondOperation = (await repository.listOutbox(accountA))[0]
    expect(secondOperation.operationId).not.toBe(firstOperation.operationId)
    expect(secondOperation).toMatchObject({ action: 'upsert', localRevision: 2, baseRemoteRevision: 1 })

    await repository.acknowledgeProfileUpsert(accountA, secondOperation.operationId, 2)
    expect(await repository.getSyncMetadata(accountA, 'bike-profile', source.id)).toMatchObject({
      state: 'synced', localRevision: 2, remoteRevision: 2,
    })
    expect(await repository.listOutbox(accountA)).toEqual([])
  })

  it('retains account cache, metadata and outbox operations across repository restart', async () => {
    const source = profile('bike-survives-restart', 'Persistent Account Bike')
    await repository.saveBikeProfile(source, null, accountA)
    const queuedBeforeRestart = await repository.listOutbox(accountA)
    expect(queuedBeforeRestart).toHaveLength(1)

    await repository.close()
    repository = new IndexedDbAccountWorkspaceRepository({
      databaseName: currentDatabaseName,
      idFactory: (prefix) => prefix + '-restart-' + (++idSequence),
    })

    expect((await repository.getBikeProfile(accountA, source.id))?.profile.name)
      .toBe('Persistent Account Bike')
    expect(await repository.listOutbox(accountA)).toEqual(queuedBeforeRestart)
    expect(await repository.getSyncMetadata(accountA, 'bike-profile', source.id))
      .toMatchObject({
        state: 'pending-upload',
        localRevision: 1,
        remoteRevision: null,
      })
  })

  it('rejects stale account-local writes without adding a partial outbox operation', async () => {
    const source = profile('bike-stale-account-write', 'Current')
    const first = await repository.saveBikeProfile(source, null, accountA)
    const updated = await repository.saveBikeProfile(
      { ...source, name: 'Latest', updatedAt: '2026-12-23T00:03:00.000Z' },
      first.revision,
      accountA,
    )
    await expect(repository.saveBikeProfile(
      { ...source, name: 'Stale' }, first.revision, accountA,
    )).rejects.toBeInstanceOf(BikeProfileRevisionConflictError)

    expect((await repository.getBikeProfile(accountA, source.id))?.profile.name).toBe('Latest')
    expect((await repository.getBikeProfile(accountA, source.id))?.revision).toBe(updated.revision)
    expect(await repository.listOutbox(accountA)).toHaveLength(1)
  })

  it('orders profile upload, dependent AnalysisRun create and profile deletion without losing the snapshot', async () => {
    const source = profile('bike-with-analysis', 'DH Bike')
    const saved = await repository.saveBikeProfile(source, null, accountA)
    const run = makeRun('analysis-dependent', source)
    await repository.createAnalysisRun(run, accountA)
    await repository.deleteBikeProfile(accountA, source.id, saved.revision)

    let ready = await repository.listOutbox(accountA)
    expect(ready).toHaveLength(1)
    expect(ready[0]).toMatchObject({ entityType: 'bike-profile', action: 'upsert' })

    const profileCreate = ready[0]
    await repository.acknowledgeProfileUpsert(accountA, profileCreate.operationId, 1)
    ready = await repository.listOutbox(accountA)
    expect(ready.map((item) => item.entityType + '/' + item.action)).toEqual([
      'analysis-run/create',
      'bike-profile/delete',
    ])
    const createRun = ready[0]
    const deleteBike = ready[1]
    expect(deleteBike).toMatchObject({
      entityType: 'bike-profile', action: 'delete', baseRemoteRevision: 1,
    })

    await repository.acknowledgeAnalysisRunCreate(accountA, createRun.operationId)
    ready = await repository.listOutbox(accountA)
    expect(ready).toHaveLength(1)
    expect(ready[0].operationId).toBe(deleteBike.operationId)

    await repository.acknowledgeBikeProfileDelete(accountA, deleteBike.operationId)
    expect(await repository.getBikeProfile(accountA, source.id)).toBeNull()
    expect(await repository.getAnalysisRun(accountA, run.id)).not.toBeNull()
    expect((await repository.getSyncMetadata(accountA, 'analysis-run', run.id))?.state).toBe('synced')
  })

  it('requires a source Bike Profile to be explicitly present in the same account', async () => {
    const run = makeRun('cross-account-analysis')
    await expect(repository.createAnalysisRun(run, accountB)).rejects.toBeInstanceOf(
      AccountWorkspaceDependencyError,
    )
    await repository.saveBikeProfile(profile(run.source.profileId ?? 'bike', 'Account A'), null, accountA)
    await expect(repository.createAnalysisRun(run, accountB)).rejects.toBeInstanceOf(
      AccountWorkspaceDependencyError,
    )
  })

  it('does not expose an AnalysisRun source while profile deletion is pending', async () => {
    const source = profile('bike-deleting', 'Deleting Bike')
    const saved = await repository.saveBikeProfile(source, null, accountA)
    const create = (await repository.listOutbox(accountA))[0]
    await repository.acknowledgeProfileUpsert(accountA, create.operationId, 1)
    await repository.deleteBikeProfile(accountA, source.id, saved.revision)
    await expect(repository.createAnalysisRun(makeRun('analysis-after-delete', source), accountA))
      .rejects.toBeInstanceOf(AccountWorkspaceDependencyError)
  })

  it('keeps a deleted AnalysisRun as a tombstone until create and delete are acknowledged', async () => {
    const source = profile('bike-run-delete-source', 'Bike')
    await repository.saveBikeProfile(source, null, accountA)
    const profileCreate = (await repository.listOutbox(accountA))[0]
    await repository.acknowledgeProfileUpsert(accountA, profileCreate.operationId, 1)

    const run = makeRun('analysis-create-then-delete', source)
    await repository.createAnalysisRun(run, accountA)
    await repository.deleteAnalysisRun(accountA, run.id)
    expect(await repository.getAnalysisRun(accountA, run.id)).not.toBeNull()
    expect(await repository.listAnalysisRuns(accountA)).toEqual([])
    expect((await repository.listOutbox(accountA)).map((item) => item.action)).toEqual(['create'])

    const createOperation = (await repository.listOutbox(accountA))[0]
    await repository.acknowledgeAnalysisRunCreate(accountA, createOperation.operationId)
    const deleteOperation = (await repository.listOutbox(accountA))[0]
    expect(deleteOperation).toMatchObject({ entityType: 'analysis-run', action: 'delete' })
    await repository.acknowledgeAnalysisRunDelete(accountA, deleteOperation.operationId)

    expect(await repository.getAnalysisRun(accountA, run.id)).toBeNull()
    expect(await repository.getSyncMetadata(accountA, 'analysis-run', run.id)).toBeNull()
    expect(await repository.listConflicts(accountA)).toEqual([])
    expect(await repository.getBikeProfile(accountA, source.id)).not.toBeNull()
  })

  it('rejects acknowledgements for missing or another account\'s outbox operations', async () => {
    const source = profile('bike-ack-guard', 'Acknowledgement Guard')
    await repository.saveBikeProfile(source, null, accountA)
    const profileOperation = (await repository.listOutbox(accountA))[0]

    await expect(repository.acknowledgeProfileUpsert(accountA, 'missing-profile-operation', 1))
      .rejects.toThrow('missing outbox operation')
    await expect(repository.acknowledgeProfileUpsert(accountB, profileOperation.operationId, 1))
      .rejects.toThrow('valid profile upsert for this account')
    expect(await repository.listOutbox(accountA)).toEqual([profileOperation])

    const sourceCreate = (await repository.listOutbox(accountA))[0]
    await repository.acknowledgeProfileUpsert(accountA, sourceCreate.operationId, 1)
    const run = makeRun('analysis-ack-guard', source)
    await repository.createAnalysisRun(run, accountA)
    const analysisOperation = (await repository.listOutbox(accountA))
      .find((item) => item.entityType === 'analysis-run')
    expect(analysisOperation).toBeDefined()
    if (!analysisOperation) return

    await expect(repository.acknowledgeAnalysisRunCreate(accountA, 'missing-analysis-operation'))
      .rejects.toThrow('missing outbox operation')
    await expect(repository.acknowledgeAnalysisRunCreate(accountB, analysisOperation.operationId))
      .rejects.toThrow('valid AnalysisRun create for this account')
    expect(await repository.getAnalysisRun(accountA, run.id)).not.toBeNull()
  })

  it('does not let a newer profile revision bypass an earlier retry-delayed operation', async () => {
    const source = profile('bike-outbox-order', 'Revision 1')
    const first = await repository.saveBikeProfile(source, null, accountA)
    const firstOperation = (await repository.listOutbox(accountA))[0]
    await repository.markOperationFailure(
      accountA,
      firstOperation.operationId,
      'transient',
      { code: 'network-timeout', message: 'Temporary offline.' },
      '2099-01-01T00:00:00.000Z',
    )

    await repository.saveBikeProfile(
      { ...source, name: 'Revision 2', updatedAt: '2026-12-23T00:02:00.000Z' },
      first.revision,
      accountA,
    )

    expect(await repository.listOutbox(accountA, { readyAt: '2026-12-23T23:59:59.000Z' }))
      .toEqual([])
    expect((await repository.listOutbox(accountA, { readyAt: '2100-01-01T00:00:00.000Z' }))
      .map((item) => item.operationId)).toEqual([firstOperation.operationId])
  })

  it('stores both local and remote conflict payloads and blocks further uploads', async () => {
    const source = profile('bike-with-conflict', 'Local geometry')
    await repository.saveBikeProfile(source, null, accountA)
    const operation = (await repository.listOutbox(accountA))[0]
    const remote = profile('bike-with-conflict', 'Remote geometry')

    await repository.recordConflict(accountA, operation.operationId, {
      documentType: 'mtb-suspension-lab/sync-conflict',
      schemaVersion: 1,
      conflictId: 'conflict-bike-with-conflict',
      accountId: accountA,
      entityType: 'bike-profile',
      entityId: source.id,
      operationId: operation.operationId,
      detectedAt: '2026-12-23T00:10:00.000Z',
      baseRemoteRevision: null,
      observedRemoteRevision: 1,
      localPayload: source,
      remotePayload: remote,
      reason: 'The remote bike was created with different geometry.',
      resolutionState: 'unresolved',
    })

    expect((await repository.getSyncMetadata(accountA, 'bike-profile', source.id))?.state)
      .toBe('conflict')
    expect(await repository.listOutbox(accountA)).toEqual([])
    expect(await repository.listConflicts(accountA)).toMatchObject([{
      conflictId: 'conflict-bike-with-conflict',
      localPayload: { name: 'Local geometry' },
      remotePayload: { name: 'Remote geometry' },
      resolutionState: 'unresolved',
    }])
    expect((await repository.getBikeProfile(accountA, source.id))?.profile.name)
      .toBe('Local geometry')
  })

  it('replaces the conflicted outbox operation when a pushed Bike Profile conflict is resolved locally', async () => {
    const local = profile('resolve-pushed-bike', 'Local queued geometry')
    await repository.saveBikeProfile(local, null, accountA)
    const originalOperation = (await repository.listOutbox(accountA))[0]
    const remote = profile(local.id, 'Remote saved geometry')
    await repository.recordConflict(accountA, originalOperation.operationId, {
      documentType: 'mtb-suspension-lab/sync-conflict',
      schemaVersion: 1,
      conflictId: 'resolve-pushed-bike-conflict',
      accountId: accountA,
      entityType: 'bike-profile',
      entityId: local.id,
      operationId: originalOperation.operationId,
      detectedAt: '2026-12-23T00:12:00.000Z',
      baseRemoteRevision: null,
      observedRemoteRevision: 1,
      localPayload: local,
      remotePayload: remote,
      reason: 'The profile ID already exists remotely with different content.',
      resolutionState: 'unresolved',
    })

    await repository.resolveConflict(accountA, 'resolve-pushed-bike-conflict', 'keep-local')

    const operations = await repository.listAllOutbox(accountA)
    expect(operations).toHaveLength(1)
    expect(operations[0].operationId).not.toBe(originalOperation.operationId)
    expect(operations[0]).toMatchObject({
      entityType: 'bike-profile',
      action: 'upsert',
      entityId: local.id,
      baseRemoteRevision: 1,
      payload: local,
    })
    expect((await repository.getBikeProfile(accountA, local.id))?.sync)
      .toMatchObject({ state: 'pending-upload', remoteRevision: 1, localRevision: 2 })
  })

  it('does not let one account persist a conflict for another account operation', async () => {
    const source = profile('bike-cross-account-conflict', 'Private Local Bike')
    await repository.saveBikeProfile(source, null, accountA)
    const operation = (await repository.listOutbox(accountA))[0]

    await expect(repository.recordConflict(accountB, operation.operationId, {
      documentType: 'mtb-suspension-lab/sync-conflict',
      schemaVersion: 1,
      conflictId: 'conflict-cross-account',
      accountId: accountB,
      entityType: 'bike-profile',
      entityId: source.id,
      operationId: operation.operationId,
      detectedAt: '2026-12-23T00:11:00.000Z',
      baseRemoteRevision: null,
      observedRemoteRevision: null,
      localPayload: source,
      remotePayload: null,
      reason: 'Unauthorised conflict write.',
      resolutionState: 'unresolved',
    })).rejects.toThrow()
    expect(await repository.listConflicts(accountB)).toEqual([])
    expect((await repository.getSyncMetadata(accountA, 'bike-profile', source.id))?.state)
      .toBe('pending-upload')
  })

  it('imports remote account profiles and immutable AnalysisRun snapshots into a new device', async () => {
    const bike = profile('pull-import-bike', 'Pulled Bike')
    const run = makeRun('pull-import-run', bike)
    const summary = await repository.reconcileRemoteSnapshot(
      accountA,
      [{ profile: bike, revision: 7, savedAt: '2026-12-23T01:00:00.000Z' }],
      [{ run, savedAt: '2026-12-23T01:01:00.000Z' }],
      '2026-12-23T01:02:00.000Z',
    )

    expect(summary).toMatchObject({
      importedProfiles: 1,
      importedAnalysisRuns: 1,
      updatedProfiles: 0,
      removedProfiles: 0,
      removedAnalysisRuns: 0,
      preservedLocalChanges: 0,
    })
    expect(await repository.getBikeProfile(accountA, bike.id)).toMatchObject({
      profile: bike,
      revision: 1,
      sync: {
        accountId: accountA,
        state: 'synced',
        localRevision: 1,
        remoteRevision: 7,
      },
    })
    expect(await repository.getAnalysisRun(accountA, run.id)).toMatchObject({
      run,
      sync: { accountId: accountA, state: 'synced', localRevision: null, remoteRevision: null },
    })
    expect(await repository.listOutbox(accountA)).toEqual([])
  })

  it('updates newer remote revisions but preserves omitted immutable snapshots as conflicts', async () => {
    const firstBike = profile('pull-updated-bike', 'Original Remote Bike')
    const run = makeRun('pull-deleted-run', firstBike)
    await repository.reconcileRemoteSnapshot(
      accountA,
      [{ profile: firstBike, revision: 1, savedAt: '2026-12-23T01:00:00.000Z' }],
      [{ run, savedAt: '2026-12-23T01:01:00.000Z' }],
      '2026-12-23T01:02:00.000Z',
    )

    const changedBike = {
      ...firstBike,
      name: 'Updated Remote Bike',
      updatedAt: '2026-12-24T01:00:00.000Z',
    }
    const summary = await repository.reconcileRemoteSnapshot(
      accountA,
      [{ profile: changedBike, revision: 2, savedAt: '2026-12-24T01:00:00.000Z' }],
      [],
      '2026-12-24T01:01:00.000Z',
    )

    expect(summary).toMatchObject({
      updatedProfiles: 1,
      removedAnalysisRuns: 0,
      preservedLocalChanges: 1,
      detectedConflicts: 1,
      importedProfiles: 0,
      importedAnalysisRuns: 0,
    })
    expect(await repository.getBikeProfile(accountA, firstBike.id)).toMatchObject({
      profile: changedBike,
      revision: 2,
      sync: { state: 'synced', localRevision: 2, remoteRevision: 2 },
    })
    expect(await repository.getAnalysisRun(accountA, run.id)).not.toBeNull()
    expect(await repository.getSyncMetadata(accountA, 'analysis-run', run.id)).toMatchObject({
      state: 'conflict',
      lastError: { code: 'remote-record-missing' },
    })
    expect(await repository.listConflicts(accountA)).toMatchObject([{
      entityType: 'analysis-run',
      entityId: run.id,
      localPayload: run,
      remotePayload: null,
    }])
  })

  it('preserves an omitted previously synced Bike Profile as an explicit remote-missing conflict', async () => {
    const bike = profile('pull-missing-bike', 'Keep this bike')
    await repository.reconcileRemoteSnapshot(
      accountA,
      [{ profile: bike, revision: 4, savedAt: '2026-12-23T01:00:00.000Z' }],
      [],
      '2026-12-23T01:01:00.000Z',
    )

    const summary = await repository.reconcileRemoteSnapshot(
      accountA,
      [],
      [],
      '2026-12-24T01:00:00.000Z',
    )

    expect(summary).toMatchObject({
      removedProfiles: 0,
      preservedLocalChanges: 1,
      detectedConflicts: 1,
    })
    expect((await repository.getBikeProfile(accountA, bike.id))?.profile).toEqual(bike)
    expect(await repository.getSyncMetadata(accountA, 'bike-profile', bike.id)).toMatchObject({
      state: 'conflict',
      remoteRevision: 4,
      lastError: { code: 'remote-record-missing' },
    })
    expect(await repository.listConflicts(accountA)).toMatchObject([{
      entityType: 'bike-profile',
      entityId: bike.id,
      localPayload: bike,
      remotePayload: null,
      resolutionState: 'unresolved',
    }])
  })

  it('never overwrites a local pending profile edit during remote reconciliation', async () => {
    const localBike = profile('pull-dirty-bike', 'Local Pending Edit')
    await repository.saveBikeProfile(localBike, null, accountA)
    const operationBefore = await repository.listOutbox(accountA)
    const remoteBike = profile(localBike.id, 'Different Remote Geometry')

    const summary = await repository.reconcileRemoteSnapshot(
      accountA,
      [{ profile: remoteBike, revision: 4, savedAt: '2026-12-24T01:00:00.000Z' }],
      [],
      '2026-12-24T01:01:00.000Z',
    )

    expect(summary).toMatchObject({ preservedLocalChanges: 1, importedProfiles: 0 })
    expect((await repository.getBikeProfile(accountA, localBike.id))?.profile.name)
      .toBe('Local Pending Edit')
    expect(await repository.listOutbox(accountA)).toEqual(operationBefore)
    expect((await repository.getSyncMetadata(accountA, 'bike-profile', localBike.id))?.state)
      .toBe('pending-upload')
  })

  it('stores a same-revision Bike Profile payload mismatch as a durable conflict without aborting pull', async () => {
    const original = profile('pull-integrity-bike', 'Original')
    await repository.reconcileRemoteSnapshot(
      accountA,
      [{ profile: original, revision: 3, savedAt: '2026-12-23T01:00:00.000Z' }],
      [],
      '2026-12-23T01:01:00.000Z',
    )
    const inconsistent = { ...original, name: 'Changed without revision' }

    const first = await repository.reconcileRemoteSnapshot(
      accountA,
      [{ profile: inconsistent, revision: 3, savedAt: '2026-12-24T01:00:00.000Z' }],
      [],
      '2026-12-24T01:01:00.000Z',
    )

    expect(first).toMatchObject({ detectedConflicts: 1, preservedLocalChanges: 1 })
    expect((await repository.getBikeProfile(accountA, original.id))?.profile.name).toBe('Original')
    expect(await repository.getSyncMetadata(accountA, 'bike-profile', original.id)).toMatchObject({
      state: 'conflict',
      remoteRevision: 3,
      lastError: { code: 'remote-revision-integrity-mismatch' },
    })
    expect(await repository.listConflicts(accountA)).toMatchObject([{
      entityType: 'bike-profile',
      entityId: original.id,
      localPayload: original,
      remotePayload: inconsistent,
      observedRemoteRevision: 3,
    }])

    const repeated = await repository.reconcileRemoteSnapshot(
      accountA,
      [{ profile: inconsistent, revision: 3, savedAt: '2026-12-24T01:00:00.000Z' }],
      [],
      '2026-12-24T02:00:00.000Z',
    )
    expect(repeated.detectedConflicts).toBe(0)
    expect(await repository.listConflicts(accountA)).toHaveLength(1)
  })

  it('stores an immutable AnalysisRun payload mismatch as a durable conflict and keeps the local snapshot', async () => {
    const bike = profile('pull-analysis-integrity-bike', 'Analysis source bike')
    const localRun = makeRun('pull-analysis-integrity-run', bike)
    await repository.reconcileRemoteSnapshot(
      accountA,
      [{ profile: bike, revision: 2, savedAt: '2026-12-23T02:00:00.000Z' }],
      [],
      '2026-12-23T02:01:00.000Z',
    )
    // The source Bike Profile was imported from the remote snapshot and is already synced.
    await repository.createAnalysisRun(localRun, accountA)
    const runOperation = (await repository.listOutbox(accountA))[0]
    await repository.acknowledgeAnalysisRunCreate(accountA, runOperation.operationId)

    const remoteRun = { ...localRun, name: 'Remote payload with the same immutable ID' }
    const first = await repository.reconcileRemoteSnapshot(
      accountA,
      [{ profile: bike, revision: 2, savedAt: '2026-12-23T02:00:00.000Z' }],
      [{ run: remoteRun, savedAt: '2026-12-24T02:00:00.000Z' }],
      '2026-12-24T02:01:00.000Z',
    )

    expect(first).toMatchObject({ detectedConflicts: 1, preservedLocalChanges: 1 })
    expect((await repository.getAnalysisRun(accountA, localRun.id))?.run).toEqual(localRun)
    expect(await repository.getSyncMetadata(accountA, 'analysis-run', localRun.id)).toMatchObject({
      state: 'conflict',
      lastError: { code: 'immutable-analysis-run-mismatch' },
    })
    expect(await repository.listConflicts(accountA)).toMatchObject([{
      entityType: 'analysis-run',
      entityId: localRun.id,
      localPayload: localRun,
      remotePayload: remoteRun,
      resolutionState: 'unresolved',
    }])

    const repeated = await repository.reconcileRemoteSnapshot(
      accountA,
      [{ profile: bike, revision: 2, savedAt: '2026-12-23T02:00:00.000Z' }],
      [{ run: remoteRun, savedAt: '2026-12-24T02:00:00.000Z' }],
      '2026-12-24T03:00:00.000Z',
    )
    expect(repeated.detectedConflicts).toBe(0)
    expect(await repository.listConflicts(accountA)).toHaveLength(1)
  })

  it('resolves a Bike Profile conflict by keeping local data and queuing a revision-checked upload', async () => {
    const local = profile('resolve-bike-local', 'Keep local geometry')
    const remote = profile(local.id, 'Remote geometry')
    await repository.reconcileRemoteSnapshot(
      accountA,
      [{ profile: local, revision: 3, savedAt: '2026-12-23T03:00:00.000Z' }],
      [],
      '2026-12-23T03:01:00.000Z',
    )
    await repository.reconcileRemoteSnapshot(
      accountA,
      [{ profile: remote, revision: 3, savedAt: '2026-12-23T03:02:00.000Z' }],
      [],
      '2026-12-23T03:03:00.000Z',
    )
    const [conflict] = await repository.listConflicts(accountA)
    expect(conflict).toBeDefined()

    const resolved = await repository.resolveConflict(accountA, conflict.conflictId, 'keep-local')

    expect(resolved).toEqual({ action: 'keep-local', resultingEntityId: local.id })
    expect(await repository.getBikeProfile(accountA, local.id)).toMatchObject({
      profile: local,
      revision: 2,
      sync: { state: 'pending-upload', localRevision: 2, remoteRevision: 3 },
    })
    expect(await repository.listOutbox(accountA)).toMatchObject([{
      entityType: 'bike-profile',
      action: 'upsert',
      entityId: local.id,
      localRevision: 2,
      baseRemoteRevision: 3,
      payload: local,
    }])
    expect(await repository.listConflicts(accountA)).toEqual([])
    expect(await repository.listConflictHistory(accountA)).toMatchObject([{
      conflictId: conflict.conflictId,
      resolutionState: 'resolved',
      resolution: { action: 'keep-local', resultingEntityId: local.id },
      localPayload: local,
      remotePayload: remote,
    }])
    await expect(repository.resolveConflict(accountA, conflict.conflictId, 'keep-local'))
      .rejects.toThrow('already been resolved')
  })

  it('resolves a Bike Profile conflict with a validated field merge and revision-checked upload', async () => {
    const base = profile('resolve-bike-merged', 'Shared profile')
    const local = {
      ...base,
      identity: { ...base.identity, manufacturer: 'Local manufacturer' },
      frameSizes: [{
        ...base.frameSizes[0],
        geometry: { ...base.frameSizes[0].geometry, reachMm: 458 },
      }, ...base.frameSizes.slice(1)],
    }
    const remote = {
      ...base,
      identity: { ...base.identity, manufacturer: 'Remote manufacturer' },
      frameSizes: [{
        ...base.frameSizes[0],
        geometry: { ...base.frameSizes[0].geometry, reachMm: 462 },
      }, ...base.frameSizes.slice(1)],
    }
    await repository.reconcileRemoteSnapshot(
      accountA,
      [{ profile: local, revision: 3, savedAt: '2026-12-23T03:20:00.000Z' }],
      [],
      '2026-12-23T03:21:00.000Z',
    )
    await repository.reconcileRemoteSnapshot(
      accountA,
      [{ profile: remote, revision: 3, savedAt: '2026-12-23T03:22:00.000Z' }],
      [],
      '2026-12-23T03:23:00.000Z',
    )
    const [conflict] = await repository.listConflicts(accountA)
    const merge = mergeBikeProfileConflict(local, remote, {
      '/identity/manufacturer': 'remote',
      '/frameSizes': 'local',
    }, '2026-12-23T03:24:00.000Z')
    if (!merge.ok) throw new Error(merge.issues.map((issue) => issue.message).join('; '))

    const resolved = await repository.resolveConflict(
      accountA,
      conflict.conflictId,
      'merge',
      merge.profile,
    )

    expect(resolved).toEqual({ action: 'merge', resultingEntityId: local.id })
    expect(await repository.getBikeProfile(accountA, local.id)).toMatchObject({
      profile: merge.profile,
      revision: 2,
      sync: { state: 'pending-upload', localRevision: 2, remoteRevision: 3 },
    })
    expect(await repository.listOutbox(accountA)).toMatchObject([{
      entityType: 'bike-profile',
      action: 'upsert',
      entityId: local.id,
      localRevision: 2,
      baseRemoteRevision: 3,
      payload: merge.profile,
    }])
    expect(await repository.listConflicts(accountA)).toEqual([])
    expect(await repository.listConflictHistory(accountA)).toMatchObject([{
      resolutionState: 'resolved',
      resolution: { action: 'merge', resultingEntityId: local.id },
      localPayload: local,
      remotePayload: remote,
    }])
  })

  it('restores an unresolved Bike Profile merge after repository restart and preserves resolved history plus outbox', async () => {
    const base = profile('resolve-bike-merge-restart', 'Shared profile')
    const local = {
      ...base,
      identity: { ...base.identity, manufacturer: 'Local manufacturer' },
      frameSizes: [{
        ...base.frameSizes[0],
        geometry: { ...base.frameSizes[0].geometry, reachMm: 458 },
      }, ...base.frameSizes.slice(1)],
    }
    const remote = {
      ...base,
      identity: { ...base.identity, manufacturer: 'Remote manufacturer' },
      frameSizes: [{
        ...base.frameSizes[0],
        geometry: { ...base.frameSizes[0].geometry, reachMm: 462 },
      }, ...base.frameSizes.slice(1)],
    }
    await repository.reconcileRemoteSnapshot(
      accountA,
      [{ profile: local, revision: 12, savedAt: '2026-12-23T03:40:00.000Z' }],
      [],
      '2026-12-23T03:41:00.000Z',
    )
    await repository.reconcileRemoteSnapshot(
      accountA,
      [{ profile: remote, revision: 12, savedAt: '2026-12-23T03:42:00.000Z' }],
      [],
      '2026-12-23T03:43:00.000Z',
    )
    const [originalConflict] = await repository.listConflicts(accountA)
    const merge = mergeBikeProfileConflict(local, remote, {
      '/identity/manufacturer': 'remote',
      '/frameSizes': 'local',
    }, '2026-12-23T03:44:00.000Z')
    if (!merge.ok) throw new Error(merge.issues.map((issue) => issue.message).join('; '))

    await repository.close()
    idSequence = 0
    repository = new IndexedDbAccountWorkspaceRepository({
      databaseName: currentDatabaseName,
      idFactory: (prefix) => prefix + '-after-refresh-' + (++idSequence),
    })

    const [restoredConflict] = await repository.listConflicts(accountA)
    expect(restoredConflict).toMatchObject({
      conflictId: originalConflict.conflictId,
      resolutionState: 'unresolved',
      localPayload: local,
      remotePayload: remote,
      observedRemoteRevision: 12,
    })
    expect(await repository.listConflictHistory(accountB)).toEqual([])

    await repository.resolveConflict(accountA, restoredConflict.conflictId, 'merge', merge.profile)
    const queuedBeforeSecondRestart = await repository.listOutbox(accountA)
    expect(queuedBeforeSecondRestart).toMatchObject([{
      entityType: 'bike-profile',
      action: 'upsert',
      entityId: local.id,
      baseRemoteRevision: 12,
      payload: merge.profile,
    }])

    await repository.close()
    repository = new IndexedDbAccountWorkspaceRepository({
      databaseName: currentDatabaseName,
      idFactory: (prefix) => prefix + '-after-second-refresh-' + (++idSequence),
    })

    expect(await repository.listConflicts(accountA)).toEqual([])
    expect(await repository.listConflictHistory(accountA)).toMatchObject([{
      conflictId: originalConflict.conflictId,
      resolutionState: 'resolved',
      resolution: { action: 'merge', resultingEntityId: local.id },
      localPayload: local,
      remotePayload: remote,
    }])
    expect(await repository.listConflictHistory(accountB)).toEqual([])
    expect((await repository.getBikeProfile(accountA, local.id))?.profile).toEqual(merge.profile)
    expect(await repository.listOutbox(accountA)).toEqual(queuedBeforeSecondRestart)
    await expect(repository.resolveConflict(accountA, originalConflict.conflictId, 'merge', merge.profile))
      .rejects.toThrow('already been resolved')
  })

  it('refuses invalid Bike Profile merge payloads without resolving or changing a conflict', async () => {
    const local = profile('resolve-bike-invalid-merge', 'Local profile')
    const remote = profile(local.id, 'Remote profile')
    await repository.reconcileRemoteSnapshot(
      accountA,
      [{ profile: local, revision: 4, savedAt: '2026-12-23T03:30:00.000Z' }],
      [],
      '2026-12-23T03:31:00.000Z',
    )
    await repository.reconcileRemoteSnapshot(
      accountA,
      [{ profile: remote, revision: 4, savedAt: '2026-12-23T03:32:00.000Z' }],
      [],
      '2026-12-23T03:33:00.000Z',
    )
    const [conflict] = await repository.listConflicts(accountA)
    const invalid = {
      ...local,
      identity: {
        ...local.identity,
        modelYear: 2300,
      },
    }

    await expect(repository.resolveConflict(
      accountA,
      conflict.conflictId,
      'merge',
      invalid,
    )).rejects.toThrow('Merged Bike Profile failed validation')
    expect(await repository.listConflicts(accountA)).toHaveLength(1)
    expect((await repository.getBikeProfile(accountA, local.id))?.profile).toEqual(local)
    expect(await repository.listOutbox(accountA)).toEqual([])
  })

  it('resolves a Bike Profile conflict by adopting the remote snapshot without leaving an upload queued', async () => {
    const local = profile('resolve-bike-remote', 'Original local geometry')
    const remote = profile(local.id, 'Adopt this remote geometry')
    await repository.reconcileRemoteSnapshot(
      accountA,
      [{ profile: local, revision: 7, savedAt: '2026-12-23T04:00:00.000Z' }],
      [],
      '2026-12-23T04:01:00.000Z',
    )
    await repository.reconcileRemoteSnapshot(
      accountA,
      [{ profile: remote, revision: 7, savedAt: '2026-12-23T04:02:00.000Z' }],
      [],
      '2026-12-23T04:03:00.000Z',
    )
    const [conflict] = await repository.listConflicts(accountA)

    const resolved = await repository.resolveConflict(accountA, conflict.conflictId, 'keep-remote')

    expect(resolved).toEqual({ action: 'keep-remote', resultingEntityId: local.id })
    expect(await repository.getBikeProfile(accountA, local.id)).toMatchObject({
      profile: remote,
      revision: 2,
      sync: { state: 'synced', localRevision: 2, remoteRevision: 7 },
    })
    expect(await repository.listOutbox(accountA)).toEqual([])
    expect(await repository.listConflicts(accountA)).toEqual([])
    expect(await repository.listConflictHistory(accountA)).toMatchObject([{
      resolutionState: 'resolved',
      resolution: { action: 'keep-remote', resultingEntityId: local.id },
    }])
  })

  it('allows keeping a Bike Profile locally when a pull cannot verify a remote copy, but refuses keep-remote', async () => {
    const local = profile('resolve-bike-remote-missing', 'Keep preserved local bike')
    await repository.reconcileRemoteSnapshot(
      accountA,
      [{ profile: local, revision: 5, savedAt: '2026-12-23T05:00:00.000Z' }],
      [],
      '2026-12-23T05:01:00.000Z',
    )
    await repository.reconcileRemoteSnapshot(accountA, [], [], '2026-12-23T05:02:00.000Z')
    const [conflict] = await repository.listConflicts(accountA)

    await expect(repository.resolveConflict(accountA, conflict.conflictId, 'keep-remote'))
      .rejects.toThrow('no verified remote Bike Profile')
    expect((await repository.getBikeProfile(accountA, local.id))?.profile).toEqual(local)
    expect(await repository.listConflicts(accountA)).toHaveLength(1)

    await repository.resolveConflict(accountA, conflict.conflictId, 'keep-local')
    expect(await repository.listOutbox(accountA)).toMatchObject([{
      entityType: 'bike-profile',
      action: 'upsert',
      entityId: local.id,
      baseRemoteRevision: null,
      payload: local,
    }])
    expect((await repository.getBikeProfile(accountA, local.id))?.sync)
      .toMatchObject({ state: 'pending-upload', remoteRevision: null })
  })

  it('keeps both immutable AnalysisRun snapshots when the user chooses the local copy', async () => {
    const source = profile('resolve-analysis-source-bike', 'Analysis source')
    const localRun = makeRun('resolve-analysis-local-run', source)
    await repository.reconcileRemoteSnapshot(
      accountA,
      [{ profile: source, revision: 2, savedAt: '2026-12-23T06:00:00.000Z' }],
      [],
      '2026-12-23T06:01:00.000Z',
    )
    await repository.createAnalysisRun(localRun, accountA)
    const create = (await repository.listOutbox(accountA)).find((item) =>
      item.entityType === 'analysis-run' && item.action === 'create',
    )
    if (!create) throw new Error('Expected the initial AnalysisRun create operation.')
    await repository.acknowledgeAnalysisRunCreate(accountA, create.operationId)

    const remoteRun = { ...localRun, name: 'Remote immutable AnalysisRun' }
    await repository.reconcileRemoteSnapshot(
      accountA,
      [{ profile: source, revision: 2, savedAt: '2026-12-23T06:00:00.000Z' }],
      [{ run: remoteRun, savedAt: '2026-12-24T06:00:00.000Z' }],
      '2026-12-24T06:01:00.000Z',
    )
    const [conflict] = await repository.listConflicts(accountA)

    const resolved = await repository.resolveConflict(accountA, conflict.conflictId, 'keep-local')
    const copyId = resolved.resultingEntityId

    expect(resolved.action).toBe('keep-local-as-copy')
    expect(copyId).not.toBe(localRun.id)
    expect(await repository.getAnalysisRun(accountA, localRun.id)).toMatchObject({
      run: remoteRun,
      sync: { state: 'synced' },
    })
    expect(await repository.getAnalysisRun(accountA, copyId)).toMatchObject({
      run: { ...localRun, id: copyId },
      sync: { state: 'pending-upload' },
    })
    expect(await repository.listOutbox(accountA)).toMatchObject([{
      entityType: 'analysis-run',
      action: 'create',
      entityId: copyId,
      payload: { ...localRun, id: copyId },
    }])
    expect(await repository.listConflicts(accountA)).toEqual([])
    expect(await repository.listConflictHistory(accountA)).toMatchObject([{
      resolutionState: 'resolved',
      resolution: { action: 'keep-local-as-copy', resultingEntityId: copyId },
      localPayload: localRun,
      remotePayload: remoteRun,
    }])
  })

  it('resolves an AnalysisRun conflict by keeping the remote immutable snapshot', async () => {
    const source = profile('resolve-analysis-remote-source-bike', 'Analysis source')
    const localRun = makeRun('resolve-analysis-remote-run', source)
    await repository.reconcileRemoteSnapshot(
      accountA,
      [{ profile: source, revision: 2, savedAt: '2026-12-23T07:00:00.000Z' }],
      [],
      '2026-12-23T07:01:00.000Z',
    )
    await repository.createAnalysisRun(localRun, accountA)
    const create = (await repository.listOutbox(accountA)).find((item) =>
      item.entityType === 'analysis-run' && item.action === 'create',
    )
    if (!create) throw new Error('Expected the initial AnalysisRun create operation.')
    await repository.acknowledgeAnalysisRunCreate(accountA, create.operationId)

    const remoteRun = { ...localRun, name: 'Keep remote immutable snapshot' }
    await repository.reconcileRemoteSnapshot(
      accountA,
      [{ profile: source, revision: 2, savedAt: '2026-12-23T07:00:00.000Z' }],
      [{ run: remoteRun, savedAt: '2026-12-24T07:00:00.000Z' }],
      '2026-12-24T07:01:00.000Z',
    )
    const [conflict] = await repository.listConflicts(accountA)

    const resolved = await repository.resolveConflict(accountA, conflict.conflictId, 'keep-remote')

    expect(resolved).toEqual({ action: 'keep-remote', resultingEntityId: localRun.id })
    expect(await repository.getAnalysisRun(accountA, localRun.id)).toMatchObject({
      run: remoteRun,
      sync: { state: 'synced' },
    })
    expect(await repository.listOutbox(accountA)).toEqual([])
    expect(await repository.listConflictHistory(accountA)).toMatchObject([{
      resolutionState: 'resolved',
      resolution: { action: 'keep-remote', resultingEntityId: localRun.id },
    }])
  })

  it('does not let another account resolve a private conflict', async () => {
    const local = profile('resolve-cross-account-conflict', 'Private local profile')
    await repository.reconcileRemoteSnapshot(
      accountA,
      [{ profile: local, revision: 4, savedAt: '2026-12-23T08:00:00.000Z' }],
      [],
      '2026-12-23T08:01:00.000Z',
    )
    await repository.reconcileRemoteSnapshot(accountA, [], [], '2026-12-23T08:02:00.000Z')
    const [conflict] = await repository.listConflicts(accountA)

    await expect(repository.resolveConflict(accountB, conflict.conflictId, 'keep-local'))
      .rejects.toThrow('not found')
    expect(await repository.listConflicts(accountA)).toHaveLength(1)
    expect(await repository.getSyncMetadata(accountA, 'bike-profile', local.id))
      .toMatchObject({ state: 'conflict' })
  })

  it('keeps another account workspace untouched by a remote snapshot pull', async () => {
    const bikeA = profile('pull-account-private-bike', 'Account A bike')
    const bikeB = profile('pull-account-private-bike', 'Account B bike')
    await repository.reconcileRemoteSnapshot(
      accountB,
      [{ profile: bikeB, revision: 2, savedAt: '2026-12-23T01:00:00.000Z' }],
      [],
    )
    await repository.reconcileRemoteSnapshot(
      accountA,
      [{ profile: { ...bikeA, name: 'Account A remote' }, revision: 5, savedAt: '2026-12-23T02:00:00.000Z' }],
      [],
    )

    expect((await repository.getBikeProfile(accountA, bikeA.id))?.profile.name).toBe('Account A remote')
    expect((await repository.getBikeProfile(accountB, bikeB.id))?.profile.name).toBe('Account B bike')
    expect((await repository.getSyncMetadata(accountB, 'bike-profile', bikeB.id))?.remoteRevision).toBe(2)
  })

  it('uses retry timestamps for transient failures and blocks conflicts', async () => {
    const source = profile('bike-failure-state', 'Failure Test')
    const saved = await repository.saveBikeProfile(source, null, accountA)
    const operation = (await repository.listOutbox(accountA))[0]
    const retryAt = new Date(Date.now() + 60_000).toISOString()
    await repository.markOperationFailure(accountA, operation.operationId, 'transient', {
      code: 'network-timeout', message: 'The remote API did not respond.',
    }, retryAt)

    expect(await repository.listOutbox(accountA)).toEqual([])
    const later = new Date(Date.now() + 120_000).toISOString()
    const retry = (await repository.listOutbox(accountA, { readyAt: later }))[0]
    await repository.markOperationFailure(accountA, retry.operationId, 'conflict', {
      code: 'revision-mismatch', message: 'A newer remote profile exists.',
    }, null)

    expect(await repository.listOutbox(accountA, { readyAt: later })).toEqual([])
    expect((await repository.getSyncMetadata(accountA, 'bike-profile', source.id))?.state).toBe('conflict')
    await expect(repository.saveBikeProfile(
      { ...source, name: 'Overwrite conflict' }, saved.revision, accountA,
    )).rejects.toBeInstanceOf(AccountWorkspaceConflictError)
  })
})
