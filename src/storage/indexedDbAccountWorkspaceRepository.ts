import {
  validateBikeProfile,
  type BikeProfileDocument,
} from '../domain/bikeProfile'
import {
  validateKinematicAnalysisRun,
  type KinematicAnalysisRunDocument,
} from '../domain/analysisRun'
import {
  BikeProfileRevisionConflictError,
  InvalidBikeProfileRecordError,
} from './bikeProfileRepository'
import {
  AnalysisRunAlreadyExistsError,
  InvalidAnalysisRunRecordError,
} from './analysisRunRepository'
import {
  syncEntityKey,
  validateSyncMetadata,
  validateSyncOutboxOperation,
  validateSyncConflictRecord,
} from '../domain/sync'
import type {
  SyncErrorSnapshot,
  SyncMetadata,
  SyncOutboxOperation,
  SyncConflictRecord,
  SyncState,
  SyncEntityType,
} from '../domain/sync'
import { openWorkspaceDatabase, WORKSPACE_DATABASE_NAME, WORKSPACE_STORES } from './workspaceDatabase'

interface AccountBikeProfileRecord {
  readonly id: string
  readonly accountId: string
  readonly entityId: string
  readonly profile: BikeProfileDocument
  readonly revision: number
  readonly savedAt: string
}

interface AccountAnalysisRunRecord {
  readonly id: string
  readonly accountId: string
  readonly entityId: string
  readonly run: KinematicAnalysisRunDocument
  readonly savedAt: string
}

interface StoredSyncMetadata {
  readonly id: string
  readonly metadata: SyncMetadata
}

interface StoredSyncOperation {
  readonly id: string
  readonly operation: SyncOutboxOperation
}

interface StoredSyncConflict {
  readonly id: string
  readonly conflict: SyncConflictRecord
}

export interface AccountStoredBikeProfile {
  readonly accountId: string
  readonly profile: BikeProfileDocument
  readonly revision: number
  readonly savedAt: string
  readonly sync: SyncMetadata
}

export interface AccountStoredAnalysisRun {
  readonly accountId: string
  readonly run: KinematicAnalysisRunDocument
  readonly savedAt: string
  readonly sync: SyncMetadata
}

export type SyncFailureKind = 'transient' | 'conflict' | 'blocked'

export class AccountWorkspaceDependencyError extends Error {
  constructor(
    readonly entityType: SyncEntityType,
    readonly entityId: string,
    message: string,
  ) {
    super(message)
    this.name = 'AccountWorkspaceDependencyError'
  }
}

export class AccountWorkspaceConflictError extends Error {
  constructor(readonly entityType: SyncEntityType, readonly entityId: string) {
    super('Sync conflict or blocked state must be resolved before editing: ' + entityType + '/' + entityId)
    this.name = 'AccountWorkspaceConflictError'
  }
}

export class AccountWorkspaceRecordNotFoundError extends Error {
  constructor(
    readonly entityType: SyncEntityType,
    readonly entityId: string,
  ) {
    super('Account workspace record not found: ' + entityType + '/' + entityId)
    this.name = 'AccountWorkspaceRecordNotFoundError'
  }
}

export interface IndexedDbAccountWorkspaceOptions {
  readonly databaseName?: string
  readonly idFactory?: (prefix: string) => string
}

const cloneJson = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

const defaultIdFactory = (prefix: string) => {
  const randomId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2)
  return prefix + '-' + randomId
}

function profileCacheKey(accountId: string, profileId: string): string {
  return JSON.stringify([accountId, 'bike-profile', profileId])
}

function analysisCacheKey(accountId: string, runId: string): string {
  return JSON.stringify([accountId, 'analysis-run', runId])
}

function metadataKey(accountId: string, entityType: SyncEntityType, entityId: string): string {
  return syncEntityKey({
    accountId,
    entityType,
    entityId,
    localRevision: entityType === 'bike-profile' ? 1 : null,
    remoteRevision: null,
    state: 'local-only',
    lastSyncedAt: null,
    updatedAt: new Date(0).toISOString(),
    lastError: null,
  })
}

function metadataMatches(
  metadata: SyncMetadata,
  accountId: string,
  entityType: SyncEntityType,
  entityId: string,
): boolean {
  return metadata.accountId === accountId &&
    metadata.entityType === entityType &&
    metadata.entityId === entityId
}

const INDEX_UPPER_BOUND = String.fromCharCode(0xffff)

function outboxAccountRange(accountId: string): IDBKeyRange {
  return IDBKeyRange.bound([accountId, ''], [accountId, INDEX_UPPER_BOUND])
}

function metadataAccountRange(accountId: string): IDBKeyRange {
  return IDBKeyRange.bound(
    [accountId, '', ''],
    [accountId, INDEX_UPPER_BOUND, INDEX_UPPER_BOUND],
  )
}

function accountEntityRange(accountId: string): IDBKeyRange {
  return IDBKeyRange.bound([accountId, ''], [accountId, INDEX_UPPER_BOUND])
}

function requireAccountId(accountId: string): void {
  if (typeof accountId !== 'string' || accountId.trim().length === 0) {
    throw new TypeError('An authenticated non-empty account ID is required.')
  }
}

function decodeAccountBikeProfileRecord(
  value: unknown,
  expectedAccountId: string,
): AccountBikeProfileRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new InvalidBikeProfileRecordError('unknown', [
      { path: '$', message: 'Expected an account-scoped Bike Profile cache record.' },
    ])
  }
  const row = value as Record<string, unknown>
  const validation = validateBikeProfile(row.profile)
  const profile = row.profile as Record<string, unknown> | null
  if (
    !validation.valid ||
    typeof row.id !== 'string' ||
    row.accountId !== expectedAccountId ||
    typeof row.entityId !== 'string' ||
    !profile ||
    profile.id !== row.entityId ||
    row.id !== profileCacheKey(expectedAccountId, row.entityId) ||
    !Number.isInteger(row.revision) ||
    typeof row.revision !== 'number' ||
    row.revision < 1 ||
    typeof row.savedAt !== 'string' ||
    !Number.isFinite(Date.parse(row.savedAt))
  ) {
    throw new InvalidBikeProfileRecordError(
      typeof row.entityId === 'string' ? row.entityId : 'unknown',
      validation.issues.length > 0
        ? validation.issues
        : [{ path: '$', message: 'Account Bike Profile cache row is inconsistent.' }],
    )
  }
  return row as unknown as AccountBikeProfileRecord
}

function decodeAccountBikeProfile(
  value: unknown,
  syncValue: unknown,
  expectedAccountId: string,
): AccountStoredBikeProfile {
  const row = decodeAccountBikeProfileRecord(value, expectedAccountId)
  const syncValidation = validateSyncMetadata(syncValue)
  if (
    !syncValidation.valid ||
    !syncValidation.value ||
    syncValidation.value.accountId !== expectedAccountId ||
    syncValidation.value.entityType !== 'bike-profile' ||
    syncValidation.value.entityId !== row.entityId ||
    syncValidation.value.localRevision !== row.revision
  ) {
    throw new InvalidBikeProfileRecordError(row.entityId, [
      { path: '$', message: 'Bike Profile cache and sync metadata do not match.' },
    ])
  }
  return {
    accountId: expectedAccountId,
    profile: row.profile,
    revision: row.revision,
    savedAt: row.savedAt,
    sync: syncValidation.value,
  }
}

function decodeAccountAnalysisRunRecord(
  value: unknown,
  expectedAccountId: string,
): AccountAnalysisRunRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new InvalidAnalysisRunRecordError('unknown', [
      { path: '$', message: 'Expected an account-scoped AnalysisRun cache record.' },
    ])
  }
  const row = value as Record<string, unknown>
  const validation = validateKinematicAnalysisRun(row.run)
  const run = row.run as Record<string, unknown> | null
  if (
    !validation.valid ||
    typeof row.id !== 'string' ||
    row.accountId !== expectedAccountId ||
    typeof row.entityId !== 'string' ||
    !run ||
    run.id !== row.entityId ||
    row.id !== analysisCacheKey(expectedAccountId, row.entityId) ||
    typeof row.savedAt !== 'string' ||
    !Number.isFinite(Date.parse(row.savedAt))
  ) {
    throw new InvalidAnalysisRunRecordError(
      typeof row.entityId === 'string' ? row.entityId : 'unknown',
      validation.issues.length > 0
        ? validation.issues
        : [{ path: '$', message: 'Account AnalysisRun cache row is inconsistent.' }],
    )
  }
  return row as unknown as AccountAnalysisRunRecord
}

function decodeAccountAnalysisRun(
  value: unknown,
  syncValue: unknown,
  expectedAccountId: string,
): AccountStoredAnalysisRun {
  const row = decodeAccountAnalysisRunRecord(value, expectedAccountId)
  const syncValidation = validateSyncMetadata(syncValue)
  if (
    !syncValidation.valid ||
    !syncValidation.value ||
    syncValidation.value.accountId !== expectedAccountId ||
    syncValidation.value.entityType !== 'analysis-run' ||
    syncValidation.value.entityId !== row.entityId ||
    syncValidation.value.localRevision !== null ||
    syncValidation.value.remoteRevision !== null
  ) {
    throw new InvalidAnalysisRunRecordError(row.entityId, [
      { path: '$', message: 'AnalysisRun cache and sync metadata do not match.' },
    ])
  }
  return {
    accountId: expectedAccountId,
    run: row.run,
    savedAt: row.savedAt,
    sync: syncValidation.value,
  }
}

function makeSyncMetadata(input: SyncMetadata): SyncMetadata {
  const result = validateSyncMetadata(input)
  if (!result.valid || !result.value) {
    throw new TypeError('Invalid sync metadata: ' + result.issues.map((item) =>
      item.path + ' ' + item.message,
    ).join('; '))
  }
  return result.value
}

function validateOperation(operation: SyncOutboxOperation): SyncOutboxOperation {
  const result = validateSyncOutboxOperation(operation)
  if (!result.valid || !result.value) {
    throw new TypeError('Invalid sync outbox operation: ' + result.issues.map((item) =>
      item.path + ' ' + item.message,
    ).join('; '))
  }
  return result.value
}

function makeOperationId(factory: (prefix: string) => string): string {
  return factory('sync')
}

function isMatchingOperation(
  operation: SyncOutboxOperation,
  accountId: string,
  entityType: SyncEntityType,
  entityId: string,
): boolean {
  return operation.accountId === accountId &&
    operation.entityType === entityType &&
    operation.entityId === entityId
}

function operationPriority(operation: SyncOutboxOperation): number {
  if (operation.entityType === 'bike-profile' && operation.action === 'upsert') return 0
  if (operation.entityType === 'analysis-run' && operation.action === 'create') return 1
  if (operation.entityType === 'analysis-run' && operation.action === 'delete') return 2
  return 3
}

export class IndexedDbAccountWorkspaceRepository {
  private databasePromise: Promise<IDBDatabase> | null = null
  private readonly databaseName: string
  private readonly idFactory: (prefix: string) => string

  constructor(options: IndexedDbAccountWorkspaceOptions = {}) {
    this.databaseName = options.databaseName ?? WORKSPACE_DATABASE_NAME
    this.idFactory = options.idFactory ?? defaultIdFactory
  }

  private openDatabase(): Promise<IDBDatabase> {
    if (this.databasePromise) return this.databasePromise
    this.databasePromise = openWorkspaceDatabase(this.databaseName)
    return this.databasePromise
  }

  /**
   * Account-owned Bike Profile writes, metadata and an immutable outbox
   * payload are committed in one IndexedDB transaction.
   */
  async saveBikeProfile(
    profile: BikeProfileDocument,
    expectedLocalRevision: number | null,
    accountId: string,
  ): Promise<AccountStoredBikeProfile> {
    requireAccountId(accountId)
    const validation = validateBikeProfile(profile)
    if (!validation.valid) {
      throw new InvalidBikeProfileRecordError(profile.id || 'unknown', validation.issues)
    }
    if (expectedLocalRevision !== null &&
      (!Number.isInteger(expectedLocalRevision) || expectedLocalRevision < 1)) {
      throw new RangeError('Expected local revision must be null or a positive integer.')
    }

    const database = await this.openDatabase()
    const profileKey = profileCacheKey(accountId, profile.id)
    const metaId = metadataKey(accountId, 'bike-profile', profile.id)
    const now = new Date().toISOString()
    const operationId = makeOperationId(this.idFactory)

    return new Promise((resolve, reject) => {
      const transaction = database.transaction([
        WORKSPACE_STORES.accountBikeProfiles,
        WORKSPACE_STORES.syncMetadata,
        WORKSPACE_STORES.syncOutbox,
      ], 'readwrite')
      const profiles = transaction.objectStore(WORKSPACE_STORES.accountBikeProfiles)
      const metadataStore = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
      const outbox = transaction.objectStore(WORKSPACE_STORES.syncOutbox)

      const profileRequest = profiles.get(profileKey)
      const metadataRequest = metadataStore.get(metaId)
      const outboxRequest = outbox.index('by-account-enqueued').getAll(outboxAccountRange(accountId))

      let pending = 3
      let existingProfile: AccountBikeProfileRecord | null = null
      let existingMetadata: SyncMetadata | null = null
      let existingOperations: StoredSyncOperation[] = []
      let result: AccountStoredBikeProfile | null = null
      let failure: Error | null = null
      let writesStarted = false

      const fail = (error: Error) => {
        if (failure) return
        failure = error
        try { transaction.abort() } catch { /* transaction may already be inactive */ }
      }

      const maybeWrite = () => {
        if (pending !== 0 || writesStarted || failure) return
        writesStarted = true

        const actualRevision = existingProfile?.revision ?? null
        if (actualRevision !== expectedLocalRevision) {
          fail(new BikeProfileRevisionConflictError(
            profile.id,
            expectedLocalRevision,
            actualRevision,
          ))
          return
        }

        if (existingMetadata && existingMetadata.accountId !== accountId) {
          fail(new Error('Account ownership mismatch in local sync metadata.'))
          return
        }
        if (existingMetadata?.state === 'conflict' || existingMetadata?.state === 'blocked' ||
          existingMetadata?.state === 'pending-delete') {
          fail(new AccountWorkspaceConflictError('bike-profile', profile.id))
          return
        }

        const localRevision = actualRevision === null ? 1 : actualRevision + 1
        const remoteRevision = existingMetadata?.remoteRevision ?? null
        const storedAt = now
        const operation: SyncOutboxOperation = validateOperation({
          documentType: 'mtb-suspension-lab/sync-operation',
          schemaVersion: 1,
          operationId,
          accountId,
          enqueuedAt: now,
          attemptCount: 0,
          nextAttemptAt: null,
          lastError: null,
          entityType: 'bike-profile',
          action: 'upsert',
          entityId: profile.id,
          localRevision,
          baseRemoteRevision: remoteRevision,
          payload: cloneJson(profile),
        })

        const metadata = makeSyncMetadata({
          accountId,
          entityType: 'bike-profile',
          entityId: profile.id,
          localRevision,
          remoteRevision,
          state: 'pending-upload',
          lastSyncedAt: existingMetadata?.lastSyncedAt ?? null,
          updatedAt: now,
          lastError: null,
        })

        const record: AccountBikeProfileRecord = {
          id: profileKey,
          accountId,
          entityId: profile.id,
          profile: cloneJson(profile),
          revision: localRevision,
          savedAt: storedAt,
        }
        profiles.put(record)
        metadataStore.put({ id: metaId, metadata } satisfies StoredSyncMetadata)

        outbox.add({ id: operationId, operation } satisfies StoredSyncOperation)

        result = {
          accountId,
          profile: record.profile,
          revision: localRevision,
          savedAt: storedAt,
          sync: metadata,
        }
      }

      const complete = () => {
        pending -= 1
        maybeWrite()
      }

      profileRequest.onsuccess = () => {
        const value = profileRequest.result as unknown
        if (value !== undefined) {
          try {
            const decoded = decodeAccountBikeProfileRecord(value, accountId)
            existingProfile = {
              id: profileKey,
              accountId,
              entityId: profile.id,
              profile: decoded.profile,
              revision: decoded.revision,
              savedAt: decoded.savedAt,
            }
          } catch (error) {
            fail(error instanceof Error ? error : new Error(String(error)))
          }
        }
        complete()
      }
      metadataRequest.onsuccess = () => {
        const value = metadataRequest.result as unknown
        if (value !== undefined) {
          const wrapper = value as StoredSyncMetadata
          const metaValidation = validateSyncMetadata(wrapper.metadata)
          if (wrapper.id !== metaId || !metaValidation.valid || !metaValidation.value) {
            fail(new Error('Stored sync metadata failed validation before profile update.'))
          } else {
            existingMetadata = metaValidation.value
          }
        }
        complete()
      }
      outboxRequest.onsuccess = () => {
        const values = outboxRequest.result as unknown[]
        for (const value of values) {
          if (typeof value !== 'object' || value === null || Array.isArray(value)) continue
          const wrapper = value as Record<string, unknown>
          const opValidation = validateSyncOutboxOperation(wrapper.operation)
          if (typeof wrapper.id !== 'string' || !opValidation.valid || !opValidation.value ||
            opValidation.value.operationId !== wrapper.id || opValidation.value.accountId !== accountId) {
            fail(new Error('Stored sync outbox contains a malformed operation.'))
            break
          }
          existingOperations.push({
            id: wrapper.id,
            operation: opValidation.value,
          })
        }
        complete()
      }

      profileRequest.onerror = () => fail(profileRequest.error ?? new Error('Unable to read account Bike Profile.'))
      metadataRequest.onerror = () => fail(metadataRequest.error ?? new Error('Unable to read profile sync metadata.'))
      outboxRequest.onerror = () => fail(outboxRequest.error ?? new Error('Unable to read sync outbox.'))
      transaction.oncomplete = () => {
        if (result) resolve(result)
        else reject(failure ?? new Error('Account profile save completed without a result.'))
      }
      transaction.onerror = () => reject(failure ?? transaction.error ?? new Error('Account profile save failed.'))
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Account profile save was aborted.'))
    })
  }

  /**
   * Deletes a local account-owned profile only when its local revision matches.
   * Remote profiles become tombstones and retain their payload until the
   * server acknowledges a revision-checked delete. Unsynced profiles are
   * removed locally only when no queued AnalysisRun still depends on them.
   */
  async deleteBikeProfile(
    accountId: string,
    profileId: string,
    expectedLocalRevision: number,
  ): Promise<{ readonly pendingRemoteDelete: boolean }> {
    requireAccountId(accountId)
    if (!Number.isInteger(expectedLocalRevision) || expectedLocalRevision < 1) {
      throw new RangeError('Expected local revision must be a positive integer.')
    }
    const database = await this.openDatabase()
    const cacheKey = profileCacheKey(accountId, profileId)
    const metaId = metadataKey(accountId, 'bike-profile', profileId)
    const now = new Date().toISOString()
    const deleteOperationId = makeOperationId(this.idFactory)

    return new Promise((resolve, reject) => {
      const transaction = database.transaction([
        WORKSPACE_STORES.accountBikeProfiles,
        WORKSPACE_STORES.syncMetadata,
        WORKSPACE_STORES.syncOutbox,
      ], 'readwrite')
      const profiles = transaction.objectStore(WORKSPACE_STORES.accountBikeProfiles)
      const metadataStore = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
      const outbox = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
      const profileRequest = profiles.get(cacheKey)
      const metadataRequest = metadataStore.get(metaId)
      const outboxRequest = outbox.index('by-account-enqueued').getAll(outboxAccountRange(accountId))

      let pending = 3
      let profileRecord: AccountBikeProfileRecord | null = null
      let metadata: SyncMetadata | null = null
      let operations: StoredSyncOperation[] = []
      let result: { readonly pendingRemoteDelete: boolean } | null = null
      let failure: Error | null = null
      let writesStarted = false

      const fail = (error: Error) => {
        if (failure) return
        failure = error
        try { transaction.abort() } catch { /* transaction may already be inactive */ }
      }
      const maybeWrite = () => {
        if (pending !== 0 || writesStarted || failure) return
        writesStarted = true
        if (!profileRecord || !metadata) {
          fail(new AccountWorkspaceRecordNotFoundError('bike-profile', profileId))
          return
        }
        if (profileRecord.revision !== expectedLocalRevision) {
          fail(new BikeProfileRevisionConflictError(
            profileId,
            expectedLocalRevision,
            profileRecord.revision,
          ))
          return
        }
        if (metadata.state === 'conflict' || metadata.state === 'blocked') {
          fail(new AccountWorkspaceConflictError('bike-profile', profileId))
          return
        }

        const deleteOperation: SyncOutboxOperation = validateOperation({
          documentType: 'mtb-suspension-lab/sync-operation',
          schemaVersion: 1,
          operationId: deleteOperationId,
          accountId,
          enqueuedAt: now,
          attemptCount: 0,
          nextAttemptAt: null,
          lastError: null,
          entityType: 'bike-profile',
          action: 'delete',
          entityId: profileId,
          baseRemoteRevision: metadata.remoteRevision,
        })
        const tombstone = makeSyncMetadata({
          ...metadata,
          state: 'pending-delete',
          updatedAt: now,
          lastError: null,
        })
        metadataStore.put({ id: metaId, metadata: tombstone } satisfies StoredSyncMetadata)
        for (const item of operations) {
          if (isMatchingOperation(item.operation, accountId, 'bike-profile', profileId) &&
            item.operation.action === 'delete') {
            outbox.delete(item.id)
          }
        }
        outbox.add({ id: deleteOperationId, operation: deleteOperation } satisfies StoredSyncOperation)
        result = { pendingRemoteDelete: true }
      }

      const complete = () => {
        pending -= 1
        maybeWrite()
      }
      profileRequest.onsuccess = () => {
        if (profileRequest.result !== undefined) {
          try {
            const decoded = decodeAccountBikeProfileRecord(profileRequest.result, accountId)
            profileRecord = {
              id: cacheKey,
              accountId,
              entityId: profileId,
              profile: decoded.profile,
              revision: decoded.revision,
              savedAt: decoded.savedAt,
            }
          } catch (error) {
            fail(error instanceof Error ? error : new Error(String(error)))
          }
        }
        complete()
      }
      metadataRequest.onsuccess = () => {
        if (metadataRequest.result !== undefined) {
          const stored = metadataRequest.result as StoredSyncMetadata
          const checked = validateSyncMetadata(stored.metadata)
          if (stored.id !== metaId || !checked.valid || !checked.value) {
            fail(new Error('Bike Profile sync metadata failed validation before deletion.'))
          } else {
            metadata = checked.value
          }
        }
        complete()
      }
      outboxRequest.onsuccess = () => {
        for (const value of outboxRequest.result as unknown[]) {
          if (typeof value !== 'object' || value === null || Array.isArray(value)) continue
          const wrapper = value as Record<string, unknown>
          const checked = validateSyncOutboxOperation(wrapper.operation)
          if (typeof wrapper.id !== 'string' || !checked.valid || !checked.value ||
            checked.value.operationId !== wrapper.id || checked.value.accountId !== accountId) {
            fail(new Error('Stored sync outbox contains a malformed operation.'))
            break
          }
          operations.push({ id: wrapper.id, operation: checked.value })
        }
        complete()
      }
      profileRequest.onerror = () => fail(profileRequest.error ?? new Error('Unable to load Bike Profile before delete.'))
      metadataRequest.onerror = () => fail(metadataRequest.error ?? new Error('Unable to load Bike Profile sync metadata.'))
      outboxRequest.onerror = () => fail(outboxRequest.error ?? new Error('Unable to load sync outbox before delete.'))
      transaction.oncomplete = () => {
        if (result) resolve(result)
        else reject(failure ?? new Error('Bike Profile delete completed without a result.'))
      }
      transaction.onerror = () => reject(failure ?? transaction.error ?? new Error('Bike Profile delete transaction failed.'))
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Bike Profile delete transaction aborted.'))
    })
  }

