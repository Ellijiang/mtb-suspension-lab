export const WORKSPACE_DATABASE_NAME = 'mtb-suspension-lab-workspace'
export const WORKSPACE_DATABASE_VERSION = 5

export const WORKSPACE_DATABASE_EVENT = 'mtb-suspension-lab:workspace-database'

export interface WorkspaceDatabaseEventDetail {
  readonly type: 'blocked' | 'opened' | 'versionchange' | 'open-failed'
  readonly databaseName: string
}

function announceWorkspaceDatabaseEvent(detail: WorkspaceDatabaseEventDetail): void {
  if (typeof window === 'undefined' || typeof CustomEvent === 'undefined') return
  window.dispatchEvent(new CustomEvent<WorkspaceDatabaseEventDetail>(
    WORKSPACE_DATABASE_EVENT,
    { detail },
  ))
}

export const WORKSPACE_STORES = {
  bikeProfiles: 'bike-profiles',
  analysisRuns: 'analysis-runs',
  projects: 'projects',
  syncMetadata: 'sync-metadata',
  syncOutbox: 'sync-outbox',
  syncConflicts: 'sync-conflicts',
  accountBikeProfiles: 'account-bike-profiles',
  accountAnalysisRuns: 'account-analysis-runs',
  metadata: 'workspace-meta',
  legacyConflicts: 'legacy-import-conflicts',
} as const

interface LegacyDatabaseSource {
  readonly databaseName: string
  readonly storeName: string
  readonly targetStore: string
}

const LEGACY_SOURCES: readonly LegacyDatabaseSource[] = [
  {
    databaseName: 'mtb-suspension-lab-domain',
    storeName: 'bike-profiles',
    targetStore: WORKSPACE_STORES.bikeProfiles,
  },
  {
    databaseName: 'mtb-suspension-lab-analysis',
    storeName: 'analysis-runs',
    targetStore: WORKSPACE_STORES.analysisRuns,
  },
  {
    databaseName: 'mtb-suspension-lab',
    storeName: 'projects',
    targetStore: WORKSPACE_STORES.projects,
  },
]

interface LegacyRecordBatch {
  readonly source: LegacyDatabaseSource
  readonly records: readonly unknown[]
}

interface LegacyConflictRecord {
  readonly id: string
  readonly sourceDatabase: string
  readonly sourceStore: string
  readonly entityId: string | null
  readonly importedAt: string
  readonly originalValue: unknown
  readonly reason: string
}

interface LegacyMigrationSummary {
  readonly id: 'legacy-migration-v1'
  readonly schemaVersion: 1
  readonly completedAt: string
  readonly imported: Readonly<Record<string, number>>
  readonly conflicts: number
  readonly legacyDatabasesRetained: readonly string[]
}


const WORKSPACE_INDEXES = [
  {
    store: WORKSPACE_STORES.syncMetadata,
    name: 'by-account-entity',
    keyPath: ['metadata.accountId', 'metadata.entityType', 'metadata.entityId'],
    unique: true,
  },
  {
    store: WORKSPACE_STORES.syncOutbox,
    name: 'by-account-enqueued',
    keyPath: ['operation.accountId', 'operation.enqueuedAt'],
    unique: false,
  },
  {
    store: WORKSPACE_STORES.syncOutbox,
    name: 'by-account-next-attempt',
    keyPath: ['operation.accountId', 'operation.nextAttemptAt'],
    unique: false,
  },
  {
    store: WORKSPACE_STORES.syncConflicts,
    name: 'by-account-detected',
    keyPath: ['conflict.accountId', 'conflict.detectedAt'],
    unique: false,
  },
  {
    store: WORKSPACE_STORES.accountBikeProfiles,
    name: 'by-account-domain-id',
    keyPath: ['accountId', 'entityId'],
    unique: true,
  },
  {
    store: WORKSPACE_STORES.accountAnalysisRuns,
    name: 'by-account-domain-id',
    keyPath: ['accountId', 'entityId'],
    unique: true,
  },
] as const

let defaultMigrationPromise: Promise<void> | null = null

