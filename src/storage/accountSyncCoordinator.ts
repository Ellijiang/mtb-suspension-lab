import {
  AnalysisRunAlreadyExistsError,
} from './analysisRunRepository'
import {
  BikeProfileRevisionConflictError,
  InvalidBikeProfileRecordError,
  type StoredBikeProfile,
} from './bikeProfileRepository'
import {
  InvalidAnalysisRunRecordError,
  type StoredAnalysisRun,
} from './analysisRunRepository'
import type {
  BikeProfileDocument,
} from '../domain/bikeProfile'
import type {
  KinematicAnalysisRunDocument,
} from '../domain/analysisRun'
import type {
  SyncConflictRecord,
  SyncErrorSnapshot,
  SyncOutboxOperation,
} from '../domain/sync'
import {
  SupabaseAccountMismatchError,
  SupabaseRestError,
  SupabaseSessionRequiredError,
  SupabaseTransportError,
} from './supabaseRestClient'
import type {
  SupabaseSessionProvider,
  SupabaseSessionSnapshot,
} from './supabaseRestClient'
import type {
  IndexedDbAccountWorkspaceRepository,
  SyncFailureKind,
} from './indexedDbAccountWorkspaceRepository'

export interface SyncBikeProfileGateway {
  save(
    profile: BikeProfileDocument,
    expectedRevision: number | null,
    session: SupabaseSessionSnapshot,
  ): Promise<StoredBikeProfile>
  get(id: string, session: SupabaseSessionSnapshot): Promise<StoredBikeProfile | null>
  delete(
    id: string,
    expectedRevision: number,
    session: SupabaseSessionSnapshot,
  ): Promise<void>
  list(session: SupabaseSessionSnapshot): Promise<readonly StoredBikeProfile[]>
}

export interface SyncAnalysisRunGateway {
  create(
    run: KinematicAnalysisRunDocument,
    session: SupabaseSessionSnapshot,
  ): Promise<StoredAnalysisRun>
  get(id: string, session: SupabaseSessionSnapshot): Promise<StoredAnalysisRun | null>
  delete(id: string, session: SupabaseSessionSnapshot): Promise<void>
  list(profileId: undefined, session: SupabaseSessionSnapshot): Promise<readonly StoredAnalysisRun[]>
}

export type AccountSyncLockRunner = (
  accountId: string,
  run: () => Promise<AccountSyncRunResult>,
) => Promise<AccountSyncRunResult>

export interface AccountSyncCoordinatorOptions {
  readonly accountId: string
  readonly sessionProvider: SupabaseSessionProvider
  readonly bikeProfiles: SyncBikeProfileGateway
  readonly analysisRuns: SyncAnalysisRunGateway
  readonly workspace: IndexedDbAccountWorkspaceRepository
  readonly now?: () => Date
  readonly retryBaseMs?: number
  readonly retryMaxMs?: number
  /** Cross-tab single-flight lock. Production defaults to the browser Web Locks API. */
  readonly runWithLock?: AccountSyncLockRunner
}

export interface AccountSyncRunOptions {
  /** Maximum number of outbox operations attempted in one explicit sync run. */
  readonly maxOperations?: number
}

export interface AccountSyncRunResult {
  readonly accountId: string
  readonly attempted: number
  readonly acknowledged: number
  readonly recoveredIdempotentWrites: number
  readonly conflicts: number
  readonly blocked: number
  readonly transientFailures: number
  readonly authenticationRequired: boolean
  readonly readyRemaining: number
  readonly pendingRemaining: number
  readonly pullSucceeded: boolean
  readonly pullError: string | null
  readonly pullSummary: {
    readonly importedProfiles: number
    readonly updatedProfiles: number
    readonly removedProfiles: number
    readonly importedAnalysisRuns: number
    readonly removedAnalysisRuns: number
    readonly preservedLocalChanges: number
    readonly detectedConflicts: number
  } | null
  readonly completedAt: string
}

type OperationOutcome = 'acknowledged' | 'recovered' | 'conflict'

function canonicalizeJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalizeJson)
  if (typeof value !== 'object' || value === null) return value
  const record = value as Record<string, unknown>
  const result: Record<string, unknown> = {}
  for (const key of Object.keys(record).sort()) {
    result[key] = canonicalizeJson(record[key])
  }
  return result
}

