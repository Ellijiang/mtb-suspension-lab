import { validateBikeProfile, type BikeProfileDocument } from '../domain/bikeProfile'
import { validateKinematicAnalysisRun, type KinematicAnalysisRunDocument } from '../domain/analysisRun'
import { openWorkspaceDatabase, WORKSPACE_DATABASE_NAME, WORKSPACE_STORES } from './workspaceDatabase'

export interface CachedBikeProfile {
  readonly accountId: string
  readonly domainId: string
  readonly remoteRevision: number
  readonly savedAt: string
  readonly profile: BikeProfileDocument
}

export interface CachedAnalysisRun {
  readonly accountId: string
  readonly domainId: string
  readonly savedAt: string
  readonly run: KinematicAnalysisRunDocument
}

export class InvalidAccountCacheRecordError extends Error {
  constructor(readonly recordId: string, message: string) {
    super('Account cache record failed validation (' + recordId + '): ' + message)
    this.name = 'InvalidAccountCacheRecordError'
  }
}

const key = (accountId: string, domainId: string) => JSON.stringify([accountId, domainId])
const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0

async function requestResult<T>(transaction: IDBTransaction, request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    let completed = false
    let result: T
    request.onsuccess = () => { completed = true; result = request.result }
    request.onerror = () => reject(request.error ?? new Error('Account cache request failed.'))
    transaction.oncomplete = () => completed
      ? resolve(result)
      : reject(new Error('Account cache transaction completed without a request result.'))
    transaction.onerror = () => reject(transaction.error ?? new Error('Account cache transaction failed.'))
    transaction.onabort = () => reject(transaction.error ?? new Error('Account cache transaction was aborted.'))
  })
}

function decodeBikeProfile(value: unknown): CachedBikeProfile {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new InvalidAccountCacheRecordError('unknown', 'Expected an object.')
  }
  const row = value as Record<string, unknown>
  const validation = validateBikeProfile(row.profile)
  if (!nonEmpty(row.id) || !nonEmpty(row.accountId) || !nonEmpty(row.domainId) ||
      typeof row.remoteRevision !== 'number' || !Number.isInteger(row.remoteRevision) || row.remoteRevision < 1 ||
      typeof row.savedAt !== 'string' || !Number.isFinite(Date.parse(row.savedAt)) ||
      !validation.valid || (row.profile as Record<string, unknown>).id !== row.domainId ||
      row.id !== key(row.accountId, row.domainId)) {
    throw new InvalidAccountCacheRecordError(
      nonEmpty(row.id) ? row.id : 'unknown',
      validation.issues.length ? validation.issues.map((item) => item.path + ' — ' + item.message).join('; ')
        : 'Account, domain ID, revision, timestamp or key is inconsistent.',
    )
  }
  return {
    accountId: row.accountId,
    domainId: row.domainId,
    remoteRevision: row.remoteRevision,
    savedAt: row.savedAt,
    profile: row.profile as BikeProfileDocument,
  }
}

function decodeAnalysisRun(value: unknown): CachedAnalysisRun {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new InvalidAccountCacheRecordError('unknown', 'Expected an object.')
  }
  const row = value as Record<string, unknown>
  const validation = validateKinematicAnalysisRun(row.run)
  if (!nonEmpty(row.id) || !nonEmpty(row.accountId) || !nonEmpty(row.domainId) ||
      typeof row.savedAt !== 'string' || !Number.isFinite(Date.parse(row.savedAt)) ||
      !validation.valid || (row.run as Record<string, unknown>).id !== row.domainId ||
      row.id !== key(row.accountId, row.domainId)) {
    throw new InvalidAccountCacheRecordError(
      nonEmpty(row.id) ? row.id : 'unknown',
      validation.issues.length ? validation.issues.map((item) => item.path + ' — ' + item.message).join('; ')
        : 'Account, domain ID, timestamp or key is inconsistent.',
    )
  }
  return {
    accountId: row.accountId,
    domainId: row.domainId,
    savedAt: row.savedAt,
    run: row.run as KinematicAnalysisRunDocument,
  }
}

