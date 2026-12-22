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
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open(name, WORKSPACE_DATABASE_VERSION)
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

  it('copies all three legacy databases once and keeps the originals intact', async () => {
    const profile = {
      id: 'legacy-bike-a',
      revision: 3,
      savedAt: '2026-12-20T00:00:00.000Z',
      profile: { id: 'legacy-bike-a', name: 'Legacy Bike A' },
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

    await createDatabase(legacySources[0].databaseName, [legacySources[0].storeName], {
      [legacySources[0].storeName]: [profile],
    })
    await createDatabase(legacySources[1].databaseName, [legacySources[1].storeName], {
      [legacySources[1].storeName]: [run],
    })
    await createDatabase(legacySources[2].databaseName, [legacySources[2].storeName], {
      [legacySources[2].storeName]: [project],
    })

    const database = await openWorkspaceDatabase()
    try {
      expect(await readAll(database, WORKSPACE_STORES.bikeProfiles)).toEqual([profile])
      expect(await readAll(database, WORKSPACE_STORES.analysisRuns)).toEqual([run])
      expect(await readAll(database, WORKSPACE_STORES.projects)).toEqual([project])

      const markers = await readAll(database, WORKSPACE_STORES.metadata) as Array<Record<string, unknown>>
      const marker = markers.find((item) => item.id === 'legacy-migration-v1')
      expect(marker).toMatchObject({
        schemaVersion: 1,
        imported: {
          'mtb-suspension-lab-domain': 1,
          'mtb-suspension-lab-analysis': 1,
          'mtb-suspension-lab': 1,
        },
        conflicts: 0,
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
      expect(await readAll(legacyDb, source.storeName)).toHaveLength(1)
      legacyDb.close()
    }
  })

  it('preserves a same-ID legacy conflict without overwriting the workspace value', async () => {
    const existing = {
      id: 'conflicting-bike',
      revision: 9,
      savedAt: '2026-12-22T00:00:00.000Z',
      profile: { id: 'conflicting-bike', name: 'New workspace value' },
    }
    const legacy = {
      id: 'conflicting-bike',
      revision: 2,
      savedAt: '2026-12-18T00:00:00.000Z',
      profile: { id: 'conflicting-bike', name: 'Older legacy value' },
    }

    await createDatabase(
      WORKSPACE_DATABASE_NAME,
      Object.values(WORKSPACE_STORES),
      { [WORKSPACE_STORES.bikeProfiles]: [existing] },
    )
    await createDatabase(legacySources[0].databaseName, [legacySources[0].storeName], {
      [legacySources[0].storeName]: [legacy],
    })

    const database = await openWorkspaceDatabase()
    try {
      expect(await readAll(database, WORKSPACE_STORES.bikeProfiles)).toEqual([existing])
      const conflicts = await readAll(database, WORKSPACE_STORES.legacyConflicts) as Array<Record<string, unknown>>
      expect(conflicts).toHaveLength(1)
      expect(conflicts[0]).toMatchObject({
        sourceDatabase: legacySources[0].databaseName,
        sourceStore: legacySources[0].storeName,
        entityId: 'conflicting-bike',
        originalValue: legacy,
      })
    } finally {
      database.close()
    }
  })
})