/** Stable JSON equality; object property order is not meaningful in JSONB. */
export function equalJsonSnapshots(left: unknown, right: unknown): boolean {
  return JSON.stringify(canonicalizeJson(left)) === JSON.stringify(canonicalizeJson(right))
}

function errorSnapshot(error: unknown): SyncErrorSnapshot {
  if (error instanceof SupabaseRestError) {
    return {
      code: error.code ?? 'http-' + error.status,
      message: error.message.slice(0, 500),
    }
  }
  const candidate = error as { readonly name?: unknown; readonly message?: unknown } | null
  return {
    code: typeof candidate?.name === 'string' && candidate.name.trim()
      ? candidate.name.slice(0, 80)
      : 'sync-error',
    message: typeof candidate?.message === 'string'
      ? candidate.message.slice(0, 500)
      : String(error).slice(0, 500),
  }
}

function isAuthenticationFailure(error: unknown): boolean {
  if (error instanceof SupabaseSessionRequiredError ||
    (error instanceof SupabaseRestError && error.status === 401)) {
    return true
  }

  // Supabase Auth can report an expired/reused refresh token as an AuthApiError
  // with HTTP 400 rather than 401. Treat only recognizable refresh-token
  // failures as a sign-in requirement; other 400 responses remain blocked.
  const candidate = error as {
    readonly name?: unknown
    readonly status?: unknown
    readonly code?: unknown
    readonly message?: unknown
  } | null
  if (candidate?.status === 401) return true
  const detail = [
    candidate?.name,
    candidate?.code,
    candidate?.message,
  ].filter((value): value is string => typeof value === 'string').join(' ')
  return candidate?.status === 400 &&
    /refresh[\s_-]*token|invalid[\s_-]*grant|token[\s_-]*expired/i.test(detail)
}

function isTransientTransportFailure(error: unknown): boolean {
  if (error instanceof SupabaseTransportError) return true
  if (error instanceof SupabaseRestError) {
    return error.status === 408 || error.status === 425 ||
      error.status === 429 || error.status >= 500
  }
  if (error instanceof DOMException &&
    (error.name === 'AbortError' || error.name === 'TimeoutError' || error.name === 'NetworkError')) {
    return true
  }

  const candidate = error as {
    readonly name?: unknown
    readonly status?: unknown
    readonly message?: unknown
  } | null
  const status = candidate?.status
  if (typeof status === 'number' &&
    (status === 408 || status === 425 || status === 429 || status >= 500)) {
    return true
  }
  const name = typeof candidate?.name === 'string' ? candidate.name : ''
  const message = typeof candidate?.message === 'string' ? candidate.message : ''
  if (/RetryableFetch|NetworkError|FetchError/i.test(name)) return true
  return error instanceof TypeError &&
    /(fetch|network|connection|socket|offline|load failed)/i.test(message)
}

function classifyFailure(error: unknown): SyncFailureKind {
  if (
    error instanceof BikeProfileRevisionConflictError ||
    error instanceof AnalysisRunAlreadyExistsError
  ) return 'conflict'

  if (error instanceof InvalidBikeProfileRecordError ||
    error instanceof InvalidAnalysisRunRecordError) return 'blocked'

  if (error instanceof SupabaseRestError) {
    if (error.status === 409) return 'conflict'
    if (error.status === 408 || error.status === 425 || error.status === 429 || error.status >= 500) return 'transient'
    return 'blocked'
  }

  if (isTransientTransportFailure(error)) return 'transient'

  // IndexedDB may abort a transaction transiently (for example when another
  // tab upgrades the database). Schema/data errors and unexpected exceptions
  // are blocked instead of being retried forever as though they were network
  // outages.
  if (
    error instanceof DOMException &&
    (error.name === 'AbortError' || error.name === 'UnknownError')
  ) return 'transient'

  return 'blocked'
}

function retryAt(
  now: Date,
  attemptCount: number,
  baseMs: number,
  maxMs: number,
): string {
  const exponent = Math.min(Math.max(attemptCount, 0), 30)
  const delay = Math.min(maxMs, baseMs * (2 ** exponent))
  return new Date(now.getTime() + delay).toISOString()
}

export class AccountSyncAlreadyRunningError extends Error {
  constructor(readonly accountId: string) {
    super('This account is already syncing in another tab or task. Try again after it finishes.')
    this.name = 'AccountSyncAlreadyRunningError'
  }
}

export class AccountSyncLockUnavailableError extends Error {
  constructor() {
    super('This browser cannot safely coordinate account sync across tabs. Update the browser and use a secure connection.')
    this.name = 'AccountSyncLockUnavailableError'
  }
}