export class IndexedDbAccountCacheRepository {
  private databasePromise: Promise<IDBDatabase> | null = null

  constructor(
    private readonly databaseName = WORKSPACE_DATABASE_NAME,
    private readonly now: () => string = () => new Date().toISOString(),
  ) {}

  private openDatabase(): Promise<IDBDatabase> {
    if (!this.databasePromise) this.databasePromise = openWorkspaceDatabase(this.databaseName)
    return this.databasePromise
  }

  async putBikeProfile(accountId: string, profile: BikeProfileDocument, remoteRevision: number): Promise<CachedBikeProfile> {
    if (!nonEmpty(accountId)) throw new TypeError('Account ID is required.')
    const validation = validateBikeProfile(profile)
    if (!validation.valid) throw new InvalidAccountCacheRecordError(profile.id, validation.issues.map((item) => item.message).join('; '))
    if (!Number.isInteger(remoteRevision) || remoteRevision < 1) throw new RangeError('Remote revision must be positive.')

    const record = {
      id: key(accountId, profile.id),
      accountId,
      domainId: profile.id,
      remoteRevision,
      savedAt: this.now(),
      profile: JSON.parse(JSON.stringify(profile)) as BikeProfileDocument,
    }
    const database = await this.openDatabase()
    const transaction = database.transaction(WORKSPACE_STORES.accountBikeProfiles, 'readwrite')
    await requestResult(transaction, transaction.objectStore(WORKSPACE_STORES.accountBikeProfiles).put(record))
    return decodeBikeProfile(record)
  }

  async getBikeProfile(accountId: string, profileId: string): Promise<CachedBikeProfile | null> {
    const database = await this.openDatabase()
    const transaction = database.transaction(WORKSPACE_STORES.accountBikeProfiles, 'readonly')
    const value = await requestResult(transaction, transaction.objectStore(WORKSPACE_STORES.accountBikeProfiles).get(key(accountId, profileId)))
    return value === undefined ? null : decodeBikeProfile(value)
  }

  async listBikeProfiles(accountId: string): Promise<readonly CachedBikeProfile[]> {
    if (!nonEmpty(accountId)) throw new TypeError('Account ID is required.')
    const database = await this.openDatabase()
    const transaction = database.transaction(WORKSPACE_STORES.accountBikeProfiles, 'readonly')
    const store = transaction.objectStore(WORKSPACE_STORES.accountBikeProfiles)
    const request = store.indexNames.contains('by-account-domain-id')
      ? store.index('by-account-domain-id').getAll(IDBKeyRange.bound([accountId, ''], [accountId, '\\uffff']))
      : store.getAll()
    const values = await requestResult(transaction, request)
    return (values as unknown[]).map(decodeBikeProfile)
      .filter((record) => record.accountId === accountId)
      .sort((a, b) => b.profile.updatedAt.localeCompare(a.profile.updatedAt))
  }

  async deleteBikeProfile(accountId: string, profileId: string): Promise<boolean> {
    const database = await this.openDatabase()
    const transaction = database.transaction(WORKSPACE_STORES.accountBikeProfiles, 'readwrite')
    const store = transaction.objectStore(WORKSPACE_STORES.accountBikeProfiles)
    const recordId = key(accountId, profileId)
    const request = store.get(recordId)
    return new Promise((resolve, reject) => {
      let deleted = false
      request.onsuccess = () => {
        try {
          if (request.result !== undefined) {
            const record = decodeBikeProfile(request.result)
            if (record.accountId === accountId && record.domainId === profileId) {
              store.delete(recordId)
              deleted = true
            }
          }
        } catch (error) {
          try { transaction.abort() } catch { /* already inactive */ }
          reject(error)
        }
      }
      request.onerror = () => reject(request.error ?? new Error('Unable to read cached Bike Profile.'))
      transaction.oncomplete = () => resolve(deleted)
      transaction.onerror = () => reject(transaction.error ?? new Error('Unable to delete cached Bike Profile.'))
      transaction.onabort = () => reject(transaction.error ?? new Error('Bike Profile cache deletion aborted.'))
    })
  }