  async createAnalysisRun(
    run: KinematicAnalysisRunDocument,
    accountId: string,
  ): Promise<AccountStoredAnalysisRun> {
    requireAccountId(accountId)
    const validation = validateKinematicAnalysisRun(run)
    if (!validation.valid) {
      throw new InvalidAnalysisRunRecordError(run.id || 'unknown', validation.issues)
    }

    const database = await this.openDatabase()
    const analysisKey = analysisCacheKey(accountId, run.id)
    const metaId = metadataKey(accountId, 'analysis-run', run.id)
    const now = new Date().toISOString()
    const operationId = makeOperationId(this.idFactory)
    const profileKey = run.source.profileId === null
      ? null
      : profileCacheKey(accountId, run.source.profileId)

    return new Promise((resolve, reject) => {
      const stores = [
        WORKSPACE_STORES.accountAnalysisRuns,
        WORKSPACE_STORES.syncMetadata,
        WORKSPACE_STORES.syncOutbox,
        ...(profileKey ? [WORKSPACE_STORES.accountBikeProfiles] : []),
      ]
      const transaction = database.transaction(stores, 'readwrite')
      const analysisStore = transaction.objectStore(WORKSPACE_STORES.accountAnalysisRuns)
      const metadataStore = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
      const outbox = transaction.objectStore(WORKSPACE_STORES.syncOutbox)

      const analysisRequest = analysisStore.get(analysisKey)
      const metadataRequest = metadataStore.get(metaId)
      const outboxRequest = outbox.index('by-account-enqueued').getAll(outboxAccountRange(accountId))
      const profileRequest = profileKey
        ? transaction.objectStore(WORKSPACE_STORES.accountBikeProfiles).get(profileKey)
        : null
      const sourceMetadataRequest = profileKey
        ? metadataStore.get(metadataKey(accountId, 'bike-profile', run.source.profileId as string))
        : null

      let pending = profileRequest ? 5 : 3
      let existingMetadata: SyncMetadata | null = null
      let existingOperations: StoredSyncOperation[] = []
      let sourceProfileExists = profileKey === null
      let sourceProfileStateAllowsAnalysis = profileKey === null
      let result: AccountStoredAnalysisRun | null = null
      let failure: Error | null = null
      let writesStarted = false

      const fail = (error: Error) => {
        if (failure) return
        failure = error
        try { transaction.abort() } catch { /* transaction may already be inactive */ }
      }

      const maybeWrite = () => {
        if (pending !== 0 || writesStarted || failure) return
        writesStarted = true

        if (!sourceProfileExists || !sourceProfileStateAllowsAnalysis) {
          fail(new AccountWorkspaceDependencyError(
            'bike-profile',
            run.source.profileId ?? 'unknown',
            'An AnalysisRun can only be queued under an account after its source Bike Profile has been explicitly added to that account workspace.',
          ))
          return
        }

        if (existingMetadata) {
          fail(new AnalysisRunAlreadyExistsError(run.id))
          return
        }

        const operation: SyncOutboxOperation = validateOperation({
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
          entityId: run.id,
          payload: cloneJson(run),
        })

        const metadata = makeSyncMetadata({
          accountId,
          entityType: 'analysis-run',
          entityId: run.id,
          localRevision: null,
          remoteRevision: null,
          state: 'pending-upload',
          lastSyncedAt: null,
          updatedAt: now,
          lastError: null,
        })
        const record: AccountAnalysisRunRecord = {
          id: analysisKey,
          accountId,
          entityId: run.id,
          run: cloneJson(run),
          savedAt: now,
        }

        analysisStore.add(record)
        metadataStore.add({ id: metaId, metadata } satisfies StoredSyncMetadata)
        for (const item of existingOperations) {
          if (isMatchingOperation(item.operation, accountId, 'analysis-run', run.id)) {
            outbox.delete(item.id)
          }
        }
        outbox.add({ id: operationId, operation } satisfies StoredSyncOperation)

        result = {
          accountId,
          run: record.run,
          savedAt: record.savedAt,
          sync: metadata,
        }
      }

      const complete = () => {
        pending -= 1
        maybeWrite()
      }

      analysisRequest.onsuccess = () => {
        if (analysisRequest.result !== undefined) {
          fail(new AnalysisRunAlreadyExistsError(run.id))
        }
        complete()
      }
      metadataRequest.onsuccess = () => {
        const value = metadataRequest.result as unknown
        if (value !== undefined) {
          const wrapper = value as StoredSyncMetadata
          const metaValidation = validateSyncMetadata(wrapper.metadata)
          if (wrapper.id !== metaId || !metaValidation.valid || !metaValidation.value) {
            fail(new Error('Stored sync metadata failed validation before AnalysisRun creation.'))
          } else {
            existingMetadata = metaValidation.value
          }
        }
        complete()
      }
      outboxRequest.onsuccess = () => {
        for (const value of outboxRequest.result as unknown[]) {
          if (typeof value !== 'object' || value === null || Array.isArray(value)) continue
          const wrapper = value as Record<string, unknown>
          const opValidation = validateSyncOutboxOperation(wrapper.operation)
          if (
            typeof wrapper.id !== 'string' ||
            !opValidation.valid ||
            !opValidation.value ||
            opValidation.value.operationId !== wrapper.id ||
            opValidation.value.accountId !== accountId
          ) {
            fail(new Error('Stored sync outbox contains a malformed operation.'))
            break
          }
          existingOperations.push({ id: wrapper.id, operation: opValidation.value })
        }
        complete()
      }
      if (profileRequest) {
        profileRequest.onsuccess = () => {
          if (profileRequest.result !== undefined) {
            try {
              const sourceProfile = decodeAccountBikeProfileRecord(profileRequest.result, accountId)
              sourceProfileExists = sourceProfile.entityId === run.source.profileId &&
                profileKey === profileCacheKey(accountId, sourceProfile.entityId)
            } catch (error) {
              fail(error instanceof Error ? error : new Error(String(error)))
            }
          }
          complete()
        }
        profileRequest.onerror = () => fail(
          profileRequest.error ?? new Error('Unable to verify AnalysisRun source Bike Profile.'),
        )
      }
      if (sourceMetadataRequest) {
        sourceMetadataRequest.onsuccess = () => {
          if (sourceMetadataRequest.result !== undefined) {
            const stored = sourceMetadataRequest.result as StoredSyncMetadata
            const checked = validateSyncMetadata(stored.metadata)
            sourceProfileStateAllowsAnalysis = stored.id === metadataKey(
              accountId,
              'bike-profile',
              run.source.profileId as string,
            ) && checked.valid && !!checked.value &&
              metadataMatches(checked.value, accountId, 'bike-profile', run.source.profileId as string) &&
              checked.value.state !== 'pending-delete' &&
              checked.value.state !== 'conflict' &&
              checked.value.state !== 'blocked'
          }
          complete()
        }
        sourceMetadataRequest.onerror = () => fail(
          sourceMetadataRequest.error ?? new Error('Unable to verify source Bike Profile sync state.'),
        )
      }

      analysisRequest.onerror = () => fail(analysisRequest.error ?? new Error('Unable to check duplicate AnalysisRun.'))
      metadataRequest.onerror = () => fail(metadataRequest.error ?? new Error('Unable to read AnalysisRun sync metadata.'))
      outboxRequest.onerror = () => fail(outboxRequest.error ?? new Error('Unable to read sync outbox.'))
      transaction.oncomplete = () => {
        if (result) resolve(result)
        else reject(failure ?? new Error('Account AnalysisRun creation completed without a result.'))
      }
      transaction.onerror = () => reject(failure ?? transaction.error ?? new Error('Account AnalysisRun creation failed.'))
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Account AnalysisRun creation was aborted.'))
    })
  }

  /**
   * AnalysisRun snapshots are immutable. A never-uploaded run can be removed
   * locally by cancelling its create operation; a previously synchronized
   * run becomes a tombstone until the server confirms deletion.
   */
  async deleteAnalysisRun(
    accountId: string,
    runId: string,
  ): Promise<{ readonly pendingRemoteDelete: boolean }> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    const cacheKey = analysisCacheKey(accountId, runId)
    const metaId = metadataKey(accountId, 'analysis-run', runId)
    const now = new Date().toISOString()
    const operationId = makeOperationId(this.idFactory)

