import { describe, expect, it } from 'vitest'
import { createKinematicAnalysisRun } from './analysisRun'
import {
  syncEntityKey,
  syncOperationKey,
  validateSyncConflictRecord,
  validateSyncMetadata,
  validateSyncOutboxOperation,
  type SyncMetadata,
  type SyncOutboxOperation,
} from './sync'
import { syntheticSinglePivotProfile } from './fixtures/syntheticBikeProfiles'

const timestamp = '2026-12-22T10:00:00.000Z'
const accountA = '123e4567-e89b-12d3-a456-426614174000'

const localProfileMetadata: SyncMetadata = {
  accountId: null,
  entityType: 'bike-profile',
  entityId: syntheticSinglePivotProfile.id,
  localRevision: 1,
  remoteRevision: null,
  state: 'local-only',
  lastSyncedAt: null,
  updatedAt: timestamp,
  lastError: null,
}

const makeRun = (id = 'sync-analysis-run') => {
  const result = createKinematicAnalysisRun(
    syntheticSinglePivotProfile,
    2,
    'config-m-low',
    {
      id,
      name: 'Sync outbox fixture',
      solverRevision: 'a'.repeat(40),
      sweepDegrees: 10,
      sampleCount: 101,
      createdAt: timestamp,
    },
  )
  if (!result.ok) throw new Error(result.issues.join('; '))
  return result.run
}

const makeOperationBase = (operationId: string) => ({
  documentType: 'mtb-suspension-lab/sync-operation' as const,
  schemaVersion: 1 as const,
  operationId,
  accountId: accountA,
  enqueuedAt: timestamp,
  attemptCount: 0,
  nextAttemptAt: null,
  lastError: null,
})

