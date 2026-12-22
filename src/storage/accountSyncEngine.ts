import type { KinematicAnalysisRunDocument } from '../domain/analysisRun'
import type { BikeProfileDocument } from '../domain/bikeProfile'
import type { SyncOutboxOperation } from '../domain/sync'
import { AnalysisRunAlreadyExistsError } from './analysisRunRepository'
import type { StoredAnalysisRun } from './analysisRunRepository'
import { BikeProfileRevisionConflictError } from './bikeProfileRepository'
import type { StoredBikeProfile } from './bikeProfileRepository'
import type { SupabaseSessionProvider, SupabaseSessionSnapshot } from './supabaseRestClient'
import {
  SupabaseAccountMismatchError,
  SupabaseRestError,
  SupabaseSessionRequiredError,
  SupabaseTransportError,
} from './supabaseRestClient'
import type { IndexedDbAccountWorkspaceRepository } from './indexedDbAccountWorkspaceRepository'

export interface SyncBikeProfileRemote {
  save(profile: BikeProfileDocument, expectedRevision: number | null, session: SupabaseSessionSnapshot): Promise<StoredBikeProfile>
  get(id: string, session: SupabaseSessionSnapshot): Promise<StoredBikeProfile | null>
  delete(id: string, expectedRevision: number, session: SupabaseSessionSnapshot): Promise<void>
}

export interface SyncAnalysisRunRemote {
  create(run: KinematicAnalysisRunDocument, session: SupabaseSessionSnapshot): Promise<StoredAnalysisRun>
  get(id: string, session: SupabaseSessionSnapshot): Promise<StoredAnalysisRun | null>
  delete(id: string, session: SupabaseSessionSnapshot): Promise<void>
}

export type AccountSyncWorkspace = Pick<
  IndexedDbAccountWorkspaceRepository,
  | 'listOutbox'
  | 'acknowledgeProfileUpsert'
  | 'acknowledgeAnalysisRunCreate'
  | 'acknowledgeBikeProfileDelete'
  | 'acknowledgeAnalysisRunDelete'
  | 'markOperationFailure'
>

export interface AccountSyncEngineOptions {
  readonly accountId: string
  readonly sessionProvider: SupabaseSessionProvider
  readonly workspace: AccountSyncWorkspace
  readonly bikeProfiles: SyncBikeProfileRemote
  readonly analysisRuns: SyncAnalysisRunRemote
  readonly now?: () => number
  readonly baseRetryDelayMs?: number
  readonly maxRetryDelayMs?: number
}

export type SyncPauseReason =
  | 'signed-out'
  | 'account-session-mismatch'
  | 'authentication-required'
  | 'forbidden'
  | 'configuration-error'

export interface AccountSyncResult {
  readonly accountId: string
  readonly processed: number
  readonly acknowledged: number
  readonly idempotentAcknowledgements: number
  readonly transientFailures: number
  readonly conflicts: number
  readonly blocked: number
  /** Includes future-retry and dependency-blocked operations still in the durable queue. */
  readonly pending: number
  readonly moreWork: boolean
  readonly pauseReason: SyncPauseReason | null
  readonly lastError: string | null
}

const DEFAULT_BASE_RETRY_DELAY_MS = 2_000
const DEFAULT_MAX_RETRY_DELAY_MS = 5 * 60_000
const MAX_SYNC_BATCH_SIZE = 100
const ALL_PENDING_OPERATIONS_CUTOFF = '9999-12-31T23:59:59.999Z'

function stableJson(value: unknown): string {
  const normalize = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(normalize)
    if (typeof item !== 'object' || item === null) return item
    const record = item as Record<string, unknown>
    return Object.fromEntries(
      Object.keys(record).sort().map((key) => [key, normalize(record[key])]),
    )
  }
  return JSON.stringify(normalize(value))
}

function isSamePayload(left: unknown, right: unknown): boolean {
  return stableJson(left) === stableJson(right)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function retryAt(
  now: number,
  attemptCount: number,
  baseDelayMs: number,
  maximumDelayMs: number,
): string {
  const exponent = Math.min(Math.max(attemptCount, 0), 20)
  return new Date(now + Math.min(maximumDelayMs, baseDelayMs * 2 ** exponent)).toISOString()
}

function isRetryableHttpStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500
}

export class SyncConflictError extends Error {
  constructor(message: string, readonly code: string) {
    super(message)
    this.name = 'SyncConflictError'
  }
}

export class SyncOperationInvariantError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SyncOperationInvariantError'
  }
}

export class AccountSyncEngine {
  private readonly now: () => number
  private readonly baseRetryDelayMs: number
  private readonly maxRetryDelayMs: number

