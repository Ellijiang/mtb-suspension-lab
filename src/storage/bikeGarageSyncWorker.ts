import {
  AnalysisRunAlreadyExistsError,
  InvalidAnalysisRunRecordError,
  type AnalysisRunRepository,
} from './analysisRunRepository'
import {
  BikeProfileRevisionConflictError,
  InvalidBikeProfileRecordError,
  type BikeProfileRepository,
} from './bikeProfileRepository'
import { IndexedDbAccountWorkspaceRepository } from './indexedDbAccountWorkspaceRepository'
import {
  SupabaseRestError,
  SupabaseSessionRequiredError,
} from './supabaseRestClient'
import type { SyncConflictRecord, SyncOutboxOperation } from '../domain/sync'
import type { SyncErrorSnapshot } from '../domain/sync'

export interface SyncWorkerDependencies {
  readonly workspace: IndexedDbAccountWorkspaceRepository
  readonly bikeProfiles: BikeProfileRepository
  readonly analysisRuns: AnalysisRunRepository
  readonly now?: () => Date
  readonly makeConflictId?: () => string
}

export interface SyncWorkerOptions {
  readonly maxOperations?: number
  readonly baseRetryDelayMs?: number
  readonly maxRetryDelayMs?: number
}

export interface SyncWorkerResult {
  readonly accountId: string
  readonly attempted: number
  readonly succeeded: number
  readonly conflicts: number
  readonly blocked: number
  readonly transientFailures: number
  readonly readyRemaining: number
  readonly stoppedBecause: 'idle' | 'limit' | 'already-running'
}

type OperationOutcome = 'succeeded' | 'conflict' | 'blocked' | 'transient'

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (typeof value !== 'object' || value === null) return value
  const record = value as Record<string, unknown>
  const normalized: Record<string, unknown> = {}
  for (const key of Object.keys(record).sort()) {
    normalized[key] = canonicalize(record[key])
  }
  return normalized
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(canonicalize(left)) === JSON.stringify(canonicalize(right))
}

function makeDefaultConflictId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? 'conflict-' + crypto.randomUUID()
    : 'conflict-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2)
}

function makeErrorSnapshot(error: unknown): SyncErrorSnapshot {
  if (error instanceof SupabaseRestError) {
    return {
      code: error.code ?? 'http-' + error.status,
      message: error.message,
    }
  }
  if (error instanceof Error) {
    return {
      code: error.name || 'sync-error',
      message: error.message,
    }
  }
  return { code: 'unknown-sync-error', message: String(error) }
}

function classifyFailure(error: unknown): 'transient' | 'blocked' {
  if (error instanceof SupabaseSessionRequiredError) return 'blocked'
  if (error instanceof SupabaseRestError) {
    if (error.status === 408 || error.status === 425 || error.status === 429 || error.status >= 500) {
      return 'transient'
    }
    return 'blocked'
  }
  if (error instanceof TypeError) return 'transient'
  if (
    error instanceof Error &&
    error.message.includes('before receiving an HTTP response')
  ) return 'transient'
  if (
    error instanceof InvalidBikeProfileRecordError ||
    error instanceof InvalidAnalysisRunRecordError ||
    error instanceof RangeError
  ) return 'blocked'
  if (error instanceof Error) {
    const message = error.message.toLowerCase()
    if (message.includes('network') || message.includes('fetch failed') ||
      message.includes('timeout') || message.includes('before receiving an http response')) {
      return 'transient'
    }
  }
  return 'blocked'
}

/**
 * Explicit, foreground-driven local outbox processor.
 *
 * The worker is deliberately sequential: listOutbox exposes only the oldest
 * operation for an entity, and each acknowledgement is persisted before the
 * next operation is selected. This prevents a newer geometry edit from
 * overtaking an older revision-CAS write.
 */
export class BikeGarageSyncWorker {
  private readonly activeAccounts = new Set<string>()
  private readonly now: () => Date
  private readonly makeConflictId: () => string

  constructor(private readonly dependencies: SyncWorkerDependencies) {
    this.now = dependencies.now ?? (() => new Date())
    this.makeConflictId = dependencies.makeConflictId ?? makeDefaultConflictId
  }