function openRawDatabase(
  databaseName: string,
  additionalStores: readonly string[],
): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, WORKSPACE_DATABASE_VERSION)

    request.onupgradeneeded = () => {
      const database = request.result
      const stores = [
        ...Object.values(WORKSPACE_STORES),
        ...additionalStores,
      ]
      for (const storeName of new Set(stores)) {
        if (!database.objectStoreNames.contains(storeName)) {
          database.createObjectStore(storeName, { keyPath: 'id' })
        }
      }

      for (const definition of WORKSPACE_INDEXES) {
        if (!database.objectStoreNames.contains(definition.store)) continue
        const store = request.transaction?.objectStore(definition.store)
        if (!store) continue

        const expectedKeyPath = Array.from(definition.keyPath)
        if (store.indexNames.contains(definition.name)) {
          const existingIndex = store.index(definition.name)
          const actualKeyPath = Array.isArray(existingIndex.keyPath)
            ? Array.from(existingIndex.keyPath)
            : [existingIndex.keyPath]
          if (JSON.stringify(actualKeyPath) !== JSON.stringify(expectedKeyPath) ||
            existingIndex.unique !== definition.unique) {
            store.deleteIndex(definition.name)
          }
        }
        if (!store.indexNames.contains(definition.name)) {
          store.createIndex(definition.name, expectedKeyPath, {
            unique: definition.unique,
          })
        }
      }
    }

    request.onsuccess = () => {
      const database = request.result
      database.onversionchange = () => {
        announceWorkspaceDatabaseEvent({
          type: 'versionchange',
          databaseName,
        })
        // The old page must reload before using the upgraded schema. Closing
        // here unblocks the pending upgrade request in the newer page.
        database.close()
      }
      announceWorkspaceDatabaseEvent({ type: 'opened', databaseName })
      resolve(database)
    }
    request.onerror = () => {
      announceWorkspaceDatabaseEvent({ type: 'open-failed', databaseName })
      reject(
        request.error ?? new Error('Unable to open the shared local workspace database.'),
      )
    }
    request.onblocked = () => {
      // `blocked` is a progress notification, not a terminal error. Keep the
      // request and promise alive: it may succeed after an older tab closes.
      announceWorkspaceDatabaseEvent({ type: 'blocked', databaseName })
    }
  })
}

async function listExistingDatabaseNames(): Promise<Set<string> | null> {
  const factory = indexedDB as IDBFactory & {
    databases?: () => Promise<Array<{ readonly name?: string }>>
  }
  if (typeof factory.databases !== 'function') return null
  const databases = await factory.databases()
  return new Set(databases.flatMap((database) =>
    typeof database.name === 'string' ? [database.name] : [],
  ))
}

/**
 * Reads an existing legacy store without migrating or mutating it.
 * If a browser does not support IDBFactory.databases(), the existence probe
 * may briefly create an empty database; that empty probe is immediately
 * deleted before returning.
 */
async function readLegacyStore(
  source: LegacyDatabaseSource,
  knownDatabaseNames: Set<string> | null,
): Promise<readonly unknown[]> {
  if (knownDatabaseNames && !knownDatabaseNames.has(source.databaseName)) return []

  return new Promise((resolve, reject) => {
    let createdByProbe = false
    const request = indexedDB.open(source.databaseName)

    request.onupgradeneeded = () => {
      createdByProbe = true
    }

    request.onsuccess = () => {
      const database = request.result
      if (createdByProbe) {
        database.close()
        const deletion = indexedDB.deleteDatabase(source.databaseName)
        deletion.onsuccess = () => resolve([])
        deletion.onerror = () => reject(
          deletion.error ?? new Error('Unable to remove an empty legacy database probe.'),
        )
        deletion.onblocked = () => reject(
          new Error('Empty legacy database probe deletion was blocked.'),
        )
        return
      }

      if (!database.objectStoreNames.contains(source.storeName)) {
        database.close()
        resolve([])
        return
      }

      const transaction = database.transaction(source.storeName, 'readonly')
      const recordsRequest = transaction.objectStore(source.storeName).getAll()
      recordsRequest.onsuccess = () => {
        const records = recordsRequest.result as unknown[]
        database.close()
        resolve(records)
      }
      recordsRequest.onerror = () => {
        database.close()
        reject(recordsRequest.error ?? new Error(
          'Unable to read legacy IndexedDB records from ' + source.databaseName + '.',
        ))
      }
      transaction.onabort = () => {
        database.close()
        reject(transaction.error ?? new Error(
          'Legacy IndexedDB read was aborted for ' + source.databaseName + '.',
        ))
      }
    }

    request.onerror = () => reject(
      request.error ?? new Error('Unable to inspect legacy database ' + source.databaseName + '.'),
    )
    request.onblocked = () => reject(
      new Error('Legacy database inspection was blocked for ' + source.databaseName + '.'),
    )
  })
}

function readMigrationMarker(database: IDBDatabase): Promise<LegacyMigrationSummary | null> {
  return new Promise((resolve, reject) => {
    const request = database
      .transaction(WORKSPACE_STORES.metadata, 'readonly')
      .objectStore(WORKSPACE_STORES.metadata)
      .get('legacy-migration-v1')

    request.onsuccess = () => resolve(
      request.result === undefined ? null : request.result as LegacyMigrationSummary,
    )
    request.onerror = () => reject(
      request.error ?? new Error('Unable to read the workspace migration marker.'),
    )
  })
}

function isRecordWithId(value: unknown): value is Record<string, unknown> & { id: string } {
  return typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    typeof (value as Record<string, unknown>).id === 'string' &&
    ((value as Record<string, unknown>).id as string).trim().length > 0
}