  constructor(private readonly options: AccountSyncEngineOptions) {
    if (!options.accountId.trim()) throw new TypeError('Account ID is required.')
    this.now = options.now ?? Date.now
    this.baseRetryDelayMs = options.baseRetryDelayMs ?? DEFAULT_BASE_RETRY_DELAY_MS
    this.maxRetryDelayMs = options.maxRetryDelayMs ?? DEFAULT_MAX_RETRY_DELAY_MS
    if (!Number.isFinite(this.baseRetryDelayMs) || this.baseRetryDelayMs < 1) {
      throw new RangeError('Base retry delay must be a positive number.')
    }
    if (!Number.isFinite(this.maxRetryDelayMs) ||
      this.maxRetryDelayMs < this.baseRetryDelayMs) {
      throw new RangeError('Maximum retry delay must be greater than or equal to the base delay.')
    }
  }

  /**
   * Sequential push worker. Each remote success is followed by a local
   * acknowledgement; the next outbox item is re-read so dependencies unlock
   * only after their predecessor is acknowledged.
   */
  async sync(options: { readonly maxOperations?: number } = {}): Promise<AccountSyncResult> {
    const maximum = options.maxOperations ?? MAX_SYNC_BATCH_SIZE
    if (!Number.isInteger(maximum) || maximum < 1 || maximum > 1000) {
      throw new RangeError('Maximum operations must be an integer between 1 and 1000.')
    }

    let processed = 0
    let acknowledged = 0
    let idempotentAcknowledgements = 0
    let transientFailures = 0
    let conflicts = 0
    let blocked = 0
    let pauseReason: SyncPauseReason | null = null
    let lastError: string | null = null

    while (processed < maximum) {
      let session: SupabaseSessionSnapshot | null
      try {
        session = await this.options.sessionProvider.getSession()
      } catch (error) {
        pauseReason = error instanceof SupabaseAccountMismatchError
          ? 'account-session-mismatch'
          : 'configuration-error'
        lastError = errorMessage(error)
        break
      }

      if (!session) {
        pauseReason = 'signed-out'
        lastError = 'Sign in to synchronize this account workspace.'
        break
      }
      if (session.userId !== this.options.accountId) {
        pauseReason = 'account-session-mismatch'
        lastError = 'The current Auth session does not belong to this account workspace.'
        break
      }

      let ready: readonly SyncOutboxOperation[]
      try {
        ready = await this.options.workspace.listOutbox(this.options.accountId, {
          readyAt: new Date(this.now()).toISOString(),
          limit: 1,
        })
      } catch (error) {
        lastError = errorMessage(error)
        blocked += 1
        break
      }
      if (ready.length === 0) break

      const operation = ready[0]
      processed += 1
      try {
        const outcome = await this.processOperation(operation, session)
        if (outcome === 'acknowledged') acknowledged += 1
        else {
          acknowledged += 1
          idempotentAcknowledgements += 1
        }
      } catch (error) {
        const failure = this.classifyFailure(error)
        if (failure.kind === 'pause') {
          pauseReason = failure.reason
          lastError = failure.message
          break
        }

        lastError = failure.message
        if (failure.kind === 'transient') transientFailures += 1
        else if (failure.kind === 'conflict') conflicts += 1
        else blocked += 1

        try {
          await this.options.workspace.markOperationFailure(
            this.options.accountId,
            operation.operationId,
            failure.kind,
            { code: failure.code, message: failure.message },
            failure.kind === 'transient'
              ? retryAt(
                  this.now(),
                  operation.attemptCount,
                  this.baseRetryDelayMs,
                  this.maxRetryDelayMs,
                )
              : null,
          )
        } catch (markError) {
          lastError += ' Sync failure state could not be persisted: ' + errorMessage(markError)
          blocked += 1
          break
        }
      }
    }

    let pending = 0
    try {
      pending = (await this.options.workspace.listOutbox(this.options.accountId, {
        readyAt: ALL_PENDING_OPERATIONS_CUTOFF,
        limit: 1000,
      })).length
    } catch (error) {
      lastError = lastError ?? errorMessage(error)
      blocked += 1
    }

    return {
      accountId: this.options.accountId,
      processed,
      acknowledged,
      idempotentAcknowledgements,
      transientFailures,
      conflicts,
      blocked,
      pending,
      moreWork: pending > 0,
      pauseReason,
      lastError,
    }
  }