  async runOnce(
    accountId: string,
    options: SyncWorkerOptions = {},
  ): Promise<SyncWorkerResult> {
    if (!accountId.trim()) throw new TypeError('An authenticated account ID is required.')
    if (this.activeAccounts.has(accountId)) {
      return {
        accountId,
        attempted: 0,
        succeeded: 0,
        conflicts: 0,
        blocked: 0,
        transientFailures: 0,
        readyRemaining: 0,
        stoppedBecause: 'already-running',
      }
    }

    const maxOperations = options.maxOperations ?? 50
    const baseRetryDelayMs = options.baseRetryDelayMs ?? 1_000
    const maxRetryDelayMs = options.maxRetryDelayMs ?? 5 * 60_000
    if (!Number.isInteger(maxOperations) || maxOperations < 1 || maxOperations > 1_000) {
      throw new RangeError('maxOperations must be an integer between 1 and 1000.')
    }
    if (!Number.isFinite(baseRetryDelayMs) || baseRetryDelayMs < 100 ||
      !Number.isFinite(maxRetryDelayMs) || maxRetryDelayMs < baseRetryDelayMs) {
      throw new RangeError('Retry delays must be finite, at least 100ms, and max >= base.')
    }

    this.activeAccounts.add(accountId)
    let attempted = 0
    let succeeded = 0
    let conflicts = 0
    let blocked = 0
    let transientFailures = 0
    let stoppedBecause: SyncWorkerResult['stoppedBecause'] = 'idle'

    try {
      while (attempted < maxOperations) {
        const readyAt = this.now().toISOString()
        const operations = await this.dependencies.workspace.listOutbox(accountId, {
          readyAt,
          limit: 1,
        })
        if (operations.length === 0) break

        const operation = operations[0]
        attempted += 1
        const outcome = await this.processOperation(
          accountId,
          operation,
          baseRetryDelayMs,
          maxRetryDelayMs,
        )
        if (outcome === 'succeeded') succeeded += 1
        else if (outcome === 'conflict') conflicts += 1
        else if (outcome === 'blocked') blocked += 1
        else transientFailures += 1
      }

      const readyRemaining = (await this.dependencies.workspace.listOutbox(accountId, {
        readyAt: this.now().toISOString(),
        limit: 1,
      })).length
      if (attempted >= maxOperations && readyRemaining > 0) {
        stoppedBecause = 'limit'
      }
      return {
        accountId,
        attempted,
        succeeded,
        conflicts,
        blocked,
        transientFailures,
        readyRemaining,
        stoppedBecause,
      }
    } finally {
      this.activeAccounts.delete(accountId)
    }
  }

  private async processOperation(
    accountId: string,
    operation: SyncOutboxOperation,
    baseRetryDelayMs: number,
    maxRetryDelayMs: number,
  ): Promise<OperationOutcome> {
    try {
      if (operation.entityType === 'bike-profile' && operation.action === 'upsert') {
        return await this.syncBikeProfileUpsert(accountId, operation)
      }
      if (operation.entityType === 'bike-profile' && operation.action === 'delete') {
        return await this.syncBikeProfileDelete(accountId, operation)
      }
      if (operation.entityType === 'analysis-run' && operation.action === 'create') {
        return await this.syncAnalysisRunCreate(accountId, operation)
      }
      await this.dependencies.analysisRuns.delete(operation.entityId)
      await this.dependencies.workspace.acknowledgeAnalysisRunDelete(accountId, operation.operationId)
      return 'succeeded'
    } catch (error) {
      const failure = classifyFailure(error)
      const errorSnapshot = makeErrorSnapshot(error)
      if (failure === 'blocked') {
        await this.dependencies.workspace.markOperationFailure(
          accountId,
          operation.operationId,
          'blocked',
          errorSnapshot,
          null,
        )
        return 'blocked'
      }

      const exponent = Math.min(operation.attemptCount, 8)
      const delay = Math.min(maxRetryDelayMs, baseRetryDelayMs * (2 ** exponent))
      const nextAttemptAt = new Date(this.now().getTime() + delay).toISOString()
      await this.dependencies.workspace.markOperationFailure(
        accountId,
        operation.operationId,
        'transient',
        errorSnapshot,
        nextAttemptAt,
      )
      return 'transient'
    }
  }

