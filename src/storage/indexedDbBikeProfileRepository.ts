import {
  validateBikeProfile,
  type BikeProfileDocument,
} from '../domain/bikeProfile'
import {
  BikeProfileNotFoundError,
  BikeProfileRevisionConflictError,
  InvalidBikeProfileRecordError,
} from './bikeProfileRepository'
import type {
  BikeProfileRepository,
  StoredBikeProfile,
} from './bikeProfileRepository'

interface PersistedBikeProfileRecord {
  readonly id: string
  readonly revision: number
  readonly savedAt: string
  readonly profile: BikeProfileDocument
}

const cloneJson = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

export class IndexedDbBikeProfileRepository implements BikeProfileRepository {
  private databasePromise: Promise<IDBDatabase> | null = null

  constructor(
    private readonly databaseName = 'mtb-suspension-lab-domain',
    private readonly storeName = 'bike-profiles',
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
        reject(request.error ?? new Error('Unable to open the bike profile database.'))
      }
      request.onblocked = () => {
        this.databasePromise = null
        reject(new Error('The bike profile database upgrade is blocked by another open connection.'))
      }
    })

    return this.databasePromise
  }

  private decodeRecord(value: unknown): StoredBikeProfile {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new InvalidBikeProfileRecordError('unknown', [
        { path: '$', message: 'Expected a stored bike profile record.' },
      ])
    }
    const record = value as Record<string, unknown>
    const validation = validateBikeProfile(record.profile)
    if (!validation.valid || typeof record.id !== 'string' ||
      !Number.isInteger(record.revision) || typeof record.revision !== 'number' ||
      record.revision < 1 || typeof record.savedAt !== 'string' ||
      !Number.isFinite(Date.parse(record.savedAt)) ||
      !record.profile || typeof record.profile !== 'object' ||
      (record.profile as Record<string, unknown>).id !== record.id) {
      throw new InvalidBikeProfileRecordError(
        typeof record.id === 'string' ? record.id : 'unknown',
        validation.issues,
      )
    }
    return {
      profile: record.profile as BikeProfileDocument,
      revision: record.revision,
      savedAt: record.savedAt,
    }
  }

  async save(
    profile: BikeProfileDocument,
    expectedRevision: number | null,
  ): Promise<StoredBikeProfile> {
    const validation = validateBikeProfile(profile)
    if (!validation.valid) {
      throw new InvalidBikeProfileRecordError(profile.id || 'unknown', validation.issues)
    }
    if (expectedRevision !== null && (!Number.isInteger(expectedRevision) || expectedRevision < 1)) {
      throw new RangeError('Expected revision must be null or a positive integer.')
    }

    const database = await this.openDatabase()
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(this.storeName, 'readwrite')
      const store = transaction.objectStore(this.storeName)
      const request = store.get(profile.id)
      let saved: StoredBikeProfile | null = null
      let conflict: BikeProfileRevisionConflictError | null = null
      let requestError: Error | null = null

      request.onsuccess = () => {
        const existingValue: unknown = request.result
        let existing: PersistedBikeProfileRecord | null = null

        if (existingValue !== undefined) {
          try {
            const decoded = this.decodeRecord(existingValue)
            existing = {
              id: profile.id,
              revision: decoded.revision,
              savedAt: decoded.savedAt,
              profile: decoded.profile,
            }
          } catch (error) {
            requestError = error instanceof Error ? error : new Error(String(error))
            transaction.abort()
            return
          }
        }

        const actualRevision = existing?.revision ?? null
        if (actualRevision !== expectedRevision) {
          conflict = new BikeProfileRevisionConflictError(profile.id, expectedRevision, actualRevision)
          transaction.abort()
          return
        }

        const nextRevision = actualRevision === null ? 1 : actualRevision + 1
        const savedAt = new Date().toISOString()
        const nextRecord: PersistedBikeProfileRecord = {
          id: profile.id,
          revision: nextRevision,
          savedAt,
          profile: cloneJson(profile),
        }
        store.put(nextRecord)
        saved = { profile: nextRecord.profile, revision: nextRevision, savedAt }
      }

      request.onerror = () => {
        requestError = request.error ?? new Error('Unable to read the existing bike profile.')
        transaction.abort()
      }
      transaction.oncomplete = () => {
        if (saved) resolve(saved)
        else reject(new Error('Bike profile transaction completed without a saved record.'))
      }
      transaction.onerror = () => {
        reject(requestError ?? conflict ?? transaction.error ?? new Error('Unable to save the bike profile.'))
      }
      transaction.onabort = () => {
        reject(requestError ?? conflict ?? transaction.error ?? new Error('Bike profile save transaction was aborted.'))
      }
    })
  }

  async get(id: string): Promise<StoredBikeProfile | null> {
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
      request.onerror = () => reject(request.error ?? new Error('Unable to read the bike profile.'))
    })
  }

  async list(): Promise<readonly StoredBikeProfile[]> {
    const database = await this.openDatabase()
    return new Promise((resolve, reject) => {
      const request = database.transaction(this.storeName, 'readonly').objectStore(this.storeName).getAll()
      request.onsuccess = () => {
        try {
          const records = (request.result as unknown[]).map((record) => this.decodeRecord(record))
          records.sort((a, b) => b.profile.updatedAt.localeCompare(a.profile.updatedAt))
          resolve(records)
        } catch (error) {
          reject(error)
        }
      }
      request.onerror = () => reject(request.error ?? new Error('Unable to list bike profiles.'))
    })
  }

  async delete(id: string, expectedRevision: number): Promise<void> {
    if (!Number.isInteger(expectedRevision) || expectedRevision < 1) {
      throw new RangeError('Expected revision must be a positive integer.')
    }
    const database = await this.openDatabase()
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(this.storeName, 'readwrite')
      const store = transaction.objectStore(this.storeName)
      const request = store.get(id)
      let conflict: BikeProfileRevisionConflictError | null = null
      let requestError: Error | null = null

      request.onsuccess = () => {
        if (request.result === undefined) {
          conflict = new BikeProfileRevisionConflictError(id, expectedRevision, null)
          transaction.abort()
          return
        }

        try {
          const existing = this.decodeRecord(request.result)
          if (existing.revision !== expectedRevision) {
            conflict = new BikeProfileRevisionConflictError(id, expectedRevision, existing.revision)
            transaction.abort()
            return
          }
          store.delete(id)
        } catch (error) {
          requestError = error instanceof Error ? error : new Error(String(error))
          transaction.abort()
        }
      }
      request.onerror = () => {
        requestError = request.error ?? new Error('Unable to read the bike profile before deletion.')
        transaction.abort()
      }
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => {
        reject(requestError ?? conflict ?? transaction.error ?? new Error('Unable to delete the bike profile.'))
      }
      transaction.onabort = () => {
        reject(requestError ?? conflict ?? transaction.error ?? new Error('Bike profile delete transaction was aborted.'))
      }
    })
  }

  async close(): Promise<void> {
    if (!this.databasePromise) return
    const database = await this.databasePromise
    database.close()
    this.databasePromise = null
  }
}

export class MissingBikeProfileError extends BikeProfileNotFoundError {}