  private async processOperation(
    operation: SyncOutboxOperation,
    session: SupabaseSessionSnapshot,
  ): Promise<'acknowledged' | 'idempotent'> {
    if (operation.accountId !== this.options.accountId) {
      throw new SyncOperationInvariantError('The outbox returned an operation belonging to another account.')
    }

    if (operation.entityType === 'bike-profile' && operation.action === 'upsert') {
      try {
        const saved = await this.options.bikeProfiles.save(
          operation.payload,
          operation.baseRemoteRevision,
          session,
        )
        await this.options.workspace.acknowledgeProfileUpsert(
          this.options.accountId,
          operation.operationId,
          saved.revision,
        )
        return 'acknowledged'
      } catch (error) {
        if (!(error instanceof BikeProfileRevisionConflictError)) throw error
        const current = await this.options.bikeProfiles.get(operation.entityId, session)
        if (current && isSamePayload(current.profile, operation.payload)) {
          await this.options.workspace.acknowledgeProfileUpsert(
            this.options.accountId,
            operation.operationId,
            current.revision,
          )
          return 'idempotent'
        }
        throw new SyncConflictError(
          'The remote Bike Profile has changed since the local outbox operation was created.',
          'bike-profile-revision-conflict',
        )
      }
    }

    if (operation.entityType === 'bike-profile' && operation.action === 'delete') {
      if (operation.baseRemoteRevision === null) {
        throw new SyncOperationInvariantError(
          'A Bike Profile delete cannot be sent before its create/update is acknowledged.',
        )
      }
      try {
        await this.options.bikeProfiles.delete(
          operation.entityId,
          operation.baseRemoteRevision,
          session,
        )
      } catch (error) {
        if (!(error instanceof BikeProfileRevisionConflictError)) throw error
        const current = await this.options.bikeProfiles.get(operation.entityId, session)
        if (current) {
          throw new SyncConflictError(
            'The remote Bike Profile changed before the pending delete could be applied.',
            'bike-profile-delete-conflict',
          )
        }
        // Another device already deleted the row. The desired remote state is reached.
      }
      await this.options.workspace.acknowledgeBikeProfileDelete(
        this.options.accountId,
        operation.operationId,
      )
      return 'acknowledged'
    }

    if (operation.entityType === 'analysis-run' && operation.action === 'create') {
      try {
        await this.options.analysisRuns.create(operation.payload, session)
        await this.options.workspace.acknowledgeAnalysisRunCreate(
          this.options.accountId,
          operation.operationId,
        )
        return 'acknowledged'
      } catch (error) {
        if (!(error instanceof AnalysisRunAlreadyExistsError)) throw error
        const current = await this.options.analysisRuns.get(operation.entityId, session)
        if (current && isSamePayload(current.run, operation.payload)) {
          await this.options.workspace.acknowledgeAnalysisRunCreate(
            this.options.accountId,
            operation.operationId,
          )
          return 'idempotent'
        }
        throw new SyncConflictError(
          'A different immutable AnalysisRun already exists with this ID.',
          'analysis-run-id-conflict',
        )
      }
    }

    await this.options.analysisRuns.delete(operation.entityId, session)
    await this.options.workspace.acknowledgeAnalysisRunDelete(
      this.options.accountId,
      operation.operationId,
    )
    return 'acknowledged'
  }

  private classifyFailure(error: unknown):
    | { readonly kind: 'transient' | 'conflict' | 'blocked'; readonly code: string; readonly message: string }
    | { readonly kind: 'pause'; readonly reason: SyncPauseReason; readonly message: string } {
    const message = errorMessage(error)
    if (error instanceof SupabaseSessionRequiredError) {
      return { kind: 'pause', reason: 'signed-out', message }
    }
    if (error instanceof SupabaseAccountMismatchError) {
      return { kind: 'pause', reason: 'account-session-mismatch', message }
    }
    if (error instanceof SyncConflictError) {
      return { kind: 'conflict', code: error.code, message }
    }
    if (error instanceof SyncOperationInvariantError) {
      return { kind: 'blocked', code: 'sync-operation-invariant', message }
    }
    if (error instanceof SupabaseRestError) {
      if (error.status === 401) {
        return { kind: 'pause', reason: 'authentication-required', message }
      }
      if (error.status === 403) {
        return { kind: 'pause', reason: 'forbidden', message }
      }
      if (error.status === 408 || error.status === 425 || error.status === 429 || error.status >= 500) {
        return { kind: 'transient', code: 'http-' + error.status, message }
      }
      return { kind: 'blocked', code: error.code ?? 'http-' + error.status, message }
    }
    if (error instanceof SupabaseTransportError) {
      return { kind: 'transient', code: 'network-unavailable', message }
    }
    return { kind: 'blocked', code: 'unexpected-sync-error', message }
  }
}
