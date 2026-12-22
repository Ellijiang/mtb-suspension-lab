import {
  validateKinematicAnalysisRun,
  type KinematicAnalysisRunDocument,
} from '../domain/analysisRun'
import {
  AnalysisRunAlreadyExistsError,
  InvalidAnalysisRunRecordError,
} from './analysisRunRepository'
import type {
  AnalysisRunRepository,
  StoredAnalysisRun,
} from './analysisRunRepository'

interface PersistedAnalysisRunRecord {
  readonly id: string
  readonly savedAt: string
  readonly run: KinematicAnalysisRunDocument
}

const cloneJson = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

export class IndexedDbAnalysisRunRepository implements AnalysisRunRepository {
  private databasePromise: Promise<IDBDatabase> | null = null

  constructor(
    private readonly databaseName = 'mtb-suspension-lab-analysis',
    private readonly storeName = 'analysis-runs',
  ) {}

  private openDatabase(): Promise<IDBDatabase> {
    if (this.databasePromise) return this.databasePromise

    this.databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(this.databaseName, 1)
      request.onupgradeneeded = () => {
        const database = request.result
        if (!database.objectStoreNames.contains(this.storeName)) {
          database.createObjectStore(this.storeName, { keyPath: 'id' })
        }
      }
      request.onsuccess = () => {
        const database = request.result
        database.onversionchange = () => database.close()
        resolve(database)
      }
      request.onerror = () => {
        this.databasePromise = null
        reject(request.error ?? new Error('Unable to open the analysis database.'))
      }
      request.onblocked = () => {
        this.databasePromise = null
        reject(new Error('The analysis database upgrade is blocked by another open connection.'))
      }
    })

    return this.databasePromise
  }

  private decodeRecord(value: unknown): StoredAnalysisRun {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new InvalidAnalysisRunRecordError('unknown', [
        { path: '$', message: 'Expected a stored Analysis Run record.' },
      ])
    }
    const record = value as Record<string, unknown>
    const validation = validateKinematicAnalysisRun(record.run)
    if (!validation.valid || typeof record.id !== 'string' ||
      typeof record.savedAt !== 'string' || !Number.isFinite(Date.parse(record.savedAt)) ||
      !record.run || typeof record.run !== 'object' ||
      (record.run as Record<string, unknown>).id !== record.id) {
      throw new InvalidAnalysisRunRecordError(
        typeof record.id === 'string' ? record.id : 'unknown',
        validation.issues,
      )
    }
    return {
      run: record.run as KinematicAnalysisRunDocument,
      savedAt: record.savedAt,
    }
  }

  async create(run: KinematicAnalysisRunDocument): Promise<StoredAnalysisRun> {
    const validation = validateKinematicAnalysisRun(run)
    if (!validation.valid) {
      throw new InvalidAnalysisRunRecordError(run.id || 'unknown', validation.issues)
    }

    const database = await this.openDatabase()
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(this.storeName, 'readwrite')
      const store = transaction.objectStore(this.storeName)
      const request = store.get(run.id)
      const savedAt = new Date().toISOString()
      let saved: StoredAnalysisRun | null = null
      let existsError: AnalysisRunAlreadyExistsError | null = null
      let requestError: Error | null = null

      request.onsuccess = () => {
        if (request.result !== undefined) {
          existsError = new AnalysisRunAlreadyExistsError(run.id)
          transaction.abort()
          return
        }

        const record: PersistedAnalysisRunRecord = {
          id: run.id,
          savedAt,
          run: cloneJson(run),
        }
        store.add(record)
        saved = { run: record.run, savedAt }
      }

      request.onerror = () => {
        requestError = request.error ?? new Error('Unable to check for an existing Analysis Run.')
        transaction.abort()
      }
      transaction.oncomplete = () => {
        if (saved) resolve(saved)
        else reject(new Error('Analysis Run transaction completed without a stored snapshot.'))
      }
      transaction.onerror = () => {
        reject(requestError ?? existsError ?? transaction.error ?? new Error('Unable to create the Analysis Run.'))
      }
      transaction.onabort = () => {
        reject(requestError ?? existsError ?? transaction.error ?? new Error('Analysis Run creation was aborted.'))
      }
    })
  }

  async get(id: string): Promise<StoredAnalysisRun | null> {
    const database = await this.openDatabase()
    return new Promise((resolve, reject) => {
      const request = database.transaction(this.storeName, 'readonly').objectStore(this.storeName).get(id)
      request.onsuccess = () => {
        try {
          resolve(request.result === undefined ? null : this.decodeRecord(request.result))
        } catch (error) {
          reject(error)
        }
      }
      request.onerror = () => reject(request.error ?? new Error('Unable to read the Analysis Run.'))
    })
  }

  async list(profileId?: string): Promise<readonly StoredAnalysisRun[]> {
    const database = await this.openDatabase()
    return new Promise((resolve, reject) => {
      const request = database.transaction(this.storeName, 'readonly').objectStore(this.storeName).getAll()
      request.onsuccess = () => {
        try {
          let records = (request.result as unknown[]).map((record) => this.decodeRecord(record))
          if (profileId !== undefined) {
            records = records.filter((record) => record.run.source.profileId === profileId)
          }
          records.sort((a, b) => b.run.createdAt.localeCompare(a.run.createdAt))
          resolve(records)
        } catch (error) {
          reject(error)
        }
      }
      request.onerror = () => reject(request.error ?? new Error('Unable to list Analysis Runs.'))
    })
  }

  async delete(id: string): Promise<void> {
    const database = await this.openDatabase()
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(this.storeName, 'readwrite')
      transaction.objectStore(this.storeName).delete(id)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error ?? new Error('Unable to delete the Analysis Run.'))
      transaction.onabort = () => reject(transaction.error ?? new Error('Analysis Run deletion was aborted.'))
    })
  }

  async close(): Promise<void> {
    if (!this.databasePromise) return
    const database = await this.databasePromise
    database.close()
    this.databasePromise = null
  }
}
