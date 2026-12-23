import {
  validateBikeProfile,
  type BikeProfileDocument,
  type ValidationIssue,
} from './bikeProfile'
import {
  validateKinematicAnalysisRun,
  type KinematicAnalysisRunDocument,
  type AnalysisRunValidationIssue,
} from './analysisRun'

export type SyncEntityType = 'bike-profile' | 'analysis-run'

export type SyncState =
  | 'local-only'
  | 'pending-upload'
  | 'synced'
  | 'pending-delete'
  | 'conflict'
  | 'blocked'

export interface SyncErrorSnapshot {
  readonly code: string
  readonly message: string
}

export interface SyncMetadata {
  readonly accountId: string | null
  readonly entityType: SyncEntityType
  readonly entityId: string
  /** Local profile revision; AnalysisRun snapshots are immutable and use null. */
  readonly localRevision: number | null
  /** Remote profile revision; AnalysisRun rows do not have a mutable revision. */
  readonly remoteRevision: number | null
  readonly state: SyncState
  readonly lastSyncedAt: string | null
  readonly updatedAt: string
  readonly lastError: SyncErrorSnapshot | null
}

interface SyncOutboxBase {
  readonly documentType: 'mtb-suspension-lab/sync-operation'
  readonly schemaVersion: 1
  readonly operationId: string
  readonly accountId: string
  readonly enqueuedAt: string
  readonly attemptCount: number
  readonly nextAttemptAt: string | null
  readonly lastError: SyncErrorSnapshot | null
}

export interface UpsertBikeProfileOperation extends SyncOutboxBase {
  readonly entityType: 'bike-profile'
  readonly action: 'upsert'
  readonly entityId: string
  readonly localRevision: number
  /** null means insert; a positive value means update exactly that remote revision. */
  readonly baseRemoteRevision: number | null
  /** Immutable payload snapshot captured when the outbox operation was enqueued. */
  readonly payload: BikeProfileDocument
}

export interface DeleteBikeProfileOperation extends SyncOutboxBase {
  readonly entityType: 'bike-profile'
  readonly action: 'delete'
  readonly entityId: string
  /** null while a queued profile create is waiting to establish its first remote revision. */
  readonly baseRemoteRevision: number | null
}

export interface CreateAnalysisRunOperation extends SyncOutboxBase {
  readonly entityType: 'analysis-run'
  readonly action: 'create'
  readonly entityId: string
  /** Full immutable AnalysisRun snapshot. */
  readonly payload: KinematicAnalysisRunDocument
}

export interface DeleteAnalysisRunOperation extends SyncOutboxBase {
  readonly entityType: 'analysis-run'
  readonly action: 'delete'
  readonly entityId: string
}

export type SyncOutboxOperation =
  | UpsertBikeProfileOperation
  | DeleteBikeProfileOperation
  | CreateAnalysisRunOperation
  | DeleteAnalysisRunOperation

export interface SyncValidationIssue {
  readonly path: string
  readonly message: string
}