const runWithBrowserAccountSyncLock: AccountSyncLockRunner = async (accountId, run) => {
  const lockManager = typeof navigator === 'undefined' ? undefined : navigator.locks
  if (!lockManager) {
    // Non-browser unit-test environments have no cross-tab context. In a real
    // browser, fail closed rather than silently permit concurrent account sync.
    if (typeof window !== 'undefined') throw new AccountSyncLockUnavailableError()
    return run()
  }

  return lockManager.request(
    'mtb-suspension-lab:account-sync:' + accountId,
    { mode: 'exclusive', ifAvailable: true },
    async (lock) => {
      if (!lock) throw new AccountSyncAlreadyRunningError(accountId)
      return run()
    },
  )
}

/**
 * Explicit push coordinator for an account workspace.
 *
 * Local profile/snapshot, metadata and outbox writes are committed by
 * IndexedDbAccountWorkspaceRepository before this service runs. This class
 * only sends the durable queued operations and acknowledges them afterwards.
 * It does not start timers, subscribe to Realtime or perform background work.
 */
export class AccountSyncCoordinator {
  private running = false
  private readonly now: () => Date
  private readonly retryBaseMs: number
  private readonly retryMaxMs: number
  private readonly runWithLock: AccountSyncLockRunner

  constructor(private readonly options: AccountSyncCoordinatorOptions) {
    if (!options.accountId.trim()) throw new TypeError('Account ID is required.')
    this.now = options.now ?? (() => new Date())
    this.runWithLock = options.runWithLock ?? runWithBrowserAccountSyncLock
    this.retryBaseMs = options.retryBaseMs ?? 2_000
    this.retryMaxMs = options.retryMaxMs ?? 5 * 60_000
    if (!Number.isFinite(this.retryBaseMs) || this.retryBaseMs < 1) {
      throw new RangeError('Retry base must be a positive finite number of milliseconds.')
    }
    if (!Number.isFinite(this.retryMaxMs) || this.retryMaxMs < this.retryBaseMs) {
      throw new RangeError('Retry maximum must be finite and no smaller than the retry base.')
    }
  }

  async run(options: AccountSyncRunOptions = {}): Promise<AccountSyncRunResult> {
    if (this.running) throw new AccountSyncAlreadyRunningError(this.options.accountId)
    const maxOperations = options.maxOperations ?? 100
    if (!Number.isInteger(maxOperations) || maxOperations < 1 || maxOperations > 1000) {
      throw new RangeError('maxOperations must be an integer between 1 and 1000.')
    }

    return this.runWithLock(
      this.options.accountId,
      () => this.runWithLockHeld(maxOperations),
    )
  }

