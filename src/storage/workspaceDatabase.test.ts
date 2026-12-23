import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it } from 'vitest'
import {
  openWorkspaceDatabase,
  WORKSPACE_DATABASE_NAME,
  WORKSPACE_DATABASE_VERSION,
  WORKSPACE_STORES,
} from './workspaceDatabase'

const legacySources = [
  { databaseName: 'mtb-suspension-lab-domain', storeName: 'bike-profiles' },
  { databaseName: 'mtb-suspension-lab-analysis', storeName: 'analysis-runs' },
  { databaseName: 'mtb-suspension-lab', storeName: 'projects' },
] as const

const databasesToDelete = [
  ...legacySources.map((item) => item.databaseName),
  WORKSPACE_DATABASE_NAME,
]

async function createDatabase(
  name: string,
  stores: readonly string[],
  records: Readonly<Record<string, readonly unknown[]>> = {},
  version = WORKSPACE_DATABASE_VERSION,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open(name, version)
    request.onupgradeneeded = () => {
      const database = request.result
      for (const storeName of stores) {
        if (!database.objectStoreNames.contains(storeName)) {
          database.createObjectStore(storeName, { keyPath: 'id' })
        }
      }
    }
    request.onsuccess = () => {
      const database = request.result
      const storeNames = stores.filter((storeName) => (records[storeName] ?? []).length > 0)
      if (storeNames.length === 0) {
        database.close()
        resolve()
        return
      }
      const transaction = database.transaction(storeNames, 'readwrite')
      for (const storeName of storeNames) {
        const store = transaction.objectStore(storeName)
        for (const record of records[storeName] ?? []) store.put(record)
      }
      transaction.oncomplete = () => {
        database.close()
        resolve()
      }
      transaction.onerror = () => {
        database.close()
        reject(transaction.error ?? new Error('Unable to seed legacy database.'))
      }
      transaction.onabort = () => {
        database.close()
        reject(transaction.error ?? new Error('Legacy seed transaction aborted.'))
      }
    }
    request.onerror = () => reject(request.error ?? new Error('Unable to create test database.'))
  })
}

async function readAll(database: IDBDatabase, storeName: string): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const request = database.transaction(storeName, 'readonly').objectStore(storeName).getAll()
    request.onsuccess = () => resolve(request.result as unknown[])
    request.onerror = () => reject(request.error ?? new Error('Unable to read test workspace store.'))
  })
}

async function deleteDatabase(name: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error ?? new Error('Unable to delete test database.'))
    request.onblocked = () => reject(new Error('Test database deletion was blocked.'))
  })
}

afterEach(async () => {
  for (const name of databasesToDelete) {
    const factory = indexedDB as IDBFactory & {
      databases?: () => Promise<Array<{ readonly name?: string }>>
    }
    if (factory.databases) {
      const names = await factory.databases()
      if (!names.some((item) => item.name === name)) continue
    }
    await deleteDatabase(name)
  }
})