describe('account-scoped sync contracts', () => {
  it('validates Bike Profile conflict snapshots and requires an explicit remote null or document', () => {
    const conflict = {
      documentType: 'mtb-suspension-lab/sync-conflict',
      schemaVersion: 1,
      conflictId: 'profile-conflict-1',
      accountId: accountA,
      entityType: 'bike-profile',
      entityId: syntheticSinglePivotProfile.id,
      operationId: 'profile-operation-1',
      detectedAt: timestamp,
      baseRemoteRevision: null,
      observedRemoteRevision: 3,
      localPayload: syntheticSinglePivotProfile,
      remotePayload: {
        ...syntheticSinglePivotProfile,
        name: 'Remote version',
      },
      reason: 'The remote profile changed independently.',
      resolutionState: 'unresolved',
    }
    expect(validateSyncConflictRecord(conflict).valid).toBe(true)

    const missingRemote = { ...conflict } as Record<string, unknown>
    delete missingRemote.remotePayload
    expect(validateSyncConflictRecord(missingRemote).valid).toBe(false)

    const mismatchedRemote = {
      ...conflict,
      remotePayload: { ...syntheticSinglePivotProfile, id: 'different-bike-id' },
    }
    const result = validateSyncConflictRecord(mismatchedRemote)
    expect(result.valid).toBe(false)
    expect(result.issues.some((item) => item.path === 'remotePayload.id')).toBe(true)
  })

  it('validates immutable AnalysisRun conflicts and rejects revision metadata', () => {
    const run = makeRun('conflict-analysis-run')
    const conflict = {
      documentType: 'mtb-suspension-lab/sync-conflict',
      schemaVersion: 1,
      conflictId: 'analysis-conflict-1',
      accountId: accountA,
      entityType: 'analysis-run',
      entityId: run.id,
      operationId: 'analysis-operation-1',
      detectedAt: timestamp,
      baseRemoteRevision: null,
      observedRemoteRevision: null,
      localPayload: run,
      remotePayload: { ...run, name: 'Remote immutable snapshot' },
      reason: 'A different immutable snapshot already exists.',
      resolutionState: 'unresolved',
    }
    expect(validateSyncConflictRecord(conflict).valid).toBe(true)

    const invalid = {
      ...conflict,
      observedRemoteRevision: 2,
    }
    const result = validateSyncConflictRecord(invalid)
    expect(result.valid).toBe(false)
    expect(result.issues.some((item) => item.path === '  it('accepts an unclaimed local profile without assigning it to an account', () => {
    expect(validateSyncMetadata(localProfileMetadata)).toMatchObject({
      valid: true,
      value: localProfileMetadata,
    })
  })

  it('refuses an unclaimed profile that claims it is pending upload', () => {
    const invalid = {
      ...localProfileMetadata,
      state: 'pending-upload',
    }
    const result = validateSyncMetadata(invalid)
    expect(result.valid).toBe(false)
    expect(result.issues.some((item) => item.path === 'accountId')).toBe(true)
  })

  it('requires profile revisions and forbids revisions on immutable AnalysisRuns', () => {
    const missingProfileRevision = validateSyncMetadata({
      ...localProfileMetadata,
      localRevision: null,
    })
    expect(missingProfileRevision.valid).toBe(false)

    const invalidAnalysisRun = validateSyncMetadata({
      ...localProfileMetadata,
      entityType: 'analysis-run',
      localRevision: 1,
    })
    expect(invalidAnalysisRun.valid).toBe(false)
  })

  it('allows an account-owned profile tombstone to wait for its create acknowledgement', () => {
    const result = validateSyncMetadata({
      ...localProfileMetadata,
      accountId: accountA,
      state: 'pending-delete',
      remoteRevision: null,
    })
    expect(result.valid).toBe(true)
    expect(result.value?.state).toBe('pending-delete')
    expect(result.value?.remoteRevision).toBeNull()
  })

  it('accepts a synchronized profile only with an owner, remote revision and timestamp', () => {
    const synced: SyncMetadata = {
      ...localProfileMetadata,
      accountId: accountA,
      remoteRevision: 4,
      state: 'synced',
      lastSyncedAt: timestamp,
    }
    expect(validateSyncMetadata(synced).valid).toBe(true)
  })

  it('namespaces cache metadata by account, entity type and entity ID', () => {
    const otherAccount = { ...localProfileMetadata, accountId: 'another-account' }
    const analysisRun = {
      ...localProfileMetadata,
      entityType: 'analysis-run' as const,
    }
    expect(syncEntityKey(localProfileMetadata)).not.toBe(syncEntityKey(otherAccount))
    expect(syncEntityKey(localProfileMetadata)).not.toBe(syncEntityKey(analysisRun))
  })

  it('validates immutable profile payload snapshots for create and revision-based update', () => {
    const create: SyncOutboxOperation = {
      ...makeOperationBase('profile-create'),
      entityType: 'bike-profile',
      action: 'upsert',
      entityId: syntheticSinglePivotProfile.id,
      localRevision: 1,
      baseRemoteRevision: null,
      payload: syntheticSinglePivotProfile,
    }
    expect(validateSyncOutboxOperation(create).valid).toBe(true)

    const update: SyncOutboxOperation = {
      ...create,
      operationId: 'profile-update',
      localRevision: 2,
      baseRemoteRevision: 4,
    }
    expect(validateSyncOutboxOperation(update).valid).toBe(true)

    const mismatched: SyncOutboxOperation = {
      ...create,
      operationId: 'profile-wrong-id',
      entityId: 'different-bike-id',
    }
    expect(validateSyncOutboxOperation(mismatched).valid).toBe(false)
  })

  it('allows a profile delete tombstone to wait for a queued profile create', () => {
    const waitingDelete: SyncOutboxOperation = {
      ...makeOperationBase('profile-delete-waiting'),
      entityType: 'bike-profile',
      action: 'delete',
      entityId: syntheticSinglePivotProfile.id,
      baseRemoteRevision: null,
    }
    expect(validateSyncOutboxOperation(waitingDelete).valid).toBe(true)
  })

  it('validates create-only AnalysisRun outbox payloads and delete IDs', () => {
    const run = makeRun()
    const create: SyncOutboxOperation = {
      ...makeOperationBase('analysis-create'),
      entityType: 'analysis-run',
      action: 'create',
      entityId: run.id,
      payload: run,
    }
    expect(validateSyncOutboxOperation(create).valid).toBe(true)
    expect(syncOperationKey(create)).toBe('analysis-create')

    const deleteRun: SyncOutboxOperation = {
      ...makeOperationBase('analysis-delete'),
      entityType: 'analysis-run',
      action: 'delete',
      entityId: run.id,
    }
    expect(validateSyncOutboxOperation(deleteRun).valid).toBe(true)
  })

  it('rejects an AnalysisRun outbox payload with a mismatched ID or invalid snapshot', () => {
    const run = makeRun()
    const invalid = {
      ...makeOperationBase('analysis-invalid'),
      entityType: 'analysis-run',
      action: 'create',
      entityId: 'another-run',
      payload: run,
    }
    expect(validateSyncOutboxOperation(invalid).valid).toBe(false)

    const invalidPayload = {
      ...makeOperationBase('analysis-invalid-payload'),
      entityType: 'analysis-run',
      action: 'create',
      entityId: run.id,
      payload: { ...run, schemaVersion: 99 },
    }
    expect(validateSyncOutboxOperation(invalidPayload).valid).toBe(false)
  })
})
)).toBe(true)
  })

  it('accepts an unclaimed local profile without assigning it to an account', () => {
    expect(validateSyncMetadata(localProfileMetadata)).toMatchObject({
      valid: true,
      value: localProfileMetadata,
    })
  })

  it('refuses an unclaimed profile that claims it is pending upload', () => {
    const invalid = {
      ...localProfileMetadata,
      state: 'pending-upload',
    }
    const result = validateSyncMetadata(invalid)
    expect(result.valid).toBe(false)
    expect(result.issues.some((item) => item.path === 'accountId')).toBe(true)
  })

  it('requires profile revisions and forbids revisions on immutable AnalysisRuns', () => {
    const missingProfileRevision = validateSyncMetadata({
      ...localProfileMetadata,
      localRevision: null,
    })
    expect(missingProfileRevision.valid).toBe(false)

    const invalidAnalysisRun = validateSyncMetadata({
      ...localProfileMetadata,
      entityType: 'analysis-run',
      localRevision: 1,
    })
    expect(invalidAnalysisRun.valid).toBe(false)
  })

  it('allows an account-owned profile tombstone to wait for its create acknowledgement', () => {
    const result = validateSyncMetadata({
      ...localProfileMetadata,
      accountId: accountA,
      state: 'pending-delete',
      remoteRevision: null,
    })
    expect(result.valid).toBe(true)
    expect(result.value?.state).toBe('pending-delete')
    expect(result.value?.remoteRevision).toBeNull()
  })

  it('accepts a synchronized profile only with an owner, remote revision and timestamp', () => {
    const synced: SyncMetadata = {
      ...localProfileMetadata,
      accountId: accountA,
      remoteRevision: 4,
      state: 'synced',
      lastSyncedAt: timestamp,
    }
    expect(validateSyncMetadata(synced).valid).toBe(true)
  })

  it('namespaces cache metadata by account, entity type and entity ID', () => {
    const otherAccount = { ...localProfileMetadata, accountId: 'another-account' }
    const analysisRun = {
      ...localProfileMetadata,
      entityType: 'analysis-run' as const,
    }
    expect(syncEntityKey(localProfileMetadata)).not.toBe(syncEntityKey(otherAccount))
    expect(syncEntityKey(localProfileMetadata)).not.toBe(syncEntityKey(analysisRun))
  })

  it('validates immutable profile payload snapshots for create and revision-based update', () => {
    const create: SyncOutboxOperation = {
      ...makeOperationBase('profile-create'),
      entityType: 'bike-profile',
      action: 'upsert',
      entityId: syntheticSinglePivotProfile.id,
      localRevision: 1,
      baseRemoteRevision: null,
      payload: syntheticSinglePivotProfile,
    }
    expect(validateSyncOutboxOperation(create).valid).toBe(true)

    const update: SyncOutboxOperation = {
      ...create,
      operationId: 'profile-update',
      localRevision: 2,
      baseRemoteRevision: 4,
    }
    expect(validateSyncOutboxOperation(update).valid).toBe(true)

    const mismatched: SyncOutboxOperation = {
      ...create,
      operationId: 'profile-wrong-id',
      entityId: 'different-bike-id',
    }
    expect(validateSyncOutboxOperation(mismatched).valid).toBe(false)
  })

  it('allows a profile delete tombstone to wait for a queued profile create', () => {
    const waitingDelete: SyncOutboxOperation = {
      ...makeOperationBase('profile-delete-waiting'),
      entityType: 'bike-profile',
      action: 'delete',
      entityId: syntheticSinglePivotProfile.id,
      baseRemoteRevision: null,
    }
    expect(validateSyncOutboxOperation(waitingDelete).valid).toBe(true)
  })

  it('validates create-only AnalysisRun outbox payloads and delete IDs', () => {
    const run = makeRun()
    const create: SyncOutboxOperation = {
      ...makeOperationBase('analysis-create'),
      entityType: 'analysis-run',
      action: 'create',
      entityId: run.id,
      payload: run,
    }
    expect(validateSyncOutboxOperation(create).valid).toBe(true)
    expect(syncOperationKey(create)).toBe('analysis-create')

    const deleteRun: SyncOutboxOperation = {
      ...makeOperationBase('analysis-delete'),
      entityType: 'analysis-run',
      action: 'delete',
      entityId: run.id,
    }
    expect(validateSyncOutboxOperation(deleteRun).valid).toBe(true)
  })

  it('rejects an AnalysisRun outbox payload with a mismatched ID or invalid snapshot', () => {
    const run = makeRun()
    const invalid = {
      ...makeOperationBase('analysis-invalid'),
      entityType: 'analysis-run',
      action: 'create',
      entityId: 'another-run',
      payload: run,
    }
    expect(validateSyncOutboxOperation(invalid).valid).toBe(false)

    const invalidPayload = {
      ...makeOperationBase('analysis-invalid-payload'),
      entityType: 'analysis-run',
      action: 'create',
      entityId: run.id,
      payload: { ...run, schemaVersion: 99 },
    }
    expect(validateSyncOutboxOperation(invalidPayload).valid).toBe(false)
  })
})
