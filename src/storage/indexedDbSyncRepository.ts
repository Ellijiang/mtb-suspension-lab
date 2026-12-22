import {
  syncEntityKey,
  validateSyncMetadata,
  validateSyncOutboxOperation,
  type SyncEntityType,
  type SyncMetadata,
  type SyncOutboxOperation,
} from '../domain/sync'
import {
  openWorkspaceDatabase,
  WORKSPACE_DATABASE_NAME,
  WORKSPACE_STORES,
} from './workspaceDatabase'

type StoredMetadata = SyncMetadata & { readonly id: string }
type StoredOutboxOperation = SyncOutboxOperation & { readonly id: string }

export class InvalidSyncRecordError extends Error {
  constructor(
    readonly recordId: string,
    readonly issues: readonly { readonly path: string; readonly message: string }[],
  ) {
    super(
      'Sync record failed validation: ' +
      issues.map((item) => item.path + ' — ' + item.message).join('; '),
    )
    this.name = 'InvalidSyncRecordError'
  }
}

export class SyncOperationAlreadyExistsError extends Error {
  constructor(readonly operationId: string) {
    super('Sync operation already exists: ' + operationId)
    this.name = 'SyncOperationAlreadyExistsError'
  }
}

export class SyncOperationNotFoundError extends Error {
  constructor(readonly operationId: string) {
    super('Sync operation was not found for the requested account: ' + operationId)
    this.name = 'SyncOperationNotFoundError'
  }
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function decodeMetadata(value: unknown): SyncMetadata {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new InvalidSyncRecordError('unknown', [
      { path: '$', message: 'Expected a stored SyncMetadata record.' },
    ])
  }
  const record = value as Record<string, unknown>
  const validation = validateSyncMetadata(record)
  if (!validation.valid || typeof record.id !== 'string' ||
    record.id !== syncEntityKey(validation.value as SyncMetadata)) {
    throw new InvalidSyncRecordError(
      typeof record.id === 'string' ? record.id : 'unknown',
      validation.issues.length > 0
        ? validation.issues
        : [{ path: 'id', message: 'Stored metadata key does not match its account/entity identity.' }],
    )
  }
  const { id: _id, ...metadata } = record
  return metadata as unknown as SyncMetadata
}

function decodeOutboxOperation(value: unknown): SyncOutboxOperation {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new InvalidSyncRecordError('unknown', [
      { path: '$', message: 'Expected a stored SyncOutboxOperation record.' },
    ])
  }
  const record = value as Record<string, unknown>
  const validation = validateSyncOutboxOperation(record)
  if (!validation.valid || typeof record.id !== 'string' ||
    record.id !== record.operationId) {
    throw new InvalidSyncRecordError(
      typeof record.id === 'string' ? record.id : 'unknown',
      validation.issues.length > 0
        ? validation.issues
        : [{ path: 'id', message: 'Stored outbox key does not match operationId.' }],
    )
  }
  const { id: _id, ...operation } = record
  return operation as unknown as SyncOutboxOperation
}

function transactionResult<T>(
  transaction: IDBTransaction,
  request: IDBRequest<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    let requestResult: T | undefined
    let requestComplete = false
    request.onsuccess = () => {
      requestResult = request.result
      requestComplete = true
    }
    request.onerror = () => {
      reject(request.error ?? new Error('IndexedDB sync request failed.'))
    }
    transaction.oncomplete = () => {
      if (requestComplete) resolve(requestResult as T)
      else reject(new Error('IndexedDB sync transaction completed without a request result.'))
    }
    transaction.onerror = () => reject(
      transaction.error ?? new Error('IndexedDB sync transaction failed.'),
    )
    transaction.onabort = () => reject(
      transaction.error ?? new Error('IndexedDB sync transaction was aborted.'),
    )
  })
}

export interface IndexedDbSyncRepositoryOptions {
  readonly databaseName?: string
  readonly now?: () => string
}

export class IndexedDbSyncRepository {
  private databasePromise: Promise<IDBDatabase> | null = null
  private readonly databaseName: string
  private readonly now: () => string

  constructor(options: IndexedDbSyncRepositoryOptions = {}) {
    this.databaseName = options.databaseName ?? WORKSPACE_DATABASE_NAME
    this.now = options.now ?? (() => new Date().toISOString())
  }

  private openDatabase(): Promise<IDBDatabase> {
    if (!this.databasePromise) {
      this.databasePromise = openWorkspaceDatabase(this.databaseName)
    }
    return this.databasePromise
  }

  async getMetadata(
    accountId: string | null,
    entityType: SyncEntityType,
    entityId: string,
  ): Promise<SyncMetadata | null> {
    const database = await this.openDatabase()
    const id = syncEntityKey({ accountId, entityType, entityId } as SyncMetadata)
    const transaction = database.transaction(WORKSPACE_STORES.syncMetadata, 'readonly')
    const request = transaction.objectStore(WORKSPACE_STORES.syncMetadata).get(id)
    const value = await transactionResult(transaction, request)
    return value === undefined ? null : decodeMetadata(value)
  }