    return new Promise((resolve, reject) => {
      const transaction = database.transaction([
        WORKSPACE_STORES.accountAnalysisRuns,
        WORKSPACE_STORES.syncMetadata,
        WORKSPACE_STORES.syncOutbox,
      ], 'readwrite')
      const analyses = transaction.objectStore(WORKSPACE_STORES.accountAnalysisRuns)
      const metadataStore = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
      const outbox = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
      const analysisRequest = analyses.get(cacheKey)
      const metadataRequest = metadataStore.get(metaId)
      const outboxRequest = outbox.index('by-account-enqueued').getAll(outboxAccountRange(accountId))

      let pending = 3
      let analysisRecord: AccountAnalysisRunRecord | null = null
      let metadata: SyncMetadata | null = null
      let operations: StoredSyncOperation[] = []
      let result: { readonly pendingRemoteDelete: boolean } | null = null
      let failure: Error | null = null
      let writesStarted = false

      const fail = (error: Error) => {
        if (failure) return
        failure = error
        try { transaction.abort() } catch { /* transaction may already be inactive */ }
      }
      const maybeWrite = () => {
        if (pending !== 0 || writesStarted || failure) return
        writesStarted = true
        if (!analysisRecord || !metadata) {
          fail(new AccountWorkspaceRecordNotFoundError('analysis-run', runId))
          return
        }
        if (metadata.state === 'conflict' || metadata.state === 'blocked') {
          fail(new AccountWorkspaceConflictError('analysis-run', runId))
          return
        }

        const deleteOperation: SyncOutboxOperation = validateOperation({
          documentType: 'mtb-suspension-lab/sync-operation',
          schemaVersion: 1,
          operationId,
          accountId,
          enqueuedAt: now,
          attemptCount: 0,
          nextAttemptAt: null,
          lastError: null,
          entityType: 'analysis-run',
          action: 'delete',
          entityId: runId,
        })
        const tombstone = makeSyncMetadata({
          ...metadata,
          state: 'pending-delete',
          updatedAt: now,
          lastError: null,
        })
        metadataStore.put({ id: metaId, metadata: tombstone } satisfies StoredSyncMetadata)
        for (const item of operations) {
          if (isMatchingOperation(item.operation, accountId, 'analysis-run', runId) &&
            item.operation.action === 'delete') {
            outbox.delete(item.id)
          }
        }
        outbox.add({ id: operationId, operation: deleteOperation } satisfies StoredSyncOperation)
        result = { pendingRemoteDelete: true }
      }

      const complete = () => {
        pending -= 1
        maybeWrite()
      }
      analysisRequest.onsuccess = () => {
        if (analysisRequest.result !== undefined) {
          try {
            decodeAccountAnalysisRunRecord(analysisRequest.result, accountId)
            const row = analysisRequest.result as AccountAnalysisRunRecord
            analysisRecord = row
          } catch (error) {
            fail(error instanceof Error ? error : new Error(String(error)))
          }
        }
        complete()
      }
      metadataRequest.onsuccess = () => {
        if (metadataRequest.result !== undefined) {
          const stored = metadataRequest.result as StoredSyncMetadata
          const checked = validateSyncMetadata(stored.metadata)
          if (stored.id !== metaId || !checked.valid || !checked.value) {
            fail(new Error('AnalysisRun sync metadata failed validation before delete.'))
          } else {
            metadata = checked.value
          }
        }
        complete()
      }
      outboxRequest.onsuccess = () => {
        for (const value of outboxRequest.result as unknown[]) {
          if (typeof value !== 'object' || value === null || Array.isArray(value)) continue
          const wrapper = value as Record<string, unknown>
          const checked = validateSyncOutboxOperation(wrapper.operation)
          if (
            typeof wrapper.id !== 'string' ||
            !checked.valid ||
            !checked.value ||
            checked.value.operationId !== wrapper.id ||
            checked.value.accountId !== accountId
          ) {
            fail(new Error('Stored sync outbox contains a malformed operation.'))
            break
          }
          operations.push({ id: wrapper.id, operation: checked.value })
        }
        complete()
      }
      analysisRequest.onerror = () => fail(analysisRequest.error ?? new Error('Unable to read account AnalysisRun before delete.'))
      metadataRequest.onerror = () => fail(metadataRequest.error ?? new Error('Unable to read AnalysisRun sync metadata.'))
      outboxRequest.onerror = () => fail(outboxRequest.error ?? new Error('Unable to read sync outbox before AnalysisRun delete.'))
      transaction.oncomplete = () => {
        if (result) resolve(result)
        else reject(failure ?? new Error('AnalysisRun delete completed without a result.'))
      }
      transaction.onerror = () => reject(failure ?? transaction.error ?? new Error('AnalysisRun delete transaction failed.'))
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('AnalysisRun delete transaction aborted.'))
    })
  }

  async getBikeProfile(accountId: string, profileId: string): Promise<AccountStoredBikeProfile | null> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    const cacheKey = profileCacheKey(accountId, profileId)
    const metaId = metadataKey(accountId, 'bike-profile', profileId)
    return new Promise((resolve, reject) => {
      const transaction = database.transaction([
        WORKSPACE_STORES.accountBikeProfiles,
        WORKSPACE_STORES.syncMetadata,
      ], 'readonly')
      const profileRequest = transaction.objectStore(WORKSPACE_STORES.accountBikeProfiles).get(cacheKey)
      const metadataRequest = transaction.objectStore(WORKSPACE_STORES.syncMetadata).get(metaId)
      let pending = 2
      let profileValue: unknown
      let metadataValue: unknown
      let hasProfile = false
      let hasMetadata = false
      const finish = () => {
        pending -= 1
        if (pending !== 0) return
        try {
          if (!hasProfile) {
            resolve(null)
            return
          }
          if (!hasMetadata) throw new Error('Account Bike Profile is missing its sync metadata.')
          const wrapper = metadataValue as StoredSyncMetadata
          if (wrapper.id !== metaId) throw new Error('Account Bike Profile sync metadata key does not match.')
          resolve(decodeAccountBikeProfile(profileValue, wrapper.metadata, accountId))
        } catch (error) {
          reject(error)
        }
      }
      profileRequest.onsuccess = () => {
        hasProfile = profileRequest.result !== undefined
        profileValue = profileRequest.result
        finish()
      }
      metadataRequest.onsuccess = () => {
        hasMetadata = metadataRequest.result !== undefined
        metadataValue = metadataRequest.result
        finish()
      }
      profileRequest.onerror = () => reject(profileRequest.error ?? new Error('Unable to load account Bike Profile.'))
      metadataRequest.onerror = () => reject(metadataRequest.error ?? new Error('Unable to load Bike Profile sync metadata.'))
    })
  }

  async listBikeProfiles(accountId: string): Promise<readonly AccountStoredBikeProfile[]> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    return new Promise((resolve, reject) => {
      const transaction = database.transaction([
        WORKSPACE_STORES.accountBikeProfiles,
        WORKSPACE_STORES.syncMetadata,
      ], 'readonly')
      const profilesRequest = transaction.objectStore(WORKSPACE_STORES.accountBikeProfiles)
        .index('by-account-domain-id').getAll(accountEntityRange(accountId))
      const metadataRequest = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
        .index('by-account-entity').getAll(metadataAccountRange(accountId))
      let pending = 2
      let profileValues: unknown[] = []
      let metadataValues: unknown[] = []
      const finish = () => {
        pending -= 1
        if (pending !== 0) return
        try {
          const metadataById = new Map<string, SyncMetadata>()
          for (const value of metadataValues) {
            if (typeof value !== 'object' || value === null || Array.isArray(value)) continue
            const wrapper = value as Record<string, unknown>
            const checked = validateSyncMetadata(wrapper.metadata)
            if (typeof wrapper.id !== 'string' || !checked.valid || !checked.value ||
              wrapper.id !== metadataKey(accountId, checked.value.entityType, checked.value.entityId) ||
              checked.value.accountId !== accountId) {
              throw new Error('Stored sync metadata failed validation while listing account Bike Profiles.')
            }
            metadataById.set(wrapper.id, checked.value)
          }
          const records = profileValues
            .map((value) => {
              const row = value as Record<string, unknown>
              const id = typeof row.entityId === 'string' ? row.entityId : ''
              const key = metadataKey(accountId, 'bike-profile', id)
              const metadata = metadataById.get(key)
              if (!metadata) throw new Error('Account Bike Profile is missing its sync metadata: ' + id)
              return decodeAccountBikeProfile(value, metadata, accountId)
            })
            .filter((value) => value.sync.state !== 'pending-delete')
          records.sort((a, b) => b.profile.updatedAt.localeCompare(a.profile.updatedAt))
          resolve(records)
        } catch (error) {
          reject(error)
        }
      }
      profilesRequest.onsuccess = () => {
        profileValues = profilesRequest.result as unknown[]
        finish()
      }
      metadataRequest.onsuccess = () => {
        metadataValues = metadataRequest.result as unknown[]
        finish()
      }
      profilesRequest.onerror = () => reject(profilesRequest.error ?? new Error('Unable to list account Bike Profiles.'))
      metadataRequest.onerror = () => reject(metadataRequest.error ?? new Error('Unable to list account Bike Profile metadata.'))
    })
  }

  async getAnalysisRun(accountId: string, runId: string): Promise<AccountStoredAnalysisRun | null> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    const cacheKey = analysisCacheKey(accountId, runId)
    const metaId = metadataKey(accountId, 'analysis-run', runId)
    return new Promise((resolve, reject) => {
      const transaction = database.transaction([
        WORKSPACE_STORES.accountAnalysisRuns,
        WORKSPACE_STORES.syncMetadata,
      ], 'readonly')
      const runRequest = transaction.objectStore(WORKSPACE_STORES.accountAnalysisRuns).get(cacheKey)
      const metadataRequest = transaction.objectStore(WORKSPACE_STORES.syncMetadata).get(metaId)
      let pending = 2
      let runValue: unknown
      let metadataValue: unknown
      let hasRun = false
      let hasMetadata = false
      const finish = () => {
        pending -= 1
        if (pending !== 0) return
        try {
          if (!hasRun) {
            resolve(null)
            return
          }
          if (!hasMetadata) throw new Error('Account AnalysisRun is missing its sync metadata.')
          const wrapper = metadataValue as StoredSyncMetadata
          if (wrapper.id !== metaId) throw new Error('Account AnalysisRun sync metadata key does not match.')
          resolve(decodeAccountAnalysisRun(runValue, wrapper.metadata, accountId))
        } catch (error) {
          reject(error)
        }
      }
      runRequest.onsuccess = () => {
        hasRun = runRequest.result !== undefined
        runValue = runRequest.result
        finish()
      }
      metadataRequest.onsuccess = () => {
        hasMetadata = metadataRequest.result !== undefined
        metadataValue = metadataRequest.result
        finish()
      }
      runRequest.onerror = () => reject(runRequest.error ?? new Error('Unable to load account AnalysisRun.'))
      metadataRequest.onerror = () => reject(metadataRequest.error ?? new Error('Unable to load AnalysisRun sync metadata.'))
    })
  }

  async listAnalysisRuns(accountId: string): Promise<readonly AccountStoredAnalysisRun[]> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    return new Promise((resolve, reject) => {
      const transaction = database.transaction([
        WORKSPACE_STORES.accountAnalysisRuns,
        WORKSPACE_STORES.syncMetadata,
      ], 'readonly')
      const runsRequest = transaction.objectStore(WORKSPACE_STORES.accountAnalysisRuns)
        .index('by-account-domain-id').getAll(accountEntityRange(accountId))
      const metadataRequest = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
        .index('by-account-entity').getAll(metadataAccountRange(accountId))
      let pending = 2
      let runValues: unknown[] = []
      let metadataValues: unknown[] = []
      const finish = () => {
        pending -= 1
        if (pending !== 0) return
        try {
          const metadataById = new Map<string, SyncMetadata>()
          for (const value of metadataValues) {
            if (typeof value !== 'object' || value === null || Array.isArray(value)) continue
            const wrapper = value as Record<string, unknown>
            const checked = validateSyncMetadata(wrapper.metadata)
            if (typeof wrapper.id !== 'string' || !checked.valid || !checked.value ||
              checked.value.accountId !== accountId) {
              throw new Error('Stored sync metadata failed validation while listing account AnalysisRuns.')
            }
            metadataById.set(wrapper.id, checked.value)
          }
          const records = runValues
            .map((value) => {
              const row = value as Record<string, unknown>
              const id = typeof row.entityId === 'string' ? row.entityId : ''
              const key = metadataKey(accountId, 'analysis-run', id)
              const metadata = metadataById.get(key)
              if (!metadata) throw new Error('Account AnalysisRun is missing its sync metadata: ' + id)
              return decodeAccountAnalysisRun(value, metadata, accountId)
            })
            .filter((value) => value.sync.state !== 'pending-delete')
          records.sort((a, b) => b.run.createdAt.localeCompare(a.run.createdAt))
          resolve(records)
        } catch (error) {
          reject(error)
        }
      }
      runsRequest.onsuccess = () => {
        runValues = runsRequest.result as unknown[]
        finish()
      }
      metadataRequest.onsuccess = () => {
        metadataValues = metadataRequest.result as unknown[]
        finish()
      }
      runsRequest.onerror = () => reject(runsRequest.error ?? new Error('Unable to list account AnalysisRuns.'))
      metadataRequest.onerror = () => reject(metadataRequest.error ?? new Error('Unable to list account AnalysisRun metadata.'))
    })
  }

  /**
   * Merge a complete remote account snapshot into this device's private cache.
   * Local pending/conflict/blocked work is never overwritten by a pull.
   * Writes for the whole snapshot are atomic within IndexedDB; a repeated pull
   * is idempotent and safe after a crash.
   */
  async reconcileRemoteSnapshot(
    accountId: string,
    remoteProfiles: readonly {
      readonly profile: BikeProfileDocument
      readonly revision: number
      readonly savedAt: string
    }[],
    remoteRuns: readonly {
      readonly run: KinematicAnalysisRunDocument
      readonly savedAt: string
    }[],
    pulledAt = new Date().toISOString(),
  ): Promise<{
    readonly importedProfiles: number
    readonly updatedProfiles: number
    readonly removedProfiles: number
    readonly importedAnalysisRuns: number
    readonly removedAnalysisRuns: number
    readonly preservedLocalChanges: number
  }> {
    requireAccountId(accountId)
    if (!Number.isFinite(Date.parse(pulledAt))) throw new TypeError('Pull timestamp must be valid.')

    const remoteProfileById = new Map<string, {
      readonly profile: BikeProfileDocument
      readonly revision: number
      readonly savedAt: string
    }>()
    for (const item of remoteProfiles) {
      const validation = validateBikeProfile(item.profile)
      if (!validation.valid || !Number.isInteger(item.revision) || item.revision < 1 ||
        typeof item.savedAt !== 'string' || !Number.isFinite(Date.parse(item.savedAt))) {
        throw new InvalidBikeProfileRecordError(
          item.profile?.id ?? 'unknown',
          validation.issues.length > 0
            ? validation.issues
: [{ path: '
        )
      }
      if (remoteProfileById.has(item.profile.id)) {
        throw new Error('Remote snapshot contains a duplicate Bike Profile ID: ' + item.profile.id)
      }
      remoteProfileById.set(item.profile.id, {
        profile: cloneJson(item.profile),
        revision: item.revision,
        savedAt: item.savedAt,
      })
    }

    const remoteRunById = new Map<string, {
      readonly run: KinematicAnalysisRunDocument
      readonly savedAt: string
    }>()
    for (const item of remoteRuns) {
      const validation = validateKinematicAnalysisRun(item.run)
      if (!validation.valid || typeof item.savedAt !== 'string' ||
        !Number.isFinite(Date.parse(item.savedAt))) {
        throw new InvalidAnalysisRunRecordError(
          item.run?.id ?? 'unknown',
          validation.issues.length > 0
            ? validation.issues
: [{ path: '
        )
      }
      if (remoteRunById.has(item.run.id)) {
        throw new Error('Remote snapshot contains a duplicate AnalysisRun ID: ' + item.run.id)
      }
      remoteRunById.set(item.run.id, {
        run: cloneJson(item.run),
        savedAt: item.savedAt,
      })
    }

    const database = await this.openDatabase()
    return new Promise((resolve, reject) => {
      const transaction = database.transaction([
        WORKSPACE_STORES.accountBikeProfiles,
        WORKSPACE_STORES.accountAnalysisRuns,
        WORKSPACE_STORES.syncMetadata,
        WORKSPACE_STORES.syncOutbox,
      ], 'readwrite')
      const profiles = transaction.objectStore(WORKSPACE_STORES.accountBikeProfiles)
      const runs = transaction.objectStore(WORKSPACE_STORES.accountAnalysisRuns)
      const metadataStore = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
      const outbox = transaction.objectStore(WORKSPACE_STORES.syncOutbox)

      const profileRequest = profiles.index('by-account-domain-id').getAll(accountEntityRange(accountId))
      const runRequest = runs.index('by-account-domain-id').getAll(accountEntityRange(accountId))
      const metadataRequest = metadataStore.index('by-account-entity').getAll(metadataAccountRange(accountId))
      const outboxRequest = outbox.index('by-account-enqueued').getAll(outboxAccountRange(accountId))

      let pending = 4
      let profileValues: unknown[] = []
      let runValues: unknown[] = []
      let metadataValues: unknown[] = []
      let operationValues: unknown[] = []
      let failure: Error | null = null
      let result: {
        importedProfiles: number
        updatedProfiles: number
        removedProfiles: number
        importedAnalysisRuns: number
        removedAnalysisRuns: number
        preservedLocalChanges: number
      } | null = null

      const fail = (error: Error) => {
        if (failure) return
        failure = error
        try { transaction.abort() } catch { /* transaction may already be inactive */ }
      }

      const applySnapshot = () => {
        if (pending !== 0 || failure || result) return
        try {
          const metadataById = new Map<string, SyncMetadata>()
          for (const value of metadataValues) {
            if (typeof value !== 'object' || value === null || Array.isArray(value)) {
              throw new Error('Stored sync metadata row is malformed during remote reconciliation.')
            }
            const wrapper = value as Record<string, unknown>
            const checked = validateSyncMetadata(wrapper.metadata)
            if (
              typeof wrapper.id !== 'string' ||
              !checked.valid ||
              !checked.value ||
              checked.value.accountId !== accountId ||
              wrapper.id !== metadataKey(accountId, checked.value.entityType, checked.value.entityId)
            ) {
              throw new Error('Stored sync metadata failed validation during remote reconciliation.')
            }
            metadataById.set(wrapper.id, checked.value)
          }

          const operationsByEntity = new Map<string, StoredSyncOperation[]>()
          for (const value of operationValues) {
            if (typeof value !== 'object' || value === null || Array.isArray(value)) {
              throw new Error('Stored sync outbox row is malformed during remote reconciliation.')
            }
            const wrapper = value as Record<string, unknown>
            const checked = validateSyncOutboxOperation(wrapper.operation)
            if (
              typeof wrapper.id !== 'string' ||
              !checked.valid ||
              !checked.value ||
              checked.value.accountId !== accountId ||
              checked.value.operationId !== wrapper.id
            ) {
              throw new Error('Stored sync outbox operation failed validation during remote reconciliation.')
            }
            const key = metadataKey(accountId, checked.value.entityType, checked.value.entityId)
            const items = operationsByEntity.get(key) ?? []
            items.push({ id: wrapper.id, operation: checked.value })
            operationsByEntity.set(key, items)
          }

          const localProfiles = new Map<string, AccountBikeProfileRecord>()
          for (const value of profileValues) {
            const row = decodeAccountBikeProfileRecord(value, accountId)
            if (localProfiles.has(row.entityId)) {
              throw new Error('Duplicate local account Bike Profile cache key: ' + row.entityId)
            }
            localProfiles.set(row.entityId, row)
          }

          const localRuns = new Map<string, AccountAnalysisRunRecord>()
          for (const value of runValues) {
            const row = decodeAccountAnalysisRunRecord(value, accountId)
            if (localRuns.has(row.entityId)) {
              throw new Error('Duplicate local account AnalysisRun cache key: ' + row.entityId)
            }
            localRuns.set(row.entityId, row)
          }

          const counts = {
            importedProfiles: 0,
            updatedProfiles: 0,
            removedProfiles: 0,
            importedAnalysisRuns: 0,
            removedAnalysisRuns: 0,
            preservedLocalChanges: 0,
          }

          for (const [entityId, remote] of remoteProfileById) {
            const cacheId = profileCacheKey(accountId, entityId)
            const metaId = metadataKey(accountId, 'bike-profile', entityId)
            const local = localProfiles.get(entityId)
            const metadata = metadataById.get(metaId)
            if (!local && !metadata) {
              const record: AccountBikeProfileRecord = {
                id: cacheId,
                accountId,
                entityId,
                profile: remote.profile,
                revision: 1,
                savedAt: remote.savedAt,
              }
              const synced = makeSyncMetadata({
                accountId,
                entityType: 'bike-profile',
                entityId,
                localRevision: 1,
                remoteRevision: remote.revision,
                state: 'synced',
                lastSyncedAt: pulledAt,
                updatedAt: pulledAt,
                lastError: null,
              })
              profiles.put(record)
              metadataStore.put({ id: metaId, metadata: synced } satisfies StoredSyncMetadata)
              counts.importedProfiles += 1
              continue
            }
            if (!local || !metadata) {
              throw new Error('Remote Bike Profile has incomplete local cache/metadata state: ' + entityId)
            }
            if (
              metadata.accountId !== accountId ||
              metadata.entityType !== 'bike-profile' ||
              metadata.entityId !== entityId ||
              metadata.localRevision !== local.revision
            ) {
              throw new Error('Remote Bike Profile local revision metadata does not match: ' + entityId)
            }

            if (metadata.state === 'synced') {
              if (remote.revision > (metadata.remoteRevision ?? 0)) {
                const nextRevision = local.revision + 1
                const updatedRecord: AccountBikeProfileRecord = {
                  ...local,
                  profile: remote.profile,
                  revision: nextRevision,
                  savedAt: remote.savedAt,
                }
                const updatedMetadata = makeSyncMetadata({
                  ...metadata,
                  localRevision: nextRevision,
                  remoteRevision: remote.revision,
                  state: 'synced',
                  lastSyncedAt: pulledAt,
                  updatedAt: pulledAt,
                  lastError: null,
                })
                profiles.put(updatedRecord)
                metadataStore.put({ id: metaId, metadata: updatedMetadata } satisfies StoredSyncMetadata)
                counts.updatedProfiles += 1
              } else if (
                remote.revision === metadata.remoteRevision &&
                !equalJsonSnapshots(remote.profile, local.profile)
              ) {
                throw new Error(
                  'Remote Bike Profile payload changed without a revision change: ' + entityId,
                )
              }
            } else if (
              metadata.state === 'pending-upload' ||
              metadata.state === 'pending-delete' ||
              metadata.state === 'conflict' ||
              metadata.state === 'blocked'
            ) {
              // A push or explicit conflict-resolution action owns dirty rows.
              // Never overwrite local edits or tombstones during a pull.
              counts.preservedLocalChanges += 1
            }
          }

          for (const [entityId, local] of localProfiles) {
            if (remoteProfileById.has(entityId)) continue
            const metaId = metadataKey(accountId, 'bike-profile', entityId)
            const metadata = metadataById.get(metaId)
            if (!metadata) throw new Error('Local Bike Profile is missing sync metadata: ' + entityId)
            if (
              metadata.state === 'synced' ||
              (metadata.state === 'pending-delete' && metadata.remoteRevision !== null)
            ) {
              // A pending-delete profile with no remote revision may still
              // need to be created so queued dependent AnalysisRuns can retain
              // their original source identity before the delete is sent.
              profiles.delete(local.id)
              metadataStore.delete(metaId)
              for (const item of operationsByEntity.get(metaId) ?? []) outbox.delete(item.id)
              counts.removedProfiles += 1
            } else {
              counts.preservedLocalChanges += 1
            }
          }

          for (const [entityId, remote] of remoteRunById) {
            const cacheId = analysisCacheKey(accountId, entityId)
            const metaId = metadataKey(accountId, 'analysis-run', entityId)
            const local = localRuns.get(entityId)
            const metadata = metadataById.get(metaId)
            if (!local && !metadata) {
              const record: AccountAnalysisRunRecord = {
                id: cacheId,
                accountId,
                entityId,
                run: remote.run,
                savedAt: remote.savedAt,
              }
              const synced = makeSyncMetadata({
                accountId,
                entityType: 'analysis-run',
                entityId,
                localRevision: null,
                remoteRevision: null,
                state: 'synced',
                lastSyncedAt: pulledAt,
                updatedAt: pulledAt,
                lastError: null,
              })
              runs.put(record)
              metadataStore.put({ id: metaId, metadata: synced } satisfies StoredSyncMetadata)
              counts.importedAnalysisRuns += 1
              continue
            }
            if (!local || !metadata) {
              throw new Error('Remote AnalysisRun has incomplete local cache/metadata state: ' + entityId)
            }
            if (
              metadata.accountId !== accountId ||
              metadata.entityType !== 'analysis-run' ||
              metadata.entityId !== entityId ||
              metadata.localRevision !== null ||
              metadata.remoteRevision !== null
            ) {
              throw new Error('Remote AnalysisRun sync metadata does not match: ' + entityId)
            }

            if (metadata.state === 'synced' && !equalJsonSnapshots(remote.run, local.run)) {
              throw new Error(
                'Immutable AnalysisRun payload differs for an already-synchronized ID: ' + entityId,
              )
            }
            if (
              metadata.state === 'pending-upload' ||
              metadata.state === 'pending-delete' ||
              metadata.state === 'conflict' ||
              metadata.state === 'blocked'
            ) {
              counts.preservedLocalChanges += 1
            } else if (metadata.state === 'synced') {
              metadataStore.put({
                id: metaId,
                metadata: makeSyncMetadata({
                  ...metadata,
                  lastSyncedAt: pulledAt,
                  updatedAt: pulledAt,
                }),
              } satisfies StoredSyncMetadata)
            }
          }

          for (const [entityId, local] of localRuns) {
            if (remoteRunById.has(entityId)) continue
            const metaId = metadataKey(accountId, 'analysis-run', entityId)
            const metadata = metadataById.get(metaId)
            if (!metadata) throw new Error('Local AnalysisRun is missing sync metadata: ' + entityId)
            if (
              metadata.state === 'synced' ||
              (metadata.state === 'pending-delete' && metadata.lastSyncedAt !== null)
            ) {
              // An unsynced create followed by a local delete is still sent in
              // order as create -> delete. Only a confirmed remote snapshot
              // absence may retire a previously synchronized AnalysisRun.
              runs.delete(local.id)
              metadataStore.delete(metaId)
              for (const item of operationsByEntity.get(metaId) ?? []) outbox.delete(item.id)
              counts.removedAnalysisRuns += 1
            } else {
              counts.preservedLocalChanges += 1
            }
          }

          result = counts
        } catch (error) {
          fail(error instanceof Error ? error : new Error(String(error)))
        }
      }

      const complete = () => {
        pending -= 1
        applySnapshot()
      }
      profileRequest.onsuccess = () => {
        profileValues = profileRequest.result as unknown[]
        complete()
      }
      runRequest.onsuccess = () => {
        runValues = runRequest.result as unknown[]
        complete()
      }
      metadataRequest.onsuccess = () => {
        metadataValues = metadataRequest.result as unknown[]
        complete()
      }
      outboxRequest.onsuccess = () => {
        operationValues = outboxRequest.result as unknown[]
        complete()
      }
      profileRequest.onerror = () => fail(profileRequest.error ?? new Error('Unable to read local Bike Profiles before pull.'))
      runRequest.onerror = () => fail(runRequest.error ?? new Error('Unable to read local AnalysisRuns before pull.'))
      metadataRequest.onerror = () => fail(metadataRequest.error ?? new Error('Unable to read account sync metadata before pull.'))
      outboxRequest.onerror = () => fail(outboxRequest.error ?? new Error('Unable to read account sync outbox before pull.'))
      transaction.oncomplete = () => {
        if (result) resolve(result)
        else reject(failure ?? new Error('Remote account snapshot reconciliation completed without a result.'))
      }
      transaction.onerror = () => reject(failure ?? transaction.error ?? new Error('Remote account snapshot reconciliation failed.'))
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Remote account snapshot reconciliation was aborted.'))
    })
  }
  async recordConflict(
    accountId: string,
    operationId: string,
    conflict: SyncConflictRecord,
  ): Promise<void> {
    requireAccountId(accountId)
    const checkedConflict = validateSyncConflictRecord(conflict)
    const conflictSnapshot = checkedConflict.value
    if (
      !checkedConflict.valid ||
      !conflictSnapshot ||
      conflictSnapshot.accountId !== accountId
    ) {
      throw new TypeError('Invalid sync conflict record: ' + checkedConflict.issues.map((item) =>
        item.path + ' ' + item.message,
      ).join('; '))
    }

    const database = await this.openDatabase()
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction([
        WORKSPACE_STORES.syncOutbox,
        WORKSPACE_STORES.syncMetadata,
        WORKSPACE_STORES.syncConflicts,
      ], 'readwrite')
      const outbox = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
      const metadataStore = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
      const conflicts = transaction.objectStore(WORKSPACE_STORES.syncConflicts)
      const operationRequest = outbox.get(operationId)
      let failure: Error | null = null

      operationRequest.onsuccess = () => {
        if (operationRequest.result === undefined) {
          failure = new Error('Cannot record a sync conflict for a missing outbox operation.')
          transaction.abort()
          return
        }
        const wrapper = operationRequest.result as StoredSyncOperation
        const opValidation = validateSyncOutboxOperation(wrapper.operation)
        if (
          wrapper.id !== operationId ||
          !opValidation.valid ||
          !opValidation.value ||
          opValidation.value.operationId !== operationId ||
          !isMatchingOperation(
            opValidation.value,
            accountId,
            conflictSnapshot.entityType,
            conflictSnapshot.entityId,
          ) ||
          conflict.operationId !== operationId
        ) {
          failure = new Error('Conflict snapshot does not match the account outbox operation.')
          transaction.abort()
          return
        }

        const operation = opValidation.value
        if (operation.action === 'upsert' || operation.action === 'create') {
          if (JSON.stringify(operation.payload) !== JSON.stringify(conflict.localPayload)) {
            failure = new Error('Conflict local payload must equal the queued immutable snapshot.')
            transaction.abort()
            return
          }
        }

        const metadataId = metadataKey(accountId, operation.entityType, operation.entityId)
        const metadataRequest = metadataStore.get(metadataId)
        metadataRequest.onsuccess = () => {
          if (metadataRequest.result === undefined) {
            failure = new Error('Sync metadata is missing for the conflicted entity.')
            transaction.abort()
            return
          }
          const stored = metadataRequest.result as StoredSyncMetadata
          const metaValidation = validateSyncMetadata(stored.metadata)
          if (
            stored.id !== metadataId ||
            !metaValidation.valid ||
            !metaValidation.value ||
            !metadataMatches(metaValidation.value, accountId, operation.entityType, operation.entityId)
          ) {
            failure = new Error('Sync metadata failed validation before conflict recording.')
            transaction.abort()
            return
          }

          const reason = conflictSnapshot.reason
          const updatedMetadata = makeSyncMetadata({
            ...metaValidation.value,
            state: 'conflict',
            updatedAt: conflictSnapshot.detectedAt,
            lastError: { code: 'sync-conflict', message: reason },
          })
          const updatedOperation: SyncOutboxOperation = {
            ...operation,
            nextAttemptAt: null,
            lastError: { code: 'sync-conflict', message: reason },
          }
          const updatedOperationValidation = validateSyncOutboxOperation(updatedOperation)
          if (!updatedOperationValidation.valid || !updatedOperationValidation.value) {
            failure = new Error('Conflicted outbox operation failed validation.')
            transaction.abort()
            return
          }
          metadataStore.put({ id: metadataId, metadata: updatedMetadata } satisfies StoredSyncMetadata)
          outbox.put({ id: operationId, operation: updatedOperationValidation.value } satisfies StoredSyncOperation)
          conflicts.put({ id: conflictSnapshot.conflictId, conflict: conflictSnapshot } satisfies StoredSyncConflict)
        }
        metadataRequest.onerror = () => {
          failure = metadataRequest.error instanceof Error
            ? metadataRequest.error
            : new Error('Unable to read sync metadata while recording conflict.')
          transaction.abort()
        }
      }

      operationRequest.onerror = () => {
        failure = operationRequest.error instanceof Error
          ? operationRequest.error
          : new Error('Unable to read sync outbox operation while recording conflict.')
        transaction.abort()
      }
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(failure ?? transaction.error ?? new Error('Sync conflict transaction failed.'))
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Sync conflict transaction aborted.'))
    })
  }

  async listConflicts(accountId: string): Promise<readonly SyncConflictRecord[]> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    return new Promise((resolve, reject) => {
      const request = database.transaction(WORKSPACE_STORES.syncConflicts, 'readonly')
        .objectStore(WORKSPACE_STORES.syncConflicts)
        .index('by-account-detected')
        .getAll(IDBKeyRange.bound(
          [accountId, ''],
          [accountId, INDEX_UPPER_BOUND],
        ))
      request.onsuccess = () => {
        try {
          const conflicts = (request.result as unknown[]).map((value) => {
            if (typeof value !== 'object' || value === null || Array.isArray(value)) {
              throw new Error('Stored sync conflict row is malformed.')
            }
            const wrapper = value as Record<string, unknown>
            const checked = validateSyncConflictRecord(wrapper.conflict)
            if (
              typeof wrapper.id !== 'string' ||
              !checked.valid ||
              !checked.value ||
              wrapper.id !== checked.value.conflictId ||
              checked.value.accountId !== accountId
            ) {
              throw new Error('Stored sync conflict failed validation.')
            }
            return checked.value
          })
          conflicts.sort((a, b) => a.detectedAt.localeCompare(b.detectedAt))
          resolve(conflicts)
        } catch (error) {
          reject(error)
        }
      }
      request.onerror = () => reject(request.error ?? new Error('Unable to list sync conflicts.'))
    })
  }

  async getSyncMetadata(
    accountId: string,
    entityType: SyncEntityType,
    entityId: string,
  ): Promise<SyncMetadata | null> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    const key = metadataKey(accountId, entityType, entityId)
    return new Promise((resolve, reject) => {
      const request = database.transaction(WORKSPACE_STORES.syncMetadata, 'readonly')
        .objectStore(WORKSPACE_STORES.syncMetadata).get(key)
      request.onsuccess = () => {
        if (request.result === undefined) {
          resolve(null)
          return
        }
        const wrapper = request.result as StoredSyncMetadata
        const validation = validateSyncMetadata(wrapper.metadata)
        if (wrapper.id !== key || !validation.valid || !validation.value ||
          !metadataMatches(validation.value, accountId, entityType, entityId)) {
          reject(new Error('Stored sync metadata failed validation.'))
          return
        }
        resolve(validation.value)
      }
      request.onerror = () => reject(request.error ?? new Error('Unable to read sync metadata.'))
    })
  }

  async listAllOutbox(accountId: string): Promise<readonly SyncOutboxOperation[]> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    const transaction = database.transaction(WORKSPACE_STORES.syncOutbox, 'readonly')
    const request = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
      .index('by-account-enqueued').getAll(outboxAccountRange(accountId))
    return new Promise((resolve, reject) => {
      request.onsuccess = () => {
        try {
          const operations = (request.result as unknown[]).map((value) => {
            if (typeof value !== 'object' || value === null || Array.isArray(value)) {
              throw new Error('Stored sync outbox contains a malformed row.')
            }
            const wrapper = value as Record<string, unknown>
            const checked = validateSyncOutboxOperation(wrapper.operation)
            if (
              typeof wrapper.id !== 'string' ||
              !checked.valid ||
              !checked.value ||
              checked.value.operationId !== wrapper.id ||
              checked.value.accountId !== accountId
            ) {
              throw new Error('Stored sync outbox operation failed account validation.')
            }
            return checked.value
          })
          operations.sort((a, b) =>
            operationPriority(a) - operationPriority(b) ||
            a.enqueuedAt.localeCompare(b.enqueuedAt) ||
            a.operationId.localeCompare(b.operationId),
          )
          resolve(operations)
        } catch (error) {
          reject(error)
        }
      }
      request.onerror = () => reject(
        request.error ?? new Error('Unable to list all account sync operations.'),
      )
      transaction.onabort = () => reject(
        transaction.error ?? new Error('Listing account sync operations was aborted.'),
      )
    })
  }

  async listOutbox(
    accountId: string,
    options: { readonly readyAt?: string; readonly limit?: number } = {},
  ): Promise<readonly SyncOutboxOperation[]> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    const readyAt = options.readyAt ?? new Date().toISOString()
    const limit = options.limit ?? 100
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
      throw new RangeError('Outbox limit must be an integer between 1 and 1000.')
    }
    return new Promise((resolve, reject) => {
      const transaction = database.transaction([
        WORKSPACE_STORES.syncOutbox,
        WORKSPACE_STORES.syncMetadata,
      ], 'readonly')
      const request = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
        .index('by-account-enqueued').getAll(outboxAccountRange(accountId))
      const metadataRequest = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
        .index('by-account-entity').getAll(metadataAccountRange(accountId))
      let pending = 2
      let outboxValues: unknown[] = []
      let metadataValues: unknown[] = []
      let completed = false

      const finish = () => {
        pending -= 1
        if (pending !== 0 || completed) return
        completed = true
        try {
          const metadataById = new Map<string, SyncMetadata>()
          for (const value of metadataValues) {
            if (typeof value !== 'object' || value === null || Array.isArray(value)) continue
            const wrapper = value as Record<string, unknown>
            const checked = validateSyncMetadata(wrapper.metadata)
            if (typeof wrapper.id !== 'string' || !checked.valid || !checked.value ||
              checked.value.accountId !== accountId) {
              throw new Error('Stored sync metadata failed validation while reading the outbox.')
            }
            metadataById.set(wrapper.id, checked.value)
          }

          const ordered = outboxValues
            .filter((value) => typeof value === 'object' && value !== null && !Array.isArray(value))
            .map((value) => {
              const wrapper = value as Record<string, unknown>
              const checked = validateSyncOutboxOperation(wrapper.operation)
              if (typeof wrapper.id !== 'string' || !checked.valid || !checked.value ||
                checked.value.operationId !== wrapper.id || checked.value.accountId !== accountId) {
                throw new Error('Stored sync outbox operation failed validation.')
              }
              return { id: wrapper.id, operation: checked.value }
            })
            .sort((a, b) =>
              operationPriority(a.operation) - operationPriority(b.operation) ||
              (a.operation.entityType === 'bike-profile' && a.operation.action === 'upsert' &&
                b.operation.entityType === 'bike-profile' && b.operation.action === 'upsert'
                ? a.operation.localRevision - b.operation.localRevision
                : 0) ||
              a.operation.enqueuedAt.localeCompare(b.operation.enqueuedAt) ||
              a.operation.operationId.localeCompare(b.operation.operationId),
            )

          // Select the oldest operation for each entity before filtering retry
          // times. A delayed create/update must block later writes/deletes for
          // the same entity; otherwise a newer revision could bypass the
          // operation whose remote acknowledgement it depends on.
          const seenEntities = new Set<string>()
          const firstPerEntity = ordered.filter(({ operation }) => {
            const key = metadataKey(accountId, operation.entityType, operation.entityId)
            if (seenEntities.has(key)) return false
            seenEntities.add(key)
            return true
          })

          const ready = firstPerEntity
            .filter(({ operation }) =>
              operation.nextAttemptAt === null || operation.nextAttemptAt <= readyAt,
            )
            .filter(({ operation }) => {
              const key = metadataKey(accountId, operation.entityType, operation.entityId)
              const metadata = metadataById.get(key)
              if (!metadata || metadata.state === 'conflict' || metadata.state === 'blocked') return false

              if (operation.entityType === 'bike-profile' && operation.action === 'delete') {
                return operation.baseRemoteRevision !== null &&
                  metadata.remoteRevision !== null
              }
              if (operation.entityType === 'analysis-run' && operation.action === 'delete') {
                return metadata.lastSyncedAt !== null
              }
              if (operation.entityType === 'analysis-run' && operation.action === 'create') {
                const sourceId = operation.payload.source.profileId
                if (sourceId === null) return true
                const sourceMetadata = metadataById.get(
                  metadataKey(accountId, 'bike-profile', sourceId),
                )
                return !!sourceMetadata &&
                  sourceMetadata.remoteRevision !== null &&
                  sourceMetadata.state !== 'conflict' &&
                  sourceMetadata.state !== 'blocked'
              }
              return true
            })
            .slice(0, limit)
            .map((item) => item.operation)
          resolve(ready)
        } catch (error) {
          reject(error)
        }
      }

      request.onsuccess = () => {
        outboxValues = request.result as unknown[]
        finish()
      }
      metadataRequest.onsuccess = () => {
        metadataValues = metadataRequest.result as unknown[]
        finish()
      }
      request.onerror = () => reject(request.error ?? new Error('Unable to list sync outbox.'))
      metadataRequest.onerror = () => reject(
        metadataRequest.error ?? new Error('Unable to inspect sync metadata for outbox readiness.'),
      )
    })
  }

  /**
   * Mark a profile upload as accepted by the server. If a newer profile update
   * or delete is already queued, its baseRemoteRevision is advanced to the
   * revision returned by the acknowledged server write.
   */
  async acknowledgeProfileUpsert(
    accountId: string,
    operationId: string,
    remoteRevision: number,
    acknowledgedAt = new Date().toISOString(),
  ): Promise<void> {
    requireAccountId(accountId)
    if (!Number.isInteger(remoteRevision) || remoteRevision < 1) {
      throw new RangeError('Acknowledged remote revision must be positive.')
    }
    const database = await this.openDatabase()
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction([
        WORKSPACE_STORES.syncOutbox,
        WORKSPACE_STORES.syncMetadata,
      ], 'readwrite')
      const outbox = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
      const metadataStore = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
      const operationRequest = outbox.get(operationId)
      const allOperationsRequest = outbox.index('by-account-enqueued').getAll(outboxAccountRange(accountId))
      let pending = 2
      let targetOperation: SyncOutboxOperation | null = null
      let storedOperations: StoredSyncOperation[] = []
      let failure: Error | null = null
      let finished = false

      const fail = (error: Error) => {
        if (failure) return
        failure = error
        try { transaction.abort() } catch { /* transaction may already be inactive */ }
      }

      const maybeAcknowledge = () => {
        if (pending !== 0 || finished || failure) return
        finished = true
        if (!targetOperation) return

        const key = metadataKey(accountId, 'bike-profile', targetOperation.entityId)
        const metadataRequest = metadataStore.get(key)
        metadataRequest.onsuccess = () => {
          if (metadataRequest.result === undefined) {
            fail(new Error('Profile sync metadata disappeared before acknowledgement.'))
            return
          }
          const stored = metadataRequest.result as StoredSyncMetadata
          const metaValidation = validateSyncMetadata(stored.metadata)
          if (stored.id !== key || !metaValidation.valid || !metaValidation.value) {
            fail(new Error('Profile sync metadata failed validation before acknowledgement.'))
            return
          }

          const current = metaValidation.value
          const acknowledgedOperation = targetOperation as Extract<SyncOutboxOperation, { entityType: 'bike-profile'; action: 'upsert' }> | null
          if (!acknowledgedOperation) {
            fail(new Error('The acknowledged profile operation must be an upsert.'))
            return
          }
          const hasNewerLocalWork = current.localRevision !== acknowledgedOperation.localRevision
          const nextState: SyncState = current.state === 'pending-delete'
            ? 'pending-delete'
            : hasNewerLocalWork
              ? 'pending-upload'
              : 'synced'
          const updated = makeSyncMetadata({
            ...current,
            remoteRevision,
            state: nextState,
            lastSyncedAt: acknowledgedAt,
            updatedAt: acknowledgedAt,
            lastError: null,
          })
          metadataStore.put({ id: key, metadata: updated } satisfies StoredSyncMetadata)

          // A profile may have been edited or marked for deletion while an
          // earlier create/update was in flight. Rebase that queued operation
          // onto the revision returned by the acknowledged request.
          for (const item of storedOperations) {
            if (item.id === operationId ||
              item.operation.accountId !== accountId ||
              item.operation.entityType !== 'bike-profile' ||
              item.operation.entityId !== targetOperation?.entityId) continue

            if (item.operation.action === 'upsert') {
              const rebased: SyncOutboxOperation = {
                ...item.operation,
                baseRemoteRevision: remoteRevision,
              }
              const checked = validateSyncOutboxOperation(rebased)
              if (!checked.valid || !checked.value) {
                fail(new Error('A queued profile update failed validation while rebasing its remote revision.'))
                return
              }
              outbox.put({ id: item.id, operation: checked.value } satisfies StoredSyncOperation)
            } else if (item.operation.action === 'delete') {
              const rebased: SyncOutboxOperation = {
                ...item.operation,
                baseRemoteRevision: remoteRevision,
              }
              const checked = validateSyncOutboxOperation(rebased)
              if (!checked.valid || !checked.value) {
                fail(new Error('A queued profile delete failed validation while rebasing its remote revision.'))
                return
              }
              outbox.put({ id: item.id, operation: checked.value } satisfies StoredSyncOperation)
            }
          }
          outbox.delete(operationId)
        }
        metadataRequest.onerror = () => fail(
          metadataRequest.error instanceof Error
            ? metadataRequest.error
            : new Error('Unable to read profile metadata during acknowledgement.'),
        )
      }

      operationRequest.onsuccess = () => {
        if (operationRequest.result === undefined) {
          fail(new Error('Profile upsert acknowledgement references a missing outbox operation: ' + operationId))
        } else {
          const wrapper = operationRequest.result as StoredSyncOperation
          const checked = validateSyncOutboxOperation(wrapper.operation)
          if (
            wrapper.id !== operationId ||
            !checked.valid ||
            !checked.value ||
            checked.value.operationId !== wrapper.id ||
            checked.value.accountId !== accountId ||
            checked.value.entityType !== 'bike-profile' ||
            checked.value.action !== 'upsert'
          ) {
            fail(new Error('The acknowledged operation is not a valid profile upsert for this account.'))
          } else {
            targetOperation = checked.value
          }
        }
        pending -= 1
        maybeAcknowledge()
      }
      allOperationsRequest.onsuccess = () => {
        for (const value of allOperationsRequest.result as unknown[]) {
          if (typeof value !== 'object' || value === null || Array.isArray(value)) continue
          const wrapper = value as Record<string, unknown>
          const checked = validateSyncOutboxOperation(wrapper.operation)
          if (typeof wrapper.id !== 'string' || !checked.valid || !checked.value || checked.value.operationId !== wrapper.id) {
            fail(new Error('Stored sync outbox contains a malformed operation during acknowledgement.'))
            break
          }
          storedOperations.push({ id: wrapper.id, operation: checked.value })
        }
        pending -= 1
        maybeAcknowledge()
      }
      operationRequest.onerror = () => fail(
        operationRequest.error instanceof Error
          ? operationRequest.error
          : new Error('Unable to read profile outbox operation.'),
      )
      allOperationsRequest.onerror = () => fail(
        allOperationsRequest.error instanceof Error
          ? allOperationsRequest.error
          : new Error('Unable to read queued operations during profile acknowledgement.'),
      )
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(failure ?? transaction.error ?? new Error('Profile acknowledgement failed.'))
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Profile acknowledgement was aborted.'))
    })
  }

  async acknowledgeAnalysisRunCreate(
    accountId: string,
    operationId: string,
    acknowledgedAt = new Date().toISOString(),
  ): Promise<void> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction([
        WORKSPACE_STORES.syncOutbox,
        WORKSPACE_STORES.syncMetadata,
      ], 'readwrite')
      const outbox = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
      const metadataStore = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
      const operationRequest = outbox.get(operationId)
      let failure: Error | null = null

      operationRequest.onsuccess = () => {
        if (operationRequest.result === undefined) {
          failure = new Error('AnalysisRun create acknowledgement references a missing outbox operation: ' + operationId)
          transaction.abort()
          return
        }
        const wrapper = operationRequest.result as StoredSyncOperation
        const checked = validateSyncOutboxOperation(wrapper.operation)
        if (
          wrapper.id !== operationId ||
          !checked.valid ||
          !checked.value ||
          checked.value.operationId !== wrapper.id ||
          checked.value.accountId !== accountId ||
          checked.value.entityType !== 'analysis-run' ||
          checked.value.action !== 'create'
        ) {
          failure = new Error('The acknowledged operation is not a valid AnalysisRun create for this account.')
          transaction.abort()
          return
        }
        const operation = checked.value
        const key = metadataKey(accountId, 'analysis-run', operation.entityId)
        const metadataRequest = metadataStore.get(key)
        metadataRequest.onsuccess = () => {
          if (metadataRequest.result === undefined) {
            failure = new Error('AnalysisRun sync metadata disappeared before create acknowledgement.')
            transaction.abort()
            return
          }
          const stored = metadataRequest.result as StoredSyncMetadata
          const metaValidation = validateSyncMetadata(stored.metadata)
          if (stored.id !== key || !metaValidation.valid || !metaValidation.value) {
            failure = new Error('AnalysisRun metadata failed validation before acknowledgement.')
            transaction.abort()
            return
          }
          const current = metaValidation.value
          const updated = makeSyncMetadata({
            ...current,
            state: current.state === 'pending-delete' ? 'pending-delete' : 'synced',
            lastSyncedAt: acknowledgedAt,
            updatedAt: acknowledgedAt,
            lastError: null,
          })
          metadataStore.put({ id: key, metadata: updated } satisfies StoredSyncMetadata)
          outbox.delete(operationId)
        }
        metadataRequest.onerror = () => {
          failure = metadataRequest.error instanceof Error
            ? metadataRequest.error
            : new Error('Unable to read AnalysisRun metadata during acknowledgement.')
          transaction.abort()
        }
      }
      operationRequest.onerror = () => {
        failure = operationRequest.error instanceof Error
          ? operationRequest.error
          : new Error('Unable to read AnalysisRun create operation.')
        transaction.abort()
      }
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(failure ?? transaction.error ?? new Error('AnalysisRun create acknowledgement failed.'))
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('AnalysisRun create acknowledgement aborted.'))
    })
  }

  private async acknowledgeDelete(
    accountId: string,
    operationId: string,
    entityType: 'bike-profile' | 'analysis-run',
  ): Promise<void> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    const stores = [
      WORKSPACE_STORES.syncOutbox,
      WORKSPACE_STORES.syncMetadata,
      entityType === 'bike-profile'
        ? WORKSPACE_STORES.accountBikeProfiles
        : WORKSPACE_STORES.accountAnalysisRuns,
    ]
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(stores, 'readwrite')
      const outbox = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
      const metadataStore = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
      const entityStore = transaction.objectStore(
        entityType === 'bike-profile'
          ? WORKSPACE_STORES.accountBikeProfiles
          : WORKSPACE_STORES.accountAnalysisRuns,
      )
      const operationRequest = outbox.get(operationId)
      let failure: Error | null = null

      operationRequest.onsuccess = () => {
        if (operationRequest.result === undefined) {
          failure = new Error('Sync delete operation not found: ' + operationId)
          transaction.abort()
          return
        }
        const wrapper = operationRequest.result as StoredSyncOperation
        const checked = validateSyncOutboxOperation(wrapper.operation)
        if (
          wrapper.id !== operationId ||
          !checked.valid ||
          !checked.value ||
          checked.value.operationId !== wrapper.id ||
          checked.value.accountId !== accountId ||
          checked.value.entityType !== entityType ||
          checked.value.action !== 'delete'
        ) {
          failure = new Error('The acknowledged operation is not a valid delete for this account.')
          transaction.abort()
          return
        }
        const operation = checked.value
        const key = metadataKey(accountId, entityType, operation.entityId)
        const cacheKey = entityType === 'bike-profile'
          ? profileCacheKey(accountId, operation.entityId)
          : analysisCacheKey(accountId, operation.entityId)
        const metadataRequest = metadataStore.get(key)
        metadataRequest.onsuccess = () => {
          if (metadataRequest.result === undefined) {
            failure = new Error('Sync metadata disappeared before delete acknowledgement.')
            transaction.abort()
            return
          }
          const stored = metadataRequest.result as StoredSyncMetadata
          const metaValidation = validateSyncMetadata(stored.metadata)
          if (stored.id !== key || !metaValidation.valid || !metaValidation.value) {
            failure = new Error('Sync metadata failed validation before delete acknowledgement.')
            transaction.abort()
            return
          }
          entityStore.delete(cacheKey)
          metadataStore.delete(key)
          outbox.delete(operationId)
        }
        metadataRequest.onerror = () => {
          failure = metadataRequest.error instanceof Error
            ? metadataRequest.error
            : new Error('Unable to read sync metadata during delete acknowledgement.')
          transaction.abort()
        }
      }
      operationRequest.onerror = () => {
        failure = operationRequest.error instanceof Error
          ? operationRequest.error
          : new Error('Unable to read sync delete operation.')
        transaction.abort()
      }
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(failure ?? transaction.error ?? new Error('Sync delete acknowledgement failed.'))
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Sync delete acknowledgement aborted.'))
    })
  }

  async acknowledgeBikeProfileDelete(accountId: string, operationId: string): Promise<void> {
    return this.acknowledgeDelete(accountId, operationId, 'bike-profile')
  }

  async acknowledgeAnalysisRunDelete(accountId: string, operationId: string): Promise<void> {
    return this.acknowledgeDelete(accountId, operationId, 'analysis-run')
  }

  async markOperationFailure(
    accountId: string,
    operationId: string,
    kind: SyncFailureKind,
    error: SyncErrorSnapshot,
    nextAttemptAt: string | null,
  ): Promise<void> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction([
        WORKSPACE_STORES.syncOutbox,
        WORKSPACE_STORES.syncMetadata,
      ], 'readwrite')
      const outbox = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
      const metadataStore = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
      const operationRequest = outbox.get(operationId)
      let failure: Error | null = null

      operationRequest.onsuccess = () => {
        if (operationRequest.result === undefined) {
          failure = new Error('Sync outbox operation not found: ' + operationId)
          transaction.abort()
          return
        }
        const wrapper = operationRequest.result as StoredSyncOperation
        const validation = validateSyncOutboxOperation(wrapper.operation)
        if (
          wrapper.id !== operationId ||
          !validation.valid ||
          !validation.value ||
          validation.value.operationId !== wrapper.id ||
          validation.value.accountId !== accountId
        ) {
          failure = new Error('Outbox operation does not belong to the requested account.')
          transaction.abort()
          return
        }
        const operation = validation.value
        const updatedOperation = {
          ...operation,
          attemptCount: operation.attemptCount + 1,
          nextAttemptAt: kind === 'transient' ? nextAttemptAt : null,
          lastError: error,
        } as SyncOutboxOperation
        const updatedValidation = validateSyncOutboxOperation(updatedOperation)
        if (!updatedValidation.valid || !updatedValidation.value) {
          failure = new Error('Updated outbox operation failed validation.')
          transaction.abort()
          return
        }
        outbox.put({ id: operationId, operation: updatedValidation.value } satisfies StoredSyncOperation)

        const key = metadataKey(accountId, operation.entityType, operation.entityId)
        const metadataRequest = metadataStore.get(key)
        metadataRequest.onsuccess = () => {
          if (metadataRequest.result === undefined) {
            failure = new Error('Sync metadata not found for failed outbox operation.')
            transaction.abort()
            return
          }
          const stored = metadataRequest.result as StoredSyncMetadata
          const metaValidation = validateSyncMetadata(stored.metadata)
          if (!metaValidation.valid || !metaValidation.value || stored.id !== key) {
            failure = new Error('Sync metadata failed validation while marking an operation failure.')
            transaction.abort()
            return
          }
          const state: SyncState = kind === 'conflict'
            ? 'conflict'
            : kind === 'blocked'
              ? 'blocked'
              : metaValidation.value.state
          const updatedMetadata = makeSyncMetadata({
            ...metaValidation.value,
            state,
            updatedAt: new Date().toISOString(),
            lastError: error,
          })
          metadataStore.put({ id: key, metadata: updatedMetadata } satisfies StoredSyncMetadata)
        }
        metadataRequest.onerror = () => {
          failure = metadataRequest.error instanceof Error
            ? metadataRequest.error
            : new Error('Unable to read sync metadata for failure handling.')
          transaction.abort()
        }
      }

      operationRequest.onerror = () => {
        failure = operationRequest.error instanceof Error
          ? operationRequest.error
          : new Error('Unable to read sync operation for failure handling.')
        transaction.abort()
      }
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(failure ?? transaction.error ?? new Error('Unable to record sync failure.'))
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Sync failure transaction aborted.'))
    })
  }

  async close(): Promise<void> {
    if (!this.databasePromise) return
    const database = await this.databasePromise
    database.close()
    this.databasePromise = null
  }
}
, message: 'Remote Bike Profile revision or timestamp is invalid.' }],
        )
      }
      if (remoteProfileById.has(item.profile.id)) {
        throw new Error('Remote snapshot contains a duplicate Bike Profile ID: ' + item.profile.id)
      }
      remoteProfileById.set(item.profile.id, {
        profile: cloneJson(item.profile),
        revision: item.revision,
        savedAt: item.savedAt,
      })
    }

    const remoteRunById = new Map<string, {
      readonly run: KinematicAnalysisRunDocument
      readonly savedAt: string
    }>()
    for (const item of remoteRuns) {
      const validation = validateKinematicAnalysisRun(item.run)
      if (!validation.valid || typeof item.savedAt !== 'string' ||
        !Number.isFinite(Date.parse(item.savedAt))) {
        throw new InvalidAnalysisRunRecordError(
          item.run?.id ?? 'unknown',
          validation.issues.length > 0
            ? validation.issues
, message: 'Remote AnalysisRun timestamp is invalid.' }],
        )
      }
      if (remoteRunById.has(item.run.id)) {
        throw new Error('Remote snapshot contains a duplicate AnalysisRun ID: ' + item.run.id)
      }
      remoteRunById.set(item.run.id, {
        run: cloneJson(item.run),
        savedAt: item.savedAt,
      })
    }

    const database = await this.openDatabase()
    return new Promise((resolve, reject) => {
      const transaction = database.transaction([
        WORKSPACE_STORES.accountBikeProfiles,
        WORKSPACE_STORES.accountAnalysisRuns,
        WORKSPACE_STORES.syncMetadata,
        WORKSPACE_STORES.syncOutbox,
      ], 'readwrite')
      const profiles = transaction.objectStore(WORKSPACE_STORES.accountBikeProfiles)
      const runs = transaction.objectStore(WORKSPACE_STORES.accountAnalysisRuns)
      const metadataStore = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
      const outbox = transaction.objectStore(WORKSPACE_STORES.syncOutbox)

      const profileRequest = profiles.index('by-account-domain-id').getAll(accountEntityRange(accountId))
      const runRequest = runs.index('by-account-domain-id').getAll(accountEntityRange(accountId))
      const metadataRequest = metadataStore.index('by-account-entity').getAll(metadataAccountRange(accountId))
      const outboxRequest = outbox.index('by-account-enqueued').getAll(outboxAccountRange(accountId))

      let pending = 4
      let profileValues: unknown[] = []
      let runValues: unknown[] = []
      let metadataValues: unknown[] = []
      let operationValues: unknown[] = []
      let failure: Error | null = null
      let result: {
        importedProfiles: number
        updatedProfiles: number
        removedProfiles: number
        importedAnalysisRuns: number
        removedAnalysisRuns: number
        preservedLocalChanges: number
      } | null = null

      const fail = (error: Error) => {
        if (failure) return
        failure = error
        try { transaction.abort() } catch { /* transaction may already be inactive */ }
      }

      const applySnapshot = () => {
        if (pending !== 0 || failure || result) return
        try {
          const metadataById = new Map<string, SyncMetadata>()
          for (const value of metadataValues) {
            if (typeof value !== 'object' || value === null || Array.isArray(value)) {
              throw new Error('Stored sync metadata row is malformed during remote reconciliation.')
            }
            const wrapper = value as Record<string, unknown>
            const checked = validateSyncMetadata(wrapper.metadata)
            if (
              typeof wrapper.id !== 'string' ||
              !checked.valid ||
              !checked.value ||
              checked.value.accountId !== accountId ||
              wrapper.id !== metadataKey(accountId, checked.value.entityType, checked.value.entityId)
            ) {
              throw new Error('Stored sync metadata failed validation during remote reconciliation.')
            }
            metadataById.set(wrapper.id, checked.value)
          }

          const operationsByEntity = new Map<string, StoredSyncOperation[]>()
          for (const value of operationValues) {
            if (typeof value !== 'object' || value === null || Array.isArray(value)) {
              throw new Error('Stored sync outbox row is malformed during remote reconciliation.')
            }
            const wrapper = value as Record<string, unknown>
            const checked = validateSyncOutboxOperation(wrapper.operation)
            if (
              typeof wrapper.id !== 'string' ||
              !checked.valid ||
              !checked.value ||
              checked.value.accountId !== accountId ||
              checked.value.operationId !== wrapper.id
            ) {
              throw new Error('Stored sync outbox operation failed validation during remote reconciliation.')
            }
            const key = metadataKey(accountId, checked.value.entityType, checked.value.entityId)
            const items = operationsByEntity.get(key) ?? []
            items.push({ id: wrapper.id, operation: checked.value })
            operationsByEntity.set(key, items)
          }

          const localProfiles = new Map<string, AccountBikeProfileRecord>()
          for (const value of profileValues) {
            const row = decodeAccountBikeProfileRecord(value, accountId)
            if (localProfiles.has(row.entityId)) {
              throw new Error('Duplicate local account Bike Profile cache key: ' + row.entityId)
            }
            localProfiles.set(row.entityId, row)
          }

          const localRuns = new Map<string, AccountAnalysisRunRecord>()
          for (const value of runValues) {
            const row = decodeAccountAnalysisRunRecord(value, accountId)
            if (localRuns.has(row.entityId)) {
              throw new Error('Duplicate local account AnalysisRun cache key: ' + row.entityId)
            }
            localRuns.set(row.entityId, row)
          }

          const counts = {
            importedProfiles: 0,
            updatedProfiles: 0,
            removedProfiles: 0,
            importedAnalysisRuns: 0,
            removedAnalysisRuns: 0,
            preservedLocalChanges: 0,
          }

          for (const [entityId, remote] of remoteProfileById) {
            const cacheId = profileCacheKey(accountId, entityId)
            const metaId = metadataKey(accountId, 'bike-profile', entityId)
            const local = localProfiles.get(entityId)
            const metadata = metadataById.get(metaId)
            if (!local && !metadata) {
              const record: AccountBikeProfileRecord = {
                id: cacheId,
                accountId,
                entityId,
                profile: remote.profile,
                revision: 1,
                savedAt: remote.savedAt,
              }
              const synced = makeSyncMetadata({
                accountId,
                entityType: 'bike-profile',
                entityId,
                localRevision: 1,
                remoteRevision: remote.revision,
                state: 'synced',
                lastSyncedAt: pulledAt,
                updatedAt: pulledAt,
                lastError: null,
              })
              profiles.put(record)
              metadataStore.put({ id: metaId, metadata: synced } satisfies StoredSyncMetadata)
              counts.importedProfiles += 1
              continue
            }
            if (!local || !metadata) {
              throw new Error('Remote Bike Profile has incomplete local cache/metadata state: ' + entityId)
            }
            if (
              metadata.accountId !== accountId ||
              metadata.entityType !== 'bike-profile' ||
              metadata.entityId !== entityId ||
              metadata.localRevision !== local.revision
            ) {
              throw new Error('Remote Bike Profile local revision metadata does not match: ' + entityId)
            }

            if (metadata.state === 'synced') {
              if (remote.revision > (metadata.remoteRevision ?? 0)) {
                const nextRevision = local.revision + 1
                const updatedRecord: AccountBikeProfileRecord = {
                  ...local,
                  profile: remote.profile,
                  revision: nextRevision,
                  savedAt: remote.savedAt,
                }
                const updatedMetadata = makeSyncMetadata({
                  ...metadata,
                  localRevision: nextRevision,
                  remoteRevision: remote.revision,
                  state: 'synced',
                  lastSyncedAt: pulledAt,
                  updatedAt: pulledAt,
                  lastError: null,
                })
                profiles.put(updatedRecord)
                metadataStore.put({ id: metaId, metadata: updatedMetadata } satisfies StoredSyncMetadata)
                counts.updatedProfiles += 1
              } else if (
                remote.revision === metadata.remoteRevision &&
                !equalJsonSnapshots(remote.profile, local.profile)
              ) {
                throw new Error(
                  'Remote Bike Profile payload changed without a revision change: ' + entityId,
                )
              }
            } else if (
              metadata.state === 'pending-upload' ||
              metadata.state === 'pending-delete' ||
              metadata.state === 'conflict' ||
              metadata.state === 'blocked'
            ) {
              // A push or explicit conflict-resolution action owns dirty rows.
              // Never overwrite local edits or tombstones during a pull.
              counts.preservedLocalChanges += 1
            }
          }

          for (const [entityId, local] of localProfiles) {
            if (remoteProfileById.has(entityId)) continue
            const metaId = metadataKey(accountId, 'bike-profile', entityId)
            const metadata = metadataById.get(metaId)
            if (!metadata) throw new Error('Local Bike Profile is missing sync metadata: ' + entityId)
            if (
              metadata.state === 'synced' ||
              (metadata.state === 'pending-delete' && metadata.remoteRevision !== null)
            ) {
              // A pending-delete profile with no remote revision may still
              // need to be created so queued dependent AnalysisRuns can retain
              // their original source identity before the delete is sent.
              profiles.delete(local.id)
              metadataStore.delete(metaId)
              for (const item of operationsByEntity.get(metaId) ?? []) outbox.delete(item.id)
              counts.removedProfiles += 1
            } else {
              counts.preservedLocalChanges += 1
            }
          }

          for (const [entityId, remote] of remoteRunById) {
            const cacheId = analysisCacheKey(accountId, entityId)
            const metaId = metadataKey(accountId, 'analysis-run', entityId)
            const local = localRuns.get(entityId)
            const metadata = metadataById.get(metaId)
            if (!local && !metadata) {
              const record: AccountAnalysisRunRecord = {
                id: cacheId,
                accountId,
                entityId,
                run: remote.run,
                savedAt: remote.savedAt,
              }
              const synced = makeSyncMetadata({
                accountId,
                entityType: 'analysis-run',
                entityId,
                localRevision: null,
                remoteRevision: null,
                state: 'synced',
                lastSyncedAt: pulledAt,
                updatedAt: pulledAt,
                lastError: null,
              })
              runs.put(record)
              metadataStore.put({ id: metaId, metadata: synced } satisfies StoredSyncMetadata)
              counts.importedAnalysisRuns += 1
              continue
            }
            if (!local || !metadata) {
              throw new Error('Remote AnalysisRun has incomplete local cache/metadata state: ' + entityId)
            }
            if (
              metadata.accountId !== accountId ||
              metadata.entityType !== 'analysis-run' ||
              metadata.entityId !== entityId ||
              metadata.localRevision !== null ||
              metadata.remoteRevision !== null
            ) {
              throw new Error('Remote AnalysisRun sync metadata does not match: ' + entityId)
            }

            if (metadata.state === 'synced' && !equalJsonSnapshots(remote.run, local.run)) {
              throw new Error(
                'Immutable AnalysisRun payload differs for an already-synchronized ID: ' + entityId,
              )
            }
            if (
              metadata.state === 'pending-upload' ||
              metadata.state === 'pending-delete' ||
              metadata.state === 'conflict' ||
              metadata.state === 'blocked'
            ) {
              counts.preservedLocalChanges += 1
            } else if (metadata.state === 'synced') {
              metadataStore.put({
                id: metaId,
                metadata: makeSyncMetadata({
                  ...metadata,
                  lastSyncedAt: pulledAt,
                  updatedAt: pulledAt,
                }),
              } satisfies StoredSyncMetadata)
            }
          }

          for (const [entityId, local] of localRuns) {
            if (remoteRunById.has(entityId)) continue
            const metaId = metadataKey(accountId, 'analysis-run', entityId)
            const metadata = metadataById.get(metaId)
            if (!metadata) throw new Error('Local AnalysisRun is missing sync metadata: ' + entityId)
            if (
              metadata.state === 'synced' ||
              (metadata.state === 'pending-delete' && metadata.lastSyncedAt !== null)
            ) {
              // An unsynced create followed by a local delete is still sent in
              // order as create -> delete. Only a confirmed remote snapshot
              // absence may retire a previously synchronized AnalysisRun.
              runs.delete(local.id)
              metadataStore.delete(metaId)
              for (const item of operationsByEntity.get(metaId) ?? []) outbox.delete(item.id)
              counts.removedAnalysisRuns += 1
            } else {
              counts.preservedLocalChanges += 1
            }
          }

          result = counts
        } catch (error) {
          fail(error instanceof Error ? error : new Error(String(error)))
        }
      }

      const complete = () => {
        pending -= 1
        applySnapshot()
      }
      profileRequest.onsuccess = () => {
        profileValues = profileRequest.result as unknown[]
        complete()
      }
      runRequest.onsuccess = () => {
        runValues = runRequest.result as unknown[]
        complete()
      }
      metadataRequest.onsuccess = () => {
        metadataValues = metadataRequest.result as unknown[]
        complete()
      }
      outboxRequest.onsuccess = () => {
        operationValues = outboxRequest.result as unknown[]
        complete()
      }
      profileRequest.onerror = () => fail(profileRequest.error ?? new Error('Unable to read local Bike Profiles before pull.'))
      runRequest.onerror = () => fail(runRequest.error ?? new Error('Unable to read local AnalysisRuns before pull.'))
      metadataRequest.onerror = () => fail(metadataRequest.error ?? new Error('Unable to read account sync metadata before pull.'))
      outboxRequest.onerror = () => fail(outboxRequest.error ?? new Error('Unable to read account sync outbox before pull.'))
      transaction.oncomplete = () => {
        if (result) resolve(result)
        else reject(failure ?? new Error('Remote account snapshot reconciliation completed without a result.'))
      }
      transaction.onerror = () => reject(failure ?? transaction.error ?? new Error('Remote account snapshot reconciliation failed.'))
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Remote account snapshot reconciliation was aborted.'))
    })
  }
  async recordConflict(
    accountId: string,
    operationId: string,
    conflict: SyncConflictRecord,
  ): Promise<void> {
    requireAccountId(accountId)
    const checkedConflict = validateSyncConflictRecord(conflict)
    const conflictSnapshot = checkedConflict.value
    if (
      !checkedConflict.valid ||
      !conflictSnapshot ||
      conflictSnapshot.accountId !== accountId
    ) {
      throw new TypeError('Invalid sync conflict record: ' + checkedConflict.issues.map((item) =>
        item.path + ' ' + item.message,
      ).join('; '))
    }

    const database = await this.openDatabase()
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction([
        WORKSPACE_STORES.syncOutbox,
        WORKSPACE_STORES.syncMetadata,
        WORKSPACE_STORES.syncConflicts,
      ], 'readwrite')
      const outbox = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
      const metadataStore = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
      const conflicts = transaction.objectStore(WORKSPACE_STORES.syncConflicts)
      const operationRequest = outbox.get(operationId)
      let failure: Error | null = null

      operationRequest.onsuccess = () => {
        if (operationRequest.result === undefined) {
          failure = new Error('Cannot record a sync conflict for a missing outbox operation.')
          transaction.abort()
          return
        }
        const wrapper = operationRequest.result as StoredSyncOperation
        const opValidation = validateSyncOutboxOperation(wrapper.operation)
        if (
          wrapper.id !== operationId ||
          !opValidation.valid ||
          !opValidation.value ||
          opValidation.value.operationId !== operationId ||
          !isMatchingOperation(
            opValidation.value,
            accountId,
            conflictSnapshot.entityType,
            conflictSnapshot.entityId,
          ) ||
          conflict.operationId !== operationId
        ) {
          failure = new Error('Conflict snapshot does not match the account outbox operation.')
          transaction.abort()
          return
        }

        const operation = opValidation.value
        if (operation.action === 'upsert' || operation.action === 'create') {
          if (JSON.stringify(operation.payload) !== JSON.stringify(conflict.localPayload)) {
            failure = new Error('Conflict local payload must equal the queued immutable snapshot.')
            transaction.abort()
            return
          }
        }

        const metadataId = metadataKey(accountId, operation.entityType, operation.entityId)
        const metadataRequest = metadataStore.get(metadataId)
        metadataRequest.onsuccess = () => {
          if (metadataRequest.result === undefined) {
            failure = new Error('Sync metadata is missing for the conflicted entity.')
            transaction.abort()
            return
          }
          const stored = metadataRequest.result as StoredSyncMetadata
          const metaValidation = validateSyncMetadata(stored.metadata)
          if (
            stored.id !== metadataId ||
            !metaValidation.valid ||
            !metaValidation.value ||
            !metadataMatches(metaValidation.value, accountId, operation.entityType, operation.entityId)
          ) {
            failure = new Error('Sync metadata failed validation before conflict recording.')
            transaction.abort()
            return
          }

          const reason = conflictSnapshot.reason
          const updatedMetadata = makeSyncMetadata({
            ...metaValidation.value,
            state: 'conflict',
            updatedAt: conflictSnapshot.detectedAt,
            lastError: { code: 'sync-conflict', message: reason },
          })
          const updatedOperation: SyncOutboxOperation = {
            ...operation,
            nextAttemptAt: null,
            lastError: { code: 'sync-conflict', message: reason },
          }
          const updatedOperationValidation = validateSyncOutboxOperation(updatedOperation)
          if (!updatedOperationValidation.valid || !updatedOperationValidation.value) {
            failure = new Error('Conflicted outbox operation failed validation.')
            transaction.abort()
            return
          }
          metadataStore.put({ id: metadataId, metadata: updatedMetadata } satisfies StoredSyncMetadata)
          outbox.put({ id: operationId, operation: updatedOperationValidation.value } satisfies StoredSyncOperation)
          conflicts.put({ id: conflictSnapshot.conflictId, conflict: conflictSnapshot } satisfies StoredSyncConflict)
        }
        metadataRequest.onerror = () => {
          failure = metadataRequest.error instanceof Error
            ? metadataRequest.error
            : new Error('Unable to read sync metadata while recording conflict.')
          transaction.abort()
        }
      }

      operationRequest.onerror = () => {
        failure = operationRequest.error instanceof Error
          ? operationRequest.error
          : new Error('Unable to read sync outbox operation while recording conflict.')
        transaction.abort()
      }
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(failure ?? transaction.error ?? new Error('Sync conflict transaction failed.'))
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Sync conflict transaction aborted.'))
    })
  }

  async listConflicts(accountId: string): Promise<readonly SyncConflictRecord[]> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    return new Promise((resolve, reject) => {
      const request = database.transaction(WORKSPACE_STORES.syncConflicts, 'readonly')
        .objectStore(WORKSPACE_STORES.syncConflicts)
        .index('by-account-detected')
        .getAll(IDBKeyRange.bound(
          [accountId, ''],
          [accountId, INDEX_UPPER_BOUND],
        ))
      request.onsuccess = () => {
        try {
          const conflicts = (request.result as unknown[]).map((value) => {
            if (typeof value !== 'object' || value === null || Array.isArray(value)) {
              throw new Error('Stored sync conflict row is malformed.')
            }
            const wrapper = value as Record<string, unknown>
            const checked = validateSyncConflictRecord(wrapper.conflict)
            if (
              typeof wrapper.id !== 'string' ||
              !checked.valid ||
              !checked.value ||
              wrapper.id !== checked.value.conflictId ||
              checked.value.accountId !== accountId
            ) {
              throw new Error('Stored sync conflict failed validation.')
            }
            return checked.value
          })
          conflicts.sort((a, b) => a.detectedAt.localeCompare(b.detectedAt))
          resolve(conflicts)
        } catch (error) {
          reject(error)
        }
      }
      request.onerror = () => reject(request.error ?? new Error('Unable to list sync conflicts.'))
    })
  }

  async getSyncMetadata(
    accountId: string,
    entityType: SyncEntityType,
    entityId: string,
  ): Promise<SyncMetadata | null> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    const key = metadataKey(accountId, entityType, entityId)
    return new Promise((resolve, reject) => {
      const request = database.transaction(WORKSPACE_STORES.syncMetadata, 'readonly')
        .objectStore(WORKSPACE_STORES.syncMetadata).get(key)
      request.onsuccess = () => {
        if (request.result === undefined) {
          resolve(null)
          return
        }
        const wrapper = request.result as StoredSyncMetadata
        const validation = validateSyncMetadata(wrapper.metadata)
        if (wrapper.id !== key || !validation.valid || !validation.value ||
          !metadataMatches(validation.value, accountId, entityType, entityId)) {
          reject(new Error('Stored sync metadata failed validation.'))
          return
        }
        resolve(validation.value)
      }
      request.onerror = () => reject(request.error ?? new Error('Unable to read sync metadata.'))
    })
  }

  async listAllOutbox(accountId: string): Promise<readonly SyncOutboxOperation[]> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    const transaction = database.transaction(WORKSPACE_STORES.syncOutbox, 'readonly')
    const request = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
      .index('by-account-enqueued').getAll(outboxAccountRange(accountId))
    return new Promise((resolve, reject) => {
      request.onsuccess = () => {
        try {
          const operations = (request.result as unknown[]).map((value) => {
            if (typeof value !== 'object' || value === null || Array.isArray(value)) {
              throw new Error('Stored sync outbox contains a malformed row.')
            }
            const wrapper = value as Record<string, unknown>
            const checked = validateSyncOutboxOperation(wrapper.operation)
            if (
              typeof wrapper.id !== 'string' ||
              !checked.valid ||
              !checked.value ||
              checked.value.operationId !== wrapper.id ||
              checked.value.accountId !== accountId
            ) {
              throw new Error('Stored sync outbox operation failed account validation.')
            }
            return checked.value
          })
          operations.sort((a, b) =>
            operationPriority(a) - operationPriority(b) ||
            a.enqueuedAt.localeCompare(b.enqueuedAt) ||
            a.operationId.localeCompare(b.operationId),
          )
          resolve(operations)
        } catch (error) {
          reject(error)
        }
      }
      request.onerror = () => reject(
        request.error ?? new Error('Unable to list all account sync operations.'),
      )
      transaction.onabort = () => reject(
        transaction.error ?? new Error('Listing account sync operations was aborted.'),
      )
    })
  }

  async listOutbox(
    accountId: string,
    options: { readonly readyAt?: string; readonly limit?: number } = {},
  ): Promise<readonly SyncOutboxOperation[]> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    const readyAt = options.readyAt ?? new Date().toISOString()
    const limit = options.limit ?? 100
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
      throw new RangeError('Outbox limit must be an integer between 1 and 1000.')
    }
    return new Promise((resolve, reject) => {
      const transaction = database.transaction([
        WORKSPACE_STORES.syncOutbox,
        WORKSPACE_STORES.syncMetadata,
      ], 'readonly')
      const request = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
        .index('by-account-enqueued').getAll(outboxAccountRange(accountId))
      const metadataRequest = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
        .index('by-account-entity').getAll(metadataAccountRange(accountId))
      let pending = 2
      let outboxValues: unknown[] = []
      let metadataValues: unknown[] = []
      let completed = false

      const finish = () => {
        pending -= 1
        if (pending !== 0 || completed) return
        completed = true
        try {
          const metadataById = new Map<string, SyncMetadata>()
          for (const value of metadataValues) {
            if (typeof value !== 'object' || value === null || Array.isArray(value)) continue
            const wrapper = value as Record<string, unknown>
            const checked = validateSyncMetadata(wrapper.metadata)
            if (typeof wrapper.id !== 'string' || !checked.valid || !checked.value ||
              checked.value.accountId !== accountId) {
              throw new Error('Stored sync metadata failed validation while reading the outbox.')
            }
            metadataById.set(wrapper.id, checked.value)
          }

          const ordered = outboxValues
            .filter((value) => typeof value === 'object' && value !== null && !Array.isArray(value))
            .map((value) => {
              const wrapper = value as Record<string, unknown>
              const checked = validateSyncOutboxOperation(wrapper.operation)
              if (typeof wrapper.id !== 'string' || !checked.valid || !checked.value ||
                checked.value.operationId !== wrapper.id || checked.value.accountId !== accountId) {
                throw new Error('Stored sync outbox operation failed validation.')
              }
              return { id: wrapper.id, operation: checked.value }
            })
            .sort((a, b) =>
              operationPriority(a.operation) - operationPriority(b.operation) ||
              (a.operation.entityType === 'bike-profile' && a.operation.action === 'upsert' &&
                b.operation.entityType === 'bike-profile' && b.operation.action === 'upsert'
                ? a.operation.localRevision - b.operation.localRevision
                : 0) ||
              a.operation.enqueuedAt.localeCompare(b.operation.enqueuedAt) ||
              a.operation.operationId.localeCompare(b.operation.operationId),
            )

          // Select the oldest operation for each entity before filtering retry
          // times. A delayed create/update must block later writes/deletes for
          // the same entity; otherwise a newer revision could bypass the
          // operation whose remote acknowledgement it depends on.
          const seenEntities = new Set<string>()
          const firstPerEntity = ordered.filter(({ operation }) => {
            const key = metadataKey(accountId, operation.entityType, operation.entityId)
            if (seenEntities.has(key)) return false
            seenEntities.add(key)
            return true
          })

          const ready = firstPerEntity
            .filter(({ operation }) =>
              operation.nextAttemptAt === null || operation.nextAttemptAt <= readyAt,
            )
            .filter(({ operation }) => {
              const key = metadataKey(accountId, operation.entityType, operation.entityId)
              const metadata = metadataById.get(key)
              if (!metadata || metadata.state === 'conflict' || metadata.state === 'blocked') return false

              if (operation.entityType === 'bike-profile' && operation.action === 'delete') {
                return operation.baseRemoteRevision !== null &&
                  metadata.remoteRevision !== null
              }
              if (operation.entityType === 'analysis-run' && operation.action === 'delete') {
                return metadata.lastSyncedAt !== null
              }
              if (operation.entityType === 'analysis-run' && operation.action === 'create') {
                const sourceId = operation.payload.source.profileId
                if (sourceId === null) return true
                const sourceMetadata = metadataById.get(
                  metadataKey(accountId, 'bike-profile', sourceId),
                )
                return !!sourceMetadata &&
                  sourceMetadata.remoteRevision !== null &&
                  sourceMetadata.state !== 'conflict' &&
                  sourceMetadata.state !== 'blocked'
              }
              return true
            })
            .slice(0, limit)
            .map((item) => item.operation)
          resolve(ready)
        } catch (error) {
          reject(error)
        }
      }

      request.onsuccess = () => {
        outboxValues = request.result as unknown[]
        finish()
      }
      metadataRequest.onsuccess = () => {
        metadataValues = metadataRequest.result as unknown[]
        finish()
      }
      request.onerror = () => reject(request.error ?? new Error('Unable to list sync outbox.'))
      metadataRequest.onerror = () => reject(
        metadataRequest.error ?? new Error('Unable to inspect sync metadata for outbox readiness.'),
      )
    })
  }

  /**
   * Mark a profile upload as accepted by the server. If a newer profile update
   * or delete is already queued, its baseRemoteRevision is advanced to the
   * revision returned by the acknowledged server write.
   */
  async acknowledgeProfileUpsert(
    accountId: string,
    operationId: string,
    remoteRevision: number,
    acknowledgedAt = new Date().toISOString(),
  ): Promise<void> {
    requireAccountId(accountId)
    if (!Number.isInteger(remoteRevision) || remoteRevision < 1) {
      throw new RangeError('Acknowledged remote revision must be positive.')
    }
    const database = await this.openDatabase()
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction([
        WORKSPACE_STORES.syncOutbox,
        WORKSPACE_STORES.syncMetadata,
      ], 'readwrite')
      const outbox = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
      const metadataStore = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
      const operationRequest = outbox.get(operationId)
      const allOperationsRequest = outbox.index('by-account-enqueued').getAll(outboxAccountRange(accountId))
      let pending = 2
      let targetOperation: SyncOutboxOperation | null = null
      let storedOperations: StoredSyncOperation[] = []
      let failure: Error | null = null
      let finished = false

      const fail = (error: Error) => {
        if (failure) return
        failure = error
        try { transaction.abort() } catch { /* transaction may already be inactive */ }
      }

      const maybeAcknowledge = () => {
        if (pending !== 0 || finished || failure) return
        finished = true
        if (!targetOperation) return

        const key = metadataKey(accountId, 'bike-profile', targetOperation.entityId)
        const metadataRequest = metadataStore.get(key)
        metadataRequest.onsuccess = () => {
          if (metadataRequest.result === undefined) {
            fail(new Error('Profile sync metadata disappeared before acknowledgement.'))
            return
          }
          const stored = metadataRequest.result as StoredSyncMetadata
          const metaValidation = validateSyncMetadata(stored.metadata)
          if (stored.id !== key || !metaValidation.valid || !metaValidation.value) {
            fail(new Error('Profile sync metadata failed validation before acknowledgement.'))
            return
          }

          const current = metaValidation.value
          const acknowledgedOperation = targetOperation as Extract<SyncOutboxOperation, { entityType: 'bike-profile'; action: 'upsert' }> | null
          if (!acknowledgedOperation) {
            fail(new Error('The acknowledged profile operation must be an upsert.'))
            return
          }
          const hasNewerLocalWork = current.localRevision !== acknowledgedOperation.localRevision
          const nextState: SyncState = current.state === 'pending-delete'
            ? 'pending-delete'
            : hasNewerLocalWork
              ? 'pending-upload'
              : 'synced'
          const updated = makeSyncMetadata({
            ...current,
            remoteRevision,
            state: nextState,
            lastSyncedAt: acknowledgedAt,
            updatedAt: acknowledgedAt,
            lastError: null,
          })
          metadataStore.put({ id: key, metadata: updated } satisfies StoredSyncMetadata)

          // A profile may have been edited or marked for deletion while an
          // earlier create/update was in flight. Rebase that queued operation
          // onto the revision returned by the acknowledged request.
          for (const item of storedOperations) {
            if (item.id === operationId ||
              item.operation.accountId !== accountId ||
              item.operation.entityType !== 'bike-profile' ||
              item.operation.entityId !== targetOperation?.entityId) continue

            if (item.operation.action === 'upsert') {
              const rebased: SyncOutboxOperation = {
                ...item.operation,
                baseRemoteRevision: remoteRevision,
              }
              const checked = validateSyncOutboxOperation(rebased)
              if (!checked.valid || !checked.value) {
                fail(new Error('A queued profile update failed validation while rebasing its remote revision.'))
                return
              }
              outbox.put({ id: item.id, operation: checked.value } satisfies StoredSyncOperation)
            } else if (item.operation.action === 'delete') {
              const rebased: SyncOutboxOperation = {
                ...item.operation,
                baseRemoteRevision: remoteRevision,
              }
              const checked = validateSyncOutboxOperation(rebased)
              if (!checked.valid || !checked.value) {
                fail(new Error('A queued profile delete failed validation while rebasing its remote revision.'))
                return
              }
              outbox.put({ id: item.id, operation: checked.value } satisfies StoredSyncOperation)
            }
          }
          outbox.delete(operationId)
        }
        metadataRequest.onerror = () => fail(
          metadataRequest.error instanceof Error
            ? metadataRequest.error
            : new Error('Unable to read profile metadata during acknowledgement.'),
        )
      }

      operationRequest.onsuccess = () => {
        if (operationRequest.result === undefined) {
          fail(new Error('Profile upsert acknowledgement references a missing outbox operation: ' + operationId))
        } else {
          const wrapper = operationRequest.result as StoredSyncOperation
          const checked = validateSyncOutboxOperation(wrapper.operation)
          if (
            wrapper.id !== operationId ||
            !checked.valid ||
            !checked.value ||
            checked.value.operationId !== wrapper.id ||
            checked.value.accountId !== accountId ||
            checked.value.entityType !== 'bike-profile' ||
            checked.value.action !== 'upsert'
          ) {
            fail(new Error('The acknowledged operation is not a valid profile upsert for this account.'))
          } else {
            targetOperation = checked.value
          }
        }
        pending -= 1
        maybeAcknowledge()
      }
      allOperationsRequest.onsuccess = () => {
        for (const value of allOperationsRequest.result as unknown[]) {
          if (typeof value !== 'object' || value === null || Array.isArray(value)) continue
          const wrapper = value as Record<string, unknown>
          const checked = validateSyncOutboxOperation(wrapper.operation)
          if (typeof wrapper.id !== 'string' || !checked.valid || !checked.value || checked.value.operationId !== wrapper.id) {
            fail(new Error('Stored sync outbox contains a malformed operation during acknowledgement.'))
            break
          }
          storedOperations.push({ id: wrapper.id, operation: checked.value })
        }
        pending -= 1
        maybeAcknowledge()
      }
      operationRequest.onerror = () => fail(
        operationRequest.error instanceof Error
          ? operationRequest.error
          : new Error('Unable to read profile outbox operation.'),
      )
      allOperationsRequest.onerror = () => fail(
        allOperationsRequest.error instanceof Error
          ? allOperationsRequest.error
          : new Error('Unable to read queued operations during profile acknowledgement.'),
      )
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(failure ?? transaction.error ?? new Error('Profile acknowledgement failed.'))
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Profile acknowledgement was aborted.'))
    })
  }

  async acknowledgeAnalysisRunCreate(
    accountId: string,
    operationId: string,
    acknowledgedAt = new Date().toISOString(),
  ): Promise<void> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction([
        WORKSPACE_STORES.syncOutbox,
        WORKSPACE_STORES.syncMetadata,
      ], 'readwrite')
      const outbox = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
      const metadataStore = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
      const operationRequest = outbox.get(operationId)
      let failure: Error | null = null

      operationRequest.onsuccess = () => {
        if (operationRequest.result === undefined) {
          failure = new Error('AnalysisRun create acknowledgement references a missing outbox operation: ' + operationId)
          transaction.abort()
          return
        }
        const wrapper = operationRequest.result as StoredSyncOperation
        const checked = validateSyncOutboxOperation(wrapper.operation)
        if (
          wrapper.id !== operationId ||
          !checked.valid ||
          !checked.value ||
          checked.value.operationId !== wrapper.id ||
          checked.value.accountId !== accountId ||
          checked.value.entityType !== 'analysis-run' ||
          checked.value.action !== 'create'
        ) {
          failure = new Error('The acknowledged operation is not a valid AnalysisRun create for this account.')
          transaction.abort()
          return
        }
        const operation = checked.value
        const key = metadataKey(accountId, 'analysis-run', operation.entityId)
        const metadataRequest = metadataStore.get(key)
        metadataRequest.onsuccess = () => {
          if (metadataRequest.result === undefined) {
            failure = new Error('AnalysisRun sync metadata disappeared before create acknowledgement.')
            transaction.abort()
            return
          }
          const stored = metadataRequest.result as StoredSyncMetadata
          const metaValidation = validateSyncMetadata(stored.metadata)
          if (stored.id !== key || !metaValidation.valid || !metaValidation.value) {
            failure = new Error('AnalysisRun metadata failed validation before acknowledgement.')
            transaction.abort()
            return
          }
          const current = metaValidation.value
          const updated = makeSyncMetadata({
            ...current,
            state: current.state === 'pending-delete' ? 'pending-delete' : 'synced',
            lastSyncedAt: acknowledgedAt,
            updatedAt: acknowledgedAt,
            lastError: null,
          })
          metadataStore.put({ id: key, metadata: updated } satisfies StoredSyncMetadata)
          outbox.delete(operationId)
        }
        metadataRequest.onerror = () => {
          failure = metadataRequest.error instanceof Error
            ? metadataRequest.error
            : new Error('Unable to read AnalysisRun metadata during acknowledgement.')
          transaction.abort()
        }
      }
      operationRequest.onerror = () => {
        failure = operationRequest.error instanceof Error
          ? operationRequest.error
          : new Error('Unable to read AnalysisRun create operation.')
        transaction.abort()
      }
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(failure ?? transaction.error ?? new Error('AnalysisRun create acknowledgement failed.'))
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('AnalysisRun create acknowledgement aborted.'))
    })
  }

  private async acknowledgeDelete(
    accountId: string,
    operationId: string,
    entityType: 'bike-profile' | 'analysis-run',
  ): Promise<void> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    const stores = [
      WORKSPACE_STORES.syncOutbox,
      WORKSPACE_STORES.syncMetadata,
      entityType === 'bike-profile'
        ? WORKSPACE_STORES.accountBikeProfiles
        : WORKSPACE_STORES.accountAnalysisRuns,
    ]
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(stores, 'readwrite')
      const outbox = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
      const metadataStore = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
      const entityStore = transaction.objectStore(
        entityType === 'bike-profile'
          ? WORKSPACE_STORES.accountBikeProfiles
          : WORKSPACE_STORES.accountAnalysisRuns,
      )
      const operationRequest = outbox.get(operationId)
      let failure: Error | null = null

      operationRequest.onsuccess = () => {
        if (operationRequest.result === undefined) {
          failure = new Error('Sync delete operation not found: ' + operationId)
          transaction.abort()
          return
        }
        const wrapper = operationRequest.result as StoredSyncOperation
        const checked = validateSyncOutboxOperation(wrapper.operation)
        if (
          wrapper.id !== operationId ||
          !checked.valid ||
          !checked.value ||
          checked.value.operationId !== wrapper.id ||
          checked.value.accountId !== accountId ||
          checked.value.entityType !== entityType ||
          checked.value.action !== 'delete'
        ) {
          failure = new Error('The acknowledged operation is not a valid delete for this account.')
          transaction.abort()
          return
        }
        const operation = checked.value
        const key = metadataKey(accountId, entityType, operation.entityId)
        const cacheKey = entityType === 'bike-profile'
          ? profileCacheKey(accountId, operation.entityId)
          : analysisCacheKey(accountId, operation.entityId)
        const metadataRequest = metadataStore.get(key)
        metadataRequest.onsuccess = () => {
          if (metadataRequest.result === undefined) {
            failure = new Error('Sync metadata disappeared before delete acknowledgement.')
            transaction.abort()
            return
          }
          const stored = metadataRequest.result as StoredSyncMetadata
          const metaValidation = validateSyncMetadata(stored.metadata)
          if (stored.id !== key || !metaValidation.valid || !metaValidation.value) {
            failure = new Error('Sync metadata failed validation before delete acknowledgement.')
            transaction.abort()
            return
          }
          entityStore.delete(cacheKey)
          metadataStore.delete(key)
          outbox.delete(operationId)
        }
        metadataRequest.onerror = () => {
          failure = metadataRequest.error instanceof Error
            ? metadataRequest.error
            : new Error('Unable to read sync metadata during delete acknowledgement.')
          transaction.abort()
        }
      }
      operationRequest.onerror = () => {
        failure = operationRequest.error instanceof Error
          ? operationRequest.error
          : new Error('Unable to read sync delete operation.')
        transaction.abort()
      }
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(failure ?? transaction.error ?? new Error('Sync delete acknowledgement failed.'))
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Sync delete acknowledgement aborted.'))
    })
  }

  async acknowledgeBikeProfileDelete(accountId: string, operationId: string): Promise<void> {
    return this.acknowledgeDelete(accountId, operationId, 'bike-profile')
  }

  async acknowledgeAnalysisRunDelete(accountId: string, operationId: string): Promise<void> {
    return this.acknowledgeDelete(accountId, operationId, 'analysis-run')
  }

  async markOperationFailure(
    accountId: string,
    operationId: string,
    kind: SyncFailureKind,
    error: SyncErrorSnapshot,
    nextAttemptAt: string | null,
  ): Promise<void> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction([
        WORKSPACE_STORES.syncOutbox,
        WORKSPACE_STORES.syncMetadata,
      ], 'readwrite')
      const outbox = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
      const metadataStore = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
      const operationRequest = outbox.get(operationId)
      let failure: Error | null = null

      operationRequest.onsuccess = () => {
        if (operationRequest.result === undefined) {
          failure = new Error('Sync outbox operation not found: ' + operationId)
          transaction.abort()
          return
        }
        const wrapper = operationRequest.result as StoredSyncOperation
        const validation = validateSyncOutboxOperation(wrapper.operation)
        if (
          wrapper.id !== operationId ||
          !validation.valid ||
          !validation.value ||
          validation.value.operationId !== wrapper.id ||
          validation.value.accountId !== accountId
        ) {
          failure = new Error('Outbox operation does not belong to the requested account.')
          transaction.abort()
          return
        }
        const operation = validation.value
        const updatedOperation = {
          ...operation,
          attemptCount: operation.attemptCount + 1,
          nextAttemptAt: kind === 'transient' ? nextAttemptAt : null,
          lastError: error,
        } as SyncOutboxOperation
        const updatedValidation = validateSyncOutboxOperation(updatedOperation)
        if (!updatedValidation.valid || !updatedValidation.value) {
          failure = new Error('Updated outbox operation failed validation.')
          transaction.abort()
          return
        }
        outbox.put({ id: operationId, operation: updatedValidation.value } satisfies StoredSyncOperation)

        const key = metadataKey(accountId, operation.entityType, operation.entityId)
        const metadataRequest = metadataStore.get(key)
        metadataRequest.onsuccess = () => {
          if (metadataRequest.result === undefined) {
            failure = new Error('Sync metadata not found for failed outbox operation.')
            transaction.abort()
            return
          }
          const stored = metadataRequest.result as StoredSyncMetadata
          const metaValidation = validateSyncMetadata(stored.metadata)
          if (!metaValidation.valid || !metaValidation.value || stored.id !== key) {
            failure = new Error('Sync metadata failed validation while marking an operation failure.')
            transaction.abort()
            return
          }
          const state: SyncState = kind === 'conflict'
            ? 'conflict'
            : kind === 'blocked'
              ? 'blocked'
              : metaValidation.value.state
          const updatedMetadata = makeSyncMetadata({
            ...metaValidation.value,
            state,
            updatedAt: new Date().toISOString(),
            lastError: error,
          })
          metadataStore.put({ id: key, metadata: updatedMetadata } satisfies StoredSyncMetadata)
        }
        metadataRequest.onerror = () => {
          failure = metadataRequest.error instanceof Error
            ? metadataRequest.error
            : new Error('Unable to read sync metadata for failure handling.')
          transaction.abort()
        }
      }

      operationRequest.onerror = () => {
        failure = operationRequest.error instanceof Error
          ? operationRequest.error
          : new Error('Unable to read sync operation for failure handling.')
        transaction.abort()
      }
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(failure ?? transaction.error ?? new Error('Unable to record sync failure.'))
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Sync failure transaction aborted.'))
    })
  }

  async close(): Promise<void> {
    if (!this.databasePromise) return
    const database = await this.databasePromise
    database.close()
    this.databasePromise = null
  }
}
, message: 'Remote AnalysisRun timestamp is invalid.' }],
        )
      }
      if (remoteRunById.has(item.run.id)) {
        throw new Error('Remote snapshot contains a duplicate AnalysisRun ID: ' + item.run.id)
      }
      remoteRunById.set(item.run.id, {
        run: cloneJson(item.run),
        savedAt: item.savedAt,
      })
    }

    const database = await this.openDatabase()
    return new Promise((resolve, reject) => {
      const transaction = database.transaction([
        WORKSPACE_STORES.accountBikeProfiles,
        WORKSPACE_STORES.accountAnalysisRuns,
        WORKSPACE_STORES.syncMetadata,
        WORKSPACE_STORES.syncOutbox,
      ], 'readwrite')
      const profiles = transaction.objectStore(WORKSPACE_STORES.accountBikeProfiles)
      const runs = transaction.objectStore(WORKSPACE_STORES.accountAnalysisRuns)
      const metadataStore = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
      const outbox = transaction.objectStore(WORKSPACE_STORES.syncOutbox)

      const profileRequest = profiles.index('by-account-domain-id').getAll(accountEntityRange(accountId))
      const runRequest = runs.index('by-account-domain-id').getAll(accountEntityRange(accountId))
      const metadataRequest = metadataStore.index('by-account-entity').getAll(metadataAccountRange(accountId))
      const outboxRequest = outbox.index('by-account-enqueued').getAll(outboxAccountRange(accountId))

      let pending = 4
      let profileValues: unknown[] = []
      let runValues: unknown[] = []
      let metadataValues: unknown[] = []
      let operationValues: unknown[] = []
      let failure: Error | null = null
      let result: {
        importedProfiles: number
        updatedProfiles: number
        removedProfiles: number
        importedAnalysisRuns: number
        removedAnalysisRuns: number
        preservedLocalChanges: number
      } | null = null

      const fail = (error: Error) => {
        if (failure) return
        failure = error
        try { transaction.abort() } catch { /* transaction may already be inactive */ }
      }

      const applySnapshot = () => {
        if (pending !== 0 || failure || result) return
        try {
          const metadataById = new Map<string, SyncMetadata>()
          for (const value of metadataValues) {
            if (typeof value !== 'object' || value === null || Array.isArray(value)) {
              throw new Error('Stored sync metadata row is malformed during remote reconciliation.')
            }
            const wrapper = value as Record<string, unknown>
            const checked = validateSyncMetadata(wrapper.metadata)
            if (
              typeof wrapper.id !== 'string' ||
              !checked.valid ||
              !checked.value ||
              checked.value.accountId !== accountId ||
              wrapper.id !== metadataKey(accountId, checked.value.entityType, checked.value.entityId)
            ) {
              throw new Error('Stored sync metadata failed validation during remote reconciliation.')
            }
            metadataById.set(wrapper.id, checked.value)
          }

          const operationsByEntity = new Map<string, StoredSyncOperation[]>()
          for (const value of operationValues) {
            if (typeof value !== 'object' || value === null || Array.isArray(value)) {
              throw new Error('Stored sync outbox row is malformed during remote reconciliation.')
            }
            const wrapper = value as Record<string, unknown>
            const checked = validateSyncOutboxOperation(wrapper.operation)
            if (
              typeof wrapper.id !== 'string' ||
              !checked.valid ||
              !checked.value ||
              checked.value.accountId !== accountId ||
              checked.value.operationId !== wrapper.id
            ) {
              throw new Error('Stored sync outbox operation failed validation during remote reconciliation.')
            }
            const key = metadataKey(accountId, checked.value.entityType, checked.value.entityId)
            const items = operationsByEntity.get(key) ?? []
            items.push({ id: wrapper.id, operation: checked.value })
            operationsByEntity.set(key, items)
          }

          const localProfiles = new Map<string, AccountBikeProfileRecord>()
          for (const value of profileValues) {
            const row = decodeAccountBikeProfileRecord(value, accountId)
            if (localProfiles.has(row.entityId)) {
              throw new Error('Duplicate local account Bike Profile cache key: ' + row.entityId)
            }
            localProfiles.set(row.entityId, row)
          }

          const localRuns = new Map<string, AccountAnalysisRunRecord>()
          for (const value of runValues) {
            const row = decodeAccountAnalysisRunRecord(value, accountId)
            if (localRuns.has(row.entityId)) {
              throw new Error('Duplicate local account AnalysisRun cache key: ' + row.entityId)
            }
            localRuns.set(row.entityId, row)
          }

          const counts = {
            importedProfiles: 0,
            updatedProfiles: 0,
            removedProfiles: 0,
            importedAnalysisRuns: 0,
            removedAnalysisRuns: 0,
            preservedLocalChanges: 0,
          }

          for (const [entityId, remote] of remoteProfileById) {
            const cacheId = profileCacheKey(accountId, entityId)
            const metaId = metadataKey(accountId, 'bike-profile', entityId)
            const local = localProfiles.get(entityId)
            const metadata = metadataById.get(metaId)
            if (!local && !metadata) {
              const record: AccountBikeProfileRecord = {
                id: cacheId,
                accountId,
                entityId,
                profile: remote.profile,
                revision: 1,
                savedAt: remote.savedAt,
              }
              const synced = makeSyncMetadata({
                accountId,
                entityType: 'bike-profile',
                entityId,
                localRevision: 1,
                remoteRevision: remote.revision,
                state: 'synced',
                lastSyncedAt: pulledAt,
                updatedAt: pulledAt,
                lastError: null,
              })
              profiles.put(record)
              metadataStore.put({ id: metaId, metadata: synced } satisfies StoredSyncMetadata)
              counts.importedProfiles += 1
              continue
            }
            if (!local || !metadata) {
              throw new Error('Remote Bike Profile has incomplete local cache/metadata state: ' + entityId)
            }
            if (
              metadata.accountId !== accountId ||
              metadata.entityType !== 'bike-profile' ||
              metadata.entityId !== entityId ||
              metadata.localRevision !== local.revision
            ) {
              throw new Error('Remote Bike Profile local revision metadata does not match: ' + entityId)
            }

            if (metadata.state === 'synced') {
              if (remote.revision > (metadata.remoteRevision ?? 0)) {
                const nextRevision = local.revision + 1
                const updatedRecord: AccountBikeProfileRecord = {
                  ...local,
                  profile: remote.profile,
                  revision: nextRevision,
                  savedAt: remote.savedAt,
                }
                const updatedMetadata = makeSyncMetadata({
                  ...metadata,
                  localRevision: nextRevision,
                  remoteRevision: remote.revision,
                  state: 'synced',
                  lastSyncedAt: pulledAt,
                  updatedAt: pulledAt,
                  lastError: null,
                })
                profiles.put(updatedRecord)
                metadataStore.put({ id: metaId, metadata: updatedMetadata } satisfies StoredSyncMetadata)
                counts.updatedProfiles += 1
              } else if (
                remote.revision === metadata.remoteRevision &&
                !equalJsonSnapshots(remote.profile, local.profile)
              ) {
                throw new Error(
                  'Remote Bike Profile payload changed without a revision change: ' + entityId,
                )
              }
            } else if (
              metadata.state === 'pending-upload' ||
              metadata.state === 'pending-delete' ||
              metadata.state === 'conflict' ||
              metadata.state === 'blocked'
            ) {
              // A push or explicit conflict-resolution action owns dirty rows.
              // Never overwrite local edits or tombstones during a pull.
              counts.preservedLocalChanges += 1
            }
          }

          for (const [entityId, local] of localProfiles) {
            if (remoteProfileById.has(entityId)) continue
            const metaId = metadataKey(accountId, 'bike-profile', entityId)
            const metadata = metadataById.get(metaId)
            if (!metadata) throw new Error('Local Bike Profile is missing sync metadata: ' + entityId)
            if (
              metadata.state === 'synced' ||
              (metadata.state === 'pending-delete' && metadata.remoteRevision !== null)
            ) {
              // A pending-delete profile with no remote revision may still
              // need to be created so queued dependent AnalysisRuns can retain
              // their original source identity before the delete is sent.
              profiles.delete(local.id)
              metadataStore.delete(metaId)
              for (const item of operationsByEntity.get(metaId) ?? []) outbox.delete(item.id)
              counts.removedProfiles += 1
            } else {
              counts.preservedLocalChanges += 1
            }
          }

          for (const [entityId, remote] of remoteRunById) {
            const cacheId = analysisCacheKey(accountId, entityId)
            const metaId = metadataKey(accountId, 'analysis-run', entityId)
            const local = localRuns.get(entityId)
            const metadata = metadataById.get(metaId)
            if (!local && !metadata) {
              const record: AccountAnalysisRunRecord = {
                id: cacheId,
                accountId,
                entityId,
                run: remote.run,
                savedAt: remote.savedAt,
              }
              const synced = makeSyncMetadata({
                accountId,
                entityType: 'analysis-run',
                entityId,
                localRevision: null,
                remoteRevision: null,
                state: 'synced',
                lastSyncedAt: pulledAt,
                updatedAt: pulledAt,
                lastError: null,
              })
              runs.put(record)
              metadataStore.put({ id: metaId, metadata: synced } satisfies StoredSyncMetadata)
              counts.importedAnalysisRuns += 1
              continue
            }
            if (!local || !metadata) {
              throw new Error('Remote AnalysisRun has incomplete local cache/metadata state: ' + entityId)
            }
            if (
              metadata.accountId !== accountId ||
              metadata.entityType !== 'analysis-run' ||
              metadata.entityId !== entityId ||
              metadata.localRevision !== null ||
              metadata.remoteRevision !== null
            ) {
              throw new Error('Remote AnalysisRun sync metadata does not match: ' + entityId)
            }

            if (metadata.state === 'synced' && !equalJsonSnapshots(remote.run, local.run)) {
              throw new Error(
                'Immutable AnalysisRun payload differs for an already-synchronized ID: ' + entityId,
              )
            }
            if (
              metadata.state === 'pending-upload' ||
              metadata.state === 'pending-delete' ||
              metadata.state === 'conflict' ||
              metadata.state === 'blocked'
            ) {
              counts.preservedLocalChanges += 1
            } else if (metadata.state === 'synced') {
              metadataStore.put({
                id: metaId,
                metadata: makeSyncMetadata({
                  ...metadata,
                  lastSyncedAt: pulledAt,
                  updatedAt: pulledAt,
                }),
              } satisfies StoredSyncMetadata)
            }
          }

          for (const [entityId, local] of localRuns) {
            if (remoteRunById.has(entityId)) continue
            const metaId = metadataKey(accountId, 'analysis-run', entityId)
            const metadata = metadataById.get(metaId)
            if (!metadata) throw new Error('Local AnalysisRun is missing sync metadata: ' + entityId)
            if (
              metadata.state === 'synced' ||
              (metadata.state === 'pending-delete' && metadata.lastSyncedAt !== null)
            ) {
              // An unsynced create followed by a local delete is still sent in
              // order as create -> delete. Only a confirmed remote snapshot
              // absence may retire a previously synchronized AnalysisRun.
              runs.delete(local.id)
              metadataStore.delete(metaId)
              for (const item of operationsByEntity.get(metaId) ?? []) outbox.delete(item.id)
              counts.removedAnalysisRuns += 1
            } else {
              counts.preservedLocalChanges += 1
            }
          }

          result = counts
        } catch (error) {
          fail(error instanceof Error ? error : new Error(String(error)))
        }
      }

      const complete = () => {
        pending -= 1
        applySnapshot()
      }
      profileRequest.onsuccess = () => {
        profileValues = profileRequest.result as unknown[]
        complete()
      }
      runRequest.onsuccess = () => {
        runValues = runRequest.result as unknown[]
        complete()
      }
      metadataRequest.onsuccess = () => {
        metadataValues = metadataRequest.result as unknown[]
        complete()
      }
      outboxRequest.onsuccess = () => {
        operationValues = outboxRequest.result as unknown[]
        complete()
      }
      profileRequest.onerror = () => fail(profileRequest.error ?? new Error('Unable to read local Bike Profiles before pull.'))
      runRequest.onerror = () => fail(runRequest.error ?? new Error('Unable to read local AnalysisRuns before pull.'))
      metadataRequest.onerror = () => fail(metadataRequest.error ?? new Error('Unable to read account sync metadata before pull.'))
      outboxRequest.onerror = () => fail(outboxRequest.error ?? new Error('Unable to read account sync outbox before pull.'))
      transaction.oncomplete = () => {
        if (result) resolve(result)
        else reject(failure ?? new Error('Remote account snapshot reconciliation completed without a result.'))
      }
      transaction.onerror = () => reject(failure ?? transaction.error ?? new Error('Remote account snapshot reconciliation failed.'))
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Remote account snapshot reconciliation was aborted.'))
    })
  }
  async recordConflict(
    accountId: string,
    operationId: string,
    conflict: SyncConflictRecord,
  ): Promise<void> {
    requireAccountId(accountId)
    const checkedConflict = validateSyncConflictRecord(conflict)
    const conflictSnapshot = checkedConflict.value
    if (
      !checkedConflict.valid ||
      !conflictSnapshot ||
      conflictSnapshot.accountId !== accountId
    ) {
      throw new TypeError('Invalid sync conflict record: ' + checkedConflict.issues.map((item) =>
        item.path + ' ' + item.message,
      ).join('; '))
    }

    const database = await this.openDatabase()
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction([
        WORKSPACE_STORES.syncOutbox,
        WORKSPACE_STORES.syncMetadata,
        WORKSPACE_STORES.syncConflicts,
      ], 'readwrite')
      const outbox = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
      const metadataStore = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
      const conflicts = transaction.objectStore(WORKSPACE_STORES.syncConflicts)
      const operationRequest = outbox.get(operationId)
      let failure: Error | null = null

      operationRequest.onsuccess = () => {
        if (operationRequest.result === undefined) {
          failure = new Error('Cannot record a sync conflict for a missing outbox operation.')
          transaction.abort()
          return
        }
        const wrapper = operationRequest.result as StoredSyncOperation
        const opValidation = validateSyncOutboxOperation(wrapper.operation)
        if (
          wrapper.id !== operationId ||
          !opValidation.valid ||
          !opValidation.value ||
          opValidation.value.operationId !== operationId ||
          !isMatchingOperation(
            opValidation.value,
            accountId,
            conflictSnapshot.entityType,
            conflictSnapshot.entityId,
          ) ||
          conflict.operationId !== operationId
        ) {
          failure = new Error('Conflict snapshot does not match the account outbox operation.')
          transaction.abort()
          return
        }

        const operation = opValidation.value
        if (operation.action === 'upsert' || operation.action === 'create') {
          if (JSON.stringify(operation.payload) !== JSON.stringify(conflict.localPayload)) {
            failure = new Error('Conflict local payload must equal the queued immutable snapshot.')
            transaction.abort()
            return
          }
        }

        const metadataId = metadataKey(accountId, operation.entityType, operation.entityId)
        const metadataRequest = metadataStore.get(metadataId)
        metadataRequest.onsuccess = () => {
          if (metadataRequest.result === undefined) {
            failure = new Error('Sync metadata is missing for the conflicted entity.')
            transaction.abort()
            return
          }
          const stored = metadataRequest.result as StoredSyncMetadata
          const metaValidation = validateSyncMetadata(stored.metadata)
          if (
            stored.id !== metadataId ||
            !metaValidation.valid ||
            !metaValidation.value ||
            !metadataMatches(metaValidation.value, accountId, operation.entityType, operation.entityId)
          ) {
            failure = new Error('Sync metadata failed validation before conflict recording.')
            transaction.abort()
            return
          }

          const reason = conflictSnapshot.reason
          const updatedMetadata = makeSyncMetadata({
            ...metaValidation.value,
            state: 'conflict',
            updatedAt: conflictSnapshot.detectedAt,
            lastError: { code: 'sync-conflict', message: reason },
          })
          const updatedOperation: SyncOutboxOperation = {
            ...operation,
            nextAttemptAt: null,
            lastError: { code: 'sync-conflict', message: reason },
          }
          const updatedOperationValidation = validateSyncOutboxOperation(updatedOperation)
          if (!updatedOperationValidation.valid || !updatedOperationValidation.value) {
            failure = new Error('Conflicted outbox operation failed validation.')
            transaction.abort()
            return
          }
          metadataStore.put({ id: metadataId, metadata: updatedMetadata } satisfies StoredSyncMetadata)
          outbox.put({ id: operationId, operation: updatedOperationValidation.value } satisfies StoredSyncOperation)
          conflicts.put({ id: conflictSnapshot.conflictId, conflict: conflictSnapshot } satisfies StoredSyncConflict)
        }
        metadataRequest.onerror = () => {
          failure = metadataRequest.error instanceof Error
            ? metadataRequest.error
            : new Error('Unable to read sync metadata while recording conflict.')
          transaction.abort()
        }
      }

      operationRequest.onerror = () => {
        failure = operationRequest.error instanceof Error
          ? operationRequest.error
          : new Error('Unable to read sync outbox operation while recording conflict.')
        transaction.abort()
      }
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(failure ?? transaction.error ?? new Error('Sync conflict transaction failed.'))
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Sync conflict transaction aborted.'))
    })
  }

  async listConflicts(accountId: string): Promise<readonly SyncConflictRecord[]> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    return new Promise((resolve, reject) => {
      const request = database.transaction(WORKSPACE_STORES.syncConflicts, 'readonly')
        .objectStore(WORKSPACE_STORES.syncConflicts)
        .index('by-account-detected')
        .getAll(IDBKeyRange.bound(
          [accountId, ''],
          [accountId, INDEX_UPPER_BOUND],
        ))
      request.onsuccess = () => {
        try {
          const conflicts = (request.result as unknown[]).map((value) => {
            if (typeof value !== 'object' || value === null || Array.isArray(value)) {
              throw new Error('Stored sync conflict row is malformed.')
            }
            const wrapper = value as Record<string, unknown>
            const checked = validateSyncConflictRecord(wrapper.conflict)
            if (
              typeof wrapper.id !== 'string' ||
              !checked.valid ||
              !checked.value ||
              wrapper.id !== checked.value.conflictId ||
              checked.value.accountId !== accountId
            ) {
              throw new Error('Stored sync conflict failed validation.')
            }
            return checked.value
          })
          conflicts.sort((a, b) => a.detectedAt.localeCompare(b.detectedAt))
          resolve(conflicts)
        } catch (error) {
          reject(error)
        }
      }
      request.onerror = () => reject(request.error ?? new Error('Unable to list sync conflicts.'))
    })
  }

  async getSyncMetadata(
    accountId: string,
    entityType: SyncEntityType,
    entityId: string,
  ): Promise<SyncMetadata | null> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    const key = metadataKey(accountId, entityType, entityId)
    return new Promise((resolve, reject) => {
      const request = database.transaction(WORKSPACE_STORES.syncMetadata, 'readonly')
        .objectStore(WORKSPACE_STORES.syncMetadata).get(key)
      request.onsuccess = () => {
        if (request.result === undefined) {
          resolve(null)
          return
        }
        const wrapper = request.result as StoredSyncMetadata
        const validation = validateSyncMetadata(wrapper.metadata)
        if (wrapper.id !== key || !validation.valid || !validation.value ||
          !metadataMatches(validation.value, accountId, entityType, entityId)) {
          reject(new Error('Stored sync metadata failed validation.'))
          return
        }
        resolve(validation.value)
      }
      request.onerror = () => reject(request.error ?? new Error('Unable to read sync metadata.'))
    })
  }

  async listAllOutbox(accountId: string): Promise<readonly SyncOutboxOperation[]> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    const transaction = database.transaction(WORKSPACE_STORES.syncOutbox, 'readonly')
    const request = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
      .index('by-account-enqueued').getAll(outboxAccountRange(accountId))
    return new Promise((resolve, reject) => {
      request.onsuccess = () => {
        try {
          const operations = (request.result as unknown[]).map((value) => {
            if (typeof value !== 'object' || value === null || Array.isArray(value)) {
              throw new Error('Stored sync outbox contains a malformed row.')
            }
            const wrapper = value as Record<string, unknown>
            const checked = validateSyncOutboxOperation(wrapper.operation)
            if (
              typeof wrapper.id !== 'string' ||
              !checked.valid ||
              !checked.value ||
              checked.value.operationId !== wrapper.id ||
              checked.value.accountId !== accountId
            ) {
              throw new Error('Stored sync outbox operation failed account validation.')
            }
            return checked.value
          })
          operations.sort((a, b) =>
            operationPriority(a) - operationPriority(b) ||
            a.enqueuedAt.localeCompare(b.enqueuedAt) ||
            a.operationId.localeCompare(b.operationId),
          )
          resolve(operations)
        } catch (error) {
          reject(error)
        }
      }
      request.onerror = () => reject(
        request.error ?? new Error('Unable to list all account sync operations.'),
      )
      transaction.onabort = () => reject(
        transaction.error ?? new Error('Listing account sync operations was aborted.'),
      )
    })
  }

  async listOutbox(
    accountId: string,
    options: { readonly readyAt?: string; readonly limit?: number } = {},
  ): Promise<readonly SyncOutboxOperation[]> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    const readyAt = options.readyAt ?? new Date().toISOString()
    const limit = options.limit ?? 100
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
      throw new RangeError('Outbox limit must be an integer between 1 and 1000.')
    }
    return new Promise((resolve, reject) => {
      const transaction = database.transaction([
        WORKSPACE_STORES.syncOutbox,
        WORKSPACE_STORES.syncMetadata,
      ], 'readonly')
      const request = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
        .index('by-account-enqueued').getAll(outboxAccountRange(accountId))
      const metadataRequest = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
        .index('by-account-entity').getAll(metadataAccountRange(accountId))
      let pending = 2
      let outboxValues: unknown[] = []
      let metadataValues: unknown[] = []
      let completed = false

      const finish = () => {
        pending -= 1
        if (pending !== 0 || completed) return
        completed = true
        try {
          const metadataById = new Map<string, SyncMetadata>()
          for (const value of metadataValues) {
            if (typeof value !== 'object' || value === null || Array.isArray(value)) continue
            const wrapper = value as Record<string, unknown>
            const checked = validateSyncMetadata(wrapper.metadata)
            if (typeof wrapper.id !== 'string' || !checked.valid || !checked.value ||
              checked.value.accountId !== accountId) {
              throw new Error('Stored sync metadata failed validation while reading the outbox.')
            }
            metadataById.set(wrapper.id, checked.value)
          }

          const ordered = outboxValues
            .filter((value) => typeof value === 'object' && value !== null && !Array.isArray(value))
            .map((value) => {
              const wrapper = value as Record<string, unknown>
              const checked = validateSyncOutboxOperation(wrapper.operation)
              if (typeof wrapper.id !== 'string' || !checked.valid || !checked.value ||
                checked.value.operationId !== wrapper.id || checked.value.accountId !== accountId) {
                throw new Error('Stored sync outbox operation failed validation.')
              }
              return { id: wrapper.id, operation: checked.value }
            })
            .sort((a, b) =>
              operationPriority(a.operation) - operationPriority(b.operation) ||
              (a.operation.entityType === 'bike-profile' && a.operation.action === 'upsert' &&
                b.operation.entityType === 'bike-profile' && b.operation.action === 'upsert'
                ? a.operation.localRevision - b.operation.localRevision
                : 0) ||
              a.operation.enqueuedAt.localeCompare(b.operation.enqueuedAt) ||
              a.operation.operationId.localeCompare(b.operation.operationId),
            )

          // Select the oldest operation for each entity before filtering retry
          // times. A delayed create/update must block later writes/deletes for
          // the same entity; otherwise a newer revision could bypass the
          // operation whose remote acknowledgement it depends on.
          const seenEntities = new Set<string>()
          const firstPerEntity = ordered.filter(({ operation }) => {
            const key = metadataKey(accountId, operation.entityType, operation.entityId)
            if (seenEntities.has(key)) return false
            seenEntities.add(key)
            return true
          })

          const ready = firstPerEntity
            .filter(({ operation }) =>
              operation.nextAttemptAt === null || operation.nextAttemptAt <= readyAt,
            )
            .filter(({ operation }) => {
              const key = metadataKey(accountId, operation.entityType, operation.entityId)
              const metadata = metadataById.get(key)
              if (!metadata || metadata.state === 'conflict' || metadata.state === 'blocked') return false

              if (operation.entityType === 'bike-profile' && operation.action === 'delete') {
                return operation.baseRemoteRevision !== null &&
                  metadata.remoteRevision !== null
              }
              if (operation.entityType === 'analysis-run' && operation.action === 'delete') {
                return metadata.lastSyncedAt !== null
              }
              if (operation.entityType === 'analysis-run' && operation.action === 'create') {
                const sourceId = operation.payload.source.profileId
                if (sourceId === null) return true
                const sourceMetadata = metadataById.get(
                  metadataKey(accountId, 'bike-profile', sourceId),
                )
                return !!sourceMetadata &&
                  sourceMetadata.remoteRevision !== null &&
                  sourceMetadata.state !== 'conflict' &&
                  sourceMetadata.state !== 'blocked'
              }
              return true
            })
            .slice(0, limit)
            .map((item) => item.operation)
          resolve(ready)
        } catch (error) {
          reject(error)
        }
      }

      request.onsuccess = () => {
        outboxValues = request.result as unknown[]
        finish()
      }
      metadataRequest.onsuccess = () => {
        metadataValues = metadataRequest.result as unknown[]
        finish()
      }
      request.onerror = () => reject(request.error ?? new Error('Unable to list sync outbox.'))
      metadataRequest.onerror = () => reject(
        metadataRequest.error ?? new Error('Unable to inspect sync metadata for outbox readiness.'),
      )
    })
  }

  /**
   * Mark a profile upload as accepted by the server. If a newer profile update
   * or delete is already queued, its baseRemoteRevision is advanced to the
   * revision returned by the acknowledged server write.
   */
  async acknowledgeProfileUpsert(
    accountId: string,
    operationId: string,
    remoteRevision: number,
    acknowledgedAt = new Date().toISOString(),
  ): Promise<void> {
    requireAccountId(accountId)
    if (!Number.isInteger(remoteRevision) || remoteRevision < 1) {
      throw new RangeError('Acknowledged remote revision must be positive.')
    }
    const database = await this.openDatabase()
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction([
        WORKSPACE_STORES.syncOutbox,
        WORKSPACE_STORES.syncMetadata,
      ], 'readwrite')
      const outbox = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
      const metadataStore = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
      const operationRequest = outbox.get(operationId)
      const allOperationsRequest = outbox.index('by-account-enqueued').getAll(outboxAccountRange(accountId))
      let pending = 2
      let targetOperation: SyncOutboxOperation | null = null
      let storedOperations: StoredSyncOperation[] = []
      let failure: Error | null = null
      let finished = false

      const fail = (error: Error) => {
        if (failure) return
        failure = error
        try { transaction.abort() } catch { /* transaction may already be inactive */ }
      }

      const maybeAcknowledge = () => {
        if (pending !== 0 || finished || failure) return
        finished = true
        if (!targetOperation) return

        const key = metadataKey(accountId, 'bike-profile', targetOperation.entityId)
        const metadataRequest = metadataStore.get(key)
        metadataRequest.onsuccess = () => {
          if (metadataRequest.result === undefined) {
            fail(new Error('Profile sync metadata disappeared before acknowledgement.'))
            return
          }
          const stored = metadataRequest.result as StoredSyncMetadata
          const metaValidation = validateSyncMetadata(stored.metadata)
          if (stored.id !== key || !metaValidation.valid || !metaValidation.value) {
            fail(new Error('Profile sync metadata failed validation before acknowledgement.'))
            return
          }

          const current = metaValidation.value
          const acknowledgedOperation = targetOperation as Extract<SyncOutboxOperation, { entityType: 'bike-profile'; action: 'upsert' }> | null
          if (!acknowledgedOperation) {
            fail(new Error('The acknowledged profile operation must be an upsert.'))
            return
          }
          const hasNewerLocalWork = current.localRevision !== acknowledgedOperation.localRevision
          const nextState: SyncState = current.state === 'pending-delete'
            ? 'pending-delete'
            : hasNewerLocalWork
              ? 'pending-upload'
              : 'synced'
          const updated = makeSyncMetadata({
            ...current,
            remoteRevision,
            state: nextState,
            lastSyncedAt: acknowledgedAt,
            updatedAt: acknowledgedAt,
            lastError: null,
          })
          metadataStore.put({ id: key, metadata: updated } satisfies StoredSyncMetadata)

          // A profile may have been edited or marked for deletion while an
          // earlier create/update was in flight. Rebase that queued operation
          // onto the revision returned by the acknowledged request.
          for (const item of storedOperations) {
            if (item.id === operationId ||
              item.operation.accountId !== accountId ||
              item.operation.entityType !== 'bike-profile' ||
              item.operation.entityId !== targetOperation?.entityId) continue

            if (item.operation.action === 'upsert') {
              const rebased: SyncOutboxOperation = {
                ...item.operation,
                baseRemoteRevision: remoteRevision,
              }
              const checked = validateSyncOutboxOperation(rebased)
              if (!checked.valid || !checked.value) {
                fail(new Error('A queued profile update failed validation while rebasing its remote revision.'))
                return
              }
              outbox.put({ id: item.id, operation: checked.value } satisfies StoredSyncOperation)
            } else if (item.operation.action === 'delete') {
              const rebased: SyncOutboxOperation = {
                ...item.operation,
                baseRemoteRevision: remoteRevision,
              }
              const checked = validateSyncOutboxOperation(rebased)
              if (!checked.valid || !checked.value) {
                fail(new Error('A queued profile delete failed validation while rebasing its remote revision.'))
                return
              }
              outbox.put({ id: item.id, operation: checked.value } satisfies StoredSyncOperation)
            }
          }
          outbox.delete(operationId)
        }
        metadataRequest.onerror = () => fail(
          metadataRequest.error instanceof Error
            ? metadataRequest.error
            : new Error('Unable to read profile metadata during acknowledgement.'),
        )
      }

      operationRequest.onsuccess = () => {
        if (operationRequest.result === undefined) {
          fail(new Error('Profile upsert acknowledgement references a missing outbox operation: ' + operationId))
        } else {
          const wrapper = operationRequest.result as StoredSyncOperation
          const checked = validateSyncOutboxOperation(wrapper.operation)
          if (
            wrapper.id !== operationId ||
            !checked.valid ||
            !checked.value ||
            checked.value.operationId !== wrapper.id ||
            checked.value.accountId !== accountId ||
            checked.value.entityType !== 'bike-profile' ||
            checked.value.action !== 'upsert'
          ) {
            fail(new Error('The acknowledged operation is not a valid profile upsert for this account.'))
          } else {
            targetOperation = checked.value
          }
        }
        pending -= 1
        maybeAcknowledge()
      }
      allOperationsRequest.onsuccess = () => {
        for (const value of allOperationsRequest.result as unknown[]) {
          if (typeof value !== 'object' || value === null || Array.isArray(value)) continue
          const wrapper = value as Record<string, unknown>
          const checked = validateSyncOutboxOperation(wrapper.operation)
          if (typeof wrapper.id !== 'string' || !checked.valid || !checked.value || checked.value.operationId !== wrapper.id) {
            fail(new Error('Stored sync outbox contains a malformed operation during acknowledgement.'))
            break
          }
          storedOperations.push({ id: wrapper.id, operation: checked.value })
        }
        pending -= 1
        maybeAcknowledge()
      }
      operationRequest.onerror = () => fail(
        operationRequest.error instanceof Error
          ? operationRequest.error
          : new Error('Unable to read profile outbox operation.'),
      )
      allOperationsRequest.onerror = () => fail(
        allOperationsRequest.error instanceof Error
          ? allOperationsRequest.error
          : new Error('Unable to read queued operations during profile acknowledgement.'),
      )
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(failure ?? transaction.error ?? new Error('Profile acknowledgement failed.'))
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Profile acknowledgement was aborted.'))
    })
  }

  async acknowledgeAnalysisRunCreate(
    accountId: string,
    operationId: string,
    acknowledgedAt = new Date().toISOString(),
  ): Promise<void> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction([
        WORKSPACE_STORES.syncOutbox,
        WORKSPACE_STORES.syncMetadata,
      ], 'readwrite')
      const outbox = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
      const metadataStore = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
      const operationRequest = outbox.get(operationId)
      let failure: Error | null = null

      operationRequest.onsuccess = () => {
        if (operationRequest.result === undefined) {
          failure = new Error('AnalysisRun create acknowledgement references a missing outbox operation: ' + operationId)
          transaction.abort()
          return
        }
        const wrapper = operationRequest.result as StoredSyncOperation
        const checked = validateSyncOutboxOperation(wrapper.operation)
        if (
          wrapper.id !== operationId ||
          !checked.valid ||
          !checked.value ||
          checked.value.operationId !== wrapper.id ||
          checked.value.accountId !== accountId ||
          checked.value.entityType !== 'analysis-run' ||
          checked.value.action !== 'create'
        ) {
          failure = new Error('The acknowledged operation is not a valid AnalysisRun create for this account.')
          transaction.abort()
          return
        }
        const operation = checked.value
        const key = metadataKey(accountId, 'analysis-run', operation.entityId)
        const metadataRequest = metadataStore.get(key)
        metadataRequest.onsuccess = () => {
          if (metadataRequest.result === undefined) {
            failure = new Error('AnalysisRun sync metadata disappeared before create acknowledgement.')
            transaction.abort()
            return
          }
          const stored = metadataRequest.result as StoredSyncMetadata
          const metaValidation = validateSyncMetadata(stored.metadata)
          if (stored.id !== key || !metaValidation.valid || !metaValidation.value) {
            failure = new Error('AnalysisRun metadata failed validation before acknowledgement.')
            transaction.abort()
            return
          }
          const current = metaValidation.value
          const updated = makeSyncMetadata({
            ...current,
            state: current.state === 'pending-delete' ? 'pending-delete' : 'synced',
            lastSyncedAt: acknowledgedAt,
            updatedAt: acknowledgedAt,
            lastError: null,
          })
          metadataStore.put({ id: key, metadata: updated } satisfies StoredSyncMetadata)
          outbox.delete(operationId)
        }
        metadataRequest.onerror = () => {
          failure = metadataRequest.error instanceof Error
            ? metadataRequest.error
            : new Error('Unable to read AnalysisRun metadata during acknowledgement.')
          transaction.abort()
        }
      }
      operationRequest.onerror = () => {
        failure = operationRequest.error instanceof Error
          ? operationRequest.error
          : new Error('Unable to read AnalysisRun create operation.')
        transaction.abort()
      }
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(failure ?? transaction.error ?? new Error('AnalysisRun create acknowledgement failed.'))
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('AnalysisRun create acknowledgement aborted.'))
    })
  }

  private async acknowledgeDelete(
    accountId: string,
    operationId: string,
    entityType: 'bike-profile' | 'analysis-run',
  ): Promise<void> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    const stores = [
      WORKSPACE_STORES.syncOutbox,
      WORKSPACE_STORES.syncMetadata,
      entityType === 'bike-profile'
        ? WORKSPACE_STORES.accountBikeProfiles
        : WORKSPACE_STORES.accountAnalysisRuns,
    ]
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(stores, 'readwrite')
      const outbox = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
      const metadataStore = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
      const entityStore = transaction.objectStore(
        entityType === 'bike-profile'
          ? WORKSPACE_STORES.accountBikeProfiles
          : WORKSPACE_STORES.accountAnalysisRuns,
      )
      const operationRequest = outbox.get(operationId)
      let failure: Error | null = null

      operationRequest.onsuccess = () => {
        if (operationRequest.result === undefined) {
          failure = new Error('Sync delete operation not found: ' + operationId)
          transaction.abort()
          return
        }
        const wrapper = operationRequest.result as StoredSyncOperation
        const checked = validateSyncOutboxOperation(wrapper.operation)
        if (
          wrapper.id !== operationId ||
          !checked.valid ||
          !checked.value ||
          checked.value.operationId !== wrapper.id ||
          checked.value.accountId !== accountId ||
          checked.value.entityType !== entityType ||
          checked.value.action !== 'delete'
        ) {
          failure = new Error('The acknowledged operation is not a valid delete for this account.')
          transaction.abort()
          return
        }
        const operation = checked.value
        const key = metadataKey(accountId, entityType, operation.entityId)
        const cacheKey = entityType === 'bike-profile'
          ? profileCacheKey(accountId, operation.entityId)
          : analysisCacheKey(accountId, operation.entityId)
        const metadataRequest = metadataStore.get(key)
        metadataRequest.onsuccess = () => {
          if (metadataRequest.result === undefined) {
            failure = new Error('Sync metadata disappeared before delete acknowledgement.')
            transaction.abort()
            return
          }
          const stored = metadataRequest.result as StoredSyncMetadata
          const metaValidation = validateSyncMetadata(stored.metadata)
          if (stored.id !== key || !metaValidation.valid || !metaValidation.value) {
            failure = new Error('Sync metadata failed validation before delete acknowledgement.')
            transaction.abort()
            return
          }
          entityStore.delete(cacheKey)
          metadataStore.delete(key)
          outbox.delete(operationId)
        }
        metadataRequest.onerror = () => {
          failure = metadataRequest.error instanceof Error
            ? metadataRequest.error
            : new Error('Unable to read sync metadata during delete acknowledgement.')
          transaction.abort()
        }
      }
      operationRequest.onerror = () => {
        failure = operationRequest.error instanceof Error
          ? operationRequest.error
          : new Error('Unable to read sync delete operation.')
        transaction.abort()
      }
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(failure ?? transaction.error ?? new Error('Sync delete acknowledgement failed.'))
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Sync delete acknowledgement aborted.'))
    })
  }

  async acknowledgeBikeProfileDelete(accountId: string, operationId: string): Promise<void> {
    return this.acknowledgeDelete(accountId, operationId, 'bike-profile')
  }

  async acknowledgeAnalysisRunDelete(accountId: string, operationId: string): Promise<void> {
    return this.acknowledgeDelete(accountId, operationId, 'analysis-run')
  }

  async markOperationFailure(
    accountId: string,
    operationId: string,
    kind: SyncFailureKind,
    error: SyncErrorSnapshot,
    nextAttemptAt: string | null,
  ): Promise<void> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction([
        WORKSPACE_STORES.syncOutbox,
        WORKSPACE_STORES.syncMetadata,
      ], 'readwrite')
      const outbox = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
      const metadataStore = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
      const operationRequest = outbox.get(operationId)
      let failure: Error | null = null

      operationRequest.onsuccess = () => {
        if (operationRequest.result === undefined) {
          failure = new Error('Sync outbox operation not found: ' + operationId)
          transaction.abort()
          return
        }
        const wrapper = operationRequest.result as StoredSyncOperation
        const validation = validateSyncOutboxOperation(wrapper.operation)
        if (
          wrapper.id !== operationId ||
          !validation.valid ||
          !validation.value ||
          validation.value.operationId !== wrapper.id ||
          validation.value.accountId !== accountId
        ) {
          failure = new Error('Outbox operation does not belong to the requested account.')
          transaction.abort()
          return
        }
        const operation = validation.value
        const updatedOperation = {
          ...operation,
          attemptCount: operation.attemptCount + 1,
          nextAttemptAt: kind === 'transient' ? nextAttemptAt : null,
          lastError: error,
        } as SyncOutboxOperation
        const updatedValidation = validateSyncOutboxOperation(updatedOperation)
        if (!updatedValidation.valid || !updatedValidation.value) {
          failure = new Error('Updated outbox operation failed validation.')
          transaction.abort()
          return
        }
        outbox.put({ id: operationId, operation: updatedValidation.value } satisfies StoredSyncOperation)

        const key = metadataKey(accountId, operation.entityType, operation.entityId)
        const metadataRequest = metadataStore.get(key)
        metadataRequest.onsuccess = () => {
          if (metadataRequest.result === undefined) {
            failure = new Error('Sync metadata not found for failed outbox operation.')
            transaction.abort()
            return
          }
          const stored = metadataRequest.result as StoredSyncMetadata
          const metaValidation = validateSyncMetadata(stored.metadata)
          if (!metaValidation.valid || !metaValidation.value || stored.id !== key) {
            failure = new Error('Sync metadata failed validation while marking an operation failure.')
            transaction.abort()
            return
          }
          const state: SyncState = kind === 'conflict'
            ? 'conflict'
            : kind === 'blocked'
              ? 'blocked'
              : metaValidation.value.state
          const updatedMetadata = makeSyncMetadata({
            ...metaValidation.value,
            state,
            updatedAt: new Date().toISOString(),
            lastError: error,
          })
          metadataStore.put({ id: key, metadata: updatedMetadata } satisfies StoredSyncMetadata)
        }
        metadataRequest.onerror = () => {
          failure = metadataRequest.error instanceof Error
            ? metadataRequest.error
            : new Error('Unable to read sync metadata for failure handling.')
          transaction.abort()
        }
      }

      operationRequest.onerror = () => {
        failure = operationRequest.error instanceof Error
          ? operationRequest.error
          : new Error('Unable to read sync operation for failure handling.')
        transaction.abort()
      }
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(failure ?? transaction.error ?? new Error('Unable to record sync failure.'))
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Sync failure transaction aborted.'))
    })
  }

  async close(): Promise<void> {
    if (!this.databasePromise) return
    const database = await this.databasePromise
    database.close()
    this.databasePromise = null
  }
}
, message: 'Remote Bike Profile revision or timestamp is invalid.' }],
        )
      }
      if (remoteProfileById.has(item.profile.id)) {
        throw new Error('Remote snapshot contains a duplicate Bike Profile ID: ' + item.profile.id)
      }
      remoteProfileById.set(item.profile.id, {
        profile: cloneJson(item.profile),
        revision: item.revision,
        savedAt: item.savedAt,
      })
    }

    const remoteRunById = new Map<string, {
      readonly run: KinematicAnalysisRunDocument
      readonly savedAt: string
    }>()
    for (const item of remoteRuns) {
      const validation = validateKinematicAnalysisRun(item.run)
      if (!validation.valid || typeof item.savedAt !== 'string' ||
        !Number.isFinite(Date.parse(item.savedAt))) {
        throw new InvalidAnalysisRunRecordError(
          item.run?.id ?? 'unknown',
          validation.issues.length > 0
            ? validation.issues
, message: 'Remote AnalysisRun timestamp is invalid.' }],
        )
      }
      if (remoteRunById.has(item.run.id)) {
        throw new Error('Remote snapshot contains a duplicate AnalysisRun ID: ' + item.run.id)
      }
      remoteRunById.set(item.run.id, {
        run: cloneJson(item.run),
        savedAt: item.savedAt,
      })
    }

    const database = await this.openDatabase()
    return new Promise((resolve, reject) => {
      const transaction = database.transaction([
        WORKSPACE_STORES.accountBikeProfiles,
        WORKSPACE_STORES.accountAnalysisRuns,
        WORKSPACE_STORES.syncMetadata,
        WORKSPACE_STORES.syncOutbox,
      ], 'readwrite')
      const profiles = transaction.objectStore(WORKSPACE_STORES.accountBikeProfiles)
      const runs = transaction.objectStore(WORKSPACE_STORES.accountAnalysisRuns)
      const metadataStore = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
      const outbox = transaction.objectStore(WORKSPACE_STORES.syncOutbox)

      const profileRequest = profiles.index('by-account-domain-id').getAll(accountEntityRange(accountId))
      const runRequest = runs.index('by-account-domain-id').getAll(accountEntityRange(accountId))
      const metadataRequest = metadataStore.index('by-account-entity').getAll(metadataAccountRange(accountId))
      const outboxRequest = outbox.index('by-account-enqueued').getAll(outboxAccountRange(accountId))

      let pending = 4
      let profileValues: unknown[] = []
      let runValues: unknown[] = []
      let metadataValues: unknown[] = []
      let operationValues: unknown[] = []
      let failure: Error | null = null
      let result: {
        importedProfiles: number
        updatedProfiles: number
        removedProfiles: number
        importedAnalysisRuns: number
        removedAnalysisRuns: number
        preservedLocalChanges: number
      } | null = null

      const fail = (error: Error) => {
        if (failure) return
        failure = error
        try { transaction.abort() } catch { /* transaction may already be inactive */ }
      }

      const applySnapshot = () => {
        if (pending !== 0 || failure || result) return
        try {
          const metadataById = new Map<string, SyncMetadata>()
          for (const value of metadataValues) {
            if (typeof value !== 'object' || value === null || Array.isArray(value)) {
              throw new Error('Stored sync metadata row is malformed during remote reconciliation.')
            }
            const wrapper = value as Record<string, unknown>
            const checked = validateSyncMetadata(wrapper.metadata)
            if (
              typeof wrapper.id !== 'string' ||
              !checked.valid ||
              !checked.value ||
              checked.value.accountId !== accountId ||
              wrapper.id !== metadataKey(accountId, checked.value.entityType, checked.value.entityId)
            ) {
              throw new Error('Stored sync metadata failed validation during remote reconciliation.')
            }
            metadataById.set(wrapper.id, checked.value)
          }

          const operationsByEntity = new Map<string, StoredSyncOperation[]>()
          for (const value of operationValues) {
            if (typeof value !== 'object' || value === null || Array.isArray(value)) {
              throw new Error('Stored sync outbox row is malformed during remote reconciliation.')
            }
            const wrapper = value as Record<string, unknown>
            const checked = validateSyncOutboxOperation(wrapper.operation)
            if (
              typeof wrapper.id !== 'string' ||
              !checked.valid ||
              !checked.value ||
              checked.value.accountId !== accountId ||
              checked.value.operationId !== wrapper.id
            ) {
              throw new Error('Stored sync outbox operation failed validation during remote reconciliation.')
            }
            const key = metadataKey(accountId, checked.value.entityType, checked.value.entityId)
            const items = operationsByEntity.get(key) ?? []
            items.push({ id: wrapper.id, operation: checked.value })
            operationsByEntity.set(key, items)
          }

          const localProfiles = new Map<string, AccountBikeProfileRecord>()
          for (const value of profileValues) {
            const row = decodeAccountBikeProfileRecord(value, accountId)
            if (localProfiles.has(row.entityId)) {
              throw new Error('Duplicate local account Bike Profile cache key: ' + row.entityId)
            }
            localProfiles.set(row.entityId, row)
          }

          const localRuns = new Map<string, AccountAnalysisRunRecord>()
          for (const value of runValues) {
            const row = decodeAccountAnalysisRunRecord(value, accountId)
            if (localRuns.has(row.entityId)) {
              throw new Error('Duplicate local account AnalysisRun cache key: ' + row.entityId)
            }
            localRuns.set(row.entityId, row)
          }

          const counts = {
            importedProfiles: 0,
            updatedProfiles: 0,
            removedProfiles: 0,
            importedAnalysisRuns: 0,
            removedAnalysisRuns: 0,
            preservedLocalChanges: 0,
          }

          for (const [entityId, remote] of remoteProfileById) {
            const cacheId = profileCacheKey(accountId, entityId)
            const metaId = metadataKey(accountId, 'bike-profile', entityId)
            const local = localProfiles.get(entityId)
            const metadata = metadataById.get(metaId)
            if (!local && !metadata) {
              const record: AccountBikeProfileRecord = {
                id: cacheId,
                accountId,
                entityId,
                profile: remote.profile,
                revision: 1,
                savedAt: remote.savedAt,
              }
              const synced = makeSyncMetadata({
                accountId,
                entityType: 'bike-profile',
                entityId,
                localRevision: 1,
                remoteRevision: remote.revision,
                state: 'synced',
                lastSyncedAt: pulledAt,
                updatedAt: pulledAt,
                lastError: null,
              })
              profiles.put(record)
              metadataStore.put({ id: metaId, metadata: synced } satisfies StoredSyncMetadata)
              counts.importedProfiles += 1
              continue
            }
            if (!local || !metadata) {
              throw new Error('Remote Bike Profile has incomplete local cache/metadata state: ' + entityId)
            }
            if (
              metadata.accountId !== accountId ||
              metadata.entityType !== 'bike-profile' ||
              metadata.entityId !== entityId ||
              metadata.localRevision !== local.revision
            ) {
              throw new Error('Remote Bike Profile local revision metadata does not match: ' + entityId)
            }

            if (metadata.state === 'synced') {
              if (remote.revision > (metadata.remoteRevision ?? 0)) {
                const nextRevision = local.revision + 1
                const updatedRecord: AccountBikeProfileRecord = {
                  ...local,
                  profile: remote.profile,
                  revision: nextRevision,
                  savedAt: remote.savedAt,
                }
                const updatedMetadata = makeSyncMetadata({
                  ...metadata,
                  localRevision: nextRevision,
                  remoteRevision: remote.revision,
                  state: 'synced',
                  lastSyncedAt: pulledAt,
                  updatedAt: pulledAt,
                  lastError: null,
                })
                profiles.put(updatedRecord)
                metadataStore.put({ id: metaId, metadata: updatedMetadata } satisfies StoredSyncMetadata)
                counts.updatedProfiles += 1
              } else if (
                remote.revision === metadata.remoteRevision &&
                !equalJsonSnapshots(remote.profile, local.profile)
              ) {
                throw new Error(
                  'Remote Bike Profile payload changed without a revision change: ' + entityId,
                )
              }
            } else if (
              metadata.state === 'pending-upload' ||
              metadata.state === 'pending-delete' ||
              metadata.state === 'conflict' ||
              metadata.state === 'blocked'
            ) {
              // A push or explicit conflict-resolution action owns dirty rows.
              // Never overwrite local edits or tombstones during a pull.
              counts.preservedLocalChanges += 1
            }
          }

          for (const [entityId, local] of localProfiles) {
            if (remoteProfileById.has(entityId)) continue
            const metaId = metadataKey(accountId, 'bike-profile', entityId)
            const metadata = metadataById.get(metaId)
            if (!metadata) throw new Error('Local Bike Profile is missing sync metadata: ' + entityId)
            if (
              metadata.state === 'synced' ||
              (metadata.state === 'pending-delete' && metadata.remoteRevision !== null)
            ) {
              // A pending-delete profile with no remote revision may still
              // need to be created so queued dependent AnalysisRuns can retain
              // their original source identity before the delete is sent.
              profiles.delete(local.id)
              metadataStore.delete(metaId)
              for (const item of operationsByEntity.get(metaId) ?? []) outbox.delete(item.id)
              counts.removedProfiles += 1
            } else {
              counts.preservedLocalChanges += 1
            }
          }

          for (const [entityId, remote] of remoteRunById) {
            const cacheId = analysisCacheKey(accountId, entityId)
            const metaId = metadataKey(accountId, 'analysis-run', entityId)
            const local = localRuns.get(entityId)
            const metadata = metadataById.get(metaId)
            if (!local && !metadata) {
              const record: AccountAnalysisRunRecord = {
                id: cacheId,
                accountId,
                entityId,
                run: remote.run,
                savedAt: remote.savedAt,
              }
              const synced = makeSyncMetadata({
                accountId,
                entityType: 'analysis-run',
                entityId,
                localRevision: null,
                remoteRevision: null,
                state: 'synced',
                lastSyncedAt: pulledAt,
                updatedAt: pulledAt,
                lastError: null,
              })
              runs.put(record)
              metadataStore.put({ id: metaId, metadata: synced } satisfies StoredSyncMetadata)
              counts.importedAnalysisRuns += 1
              continue
            }
            if (!local || !metadata) {
              throw new Error('Remote AnalysisRun has incomplete local cache/metadata state: ' + entityId)
            }
            if (
              metadata.accountId !== accountId ||
              metadata.entityType !== 'analysis-run' ||
              metadata.entityId !== entityId ||
              metadata.localRevision !== null ||
              metadata.remoteRevision !== null
            ) {
              throw new Error('Remote AnalysisRun sync metadata does not match: ' + entityId)
            }

            if (metadata.state === 'synced' && !equalJsonSnapshots(remote.run, local.run)) {
              throw new Error(
                'Immutable AnalysisRun payload differs for an already-synchronized ID: ' + entityId,
              )
            }
            if (
              metadata.state === 'pending-upload' ||
              metadata.state === 'pending-delete' ||
              metadata.state === 'conflict' ||
              metadata.state === 'blocked'
            ) {
              counts.preservedLocalChanges += 1
            } else if (metadata.state === 'synced') {
              metadataStore.put({
                id: metaId,
                metadata: makeSyncMetadata({
                  ...metadata,
                  lastSyncedAt: pulledAt,
                  updatedAt: pulledAt,
                }),
              } satisfies StoredSyncMetadata)
            }
          }

          for (const [entityId, local] of localRuns) {
            if (remoteRunById.has(entityId)) continue
            const metaId = metadataKey(accountId, 'analysis-run', entityId)
            const metadata = metadataById.get(metaId)
            if (!metadata) throw new Error('Local AnalysisRun is missing sync metadata: ' + entityId)
            if (
              metadata.state === 'synced' ||
              (metadata.state === 'pending-delete' && metadata.lastSyncedAt !== null)
            ) {
              // An unsynced create followed by a local delete is still sent in
              // order as create -> delete. Only a confirmed remote snapshot
              // absence may retire a previously synchronized AnalysisRun.
              runs.delete(local.id)
              metadataStore.delete(metaId)
              for (const item of operationsByEntity.get(metaId) ?? []) outbox.delete(item.id)
              counts.removedAnalysisRuns += 1
            } else {
              counts.preservedLocalChanges += 1
            }
          }

          result = counts
        } catch (error) {
          fail(error instanceof Error ? error : new Error(String(error)))
        }
      }

      const complete = () => {
        pending -= 1
        applySnapshot()
      }
      profileRequest.onsuccess = () => {
        profileValues = profileRequest.result as unknown[]
        complete()
      }
      runRequest.onsuccess = () => {
        runValues = runRequest.result as unknown[]
        complete()
      }
      metadataRequest.onsuccess = () => {
        metadataValues = metadataRequest.result as unknown[]
        complete()
      }
      outboxRequest.onsuccess = () => {
        operationValues = outboxRequest.result as unknown[]
        complete()
      }
      profileRequest.onerror = () => fail(profileRequest.error ?? new Error('Unable to read local Bike Profiles before pull.'))
      runRequest.onerror = () => fail(runRequest.error ?? new Error('Unable to read local AnalysisRuns before pull.'))
      metadataRequest.onerror = () => fail(metadataRequest.error ?? new Error('Unable to read account sync metadata before pull.'))
      outboxRequest.onerror = () => fail(outboxRequest.error ?? new Error('Unable to read account sync outbox before pull.'))
      transaction.oncomplete = () => {
        if (result) resolve(result)
        else reject(failure ?? new Error('Remote account snapshot reconciliation completed without a result.'))
      }
      transaction.onerror = () => reject(failure ?? transaction.error ?? new Error('Remote account snapshot reconciliation failed.'))
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Remote account snapshot reconciliation was aborted.'))
    })
  }
  async recordConflict(
    accountId: string,
    operationId: string,
    conflict: SyncConflictRecord,
  ): Promise<void> {
    requireAccountId(accountId)
    const checkedConflict = validateSyncConflictRecord(conflict)
    const conflictSnapshot = checkedConflict.value
    if (
      !checkedConflict.valid ||
      !conflictSnapshot ||
      conflictSnapshot.accountId !== accountId
    ) {
      throw new TypeError('Invalid sync conflict record: ' + checkedConflict.issues.map((item) =>
        item.path + ' ' + item.message,
      ).join('; '))
    }

    const database = await this.openDatabase()
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction([
        WORKSPACE_STORES.syncOutbox,
        WORKSPACE_STORES.syncMetadata,
        WORKSPACE_STORES.syncConflicts,
      ], 'readwrite')
      const outbox = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
      const metadataStore = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
      const conflicts = transaction.objectStore(WORKSPACE_STORES.syncConflicts)
      const operationRequest = outbox.get(operationId)
      let failure: Error | null = null

      operationRequest.onsuccess = () => {
        if (operationRequest.result === undefined) {
          failure = new Error('Cannot record a sync conflict for a missing outbox operation.')
          transaction.abort()
          return
        }
        const wrapper = operationRequest.result as StoredSyncOperation
        const opValidation = validateSyncOutboxOperation(wrapper.operation)
        if (
          wrapper.id !== operationId ||
          !opValidation.valid ||
          !opValidation.value ||
          opValidation.value.operationId !== operationId ||
          !isMatchingOperation(
            opValidation.value,
            accountId,
            conflictSnapshot.entityType,
            conflictSnapshot.entityId,
          ) ||
          conflict.operationId !== operationId
        ) {
          failure = new Error('Conflict snapshot does not match the account outbox operation.')
          transaction.abort()
          return
        }

        const operation = opValidation.value
        if (operation.action === 'upsert' || operation.action === 'create') {
          if (JSON.stringify(operation.payload) !== JSON.stringify(conflict.localPayload)) {
            failure = new Error('Conflict local payload must equal the queued immutable snapshot.')
            transaction.abort()
            return
          }
        }

        const metadataId = metadataKey(accountId, operation.entityType, operation.entityId)
        const metadataRequest = metadataStore.get(metadataId)
        metadataRequest.onsuccess = () => {
          if (metadataRequest.result === undefined) {
            failure = new Error('Sync metadata is missing for the conflicted entity.')
            transaction.abort()
            return
          }
          const stored = metadataRequest.result as StoredSyncMetadata
          const metaValidation = validateSyncMetadata(stored.metadata)
          if (
            stored.id !== metadataId ||
            !metaValidation.valid ||
            !metaValidation.value ||
            !metadataMatches(metaValidation.value, accountId, operation.entityType, operation.entityId)
          ) {
            failure = new Error('Sync metadata failed validation before conflict recording.')
            transaction.abort()
            return
          }

          const reason = conflictSnapshot.reason
          const updatedMetadata = makeSyncMetadata({
            ...metaValidation.value,
            state: 'conflict',
            updatedAt: conflictSnapshot.detectedAt,
            lastError: { code: 'sync-conflict', message: reason },
          })
          const updatedOperation: SyncOutboxOperation = {
            ...operation,
            nextAttemptAt: null,
            lastError: { code: 'sync-conflict', message: reason },
          }
          const updatedOperationValidation = validateSyncOutboxOperation(updatedOperation)
          if (!updatedOperationValidation.valid || !updatedOperationValidation.value) {
            failure = new Error('Conflicted outbox operation failed validation.')
            transaction.abort()
            return
          }
          metadataStore.put({ id: metadataId, metadata: updatedMetadata } satisfies StoredSyncMetadata)
          outbox.put({ id: operationId, operation: updatedOperationValidation.value } satisfies StoredSyncOperation)
          conflicts.put({ id: conflictSnapshot.conflictId, conflict: conflictSnapshot } satisfies StoredSyncConflict)
        }
        metadataRequest.onerror = () => {
          failure = metadataRequest.error instanceof Error
            ? metadataRequest.error
            : new Error('Unable to read sync metadata while recording conflict.')
          transaction.abort()
        }
      }

      operationRequest.onerror = () => {
        failure = operationRequest.error instanceof Error
          ? operationRequest.error
          : new Error('Unable to read sync outbox operation while recording conflict.')
        transaction.abort()
      }
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(failure ?? transaction.error ?? new Error('Sync conflict transaction failed.'))
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Sync conflict transaction aborted.'))
    })
  }

  async listConflicts(accountId: string): Promise<readonly SyncConflictRecord[]> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    return new Promise((resolve, reject) => {
      const request = database.transaction(WORKSPACE_STORES.syncConflicts, 'readonly')
        .objectStore(WORKSPACE_STORES.syncConflicts)
        .index('by-account-detected')
        .getAll(IDBKeyRange.bound(
          [accountId, ''],
          [accountId, INDEX_UPPER_BOUND],
        ))
      request.onsuccess = () => {
        try {
          const conflicts = (request.result as unknown[]).map((value) => {
            if (typeof value !== 'object' || value === null || Array.isArray(value)) {
              throw new Error('Stored sync conflict row is malformed.')
            }
            const wrapper = value as Record<string, unknown>
            const checked = validateSyncConflictRecord(wrapper.conflict)
            if (
              typeof wrapper.id !== 'string' ||
              !checked.valid ||
              !checked.value ||
              wrapper.id !== checked.value.conflictId ||
              checked.value.accountId !== accountId
            ) {
              throw new Error('Stored sync conflict failed validation.')
            }
            return checked.value
          })
          conflicts.sort((a, b) => a.detectedAt.localeCompare(b.detectedAt))
          resolve(conflicts)
        } catch (error) {
          reject(error)
        }
      }
      request.onerror = () => reject(request.error ?? new Error('Unable to list sync conflicts.'))
    })
  }

  async getSyncMetadata(
    accountId: string,
    entityType: SyncEntityType,
    entityId: string,
  ): Promise<SyncMetadata | null> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    const key = metadataKey(accountId, entityType, entityId)
    return new Promise((resolve, reject) => {
      const request = database.transaction(WORKSPACE_STORES.syncMetadata, 'readonly')
        .objectStore(WORKSPACE_STORES.syncMetadata).get(key)
      request.onsuccess = () => {
        if (request.result === undefined) {
          resolve(null)
          return
        }
        const wrapper = request.result as StoredSyncMetadata
        const validation = validateSyncMetadata(wrapper.metadata)
        if (wrapper.id !== key || !validation.valid || !validation.value ||
          !metadataMatches(validation.value, accountId, entityType, entityId)) {
          reject(new Error('Stored sync metadata failed validation.'))
          return
        }
        resolve(validation.value)
      }
      request.onerror = () => reject(request.error ?? new Error('Unable to read sync metadata.'))
    })
  }

  async listAllOutbox(accountId: string): Promise<readonly SyncOutboxOperation[]> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    const transaction = database.transaction(WORKSPACE_STORES.syncOutbox, 'readonly')
    const request = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
      .index('by-account-enqueued').getAll(outboxAccountRange(accountId))
    return new Promise((resolve, reject) => {
      request.onsuccess = () => {
        try {
          const operations = (request.result as unknown[]).map((value) => {
            if (typeof value !== 'object' || value === null || Array.isArray(value)) {
              throw new Error('Stored sync outbox contains a malformed row.')
            }
            const wrapper = value as Record<string, unknown>
            const checked = validateSyncOutboxOperation(wrapper.operation)
            if (
              typeof wrapper.id !== 'string' ||
              !checked.valid ||
              !checked.value ||
              checked.value.operationId !== wrapper.id ||
              checked.value.accountId !== accountId
            ) {
              throw new Error('Stored sync outbox operation failed account validation.')
            }
            return checked.value
          })
          operations.sort((a, b) =>
            operationPriority(a) - operationPriority(b) ||
            a.enqueuedAt.localeCompare(b.enqueuedAt) ||
            a.operationId.localeCompare(b.operationId),
          )
          resolve(operations)
        } catch (error) {
          reject(error)
        }
      }
      request.onerror = () => reject(
        request.error ?? new Error('Unable to list all account sync operations.'),
      )
      transaction.onabort = () => reject(
        transaction.error ?? new Error('Listing account sync operations was aborted.'),
      )
    })
  }

  async listOutbox(
    accountId: string,
    options: { readonly readyAt?: string; readonly limit?: number } = {},
  ): Promise<readonly SyncOutboxOperation[]> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    const readyAt = options.readyAt ?? new Date().toISOString()
    const limit = options.limit ?? 100
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
      throw new RangeError('Outbox limit must be an integer between 1 and 1000.')
    }
    return new Promise((resolve, reject) => {
      const transaction = database.transaction([
        WORKSPACE_STORES.syncOutbox,
        WORKSPACE_STORES.syncMetadata,
      ], 'readonly')
      const request = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
        .index('by-account-enqueued').getAll(outboxAccountRange(accountId))
      const metadataRequest = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
        .index('by-account-entity').getAll(metadataAccountRange(accountId))
      let pending = 2
      let outboxValues: unknown[] = []
      let metadataValues: unknown[] = []
      let completed = false

      const finish = () => {
        pending -= 1
        if (pending !== 0 || completed) return
        completed = true
        try {
          const metadataById = new Map<string, SyncMetadata>()
          for (const value of metadataValues) {
            if (typeof value !== 'object' || value === null || Array.isArray(value)) continue
            const wrapper = value as Record<string, unknown>
            const checked = validateSyncMetadata(wrapper.metadata)
            if (typeof wrapper.id !== 'string' || !checked.valid || !checked.value ||
              checked.value.accountId !== accountId) {
              throw new Error('Stored sync metadata failed validation while reading the outbox.')
            }
            metadataById.set(wrapper.id, checked.value)
          }

          const ordered = outboxValues
            .filter((value) => typeof value === 'object' && value !== null && !Array.isArray(value))
            .map((value) => {
              const wrapper = value as Record<string, unknown>
              const checked = validateSyncOutboxOperation(wrapper.operation)
              if (typeof wrapper.id !== 'string' || !checked.valid || !checked.value ||
                checked.value.operationId !== wrapper.id || checked.value.accountId !== accountId) {
                throw new Error('Stored sync outbox operation failed validation.')
              }
              return { id: wrapper.id, operation: checked.value }
            })
            .sort((a, b) =>
              operationPriority(a.operation) - operationPriority(b.operation) ||
              (a.operation.entityType === 'bike-profile' && a.operation.action === 'upsert' &&
                b.operation.entityType === 'bike-profile' && b.operation.action === 'upsert'
                ? a.operation.localRevision - b.operation.localRevision
                : 0) ||
              a.operation.enqueuedAt.localeCompare(b.operation.enqueuedAt) ||
              a.operation.operationId.localeCompare(b.operation.operationId),
            )

          // Select the oldest operation for each entity before filtering retry
          // times. A delayed create/update must block later writes/deletes for
          // the same entity; otherwise a newer revision could bypass the
          // operation whose remote acknowledgement it depends on.
          const seenEntities = new Set<string>()
          const firstPerEntity = ordered.filter(({ operation }) => {
            const key = metadataKey(accountId, operation.entityType, operation.entityId)
            if (seenEntities.has(key)) return false
            seenEntities.add(key)
            return true
          })

          const ready = firstPerEntity
            .filter(({ operation }) =>
              operation.nextAttemptAt === null || operation.nextAttemptAt <= readyAt,
            )
            .filter(({ operation }) => {
              const key = metadataKey(accountId, operation.entityType, operation.entityId)
              const metadata = metadataById.get(key)
              if (!metadata || metadata.state === 'conflict' || metadata.state === 'blocked') return false

              if (operation.entityType === 'bike-profile' && operation.action === 'delete') {
                return operation.baseRemoteRevision !== null &&
                  metadata.remoteRevision !== null
              }
              if (operation.entityType === 'analysis-run' && operation.action === 'delete') {
                return metadata.lastSyncedAt !== null
              }
              if (operation.entityType === 'analysis-run' && operation.action === 'create') {
                const sourceId = operation.payload.source.profileId
                if (sourceId === null) return true
                const sourceMetadata = metadataById.get(
                  metadataKey(accountId, 'bike-profile', sourceId),
                )
                return !!sourceMetadata &&
                  sourceMetadata.remoteRevision !== null &&
                  sourceMetadata.state !== 'conflict' &&
                  sourceMetadata.state !== 'blocked'
              }
              return true
            })
            .slice(0, limit)
            .map((item) => item.operation)
          resolve(ready)
        } catch (error) {
          reject(error)
        }
      }

      request.onsuccess = () => {
        outboxValues = request.result as unknown[]
        finish()
      }
      metadataRequest.onsuccess = () => {
        metadataValues = metadataRequest.result as unknown[]
        finish()
      }
      request.onerror = () => reject(request.error ?? new Error('Unable to list sync outbox.'))
      metadataRequest.onerror = () => reject(
        metadataRequest.error ?? new Error('Unable to inspect sync metadata for outbox readiness.'),
      )
    })
  }

  /**
   * Mark a profile upload as accepted by the server. If a newer profile update
   * or delete is already queued, its baseRemoteRevision is advanced to the
   * revision returned by the acknowledged server write.
   */
  async acknowledgeProfileUpsert(
    accountId: string,
    operationId: string,
    remoteRevision: number,
    acknowledgedAt = new Date().toISOString(),
  ): Promise<void> {
    requireAccountId(accountId)
    if (!Number.isInteger(remoteRevision) || remoteRevision < 1) {
      throw new RangeError('Acknowledged remote revision must be positive.')
    }
    const database = await this.openDatabase()
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction([
        WORKSPACE_STORES.syncOutbox,
        WORKSPACE_STORES.syncMetadata,
      ], 'readwrite')
      const outbox = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
      const metadataStore = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
      const operationRequest = outbox.get(operationId)
      const allOperationsRequest = outbox.index('by-account-enqueued').getAll(outboxAccountRange(accountId))
      let pending = 2
      let targetOperation: SyncOutboxOperation | null = null
      let storedOperations: StoredSyncOperation[] = []
      let failure: Error | null = null
      let finished = false

      const fail = (error: Error) => {
        if (failure) return
        failure = error
        try { transaction.abort() } catch { /* transaction may already be inactive */ }
      }

      const maybeAcknowledge = () => {
        if (pending !== 0 || finished || failure) return
        finished = true
        if (!targetOperation) return

        const key = metadataKey(accountId, 'bike-profile', targetOperation.entityId)
        const metadataRequest = metadataStore.get(key)
        metadataRequest.onsuccess = () => {
          if (metadataRequest.result === undefined) {
            fail(new Error('Profile sync metadata disappeared before acknowledgement.'))
            return
          }
          const stored = metadataRequest.result as StoredSyncMetadata
          const metaValidation = validateSyncMetadata(stored.metadata)
          if (stored.id !== key || !metaValidation.valid || !metaValidation.value) {
            fail(new Error('Profile sync metadata failed validation before acknowledgement.'))
            return
          }

          const current = metaValidation.value
          const acknowledgedOperation = targetOperation as Extract<SyncOutboxOperation, { entityType: 'bike-profile'; action: 'upsert' }> | null
          if (!acknowledgedOperation) {
            fail(new Error('The acknowledged profile operation must be an upsert.'))
            return
          }
          const hasNewerLocalWork = current.localRevision !== acknowledgedOperation.localRevision
          const nextState: SyncState = current.state === 'pending-delete'
            ? 'pending-delete'
            : hasNewerLocalWork
              ? 'pending-upload'
              : 'synced'
          const updated = makeSyncMetadata({
            ...current,
            remoteRevision,
            state: nextState,
            lastSyncedAt: acknowledgedAt,
            updatedAt: acknowledgedAt,
            lastError: null,
          })
          metadataStore.put({ id: key, metadata: updated } satisfies StoredSyncMetadata)

          // A profile may have been edited or marked for deletion while an
          // earlier create/update was in flight. Rebase that queued operation
          // onto the revision returned by the acknowledged request.
          for (const item of storedOperations) {
            if (item.id === operationId ||
              item.operation.accountId !== accountId ||
              item.operation.entityType !== 'bike-profile' ||
              item.operation.entityId !== targetOperation?.entityId) continue

            if (item.operation.action === 'upsert') {
              const rebased: SyncOutboxOperation = {
                ...item.operation,
                baseRemoteRevision: remoteRevision,
              }
              const checked = validateSyncOutboxOperation(rebased)
              if (!checked.valid || !checked.value) {
                fail(new Error('A queued profile update failed validation while rebasing its remote revision.'))
                return
              }
              outbox.put({ id: item.id, operation: checked.value } satisfies StoredSyncOperation)
            } else if (item.operation.action === 'delete') {
              const rebased: SyncOutboxOperation = {
                ...item.operation,
                baseRemoteRevision: remoteRevision,
              }
              const checked = validateSyncOutboxOperation(rebased)
              if (!checked.valid || !checked.value) {
                fail(new Error('A queued profile delete failed validation while rebasing its remote revision.'))
                return
              }
              outbox.put({ id: item.id, operation: checked.value } satisfies StoredSyncOperation)
            }
          }
          outbox.delete(operationId)
        }
        metadataRequest.onerror = () => fail(
          metadataRequest.error instanceof Error
            ? metadataRequest.error
            : new Error('Unable to read profile metadata during acknowledgement.'),
        )
      }

      operationRequest.onsuccess = () => {
        if (operationRequest.result === undefined) {
          fail(new Error('Profile upsert acknowledgement references a missing outbox operation: ' + operationId))
        } else {
          const wrapper = operationRequest.result as StoredSyncOperation
          const checked = validateSyncOutboxOperation(wrapper.operation)
          if (
            wrapper.id !== operationId ||
            !checked.valid ||
            !checked.value ||
            checked.value.operationId !== wrapper.id ||
            checked.value.accountId !== accountId ||
            checked.value.entityType !== 'bike-profile' ||
            checked.value.action !== 'upsert'
          ) {
            fail(new Error('The acknowledged operation is not a valid profile upsert for this account.'))
          } else {
            targetOperation = checked.value
          }
        }
        pending -= 1
        maybeAcknowledge()
      }
      allOperationsRequest.onsuccess = () => {
        for (const value of allOperationsRequest.result as unknown[]) {
          if (typeof value !== 'object' || value === null || Array.isArray(value)) continue
          const wrapper = value as Record<string, unknown>
          const checked = validateSyncOutboxOperation(wrapper.operation)
          if (typeof wrapper.id !== 'string' || !checked.valid || !checked.value || checked.value.operationId !== wrapper.id) {
            fail(new Error('Stored sync outbox contains a malformed operation during acknowledgement.'))
            break
          }
          storedOperations.push({ id: wrapper.id, operation: checked.value })
        }
        pending -= 1
        maybeAcknowledge()
      }
      operationRequest.onerror = () => fail(
        operationRequest.error instanceof Error
          ? operationRequest.error
          : new Error('Unable to read profile outbox operation.'),
      )
      allOperationsRequest.onerror = () => fail(
        allOperationsRequest.error instanceof Error
          ? allOperationsRequest.error
          : new Error('Unable to read queued operations during profile acknowledgement.'),
      )
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(failure ?? transaction.error ?? new Error('Profile acknowledgement failed.'))
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Profile acknowledgement was aborted.'))
    })
  }

  async acknowledgeAnalysisRunCreate(
    accountId: string,
    operationId: string,
    acknowledgedAt = new Date().toISOString(),
  ): Promise<void> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction([
        WORKSPACE_STORES.syncOutbox,
        WORKSPACE_STORES.syncMetadata,
      ], 'readwrite')
      const outbox = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
      const metadataStore = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
      const operationRequest = outbox.get(operationId)
      let failure: Error | null = null

      operationRequest.onsuccess = () => {
        if (operationRequest.result === undefined) {
          failure = new Error('AnalysisRun create acknowledgement references a missing outbox operation: ' + operationId)
          transaction.abort()
          return
        }
        const wrapper = operationRequest.result as StoredSyncOperation
        const checked = validateSyncOutboxOperation(wrapper.operation)
        if (
          wrapper.id !== operationId ||
          !checked.valid ||
          !checked.value ||
          checked.value.operationId !== wrapper.id ||
          checked.value.accountId !== accountId ||
          checked.value.entityType !== 'analysis-run' ||
          checked.value.action !== 'create'
        ) {
          failure = new Error('The acknowledged operation is not a valid AnalysisRun create for this account.')
          transaction.abort()
          return
        }
        const operation = checked.value
        const key = metadataKey(accountId, 'analysis-run', operation.entityId)
        const metadataRequest = metadataStore.get(key)
        metadataRequest.onsuccess = () => {
          if (metadataRequest.result === undefined) {
            failure = new Error('AnalysisRun sync metadata disappeared before create acknowledgement.')
            transaction.abort()
            return
          }
          const stored = metadataRequest.result as StoredSyncMetadata
          const metaValidation = validateSyncMetadata(stored.metadata)
          if (stored.id !== key || !metaValidation.valid || !metaValidation.value) {
            failure = new Error('AnalysisRun metadata failed validation before acknowledgement.')
            transaction.abort()
            return
          }
          const current = metaValidation.value
          const updated = makeSyncMetadata({
            ...current,
            state: current.state === 'pending-delete' ? 'pending-delete' : 'synced',
            lastSyncedAt: acknowledgedAt,
            updatedAt: acknowledgedAt,
            lastError: null,
          })
          metadataStore.put({ id: key, metadata: updated } satisfies StoredSyncMetadata)
          outbox.delete(operationId)
        }
        metadataRequest.onerror = () => {
          failure = metadataRequest.error instanceof Error
            ? metadataRequest.error
            : new Error('Unable to read AnalysisRun metadata during acknowledgement.')
          transaction.abort()
        }
      }
      operationRequest.onerror = () => {
        failure = operationRequest.error instanceof Error
          ? operationRequest.error
          : new Error('Unable to read AnalysisRun create operation.')
        transaction.abort()
      }
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(failure ?? transaction.error ?? new Error('AnalysisRun create acknowledgement failed.'))
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('AnalysisRun create acknowledgement aborted.'))
    })
  }

  private async acknowledgeDelete(
    accountId: string,
    operationId: string,
    entityType: 'bike-profile' | 'analysis-run',
  ): Promise<void> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    const stores = [
      WORKSPACE_STORES.syncOutbox,
      WORKSPACE_STORES.syncMetadata,
      entityType === 'bike-profile'
        ? WORKSPACE_STORES.accountBikeProfiles
        : WORKSPACE_STORES.accountAnalysisRuns,
    ]
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(stores, 'readwrite')
      const outbox = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
      const metadataStore = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
      const entityStore = transaction.objectStore(
        entityType === 'bike-profile'
          ? WORKSPACE_STORES.accountBikeProfiles
          : WORKSPACE_STORES.accountAnalysisRuns,
      )
      const operationRequest = outbox.get(operationId)
      let failure: Error | null = null

      operationRequest.onsuccess = () => {
        if (operationRequest.result === undefined) {
          failure = new Error('Sync delete operation not found: ' + operationId)
          transaction.abort()
          return
        }
        const wrapper = operationRequest.result as StoredSyncOperation
        const checked = validateSyncOutboxOperation(wrapper.operation)
        if (
          wrapper.id !== operationId ||
          !checked.valid ||
          !checked.value ||
          checked.value.operationId !== wrapper.id ||
          checked.value.accountId !== accountId ||
          checked.value.entityType !== entityType ||
          checked.value.action !== 'delete'
        ) {
          failure = new Error('The acknowledged operation is not a valid delete for this account.')
          transaction.abort()
          return
        }
        const operation = checked.value
        const key = metadataKey(accountId, entityType, operation.entityId)
        const cacheKey = entityType === 'bike-profile'
          ? profileCacheKey(accountId, operation.entityId)
          : analysisCacheKey(accountId, operation.entityId)
        const metadataRequest = metadataStore.get(key)
        metadataRequest.onsuccess = () => {
          if (metadataRequest.result === undefined) {
            failure = new Error('Sync metadata disappeared before delete acknowledgement.')
            transaction.abort()
            return
          }
          const stored = metadataRequest.result as StoredSyncMetadata
          const metaValidation = validateSyncMetadata(stored.metadata)
          if (stored.id !== key || !metaValidation.valid || !metaValidation.value) {
            failure = new Error('Sync metadata failed validation before delete acknowledgement.')
            transaction.abort()
            return
          }
          entityStore.delete(cacheKey)
          metadataStore.delete(key)
          outbox.delete(operationId)
        }
        metadataRequest.onerror = () => {
          failure = metadataRequest.error instanceof Error
            ? metadataRequest.error
            : new Error('Unable to read sync metadata during delete acknowledgement.')
          transaction.abort()
        }
      }
      operationRequest.onerror = () => {
        failure = operationRequest.error instanceof Error
          ? operationRequest.error
          : new Error('Unable to read sync delete operation.')
        transaction.abort()
      }
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(failure ?? transaction.error ?? new Error('Sync delete acknowledgement failed.'))
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Sync delete acknowledgement aborted.'))
    })
  }

  async acknowledgeBikeProfileDelete(accountId: string, operationId: string): Promise<void> {
    return this.acknowledgeDelete(accountId, operationId, 'bike-profile')
  }

  async acknowledgeAnalysisRunDelete(accountId: string, operationId: string): Promise<void> {
    return this.acknowledgeDelete(accountId, operationId, 'analysis-run')
  }

  async markOperationFailure(
    accountId: string,
    operationId: string,
    kind: SyncFailureKind,
    error: SyncErrorSnapshot,
    nextAttemptAt: string | null,
  ): Promise<void> {
    requireAccountId(accountId)
    const database = await this.openDatabase()
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction([
        WORKSPACE_STORES.syncOutbox,
        WORKSPACE_STORES.syncMetadata,
      ], 'readwrite')
      const outbox = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
      const metadataStore = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
      const operationRequest = outbox.get(operationId)
      let failure: Error | null = null

      operationRequest.onsuccess = () => {
        if (operationRequest.result === undefined) {
          failure = new Error('Sync outbox operation not found: ' + operationId)
          transaction.abort()
          return
        }
        const wrapper = operationRequest.result as StoredSyncOperation
        const validation = validateSyncOutboxOperation(wrapper.operation)
        if (
          wrapper.id !== operationId ||
          !validation.valid ||
          !validation.value ||
          validation.value.operationId !== wrapper.id ||
          validation.value.accountId !== accountId
        ) {
          failure = new Error('Outbox operation does not belong to the requested account.')
          transaction.abort()
          return
        }
        const operation = validation.value
        const updatedOperation = {
          ...operation,
          attemptCount: operation.attemptCount + 1,
          nextAttemptAt: kind === 'transient' ? nextAttemptAt : null,
          lastError: error,
        } as SyncOutboxOperation
        const updatedValidation = validateSyncOutboxOperation(updatedOperation)
        if (!updatedValidation.valid || !updatedValidation.value) {
          failure = new Error('Updated outbox operation failed validation.')
          transaction.abort()
          return
        }
        outbox.put({ id: operationId, operation: updatedValidation.value } satisfies StoredSyncOperation)

        const key = metadataKey(accountId, operation.entityType, operation.entityId)
        const metadataRequest = metadataStore.get(key)
        metadataRequest.onsuccess = () => {
          if (metadataRequest.result === undefined) {
            failure = new Error('Sync metadata not found for failed outbox operation.')
            transaction.abort()
            return
          }
          const stored = metadataRequest.result as StoredSyncMetadata
          const metaValidation = validateSyncMetadata(stored.metadata)
          if (!metaValidation.valid || !metaValidation.value || stored.id !== key) {
            failure = new Error('Sync metadata failed validation while marking an operation failure.')
            transaction.abort()
            return
          }
          const state: SyncState = kind === 'conflict'
            ? 'conflict'
            : kind === 'blocked'
              ? 'blocked'
              : metaValidation.value.state
          const updatedMetadata = makeSyncMetadata({
            ...metaValidation.value,
            state,
            updatedAt: new Date().toISOString(),
            lastError: error,
          })
          metadataStore.put({ id: key, metadata: updatedMetadata } satisfies StoredSyncMetadata)
        }
        metadataRequest.onerror = () => {
          failure = metadataRequest.error instanceof Error
            ? metadataRequest.error
            : new Error('Unable to read sync metadata for failure handling.')
          transaction.abort()
        }
      }

      operationRequest.onerror = () => {
        failure = operationRequest.error instanceof Error
          ? operationRequest.error
          : new Error('Unable to read sync operation for failure handling.')
        transaction.abort()
      }
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(failure ?? transaction.error ?? new Error('Unable to record sync failure.'))
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Sync failure transaction aborted.'))
    })
  }

  async close(): Promise<void> {
    if (!this.databasePromise) return
    const database = await this.databasePromise
    database.close()
    this.databasePromise = null
  }
}