export interface SyncValidationResult<T> {
  readonly valid: boolean
  readonly value?: T
  readonly issues: readonly SyncValidationIssue[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function isOptionalTimestamp(value: unknown): value is string | null {
  return value === null ||
    (typeof value === 'string' && Number.isFinite(Date.parse(value)))
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

function isNullablePositiveInteger(value: unknown): value is number | null {
  return value === null || isPositiveInteger(value)
}

function isSyncError(value: unknown): value is SyncErrorSnapshot {
  return value === null || (
    isRecord(value) &&
    isNonEmptyString(value.code) &&
    isNonEmptyString(value.message)
  )
}

function issue(path: string, message: string): SyncValidationIssue {
  return { path, message }
}

function appendDomainIssues(
  prefix: string,
  issues: readonly (ValidationIssue | AnalysisRunValidationIssue)[],
): SyncValidationIssue[] {
  return issues.map((item) => ({
    path: prefix + item.path,
    message: item.message,
  }))
}

export function validateSyncMetadata(value: unknown): SyncValidationResult<SyncMetadata> {
  const issues: SyncValidationIssue[] = []
  if (!isRecord(value)) {
    return { valid: false, issues: [issue('$', 'Expected a SyncMetadata object.')] }
  }

  if (value.accountId !== null && !isNonEmptyString(value.accountId)) {
    issues.push(issue('accountId', 'Expected a non-empty account ID or null for an unclaimed local record.'))
  }
  if (value.entityType !== 'bike-profile' && value.entityType !== 'analysis-run') {
    issues.push(issue('entityType', 'Unsupported sync entity type.'))
  }
  if (!isNonEmptyString(value.entityId)) {
    issues.push(issue('entityId', 'Entity ID is required.'))
  }
  if (!isNullablePositiveInteger(value.localRevision)) {
    issues.push(issue('localRevision', 'Expected a positive local revision or null.'))
  }
  if (!isNullablePositiveInteger(value.remoteRevision)) {
    issues.push(issue('remoteRevision', 'Expected a positive remote revision or null.'))
  }
  if (
    value.state !== 'local-only' &&
    value.state !== 'pending-upload' &&
    value.state !== 'synced' &&
    value.state !== 'pending-delete' &&
    value.state !== 'conflict' &&
    value.state !== 'blocked'
  ) {
    issues.push(issue('state', 'Unsupported sync state.'))
  }
  if (!isOptionalTimestamp(value.lastSyncedAt)) {
    issues.push(issue('lastSyncedAt', 'Expected a valid timestamp or null.'))
  }
  if (typeof value.updatedAt !== 'string' || !Number.isFinite(Date.parse(value.updatedAt))) {
    issues.push(issue('updatedAt', 'Expected a valid updatedAt timestamp.'))
  }
  if (!isSyncError(value.lastError)) {
    issues.push(issue('lastError', 'Expected a structured error snapshot or null.'))
  }

  if (value.entityType === 'bike-profile' && !isPositiveInteger(value.localRevision)) {
    issues.push(issue('localRevision', 'Bike Profile metadata requires a positive local revision.'))
  }
  if (value.entityType === 'analysis-run' &&
    (value.localRevision !== null || value.remoteRevision !== null)) {
    issues.push(issue('$', 'AnalysisRun snapshots are immutable and do not use local or remote revisions.'))
  }
  if (value.accountId === null && value.state !== 'local-only') {
    issues.push(issue('accountId', 'An unclaimed local record cannot enter an account sync state.'))
  }
  if (value.state === 'local-only' &&
    (value.accountId !== null || value.remoteRevision !== null || value.lastSyncedAt !== null)) {
    issues.push(issue('state', 'local-only metadata must not claim an account or remote synchronization.'))
  }
  if (value.state === 'synced') {
    if (value.accountId === null || value.lastSyncedAt === null) {
      issues.push(issue('state', 'synced metadata requires an account and lastSyncedAt timestamp.'))
    }
    if (value.entityType === 'bike-profile' && value.remoteRevision === null) {
      issues.push(issue('remoteRevision', 'A synced Bike Profile requires a remote revision.'))
    }
  }
  if (value.state === 'pending-delete') {
    if (value.accountId === null) {
      issues.push(issue('state', 'A pending remote delete requires an account owner.'))
    }
    // A null remote revision / lastSyncedAt means create is still queued. The
    // sync planner must upload the create first; delete is not ready until the
    // create acknowledgement rebases it onto the new remote revision.
  }
  if (value.state === 'blocked' && value.lastError === null) {
    issues.push(issue('lastError', 'A blocked operation requires a diagnostic error.'))
  }

  if (issues.length > 0) return { valid: false, issues }
  return { valid: true, value: value as unknown as SyncMetadata, issues: [] }
}

export function validateSyncOutboxOperation(
  value: unknown,
): SyncValidationResult<SyncOutboxOperation> {
  const issues: SyncValidationIssue[] = []
  if (!isRecord(value)) {
    return { valid: false, issues: [issue('$', 'Expected a SyncOutboxOperation object.')] }
  }

  if (value.documentType !== 'mtb-suspension-lab/sync-operation') {
    issues.push(issue('documentType', 'Unsupported sync operation document type.'))
  }
  if (value.schemaVersion !== 1) {
    issues.push(issue('schemaVersion', 'Only sync operation schema version 1 is supported.'))
  }
  if (!isNonEmptyString(value.operationId)) {
    issues.push(issue('operationId', 'Operation ID is required.'))
  }
  if (!isNonEmptyString(value.accountId)) {
    issues.push(issue('accountId', 'Outbox operations must belong to a signed-in account.'))
  }
  if (!isNonEmptyString(value.entityId)) {
    issues.push(issue('entityId', 'Entity ID is required.'))
  }
  if (typeof value.enqueuedAt !== 'string' || !Number.isFinite(Date.parse(value.enqueuedAt))) {
    issues.push(issue('enqueuedAt', 'Expected a valid enqueue timestamp.'))
  }
  if (!Number.isInteger(value.attemptCount) || typeof value.attemptCount !== 'number' || value.attemptCount < 0) {
    issues.push(issue('attemptCount', 'Attempt count must be a non-negative integer.'))
  }
  if (!isOptionalTimestamp(value.nextAttemptAt)) {
    issues.push(issue('nextAttemptAt', 'Expected a retry timestamp or null.'))
  }
  if (!isSyncError(value.lastError)) {
    issues.push(issue('lastError', 'Expected a structured error snapshot or null.'))
  }

  if (value.entityType === 'bike-profile' && value.action === 'upsert') {
    if (!isPositiveInteger(value.localRevision)) {
      issues.push(issue('localRevision', 'Profile upsert requires a positive local revision.'))
    }
    if (!isNullablePositiveInteger(value.baseRemoteRevision)) {
      issues.push(issue('baseRemoteRevision', 'Profile upsert base revision must be null or positive.'))
    }
    const validation = validateBikeProfile(value.payload)
    if (!validation.valid) {
      issues.push(...appendDomainIssues('payload.', validation.issues))
    } else if (!isRecord(value.payload) || value.payload.id !== value.entityId) {
      issues.push(issue('payload.id', 'Profile payload ID must match entityId.'))
    }
  } else if (value.entityType === 'bike-profile' && value.action === 'delete') {
    if (!isNullablePositiveInteger(value.baseRemoteRevision)) {
      issues.push(issue('baseRemoteRevision', 'Profile delete base revision must be null while awaiting create, or a positive remote revision.'))
    }
  } else if (value.entityType === 'analysis-run' && value.action === 'create') {
    const validation = validateKinematicAnalysisRun(value.payload)
    if (!validation.valid) {
      issues.push(...appendDomainIssues('payload.', validation.issues))
    } else if (!isRecord(value.payload) || value.payload.id !== value.entityId) {
      issues.push(issue('payload.id', 'AnalysisRun payload ID must match entityId.'))
    }
  } else if (value.entityType === 'analysis-run' && value.action === 'delete') {
    // AnalysisRun IDs are immutable; deletion addresses only the exact saved ID.
  } else {
    issues.push(issue('$', 'Action is not valid for this entity type.'))
  }

  if (issues.length > 0) return { valid: false, issues }
  return { valid: true, value: value as unknown as SyncOutboxOperation, issues: [] }
}

export function syncOperationKey(operation: SyncOutboxOperation): string {
  return operation.operationId
}

export function syncEntityKey(metadata: SyncMetadata): string {
  return JSON.stringify([
    metadata.accountId ?? 'unclaimed-local',
    metadata.entityType,
    metadata.entityId,
  ])
}


export type SyncConflictResolutionAction =
  | 'keep-local'
  | 'keep-remote'
  | 'keep-local-as-copy'
  | 'merge'

export interface SyncConflictResolution {
  readonly action: SyncConflictResolutionAction
  readonly resolvedAt: string
  /** The original entity ID, or the new AnalysisRun ID created to preserve both copies. */
  readonly resultingEntityId: string
}

export interface SyncConflictRecord {
  readonly documentType: 'mtb-suspension-lab/sync-conflict'
  readonly schemaVersion: 1
  readonly conflictId: string
  readonly accountId: string
  readonly entityType: SyncEntityType
  readonly entityId: string
  readonly operationId: string
  readonly detectedAt: string
  readonly baseRemoteRevision: number | null
  readonly observedRemoteRevision: number | null
  readonly localPayload: BikeProfileDocument | KinematicAnalysisRunDocument
  readonly remotePayload: BikeProfileDocument | KinematicAnalysisRunDocument | null
  readonly reason: string
  readonly resolutionState: 'unresolved' | 'resolved'
  /** Optional so unresolved records created by earlier schema-version-1 builds remain readable. */
  readonly resolution?: SyncConflictResolution | null
}

export function validateSyncConflictRecord(
  value: unknown,
): SyncValidationResult<SyncConflictRecord> {
  const issues: SyncValidationIssue[] = []
  if (!isRecord(value)) {
    return { valid: false, issues: [issue('$', 'Expected a SyncConflictRecord object.')] }
  }

  if (value.documentType !== 'mtb-suspension-lab/sync-conflict') {
    issues.push(issue('documentType', 'Unsupported sync conflict document type.'))
  }
  if (value.schemaVersion !== 1) {
    issues.push(issue('schemaVersion', 'Only sync conflict schema version 1 is supported.'))
  }
  if (!isNonEmptyString(value.conflictId)) {
    issues.push(issue('conflictId', 'Conflict ID is required.'))
  }
  if (!isNonEmptyString(value.accountId)) {
    issues.push(issue('accountId', 'Conflict records must belong to an account.'))
  }
  if (value.entityType !== 'bike-profile' && value.entityType !== 'analysis-run') {
    issues.push(issue('entityType', 'Unsupported sync conflict entity type.'))
  }
  if (!isNonEmptyString(value.entityId) || !isNonEmptyString(value.operationId)) {
    issues.push(issue('entityId', 'Entity and operation IDs are required.'))
  }
  if (typeof value.detectedAt !== 'string' || !Number.isFinite(Date.parse(value.detectedAt))) {
    issues.push(issue('detectedAt', 'Expected a valid conflict timestamp.'))
  }
  if (
    !isNullablePositiveInteger(value.baseRemoteRevision) ||
    !isNullablePositiveInteger(value.observedRemoteRevision)
  ) {
    issues.push(issue('$', 'Conflict remote revisions must be null or positive integers.'))
  }
  if (!isNonEmptyString(value.reason)) {
    issues.push(issue('reason', 'Conflict reason is required.'))
  }
  if (value.resolutionState !== 'unresolved' && value.resolutionState !== 'resolved') {
    issues.push(issue('resolutionState', 'Unsupported sync conflict resolution state.'))
  }
  const resolution = value.resolution
  if (value.resolutionState === 'unresolved' && resolution != null) {
    issues.push(issue('resolution', 'An unresolved conflict cannot contain a resolution record.'))
  }
  if (value.resolutionState === 'resolved') {
    if (
      !isRecord(resolution) ||
      (resolution.action !== 'keep-local' &&
        resolution.action !== 'keep-remote' &&
        resolution.action !== 'keep-local-as-copy' &&
        resolution.action !== 'merge') ||
      typeof resolution.resolvedAt !== 'string' ||
      !Number.isFinite(Date.parse(resolution.resolvedAt)) ||
      !isNonEmptyString(resolution.resultingEntityId)
    ) {
      issues.push(issue('resolution', 'A resolved conflict requires a valid resolution action, timestamp and resulting entity ID.'))
    }
    if (isRecord(resolution)) {
      if (value.entityType === 'bike-profile') {
        if (resolution.action === 'merge' && value.remotePayload === null) {
          issues.push(issue('resolution.action', 'A Bike Profile merge requires a captured remote copy.'))
        }
        if (resolution.action === 'keep-local-as-copy') {
          issues.push(issue('resolution.action', 'Bike Profile conflicts cannot be resolved as an immutable copy.'))
        }
        if (resolution.action === 'keep-remote' && value.remotePayload === null) {
          issues.push(issue('resolution.action', 'A missing remote Bike Profile cannot be selected as the retained copy.'))
        }
        if (resolution.resultingEntityId !== value.entityId) {
          issues.push(issue('resolution.resultingEntityId', 'Bike Profile resolution must retain the original entity ID.'))
        }
      } else {
        if (resolution.action === 'merge') {
          issues.push(issue('resolution.action', 'Immutable AnalysisRun snapshots cannot be field-merged.'))
        }
        if (resolution.action === 'keep-remote' && value.remotePayload === null) {
          issues.push(issue('resolution.action', 'A missing remote AnalysisRun cannot be selected as the retained copy.'))
        }
        if (resolution.action === 'keep-local-as-copy' && value.remotePayload === null) {
          issues.push(issue('resolution.action', 'A local AnalysisRun only needs a new ID when a remote copy already exists.'))
        }
        if (resolution.action === 'keep-local' && value.remotePayload !== null) {
          issues.push(issue('resolution.action', 'A local AnalysisRun must use a new ID when a remote immutable copy exists.'))
        }
        if (
          (resolution.action === 'keep-local' || resolution.action === 'keep-remote') &&
          resolution.resultingEntityId !== value.entityId
        ) {
          issues.push(issue('resolution.resultingEntityId', 'This AnalysisRun resolution must retain the original entity ID.'))
        }
        if (resolution.action === 'keep-local-as-copy' &&
          resolution.resultingEntityId === value.entityId) {
          issues.push(issue('resolution.resultingEntityId', 'A retained local AnalysisRun copy must use a new entity ID.'))
        }
      }
    }
  }
  if (!Object.prototype.hasOwnProperty.call(value, 'remotePayload')) {
    issues.push(issue('remotePayload', 'Remote payload must be present or explicitly null.'))
  }

  if (value.entityType === 'bike-profile') {
    const localPayload = value.localPayload
    if (!isRecord(localPayload)) {
      issues.push(issue('localPayload', 'Expected a Bike Profile document object.'))
    } else {
      const localValidation = validateBikeProfile(localPayload)
      if (!localValidation.valid) {
        issues.push(...appendDomainIssues('localPayload.', localValidation.issues))
      } else if (localPayload.id !== value.entityId) {
        issues.push(issue('localPayload.id', 'Local Bike Profile ID must match entityId.'))
      }
    }

    const remotePayload = value.remotePayload
    if (remotePayload !== null) {
      if (!isRecord(remotePayload)) {
        issues.push(issue('remotePayload', 'Expected a Bike Profile document object or null.'))
      } else {
        const remoteValidation = validateBikeProfile(remotePayload)
        if (!remoteValidation.valid) {
          issues.push(...appendDomainIssues('remotePayload.', remoteValidation.issues))
        } else if (remotePayload.id !== value.entityId) {
          issues.push(issue('remotePayload.id', 'Remote Bike Profile ID must match entityId.'))
        }
      }
    }
  } else if (value.entityType === 'analysis-run') {
    if (value.baseRemoteRevision !== null || value.observedRemoteRevision !== null) {
      issues.push(issue('$', 'AnalysisRun snapshots are immutable and do not use remote revisions.'))
    }

    const localPayload = value.localPayload
    if (!isRecord(localPayload)) {
      issues.push(issue('localPayload', 'Expected an immutable AnalysisRun document object.'))
    } else {
      const localValidation = validateKinematicAnalysisRun(localPayload)
      if (!localValidation.valid) {
        issues.push(...appendDomainIssues('localPayload.', localValidation.issues))
      } else if (localPayload.id !== value.entityId) {
        issues.push(issue('localPayload.id', 'Local AnalysisRun ID must match entityId.'))
      }
    }

    const remotePayload = value.remotePayload
    if (remotePayload !== null) {
      if (!isRecord(remotePayload)) {
        issues.push(issue('remotePayload', 'Expected an immutable AnalysisRun document object or null.'))
      } else {
        const remoteValidation = validateKinematicAnalysisRun(remotePayload)
        if (!remoteValidation.valid) {
          issues.push(...appendDomainIssues('remotePayload.', remoteValidation.issues))
        } else if (remotePayload.id !== value.entityId) {
          issues.push(issue('remotePayload.id', 'Remote AnalysisRun ID must match entityId.'))
        }
      }
    }
  }

  if (issues.length > 0) return { valid: false, issues }
  return { valid: true, value: value as unknown as SyncConflictRecord, issues: [] }
}