  private async runWithLockHeld(maxOperations: number): Promise<AccountSyncRunResult> {
    if (this.running) throw new AccountSyncAlreadyRunningError(this.options.accountId)
    this.running = true
    let attempted = 0
    let acknowledged = 0
    let recoveredIdempotentWrites = 0
    let conflicts = 0
    let blocked = 0
    let transientFailures = 0
    let authenticationRequired = false
    let pullSucceeded = false
    let pullError: string | null = null
    let pullSummary: AccountSyncRunResult['pullSummary'] = null

    try {
      // Pull first so a new device can populate its account cache before it
      // starts pushing queued work. All three remote reads share one pinned
      // Auth snapshot; the merge is one atomic IndexedDB transaction.
      let pullSession: SupabaseSessionSnapshot | null = null
      try {
        pullSession = await this.options.sessionProvider.getSession()
      } catch (error) {
        if (error instanceof SupabaseAccountMismatchError) throw error
        if (isAuthenticationFailure(error)) authenticationRequired = true
        else {
          const kind = classifyFailure(error)
          pullError = errorSnapshot(error).message
          if (kind === 'transient') transientFailures += 1
          else if (kind === 'conflict') conflicts += 1
          else blocked += 1
        }
      }

      if (!authenticationRequired && pullError === null) {
        if (!pullSession) {
          authenticationRequired = true
        } else if (pullSession.userId !== this.options.accountId) {
          throw new SupabaseAccountMismatchError(this.options.accountId, pullSession.userId)
        } else {
          try {
            const [remoteProfiles, remoteRuns] = await Promise.all([
              this.options.bikeProfiles.list(pullSession),
              this.options.analysisRuns.list(undefined, pullSession),
            ])
            pullSummary = await this.options.workspace.reconcileRemoteSnapshot(
              this.options.accountId,
              remoteProfiles,
              remoteRuns,
              this.now().toISOString(),
            )
            conflicts += pullSummary.detectedConflicts
            pullSucceeded = true
          } catch (error) {
            if (error instanceof SupabaseAccountMismatchError) throw error
            if (isAuthenticationFailure(error)) {
              authenticationRequired = true
            } else {
              const kind = classifyFailure(error)
              pullError = errorSnapshot(error).message
              if (kind === 'transient') transientFailures += 1
              else if (kind === 'conflict') conflicts += 1
              else blocked += 1
            }
          }
        }
      }

      while (pullSucceeded && attempted < maxOperations) {
        const readyAt = this.now().toISOString()
        const operations = await this.options.workspace.listOutbox(
          this.options.accountId,
          { readyAt, limit: 1 },
        )
        const operation = operations[0]
        if (!operation) break

        // Refresh the session between operations and pin the access token/user
        // for every HTTP call that belongs to this single operation. A tab that
        // switches accounts cannot upload the previous account's queued payload
        // under the new account's JWT.
        let session: SupabaseSessionSnapshot | null
        try {
          session = await this.options.sessionProvider.getSession()
        } catch (error) {
          if (error instanceof SupabaseAccountMismatchError) throw error
          if (isAuthenticationFailure(error)) {
            authenticationRequired = true
          } else {
            const kind = classifyFailure(error)
            const nextAttemptAt = kind === 'transient'
              ? retryAt(
                  this.now(),
                  operation.attemptCount,
                  this.retryBaseMs,
                  this.retryMaxMs,
                )
              : null
            await this.options.workspace.markOperationFailure(
              this.options.accountId,
              operation.operationId,
              kind,
              errorSnapshot(error),
              nextAttemptAt,
            )
            if (kind === 'conflict') conflicts += 1
            else if (kind === 'blocked') blocked += 1
            else transientFailures += 1
          }
          // A failed session refresh is shared by all queued operations. Stop
          // this run rather than repeatedly querying Auth for every outbox row.
          break
        }
        if (!session) {
          authenticationRequired = true
          break
        }
        if (session.userId !== this.options.accountId) {
          throw new SupabaseAccountMismatchError(this.options.accountId, session.userId)
        }

        attempted += 1
        try {
          const outcome = await this.execute(operation, session)
          if (outcome === 'conflict') conflicts += 1
          else {
            acknowledged += 1
            if (outcome === 'recovered') recoveredIdempotentWrites += 1
          }
        } catch (error) {
          if (isAuthenticationFailure(error)) {
            authenticationRequired = true
            break
          }

          const kind = classifyFailure(error)
          const nextAttemptAt = kind === 'transient'
            ? retryAt(
                this.now(),
                operation.attemptCount,
                this.retryBaseMs,
                this.retryMaxMs,
              )
            : null

          await this.options.workspace.markOperationFailure(
            this.options.accountId,
            operation.operationId,
            kind,
            errorSnapshot(error),
            nextAttemptAt,
          )

          if (kind === 'conflict') conflicts += 1
          else if (kind === 'blocked') blocked += 1
          else transientFailures += 1
        }
      }

      const readyRemaining = (await this.options.workspace.listOutbox(
        this.options.accountId,
        { readyAt: this.now().toISOString(), limit: 1000 },
      )).length
      const pendingRemaining = (await this.options.workspace.listAllOutbox(
        this.options.accountId,
      )).length

      return {
        accountId: this.options.accountId,
        attempted,
        acknowledged,
        recoveredIdempotentWrites,
        conflicts,
        blocked,
        transientFailures,
        authenticationRequired,
        readyRemaining,
        pendingRemaining,
        pullSucceeded,
        pullError,
        pullSummary,
        completedAt: this.now().toISOString(),
      }
    } finally {
      this.running = false
    }
  }