describe('shared IndexedDB workspace', () => {
  it('creates all domain and sync stores in one workspace schema version', async () => {
    const database = await openWorkspaceDatabase('mtb-suspension-lab-workspace-schema-test')
    try {
      expect(Array.from(database.objectStoreNames).sort()).toEqual(
        Object.values(WORKSPACE_STORES).sort(),
      )
    } finally {
      database.close()
    }
    await deleteDatabase('mtb-suspension-lab-workspace-schema-test')
  })

  it('creates account partition and ordered outbox indexes', async () => {
    const database = await openWorkspaceDatabase('mtb-suspension-lab-workspace-index-test')
    try {
      expect(database.version).toBe(WORKSPACE_DATABASE_VERSION)
      const metadataStore = database.transaction(WORKSPACE_STORES.syncMetadata)
        .objectStore(WORKSPACE_STORES.syncMetadata)
      const outboxStore = database.transaction(WORKSPACE_STORES.syncOutbox)
        .objectStore(WORKSPACE_STORES.syncOutbox)
      const accountBikeStore = database.transaction(WORKSPACE_STORES.accountBikeProfiles)
        .objectStore(WORKSPACE_STORES.accountBikeProfiles)
      const accountRunStore = database.transaction(WORKSPACE_STORES.accountAnalysisRuns)
        .objectStore(WORKSPACE_STORES.accountAnalysisRuns)

      expect(metadataStore.index('by-account-entity').keyPath)
        .toEqual(['metadata.accountId', 'metadata.entityType', 'metadata.entityId'])
      expect(outboxStore.index('by-account-enqueued').keyPath)
        .toEqual(['operation.accountId', 'operation.enqueuedAt'])
      expect(outboxStore.index('by-account-next-attempt').keyPath)
        .toEqual(['operation.accountId', 'operation.nextAttemptAt'])
      expect(accountBikeStore.index('by-account-domain-id').keyPath)
        .toEqual(['accountId', 'entityId'])
      expect(accountRunStore.index('by-account-domain-id').keyPath)
        .toEqual(['accountId', 'entityId'])
    } finally {
      database.close()
    }
    await deleteDatabase('mtb-suspension-lab-workspace-index-test')
  })



  it('keeps a blocked upgrade request alive until the older connection closes', async () => {
    const name = 'mtb-suspension-lab-workspace-blocked-upgrade-test'
    await createDatabase(name, Object.values(WORKSPACE_STORES), {}, WORKSPACE_DATABASE_VERSION - 1)

    const blocker = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name, WORKSPACE_DATABASE_VERSION - 1)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error ?? new Error('Unable to open the blocking connection.'))
    })

    let outcome: 'pending' | 'opened' | 'failed' = 'pending'
    const opening = openWorkspaceDatabase(name).then((database) => {
      outcome = 'opened'
      return database
    }, (error: unknown) => {
      outcome = 'failed'
      throw error
    })

    try {
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      expect(outcome).toBe('pending')

      blocker.close()
      const upgraded = await opening
      expect(outcome).toBe('opened')
      expect(upgraded.version).toBe(WORKSPACE_DATABASE_VERSION)
      expect(upgraded.objectStoreNames.contains(WORKSPACE_STORES.accountBikeProfiles)).toBe(true)
      upgraded.close()
    } finally {
      blocker.close()
      await deleteDatabase(name)
    }
  })

  it('upgrades an existing v2 workspace without losing local records', async () => {
    const name = 'mtb-suspension-lab-workspace-v2-upgrade-test'
    await createDatabase(name, Object.values(WORKSPACE_STORES), {
      [WORKSPACE_STORES.bikeProfiles]: [{
        id: 'retained-v2-bike',
        revision: 2,
        savedAt: '2026-12-22T00:00:00.000Z',
        profile: { id: 'retained-v2-bike', name: 'Retained v2 bike' },
      }],
      [WORKSPACE_STORES.syncOutbox]: [{
        id: 'retained-v2-operation',
        accountId: 'account-a',
        enqueuedAt: '2026-12-22T00:00:00.000Z',
      }],
    }, 2)

    const database = await openWorkspaceDatabase(name)
    try {
      expect(database.version).toBe(WORKSPACE_DATABASE_VERSION)
      expect(await readAll(database, WORKSPACE_STORES.bikeProfiles)).toEqual([{
        id: 'retained-v2-bike',
        revision: 2,
        savedAt: '2026-12-22T00:00:00.000Z',
        profile: { id: 'retained-v2-bike', name: 'Retained v2 bike' },
      }])
      expect(await readAll(database, WORKSPACE_STORES.syncOutbox)).toEqual([{
        id: 'retained-v2-operation',
        accountId: 'account-a',
        enqueuedAt: '2026-12-22T00:00:00.000Z',
      }])
      expect(Array.from(database.transaction(WORKSPACE_STORES.syncOutbox)
        .objectStore(WORKSPACE_STORES.syncOutbox).indexNames)).toContain('by-account-enqueued')
    } finally {
      database.close()
    }
    await deleteDatabase(name)
  })


  it('rebuilds v3 indexes for nested account-owned records without losing queued data', async () => {
    const name = 'mtb-suspension-lab-workspace-v3-index-upgrade-test'
    const legacyMetadata = {
      id: 'metadata-a',
      metadata: {
        accountId: 'account-a',
        entityType: 'bike-profile',
        entityId: 'bike-a',
        localRevision: 1,
        remoteRevision: null,
        state: 'local-only',
        lastSyncedAt: null,
        updatedAt: '2026-12-23T00:00:00.000Z',
        lastError: null,
      },
    }
    const legacyOperation = {
      id: 'operation-a',
      operation: {
        accountId: 'account-a',
        operationId: 'operation-a',
        enqueuedAt: '2026-12-23T00:00:01.000Z',
        nextAttemptAt: '2026-12-24T00:00:00.000Z',
      },
    }
    const legacyAccountBike = {
      id: 'account-bike-a',
      accountId: 'account-a',
      entityId: 'bike-a',
      profile: { id: 'bike-a' },
    }
    const legacyAccountRun = {
      id: 'account-run-a',
      accountId: 'account-a',
      entityId: 'run-a',
      run: { id: 'run-a' },
    }

    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open(name, 3)
      request.onupgradeneeded = () => {
        const database = request.result
        for (const storeName of Object.values(WORKSPACE_STORES)) {
          if (!database.objectStoreNames.contains(storeName)) {
            database.createObjectStore(storeName, { keyPath: 'id' })
          }
        }
        const metadata = request.transaction?.objectStore(WORKSPACE_STORES.syncMetadata)
        metadata?.createIndex('by-account-entity', ['accountId', 'entityType', 'entityId'], { unique: true })
        const outbox = request.transaction?.objectStore(WORKSPACE_STORES.syncOutbox)
        outbox?.createIndex('by-account-enqueued', ['accountId', 'enqueuedAt'])
        outbox?.createIndex('by-account-next-attempt', ['accountId', 'nextAttemptAt'])
        request.transaction?.objectStore(WORKSPACE_STORES.accountBikeProfiles)
          .createIndex('by-account-domain-id', ['accountId', 'domainId'], { unique: true })
        request.transaction?.objectStore(WORKSPACE_STORES.accountAnalysisRuns)
          .createIndex('by-account-domain-id', ['accountId', 'domainId'], { unique: true })
      }
      request.onsuccess = () => {
        const database = request.result
        const transaction = database.transaction([
          WORKSPACE_STORES.syncMetadata,
          WORKSPACE_STORES.syncOutbox,
          WORKSPACE_STORES.accountBikeProfiles,
          WORKSPACE_STORES.accountAnalysisRuns,
        ], 'readwrite')
        transaction.objectStore(WORKSPACE_STORES.syncMetadata).put(legacyMetadata)
        transaction.objectStore(WORKSPACE_STORES.syncOutbox).put(legacyOperation)
        transaction.objectStore(WORKSPACE_STORES.accountBikeProfiles).put(legacyAccountBike)
        transaction.objectStore(WORKSPACE_STORES.accountAnalysisRuns).put(legacyAccountRun)
        transaction.oncomplete = () => {
          database.close()
          resolve()
        }
        transaction.onerror = () => {
          database.close()
          reject(transaction.error ?? new Error('Unable to seed v3 account records.'))
        }
        transaction.onabort = () => {
          database.close()
          reject(transaction.error ?? new Error('Seeding v3 account records was aborted.'))
        }
      }
      request.onerror = () => reject(request.error ?? new Error('Unable to create v3 workspace.'))
    })

    const database = await openWorkspaceDatabase(name)
    try {
      expect(database.version).toBe(WORKSPACE_DATABASE_VERSION)
      const metadataStore = database.transaction(WORKSPACE_STORES.syncMetadata, 'readonly')
        .objectStore(WORKSPACE_STORES.syncMetadata)
      const outboxStore = database.transaction(WORKSPACE_STORES.syncOutbox, 'readonly')
        .objectStore(WORKSPACE_STORES.syncOutbox)
      expect(metadataStore.index('by-account-entity').keyPath)
        .toEqual(['metadata.accountId', 'metadata.entityType', 'metadata.entityId'])
      expect(outboxStore.index('by-account-enqueued').keyPath)
        .toEqual(['operation.accountId', 'operation.enqueuedAt'])
      const metadataRows = await new Promise<unknown[]>((resolve, reject) => {
        const request = metadataStore.index('by-account-entity')
          .getAll(IDBKeyRange.only(['account-a', 'bike-profile', 'bike-a']))
        request.onsuccess = () => resolve(request.result as unknown[])
        request.onerror = () => reject(request.error ?? new Error('Unable to query upgraded metadata index.'))
      })
      expect(metadataRows).toEqual([legacyMetadata])

      const outboxRows = await new Promise<unknown[]>((resolve, reject) => {
        const request = outboxStore.index('by-account-enqueued')
          .getAll(IDBKeyRange.only(['account-a', '2026-12-23T00:00:01.000Z']))
        request.onsuccess = () => resolve(request.result as unknown[])
        request.onerror = () => reject(request.error ?? new Error('Unable to query upgraded outbox index.'))
      })
      expect(outboxRows).toEqual([legacyOperation])
      const accountBikeStore = database.transaction(WORKSPACE_STORES.accountBikeProfiles, 'readonly')
        .objectStore(WORKSPACE_STORES.accountBikeProfiles)
      const accountRunStore = database.transaction(WORKSPACE_STORES.accountAnalysisRuns, 'readonly')
        .objectStore(WORKSPACE_STORES.accountAnalysisRuns)
      expect(accountBikeStore.index('by-account-domain-id').keyPath)
        .toEqual(['accountId', 'entityId'])
      expect(accountRunStore.index('by-account-domain-id').keyPath)
        .toEqual(['accountId', 'entityId'])

      const indexedBikes = await new Promise<unknown[]>((resolve, reject) => {
        const request = accountBikeStore.index('by-account-domain-id')
          .getAll(IDBKeyRange.only(['account-a', 'bike-a']))
        request.onsuccess = () => resolve(request.result as unknown[])
        request.onerror = () => reject(request.error ?? new Error('Unable to query upgraded account bike index.'))
      })
      expect(indexedBikes).toEqual([legacyAccountBike])
      const indexedRuns = await new Promise<unknown[]>((resolve, reject) => {
        const request = accountRunStore.index('by-account-domain-id')
          .getAll(IDBKeyRange.only(['account-a', 'run-a']))
        request.onsuccess = () => resolve(request.result as unknown[])
        request.onerror = () => reject(request.error ?? new Error('Unable to query upgraded account AnalysisRun index.'))
      })
      expect(indexedRuns).toEqual([legacyAccountRun])
    } finally {
      database.close()
    }
    await deleteDatabase(name)
  })

  it('copies legacy stores, preserves collisions and keeps original databases intact', async () => {
    const profile = {
      id: 'legacy-bike-a',
      revision: 3,
      savedAt: '2026-12-20T00:00:00.000Z',
      profile: { id: 'legacy-bike-a', name: 'Legacy Bike A' },
    }
    const existing = {
      id: 'conflicting-bike',
      revision: 9,
      savedAt: '2026-12-22T00:00:00.000Z',
      profile: { id: 'conflicting-bike', name: 'New workspace value' },
    }
    const legacyConflict = {
      id: 'conflicting-bike',
      revision: 2,
      savedAt: '2026-12-18T00:00:00.000Z',
      profile: { id: 'conflicting-bike', name: 'Older legacy value' },
    }
    const run = {
      id: 'legacy-run-a',
      savedAt: '2026-12-20T01:00:00.000Z',
      run: { id: 'legacy-run-a', name: 'Legacy Run A' },
    }
    const project = {
      id: 'legacy-project-a',
      schemaVersion: 1,
      name: 'Legacy Project A',
    }

    // Simulate a partially initialized workspace with a same-ID record.
    await createDatabase(
      WORKSPACE_DATABASE_NAME,
      Object.values(WORKSPACE_STORES),
      { [WORKSPACE_STORES.bikeProfiles]: [existing] },
    )
    await createDatabase(legacySources[0].databaseName, [legacySources[0].storeName], {
      [legacySources[0].storeName]: [profile, legacyConflict],
    })
    await createDatabase(legacySources[1].databaseName, [legacySources[1].storeName], {
      [legacySources[1].storeName]: [run],
    })
    await createDatabase(legacySources[2].databaseName, [legacySources[2].storeName], {
      [legacySources[2].storeName]: [project],
    })

    const database = await openWorkspaceDatabase()
    try {
      const bikeRecords = await readAll(database, WORKSPACE_STORES.bikeProfiles)
      expect(bikeRecords).toHaveLength(2)
      expect(bikeRecords).toContainEqual(profile)
      expect(bikeRecords).toContainEqual(existing)
      expect(await readAll(database, WORKSPACE_STORES.analysisRuns)).toEqual([run])
      expect(await readAll(database, WORKSPACE_STORES.projects)).toEqual([project])

      const conflicts = await readAll(database, WORKSPACE_STORES.legacyConflicts) as Array<Record<string, unknown>>
      expect(conflicts).toHaveLength(1)
      expect(conflicts[0]).toMatchObject({
        sourceDatabase: legacySources[0].databaseName,
        sourceStore: legacySources[0].storeName,
        entityId: 'conflicting-bike',
        originalValue: legacyConflict,
      })

      const markers = await readAll(database, WORKSPACE_STORES.metadata) as Array<Record<string, unknown>>
      const marker = markers.find((item) => item.id === 'legacy-migration-v1')
      expect(marker).toMatchObject({
        schemaVersion: 1,
        imported: {
          'mtb-suspension-lab-domain': 1,
          'mtb-suspension-lab-analysis': 1,
          'mtb-suspension-lab': 1,
        },
        conflicts: 1,
      })
    } finally {
      database.close()
    }

    // Original data remains available in the legacy stores; migration is copy-first.
    for (let i = 0; i < legacySources.length; i += 1) {
      const source = legacySources[i]
      const legacyDb = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(source.databaseName)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error ?? new Error('Unable to reopen legacy database.'))
      })
      expect(await readAll(legacyDb, source.storeName)).toHaveLength(i === 0 ? 2 : 1)
      legacyDb.close()
    }
  })

})