  async listMetadata(accountId: string | null): Promise<readonly SyncMetadata[]> {
    const database = await this.openDatabase()
    const transaction = database.transaction(WORKSPACE_STORES.syncMetadata, 'readonly')
    const store = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
    const request = accountId !== null && store.indexNames.contains('by-account-entity')
      ? store.index('by-account-entity').getAll(
          IDBKeyRange.bound([accountId, '', ''], [accountId, String.fromCharCode(0xffff), String.fromCharCode(0xffff)]),
        )
      : store.getAll()
    const rows = await transactionResult(transaction, request)
    return (rows as unknown[])
      .map(decodeMetadata)
      .filter((metadata) => metadata.accountId === accountId)
      .sort((a, b) =>
        a.entityType.localeCompare(b.entityType) || a.entityId.localeCompare(b.entityId),
      )
  }

  async putMetadata(metadata: SyncMetadata): Promise<SyncMetadata> {
    const validation = validateSyncMetadata(metadata)
    if (!validation.valid) {
      throw new InvalidSyncRecordError(metadata.entityId || 'unknown', validation.issues)
    }

    const database = await this.openDatabase()
    const record: StoredMetadata = {
      ...cloneJson(metadata),
      id: syncEntityKey(metadata),
      updatedAt: this.now(),
    }
    const transaction = database.transaction(WORKSPACE_STORES.syncMetadata, 'readwrite')
    const request = transaction.objectStore(WORKSPACE_STORES.syncMetadata).put(record)
    await transactionResult(transaction, request)
    return decodeMetadata(record)
  }

  async deleteMetadata(
    accountId: string | null,
    entityType: SyncEntityType,
    entityId: string,
  ): Promise<boolean> {
    const database = await this.openDatabase()
    const transaction = database.transaction(WORKSPACE_STORES.syncMetadata, 'readwrite')
    const store = transaction.objectStore(WORKSPACE_STORES.syncMetadata)
    const id = syncEntityKey({ accountId, entityType, entityId } as SyncMetadata)
    const getRequest = store.get(id)

    return new Promise((resolve, reject) => {
      let deleted = false
      getRequest.onsuccess = () => {
        try {
          if (getRequest.result !== undefined) {
            const metadata = decodeMetadata(getRequest.result)
            if (metadata.accountId === accountId &&
              metadata.entityType === entityType &&
              metadata.entityId === entityId) {
              store.delete(id)
              deleted = true
            }
          }
        } catch (error) {
          try { transaction.abort() } catch { /* transaction may be inactive */ }
          reject(error)
        }
      }
      getRequest.onerror = () => reject(
        getRequest.error ?? new Error('Unable to read sync metadata before deletion.'),
      )
      transaction.oncomplete = () => resolve(deleted)
      transaction.onerror = () => reject(
        transaction.error ?? new Error('Unable to delete sync metadata.'),
      )
      transaction.onabort = () => reject(
        transaction.error ?? new Error('Sync metadata deletion was aborted.'),
      )
    })
  }

  async enqueue(operation: SyncOutboxOperation): Promise<SyncOutboxOperation> {
    const validation = validateSyncOutboxOperation(operation)
    if (!validation.valid) {
      throw new InvalidSyncRecordError(operation.entityId || 'unknown', validation.issues)
    }

    const database = await this.openDatabase()
    const record = {
      ...cloneJson(operation),
      id: operation.operationId,
    } as StoredOutboxOperation
    const transaction = database.transaction(WORKSPACE_STORES.syncOutbox, 'readwrite')
    const store = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
    const request = store.add(record)

    return new Promise((resolve, reject) => {
      let duplicate = false
      request.onerror = (event) => {
        if (request.error?.name === 'ConstraintError') {
          duplicate = true
          event.preventDefault()
          return
        }
        reject(request.error ?? new Error('Unable to enqueue the sync operation.'))
      }
      request.onsuccess = () => undefined
      transaction.oncomplete = () => {
        if (duplicate) reject(new SyncOperationAlreadyExistsError(operation.operationId))
        else resolve(decodeOutboxOperation(record))
      }
      transaction.onerror = () => reject(
        duplicate
          ? new SyncOperationAlreadyExistsError(operation.operationId)
          : transaction.error ?? new Error('Unable to enqueue the sync operation.'),
      )
      transaction.onabort = () => reject(
        duplicate
          ? new SyncOperationAlreadyExistsError(operation.operationId)
          : transaction.error ?? new Error('Sync outbox enqueue was aborted.'),
      )
    })
  }

