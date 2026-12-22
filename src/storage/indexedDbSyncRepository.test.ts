import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createKinematicAnalysisRun } from '../domain/analysisRun'
import {
  validateSyncMetadata,
  type SyncMetadata,
  type SyncOutboxOperation,
} from '../domain/sync'
import { syntheticSinglePivotProfile } from '../domain/fixtures/syntheticBikeProfiles'
import {
  IndexedDbSyncRepository,
  InvalidSyncRecordError,
  SyncOperationAlreadyExistsError,
} from './indexedDbSyncRepository'

const accountA = 'account-a'
const accountB = 'account-b'
const now = '2026-12-23T12:00:00.000Z'

function localProfileMetadata(): SyncMetadata {
  return {
    accountId: null,
    entityType: 'bike-profile',
    entityId: syntheticSinglePivotProfile.id,
    localRevision: 1,
    remoteRevision: null,
    state: 'local-only',
    lastSyncedAt: null,
    updatedAt: now,
    lastError: null,
  }
}

function syncedProfileMetadata(
  accountId: string,
  entityId = syntheticSinglePivotProfile.id,
): SyncMetadata {
  return {
    accountId,
    entityType: 'bike-profile',
    entityId,
    localRevision: 3,
    remoteRevision: 2,
    state: 'synced',
    lastSyncedAt: now,
    updatedAt: now,
    lastError: null,
  }
}

function profileOperation(
  accountId: string,
  operationId: string,
  nextAttemptAt: string | null = null,
): SyncOutboxOperation {
  return {
    documentType: 'mtb-suspension-lab/sync-operation',
    schemaVersion: 1,
    operationId,
    accountId,
    enqueuedAt: now,
    attemptCount: 0,
    nextAttemptAt,
    lastError: null,
    entityType: 'bike-profile',
    action: 'upsert',
    entityId: syntheticSinglePivotProfile.id,
    localRevision: 1,
    baseRemoteRevision: null,
    payload: syntheticSinglePivotProfile,
  }
}

function analysisRunOperation(
  accountId: string,
  operationId: string,
): SyncOutboxOperation {
  const result = createKinematicAnalysisRun(
    syntheticSinglePivotProfile,
    2,
    'config-m-low',
    {
      id: operationId,
      name: 'Outbox test snapshot',
      solverRevision: 'a'.repeat(40),
      sweepDegrees: 10,
      sampleCount: 101,
      createdAt: now,
    },
  )
  if (!result.ok) throw new Error(result.issues.join('; '))

  return {
    documentType: 'mtb-suspension-lab/sync-operation',
    schemaVersion: 1,
    operationId,
    accountId,
    enqueuedAt: now,
    attemptCount: 0,
    nextAttemptAt: null,
    lastError: null,
    entityType: 'analysis-run',
    action: 'create',
    entityId: result.run.id,
    payload: result.run,
  }
}

let repository: IndexedDbSyncRepository

beforeEach(() => {
  repository = new IndexedDbSyncRepository({
    databaseName: 'mtb-suspension-lab-sync-repository-test',
    now: () => now,
  })
})

afterEach(async () => {
  await repository.close()
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase('mtb-suspension-lab-sync-repository-test')
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error ?? new Error('Unable to clean sync test database.'))
    request.onblocked = () => reject(new Error('Sync test database cleanup was blocked.'))
  })
})