  private async syncBikeProfileUpsert(
    accountId: string,
    operation: Extract<SyncOutboxOperation, { entityType: 'bike-profile'; action: 'upsert' }>,
  ): Promise<OperationOutcome> {
    try {
      const saved = await this.dependencies.bikeProfiles.save(
        operation.payload,
        operation.baseRemoteRevision,
      )
      await this.dependencies.workspace.acknowledgeProfileUpsert(
        accountId,
        operation.operationId,
        saved.revision,
        this.now().toISOString(),
      )
      return 'succeeded'
    } catch (error) {
      if (!(error instanceof BikeProfileRevisionConflictError)) throw error
      const remote = await this.dependencies.bikeProfiles.get(operation.entityId)
      if (remote && sameJson(remote.profile, operation.payload)) {
        // The server accepted an earlier request but the client lost the
        // response before local acknowledgement. Compare-and-ack is idempotent.
        await this.dependencies.workspace.acknowledgeProfileUpsert(
          accountId,
          operation.operationId,
          remote.revision,
          this.now().toISOString(),
        )
        return 'succeeded'
      }

      await this.persistConflict(
        accountId,
        operation,
        operation.payload,
        remote?.profile ?? null,
        operation.baseRemoteRevision,
        remote?.revision ?? null,
        error.message,
      )
      return 'conflict'
    }
  }

  private async syncBikeProfileDelete(
    accountId: string,
    operation: Extract<SyncOutboxOperation, { entityType: 'bike-profile'; action: 'delete' }>,
  ): Promise<OperationOutcome> {
    if (operation.baseRemoteRevision === null) {
      throw new Error('Bike Profile delete is waiting for the first remote create acknowledgement.')
    }
    try {
      await this.dependencies.bikeProfiles.delete(
        operation.entityId,
        operation.baseRemoteRevision,
      )
      await this.dependencies.workspace.acknowledgeBikeProfileDelete(
        accountId,
        operation.operationId,
      )
      return 'succeeded'
    } catch (error) {
      if (!(error instanceof BikeProfileRevisionConflictError)) throw error
      const remote = await this.dependencies.bikeProfiles.get(operation.entityId)
      if (!remote) {
        // A prior delete may have reached the server even if its response was
        // lost. Absence is therefore a successful idempotent outcome.
        await this.dependencies.workspace.acknowledgeBikeProfileDelete(
          accountId,
          operation.operationId,
        )
        return 'succeeded'
      }
      const local = await this.dependencies.workspace.getBikeProfile(accountId, operation.entityId)
      if (!local) throw new Error('Local tombstone payload is missing for the conflicting profile delete.')
      await this.persistConflict(
        accountId,
        operation,
        local.profile,
        remote.profile,
        operation.baseRemoteRevision,
        remote.revision,
        error.message,
      )
      return 'conflict'
    }
  }

  private async syncAnalysisRunCreate(
    accountId: string,
    operation: Extract<SyncOutboxOperation, { entityType: 'analysis-run'; action: 'create' }>,
  ): Promise<OperationOutcome> {
    try {
      await this.dependencies.analysisRuns.create(operation.payload)
      await this.dependencies.workspace.acknowledgeAnalysisRunCreate(
        accountId,
        operation.operationId,
        this.now().toISOString(),
      )
      return 'succeeded'
    } catch (error) {
      if (!(error instanceof AnalysisRunAlreadyExistsError)) throw error
      const remote = await this.dependencies.analysisRuns.get(operation.entityId)
      if (remote && sameJson(remote.run, operation.payload)) {
        await this.dependencies.workspace.acknowledgeAnalysisRunCreate(
          accountId,
          operation.operationId,
          this.now().toISOString(),
        )
        return 'succeeded'
      }
      await this.persistConflict(
        accountId,
        operation,
        operation.payload,
        remote?.run ?? null,
        null,
        null,
        'An immutable AnalysisRun with this ID already exists but contains a different snapshot.',
      )
      return 'conflict'
    }
  }

  private async persistConflict(
    accountId: string,
    operation: SyncOutboxOperation,
    localPayload: SyncConflictRecord['localPayload'],
    remotePayload: SyncConflictRecord['remotePayload'],
    baseRemoteRevision: number | null,
    observedRemoteRevision: number | null,
    reason: string,
  ): Promise<void> {
    const conflict: SyncConflictRecord = {
      documentType: 'mtb-suspension-lab/sync-conflict',
      schemaVersion: 1,
      conflictId: this.makeConflictId(),
      accountId,
      entityType: operation.entityType,
      entityId: operation.entityId,
      operationId: operation.operationId,
      detectedAt: this.now().toISOString(),
      baseRemoteRevision: operation.entityType === 'bike-profile' ? baseRemoteRevision : null,
      observedRemoteRevision: operation.entityType === 'bike-profile' ? observedRemoteRevision : null,
      localPayload,
      remotePayload,
      reason,
      resolutionState: 'unresolved',
    }
    await this.dependencies.workspace.recordConflict(accountId, operation.operationId, conflict)
  }
}