  private async recordConflict(
    operation: SyncOutboxOperation,
    localPayload: BikeProfileDocument | KinematicAnalysisRunDocument,
    remotePayload: BikeProfileDocument | KinematicAnalysisRunDocument | null,
    baseRemoteRevision: number | null,
    observedRemoteRevision: number | null,
    reason: string,
  ): Promise<void> {
    const detectedAt = this.now().toISOString()
    const conflict: SyncConflictRecord = {
      documentType: 'mtb-suspension-lab/sync-conflict',
      schemaVersion: 1,
      conflictId: operation.operationId + ':' + detectedAt,
      accountId: operation.accountId,
      entityType: operation.entityType,
      entityId: operation.entityId,
      operationId: operation.operationId,
      detectedAt,
      baseRemoteRevision,
      observedRemoteRevision,
      localPayload,
      remotePayload,
      reason,
      resolutionState: 'unresolved',
    }
    await this.options.workspace.recordConflict(
      this.options.accountId,
      operation.operationId,
      conflict,
    )
  }

  private async execute(
    operation: SyncOutboxOperation,
    session: SupabaseSessionSnapshot,
  ): Promise<OperationOutcome> {
    if (operation.accountId !== this.options.accountId || session.userId !== operation.accountId) {
      throw new SupabaseAccountMismatchError(operation.accountId, session.userId)
    }

    switch (operation.entityType) {
      case 'bike-profile': {
        if (operation.action === 'upsert') {
          try {
            const stored = await this.options.bikeProfiles.save(
              operation.payload,
              operation.baseRemoteRevision,
              session,
            )
            await this.options.workspace.acknowledgeProfileUpsert(
              operation.accountId,
              operation.operationId,
              stored.revision,
              this.now().toISOString(),
            )
            return 'acknowledged'
          } catch (error) {
            if (!(error instanceof BikeProfileRevisionConflictError)) throw error
            const remote = await this.options.bikeProfiles.get(operation.entityId, session)
            const expectedResultRevision = operation.baseRemoteRevision === null
              ? 1
              : operation.baseRemoteRevision + 1
            if (
              remote &&
              remote.revision === expectedResultRevision &&
              equalJsonSnapshots(remote.profile, operation.payload)
            ) {
              await this.options.workspace.acknowledgeProfileUpsert(
                operation.accountId,
                operation.operationId,
                remote.revision,
                this.now().toISOString(),
              )
              return 'recovered'
            }
            await this.recordConflict(
              operation,
              operation.payload,
              remote?.profile ?? null,
              operation.baseRemoteRevision,
              remote?.revision ?? null,
              'The remote Bike Profile differs from the local queued snapshot.',
            )
            return 'conflict'
          }
        }

        if (operation.baseRemoteRevision === null) {
          throw new Error('A Bike Profile delete is not ready until its create is acknowledged.')
        }
        try {
          await this.options.bikeProfiles.delete(
            operation.entityId,
            operation.baseRemoteRevision,
            session,
          )
        } catch (error) {
          if (!(error instanceof BikeProfileRevisionConflictError)) throw error
          const remote = await this.options.bikeProfiles.get(operation.entityId, session)
          if (remote !== null) {
            const local = await this.options.workspace.getBikeProfile(
              operation.accountId,
              operation.entityId,
            )
            if (!local) throw error
            await this.recordConflict(
              operation,
              local.profile,
              remote.profile,
              operation.baseRemoteRevision,
              remote.revision,
              'The remote Bike Profile changed before the pending delete could be applied.',
            )
            return 'conflict'
          }
        }
        await this.options.workspace.acknowledgeBikeProfileDelete(
          operation.accountId,
          operation.operationId,
        )
        return 'acknowledged'
      }

      case 'analysis-run': {
        if (operation.action === 'create') {
          try {
            await this.options.analysisRuns.create(operation.payload, session)
            await this.options.workspace.acknowledgeAnalysisRunCreate(
              operation.accountId,
              operation.operationId,
              this.now().toISOString(),
            )
            return 'acknowledged'
          } catch (error) {
            if (!(error instanceof AnalysisRunAlreadyExistsError)) throw error
            const remote = await this.options.analysisRuns.get(operation.entityId, session)
            if (remote && equalJsonSnapshots(remote.run, operation.payload)) {
              await this.options.workspace.acknowledgeAnalysisRunCreate(
                operation.accountId,
                operation.operationId,
                this.now().toISOString(),
              )
              return 'recovered'
            }
            await this.recordConflict(
              operation,
              operation.payload,
              remote?.run ?? null,
              null,
              null,
              'A different immutable AnalysisRun exists with this ID.',
            )
            return 'conflict'
          }
        }

        await this.options.analysisRuns.delete(operation.entityId, session)
        await this.options.workspace.acknowledgeAnalysisRunDelete(
          operation.accountId,
          operation.operationId,
        )
        return 'acknowledged'
      }
    }
  }
}