describe('IndexedDbSyncRepository', () => {
  it('persists and reads account-scoped metadata without changing domain data', async () => {
    const local = localProfileMetadata()
    const account = syncedProfileMetadata(accountA, 'account-a-bike')
    await repository.putMetadata(local)
    await repository.putMetadata(account)

    expect(await repository.getMetadata(null, 'bike-profile', local.entityId)).toMatchObject({
      accountId: null,
      entityId: local.entityId,
      state: 'local-only',
    })
    expect(await repository.getMetadata(accountA, 'bike-profile', 'account-a-bike')).toMatchObject({
      accountId: accountA,
      remoteRevision: 2,
      state: 'synced',
    })
    expect(await repository.getMetadata(accountB, 'bike-profile', 'account-a-bike')).toBeNull()
    expect(await repository.listMetadata(accountA)).toHaveLength(1)
    expect(await repository.listMetadata(null)).toHaveLength(1)
    expect(validateSyncMetadata(local).valid).toBe(true)
  })

  it('rejects invalid metadata before writing it', async () => {
    const invalid = {
      ...localProfileMetadata(),
      accountId: accountA,
      state: 'synced',
      lastSyncedAt: now,
      remoteRevision: null,
    } as SyncMetadata

    await expect(repository.putMetadata(invalid)).rejects.toBeInstanceOf(InvalidSyncRecordError)
    expect(await repository.listMetadata(accountA)).toHaveLength(0)
  })

  it('enqueues immutable validated operations and rejects duplicate operation IDs', async () => {
    const operation = profileOperation(accountA, 'operation-profile-create')
    expect(await repository.enqueue(operation)).toEqual(operation)
    expect(await repository.getOperation(accountA, operation.operationId)).toEqual(operation)
    await expect(repository.enqueue(operation)).rejects.toBeInstanceOf(
      SyncOperationAlreadyExistsError,
    )
    expect(await repository.listOutbox(accountA)).toEqual([operation])
  })

  it('isolates outbox reads and deletes by account', async () => {
    const opA = profileOperation(accountA, 'operation-a')
    const opB = profileOperation(accountB, 'operation-b')
    await repository.enqueue(opA)
    await repository.enqueue(opB)

    expect(await repository.getOperation(accountB, opA.operationId)).toBeNull()
    expect(await repository.listOutbox(accountA)).toEqual([opA])
    expect(await repository.deleteOperation(accountB, opA.operationId)).toBe(false)
    expect(await repository.getOperation(accountA, opA.operationId)).toEqual(opA)
    expect(await repository.deleteOperation(accountA, opA.operationId)).toBe(true)
  })

  it('filters operations that are not yet due and applies stable enqueue ordering', async () => {
    const first = profileOperation(accountA, 'operation-first')
    const future = {
      ...profileOperation(accountA, 'operation-future', '2026-12-24T00:00:00.000Z'),
      operationId: 'operation-future',
    }
    const second = {
      ...profileOperation(accountA, 'operation-second'),
      operationId: 'operation-second',
      enqueuedAt: '2026-12-23T12:00:01.000Z',
    }
    await repository.enqueue(second)
    await repository.enqueue(future)
    await repository.enqueue(first)

    expect((await repository.listOutbox(accountA, { dueAt: now })).map((item) => item.operationId))
      .toEqual(['operation-first', 'operation-second'])
    expect((await repository.listOutbox(accountA, { dueAt: now, limit: 1 })).map((item) => item.operationId))
      .toEqual(['operation-first'])
  })

  it('updates retry metadata only for the same account and entity', async () => {
    const operation = profileOperation(accountA, 'operation-retry')
    await repository.enqueue(operation)
    const retried = {
      ...operation,
      attemptCount: 1,
      nextAttemptAt: '2026-12-23T12:05:00.000Z',
      lastError: { code: 'network-timeout', message: 'No response from the server.' },
    }
    await repository.updateOperation(retried)
    expect(await repository.listOutbox(accountA, { dueAt: now })).toHaveLength(0)

    await expect(repository.updateOperation({
      ...retried,
      accountId: accountB,
    })).rejects.toThrow('not found for the requested account')
    expect(await repository.getOperation(accountA, operation.operationId)).toEqual(retried)
  })

  it('stores create-only AnalysisRun operations after validating the full snapshot', async () => {
    const operation = analysisRunOperation(accountA, 'analysis-run-outbox-create')
    await repository.enqueue(operation)
    expect(await repository.getOperation(accountA, operation.operationId)).toEqual(operation)
    expect(await repository.listOutbox(accountA)).toEqual([operation])
  })

  it('deletes metadata only within the requested account/entity namespace', async () => {
    await repository.putMetadata(syncedProfileMetadata(accountA, 'same-bike-id'))
    await repository.putMetadata(syncedProfileMetadata(accountB, 'same-bike-id'))

    expect(await repository.deleteMetadata(accountB, 'bike-profile', 'same-bike-id')).toBe(true)
    expect(await repository.getMetadata(accountA, 'bike-profile', 'same-bike-id')).not.toBeNull()
    expect(await repository.getMetadata(accountB, 'bike-profile', 'same-bike-id')).toBeNull()
  })
})