  async getOperation(
    accountId: string,
    operationId: string,
  ): Promise<SyncOutboxOperation | null> {
    const database = await this.openDatabase()
    const transaction = database.transaction(WORKSPACE_STORES.syncOutbox, 'readonly')
    const request = transaction.objectStore(WORKSPACE_STORES.syncOutbox).get(operationId)
    const value = await transactionResult(transaction, request)
    if (value === undefined) return null
    const operation = decodeOutboxOperation(value)
    return operation.accountId === accountId ? operation : null
  }

  async listOutbox(
    accountId: string,
    options: { readonly dueAt?: string; readonly limit?: number } = {},
  ): Promise<readonly SyncOutboxOperation[]> {
    const database = await this.openDatabase()
    const transaction = database.transaction(WORKSPACE_STORES.syncOutbox, 'readonly')
    const store = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
    const request = store.indexNames.contains('by-account-enqueued')
      ? store.index('by-account-enqueued').getAll(
          IDBKeyRange.bound([accountId, ''], [accountId, '\uffff']),
        )
      : store.getAll()
    const values = await transactionResult(transaction, request)
    const dueAt = options.dueAt ?? this.now()
    const filtered = (values as unknown[])
      .map(decodeOutboxOperation)
      .filter((operation) =>
        operation.accountId === accountId &&
        (operation.nextAttemptAt === null || operation.nextAttemptAt <= dueAt),
      )
      .sort((a, b) =>
        a.enqueuedAt.localeCompare(b.enqueuedAt) ||
        a.operationId.localeCompare(b.operationId),
      )
    return options.limit === undefined
      ? filtered
      : filtered.slice(0, Math.max(0, options.limit))
  }

  async updateOperation(operation: SyncOutboxOperation): Promise<SyncOutboxOperation> {
    const validation = validateSyncOutboxOperation(operation)
    if (!validation.valid) {
      throw new InvalidSyncRecordError(operation.entityId || 'unknown', validation.issues)
    }

    const database = await this.openDatabase()
    const transaction = database.transaction(WORKSPACE_STORES.syncOutbox, 'readwrite')
    const store = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
    const getRequest = store.get(operation.operationId)

    return new Promise((resolve, reject) => {
      let result: SyncOutboxOperation | null = null
      let failure: Error | null = null
      getRequest.onsuccess = () => {
        try {
          if (getRequest.result === undefined) {
            failure = new SyncOperationNotFoundError(operation.operationId)
            transaction.abort()
            return
          }
          const existing = decodeOutboxOperation(getRequest.result)
          if (existing.accountId !== operation.accountId ||
            existing.entityType !== operation.entityType ||
            existing.entityId !== operation.entityId) {
            failure = new SyncOperationNotFoundError(operation.operationId)
            transaction.abort()
            return
          }
          const record = {
            ...cloneJson(operation),
            id: operation.operationId,
          } as StoredOutboxOperation
          store.put(record)
          result = operation
        } catch (error) {
          failure = error instanceof Error ? error : new Error(String(error))
          try { transaction.abort() } catch { /* transaction may be inactive */ }
        }
      }
      getRequest.onerror = () => {
        failure = getRequest.error ?? new Error('Unable to read the existing sync operation.')
        transaction.abort()
      }
      transaction.oncomplete = () => {
        if (result) resolve(result)
        else reject(failure ?? new Error('Sync operation update completed without a result.'))
      }
      transaction.onerror = () => reject(
        failure ?? transaction.error ?? new Error('Unable to update the sync operation.'),
      )
      transaction.onabort = () => reject(
        failure ?? transaction.error ?? new Error('Sync operation update was aborted.'),
      )
    })
  }

  async deleteOperation(accountId: string, operationId: string): Promise<boolean> {
    const database = await this.openDatabase()
    const transaction = database.transaction(WORKSPACE_STORES.syncOutbox, 'readwrite')
    const store = transaction.objectStore(WORKSPACE_STORES.syncOutbox)
    const request = store.get(operationId)

    return new Promise((resolve, reject) => {
      let deleted = false
      request.onsuccess = () => {
        try {
          if (request.result === undefined) return
          const operation = decodeOutboxOperation(request.result)
          if (operation.accountId !== accountId) return
          store.delete(operationId)
          deleted = true
        } catch (error) {
          try { transaction.abort() } catch { /* transaction may be inactive */ }
          reject(error)
        }
      }
      request.onerror = () => reject(
        request.error ?? new Error('Unable to read the sync operation before deletion.'),
      )
      transaction.oncomplete = () => resolve(deleted)
      transaction.onerror = () => reject(
        transaction.error ?? new Error('Unable to delete the sync operation.'),
      )
      transaction.onabort = () => reject(
        transaction.error ?? new Error('Sync operation deletion was aborted.'),
      )
    })
  }

  async close(): Promise<void> {
    if (!this.databasePromise) return
    const database = await this.databasePromise
    database.close()
    this.databasePromise = null
  }
}