function writeMigrationBatch(
  database: IDBDatabase,
  batches: readonly LegacyRecordBatch[],
): Promise<void> {
  return new Promise((resolve, reject) => {
    const storeNames = [
      WORKSPACE_STORES.bikeProfiles,
      WORKSPACE_STORES.analysisRuns,
      WORKSPACE_STORES.projects,
      WORKSPACE_STORES.metadata,
      WORKSPACE_STORES.legacyConflicts,
    ]
    const transaction = database.transaction(storeNames, 'readwrite')
    const counts: Record<string, number> = {}
    let conflictCount = 0
    let pendingLookups = 0
    let finished = false

    const fail = (error: Error) => {
      if (finished) return
      finished = true
      try {
        transaction.abort()
      } catch {
        // The transaction may already be inactive.
      }
      reject(error)
    }

    const completeWhenReady = () => {
      if (pendingLookups !== 0 || finished) return
      finished = true
      const summary: LegacyMigrationSummary = {
        id: 'legacy-migration-v1',
        schemaVersion: 1,
        completedAt: new Date().toISOString(),
        imported: counts,
        conflicts: conflictCount,
        legacyDatabasesRetained: LEGACY_SOURCES.map((source) => source.databaseName),
      }
      transaction.objectStore(WORKSPACE_STORES.metadata).put(summary)
    }

    for (const batch of batches) {
      counts[batch.source.databaseName] = 0
      const target = transaction.objectStore(batch.source.targetStore)

      for (let index = 0; index < batch.records.length; index += 1) {
        const originalValue = batch.records[index]
        const validIdRecord = isRecordWithId(originalValue)
        const entityId = validIdRecord ? originalValue.id : null
        pendingLookups += 1
        const getRequest = validIdRecord
          ? target.get(entityId as string)
          : null

        const persistConflict = (reason: string) => {
          conflictCount += 1
          const conflict: LegacyConflictRecord = {
            id: [
              batch.source.databaseName,
              batch.source.storeName,
              entityId ?? 'unkeyed-' + index,
            ].join('|'),
            sourceDatabase: batch.source.databaseName,
            sourceStore: batch.source.storeName,
            entityId,
            importedAt: new Date().toISOString(),
            originalValue,
            reason,
          }
          transaction.objectStore(WORKSPACE_STORES.legacyConflicts).put(conflict)
        }

        const finishLookup = () => {
          pendingLookups -= 1
          completeWhenReady()
        }

        if (!validIdRecord || !getRequest) {
          persistConflict('Legacy record has no non-empty string id and was preserved separately.')
          finishLookup()
          continue
        }

        getRequest.onsuccess = () => {
          const existing = getRequest.result as unknown
          if (existing === undefined) {
            target.put(originalValue)
            counts[batch.source.databaseName] += 1
          } else if (JSON.stringify(existing) !== JSON.stringify(originalValue)) {
            persistConflict(
              'A workspace record with the same id already exists; the legacy payload was preserved without overwriting either value.',
            )
          }
          finishLookup()
        }
        getRequest.onerror = () => fail(
          getRequest.error ?? new Error('Unable to check migrated record ID ' + entityId + '.'),
        )
      }
    }

    completeWhenReady()
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(
      transaction.error ?? new Error('Legacy workspace migration transaction failed.'),
    )
    transaction.onabort = () => reject(
      transaction.error ?? new Error('Legacy workspace migration transaction was aborted.'),
    )
  })
}

async function migrateLegacyDatabases(database: IDBDatabase): Promise<void> {
  const marker = await readMigrationMarker(database)
  if (marker) return

  const names = await listExistingDatabaseNames()
  const batches: LegacyRecordBatch[] = []
  for (const source of LEGACY_SOURCES) {
    const records = await readLegacyStore(source, names)
    if (records.length > 0) batches.push({ source, records })
  }

  await writeMigrationBatch(database, batches)
}

/**
 * Opens the shared workspace DB containing profile, AnalysisRun, project and
 * sync stores. For the default workspace DB it performs a one-time,
 * loss-preserving copy of the three pre-workspace IndexedDB databases.
 *
 * Legacy source databases are deliberately retained. Conflicting legacy
 * values are copied into legacy-import-conflicts instead of overwriting an
 * existing workspace record.
 */
export async function openWorkspaceDatabase(
  databaseName = WORKSPACE_DATABASE_NAME,
  additionalStores: readonly string[] = [],
): Promise<IDBDatabase> {
  const database = await openRawDatabase(databaseName, additionalStores)
  if (databaseName !== WORKSPACE_DATABASE_NAME) return database

  if (!defaultMigrationPromise) {
    defaultMigrationPromise = migrateLegacyDatabases(database).catch((error: unknown) => {
      defaultMigrationPromise = null
      throw error
    })
  }

  try {
    await defaultMigrationPromise
    return database
  } catch (error) {
    database.close()
    throw error
  }
}