  async putAnalysisRun(accountId: string, run: KinematicAnalysisRunDocument): Promise<CachedAnalysisRun> {
    if (!nonEmpty(accountId)) throw new TypeError('Account ID is required.')
    const validation = validateKinematicAnalysisRun(run)
    if (!validation.valid) throw new InvalidAccountCacheRecordError(run.id, validation.issues.map((item) => item.message).join('; '))

    const record = {
      id: key(accountId, run.id),
      accountId,
      domainId: run.id,
      savedAt: this.now(),
      run: JSON.parse(JSON.stringify(run)) as KinematicAnalysisRunDocument,
    }
    const database = await this.openDatabase()
    const transaction = database.transaction(WORKSPACE_STORES.accountAnalysisRuns, 'readwrite')
    await requestResult(transaction, transaction.objectStore(WORKSPACE_STORES.accountAnalysisRuns).put(record))
    return decodeAnalysisRun(record)
  }

  async getAnalysisRun(accountId: string, runId: string): Promise<CachedAnalysisRun | null> {
    const database = await this.openDatabase()
    const transaction = database.transaction(WORKSPACE_STORES.accountAnalysisRuns, 'readonly')
    const value = await requestResult(transaction, transaction.objectStore(WORKSPACE_STORES.accountAnalysisRuns).get(key(accountId, runId)))
    return value === undefined ? null : decodeAnalysisRun(value)
  }

  async listAnalysisRuns(accountId: string): Promise<readonly CachedAnalysisRun[]> {
    if (!nonEmpty(accountId)) throw new TypeError('Account ID is required.')
    const database = await this.openDatabase()
    const transaction = database.transaction(WORKSPACE_STORES.accountAnalysisRuns, 'readonly')
    const store = transaction.objectStore(WORKSPACE_STORES.accountAnalysisRuns)
    const request = store.indexNames.contains('by-account-domain-id')
      ? store.index('by-account-domain-id').getAll(IDBKeyRange.bound([accountId, ''], [accountId, '\\uffff']))
      : store.getAll()
    const values = await requestResult(transaction, request)
    return (values as unknown[]).map(decodeAnalysisRun)
      .filter((record) => record.accountId === accountId)
      .sort((a, b) => b.run.createdAt.localeCompare(a.run.createdAt))
  }

  async deleteAnalysisRun(accountId: string, runId: string): Promise<boolean> {
    const database = await this.openDatabase()
    const transaction = database.transaction(WORKSPACE_STORES.accountAnalysisRuns, 'readwrite')
    const store = transaction.objectStore(WORKSPACE_STORES.accountAnalysisRuns)
    const recordId = key(accountId, runId)
    const request = store.get(recordId)
    return new Promise((resolve, reject) => {
      let deleted = false
      request.onsuccess = () => {
        try {
          if (request.result !== undefined) {
            const record = decodeAnalysisRun(request.result)
            if (record.accountId === accountId && record.domainId === runId) {
              store.delete(recordId)
              deleted = true
            }
          }
        } catch (error) {
          try { transaction.abort() } catch { /* already inactive */ }
          reject(error)
        }
      }
      request.onerror = () => reject(request.error ?? new Error('Unable to read cached AnalysisRun.'))
      transaction.oncomplete = () => resolve(deleted)
      transaction.onerror = () => reject(transaction.error ?? new Error('Unable to delete cached AnalysisRun.'))
      transaction.onabort = () => reject(transaction.error ?? new Error('AnalysisRun cache deletion aborted.'))
    })
  }

  async close(): Promise<void> {
    if (!this.databasePromise) return
    const database = await this.databasePromise
    database.close()
    this.databasePromise = null
  }
}
