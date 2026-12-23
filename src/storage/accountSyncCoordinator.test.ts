import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createKinematicAnalysisRun } from '../domain/analysisRun'
import { syntheticSinglePivotProfile } from '../domain/fixtures/syntheticBikeProfiles'
import { mergeBikeProfileConflict } from '../domain/bikeProfileConflictMerge'
import type { BikeProfileDocument } from '../domain/bikeProfile'
import type { KinematicAnalysisRunDocument } from '../domain/analysisRun'
import {
  AccountSyncAlreadyRunningError,
  AccountSyncCoordinator,
  type SyncAnalysisRunGateway,
  type SyncBikeProfileGateway,
} from './accountSyncCoordinator'
import {
  BikeProfileRevisionConflictError,
} from './bikeProfileRepository'
import {
  AnalysisRunAlreadyExistsError,
} from './analysisRunRepository'
import {
  IndexedDbAccountWorkspaceRepository,
} from './indexedDbAccountWorkspaceRepository'
import {
  SupabaseAccountMismatchError,
  SupabaseRestError,
  SupabaseTransportError,
} from './supabaseRestClient'
import type {
  SupabaseSessionProvider,
  SupabaseSessionSnapshot,
} from './supabaseRestClient'
import type {
  StoredBikeProfile,
} from './bikeProfileRepository'
import type {
  StoredAnalysisRun,
} from './analysisRunRepository'
import type { CrossTabSyncLockProvider } from './browserCrossTabSyncLock'
import { CrossTabSyncLockBusyError } from './browserCrossTabSyncLock'

const accountA = 'account-a'
const accountB = 'account-b'
const fixedNow = new Date('2026-12-23T12:00:00.000Z')
const sessionA: SupabaseSessionSnapshot = {
  accessToken: 'account-a-token',
  userId: accountA,
}

function makeProfile(id = 'sync-bike-a', name = 'Sync Bike'): BikeProfileDocument {
  return {
    ...syntheticSinglePivotProfile,
    id,
    name,
    updatedAt: fixedNow.toISOString(),
  }
}

function makeRun(id: string, source: BikeProfileDocument): KinematicAnalysisRunDocument {
  const result = createKinematicAnalysisRun(source, 1, 'config-m-low', {
    id,
    name: 'Sync ' + id,
    solverRevision: 'a'.repeat(40),
    sweepDegrees: 10,
    sampleCount: 101,
    createdAt: fixedNow.toISOString(),
  })
  if (!result.ok) throw new Error(result.issues.join('; '))
  return result.run
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

class FakeBikeProfileGateway implements SyncBikeProfileGateway {
  readonly records = new Map<string, StoredBikeProfile>()
  failNextWith: Error | null = null
  waitBeforeSave: Promise<void> | null = null
  onSaveWait: (() => void) | null = null
  failNextListWith: Error | null = null
  readonly calls: string[] = []

  async save(
    profile: BikeProfileDocument,
    expectedRevision: number | null,
    session: SupabaseSessionSnapshot,
  ): Promise<StoredBikeProfile> {
    this.calls.push('save:' + session.userId + ':' + profile.id)
    if (this.waitBeforeSave) {
      this.onSaveWait?.()
      await this.waitBeforeSave
    }
    if (session.userId !== accountA) throw new Error('Unexpected account token.')
    if (this.failNextWith) {
      const error = this.failNextWith
      this.failNextWith = null
      throw error
    }
    const current = this.records.get(profile.id)
    if (expectedRevision === null) {
      if (current) {
        throw new BikeProfileRevisionConflictError(profile.id, null, current.revision)
      }
      const stored = { profile: clone(profile), revision: 1, savedAt: fixedNow.toISOString() }
      this.records.set(profile.id, stored)
      return clone(stored)
    }
    if (!current || current.revision !== expectedRevision) {
      throw new BikeProfileRevisionConflictError(
        profile.id,
        expectedRevision,
        current?.revision ?? null,
      )
    }
    const stored = {
      profile: clone(profile),
      revision: expectedRevision + 1,
      savedAt: fixedNow.toISOString(),
    }
    this.records.set(profile.id, stored)
    return clone(stored)
  }

  async get(id: string, session: SupabaseSessionSnapshot): Promise<StoredBikeProfile | null> {
    this.calls.push('get:' + session.userId + ':' + id)
    const value = this.records.get(id)
    return value ? clone(value) : null
  }

  async list(session: SupabaseSessionSnapshot): Promise<readonly StoredBikeProfile[]> {
    this.calls.push('list:' + session.userId)
    if (session.userId !== accountA) throw new Error('Unexpected account token.')
    if (this.failNextListWith) {
      const error = this.failNextListWith
      this.failNextListWith = null
      throw error
    }
    return [...this.records.values()].map(clone)
  }

  async delete(
    id: string,
    expectedRevision: number,
    session: SupabaseSessionSnapshot,
  ): Promise<void> {
    this.calls.push('delete:' + session.userId + ':' + id)
    const current = this.records.get(id)
    if (!current || current.revision !== expectedRevision) {
      throw new BikeProfileRevisionConflictError(
        id,
        expectedRevision,
        current?.revision ?? null,
      )
    }
    this.records.delete(id)
  }
}

class FakeAnalysisRunGateway implements SyncAnalysisRunGateway {
  readonly records = new Map<string, StoredAnalysisRun>()
  readonly calls: string[] = []

  async create(
    run: KinematicAnalysisRunDocument,
    session: SupabaseSessionSnapshot,
  ): Promise<StoredAnalysisRun> {
    this.calls.push('create:' + session.userId + ':' + run.id)
    if (this.records.has(run.id)) throw new AnalysisRunAlreadyExistsError(run.id)
    const stored = { run: clone(run), savedAt: fixedNow.toISOString() }
    this.records.set(run.id, stored)
    return clone(stored)
  }

  async get(id: string, session: SupabaseSessionSnapshot): Promise<StoredAnalysisRun | null> {
    this.calls.push('get:' + session.userId + ':' + id)
    const value = this.records.get(id)
    return value ? clone(value) : null
  }

  async list(_profileId: undefined, session: SupabaseSessionSnapshot): Promise<readonly StoredAnalysisRun[]> {
    this.calls.push('list:' + session.userId)
    if (session.userId !== accountA) throw new Error('Unexpected account token.')
    return [...this.records.values()].map(clone)
  }

  async delete(id: string, session: SupabaseSessionSnapshot): Promise<void> {
    this.calls.push('delete:' + session.userId + ':' + id)
    this.records.delete(id)
  }
}

function sessionProviderFor(
  sessions: readonly (SupabaseSessionSnapshot | null | Error)[],
): SupabaseSessionProvider {
  let index = 0
  return {
    async getSession() {
      const result = sessions[Math.min(index, sessions.length - 1)] ?? null
      index += 1
      if (result instanceof Error) throw result
      return result
    },
  }
}

let repository: IndexedDbAccountWorkspaceRepository
let profiles: FakeBikeProfileGateway
let runs: FakeAnalysisRunGateway
let databaseName: string
let sequence = 0

beforeEach(() => {
  sequence += 1
  databaseName = 'mtb-suspension-lab-sync-coordinator-test-' + sequence
  let idSequence = 0
  repository = new IndexedDbAccountWorkspaceRepository({
    databaseName,
    idFactory: (prefix) => prefix + '-sync-test-' + (++idSequence),
  })
  profiles = new FakeBikeProfileGateway()
  runs = new FakeAnalysisRunGateway()
})

afterEach(async () => {
  await repository.close()
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(databaseName)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error ?? new Error('Unable to clean sync coordinator test database.'))
    request.onblocked = () => reject(new Error('Sync coordinator test database cleanup was blocked.'))
  })
})

function makeCoordinator(
  sessions: readonly (SupabaseSessionSnapshot | null | Error)[] = [sessionA],
  retryBaseMs = 2_000,
  crossTabSyncLock?: CrossTabSyncLockProvider,
) {
  return new AccountSyncCoordinator({
    accountId: accountA,
    sessionProvider: sessionProviderFor(sessions),
    bikeProfiles: profiles,
    analysisRuns: runs,
    workspace: repository,
    now: () => new Date(fixedNow),
    retryBaseMs,
    retryMaxMs: 60_000,
    ...(crossTabSyncLock ? { crossTabSyncLock } : {}),
  })
}

describe('AccountSyncCoordinator', () => {
  it('pulls complete private account snapshots into an empty device before reporting idle', async () => {
    const bike = makeProfile('pulled-device-bike', 'Pulled Device Bike')
    const run = makeRun('pulled-device-run', {
      ...bike,
      // The remote snapshot includes the bike, so this source reference is
      // valid and should be retained on the newly populated device.
    })
    profiles.records.set(bike.id, {
      profile: clone(bike),
      revision: 4,
      savedAt: fixedNow.toISOString(),
    })
    runs.records.set(run.id, {
      run: clone(run),
      savedAt: fixedNow.toISOString(),
    })

    const result = await makeCoordinator().run()

    expect(result).toMatchObject({
      pullSucceeded: true,
      pullError: null,
      pullSummary: {
        importedProfiles: 1,
        importedAnalysisRuns: 1,
        preservedLocalChanges: 0,
      },
      attempted: 0,
      pendingRemaining: 0,
    })
    expect(await repository.getBikeProfile(accountA, bike.id)).toMatchObject({
      profile: bike,
      sync: { state: 'synced', remoteRevision: 4 },
    })
    expect(await repository.getAnalysisRun(accountA, run.id)).toMatchObject({
      run,
      sync: { state: 'synced' },
    })
  })

  it('reports pull-detected remote absence as a conflict and keeps the local record', async () => {
    const bike = makeProfile('coordinator-remote-missing-bike')
    await repository.reconcileRemoteSnapshot(accountA, [{
      profile: bike,
      revision: 3,
      savedAt: fixedNow.toISOString(),
    }], [])

    const result = await makeCoordinator().run()

    expect(result).toMatchObject({
      pullSucceeded: true,
      attempted: 0,
      conflicts: 1,
      pullSummary: { detectedConflicts: 1, preservedLocalChanges: 1 },
    })
    expect((await repository.getBikeProfile(accountA, bike.id))?.profile).toEqual(bike)
    expect(await repository.listConflicts(accountA)).toMatchObject([{
      entityType: 'bike-profile',
      entityId: bike.id,
      remotePayload: null,
    }])
  })

  it('does not duplicate a remote-absence conflict when the same account is pulled again', async () => {
    const bike = makeProfile('coordinator-remote-missing-repeat-bike')
    await repository.reconcileRemoteSnapshot(accountA, [{
      profile: bike,
      revision: 3,
      savedAt: fixedNow.toISOString(),
    }], [])

    const first = await makeCoordinator().run()
    const firstConflicts = await repository.listConflicts(accountA)
    const repeated = await makeCoordinator().run()

    expect(first.conflicts).toBe(1)
    expect(firstConflicts).toHaveLength(1)
    expect(repeated).toMatchObject({
      pullSucceeded: true,
      attempted: 0,
      conflicts: 0,
      pullSummary: { detectedConflicts: 0 },
    })
    expect(await repository.listConflicts(accountA)).toEqual(firstConflicts)
    expect((await repository.getBikeProfile(accountA, bike.id))?.profile).toEqual(bike)
  })

  it('does not duplicate a same-revision Bike Profile integrity conflict on repeated pulls', async () => {
    const bike = makeProfile('coordinator-same-revision-repeat-bike')
    await repository.reconcileRemoteSnapshot(accountA, [{
      profile: bike,
      revision: 3,
      savedAt: fixedNow.toISOString(),
    }], [])
    profiles.records.set(bike.id, {
      profile: { ...bike, name: 'Different remote payload' },
      revision: 3,
      savedAt: fixedNow.toISOString(),
    })

    const first = await makeCoordinator().run()
    const firstConflicts = await repository.listConflicts(accountA)
    const repeated = await makeCoordinator().run()

    expect(first.conflicts).toBe(1)
    expect(firstConflicts).toMatchObject([{
      entityType: 'bike-profile',
      entityId: bike.id,
      baseRemoteRevision: 3,
      observedRemoteRevision: 3,
    }])
    expect(repeated.pullSucceeded).toBe(true)
    expect(repeated.pullSummary?.detectedConflicts).toBe(0)
    expect(await repository.listConflicts(accountA)).toEqual(firstConflicts)
    expect((await repository.getBikeProfile(accountA, bike.id))?.profile).toEqual(bike)
  })

  it('does not duplicate an immutable AnalysisRun mismatch conflict on repeated pulls', async () => {
    const bike = makeProfile('coordinator-analysis-conflict-source')
    const run = makeRun('coordinator-analysis-conflict-repeat-run', bike)
    await repository.reconcileRemoteSnapshot(accountA, [], [{
      run,
      savedAt: fixedNow.toISOString(),
    }])
    runs.records.set(run.id, {
      run: { ...run, name: 'Different remote immutable snapshot' },
      savedAt: fixedNow.toISOString(),
    })

    const first = await makeCoordinator().run()
    const firstConflicts = await repository.listConflicts(accountA)
    const repeated = await makeCoordinator().run()

    expect(first.conflicts).toBe(1)
    expect(firstConflicts).toMatchObject([{
      entityType: 'analysis-run',
      entityId: run.id,
      localPayload: run,
      remotePayload: { name: 'Different remote immutable snapshot' },
    }])
    expect(repeated.pullSucceeded).toBe(true)
    expect(repeated.pullSummary?.detectedConflicts).toBe(0)
    expect(await repository.listConflicts(accountA)).toEqual(firstConflicts)
    expect((await repository.getAnalysisRun(accountA, run.id))?.run).toEqual(run)
  })

  it('pulls remote profile revisions into synced local cache before push work', async () => {
    const first = makeProfile('pulled-update-bike', 'Remote Revision 1')
    await repository.reconcileRemoteSnapshot(accountA, [{
      profile: first,
      revision: 1,
      savedAt: fixedNow.toISOString(),
    }], [])
    profiles.records.set(first.id, {
      profile: { ...first, name: 'Remote Revision 2', updatedAt: '2026-12-24T00:00:00.000Z' },
      revision: 2,
      savedAt: '2026-12-24T00:00:00.000Z',
    })

    const result = await makeCoordinator().run()

    expect(result.pullSucceeded).toBe(true)
    expect(result.pullSummary?.updatedProfiles).toBe(1)
    expect(await repository.getBikeProfile(accountA, first.id)).toMatchObject({
      profile: { name: 'Remote Revision 2' },
      revision: 2,
      sync: { state: 'synced', remoteRevision: 2 },
    })
  })

  it('does not push queued work when the remote pull fails', async () => {
    const bike = makeProfile('pull-failure-bike')
    await repository.saveBikeProfile(bike, null, accountA)
    profiles.failNextListWith = new SupabaseTransportError(
      'Remote snapshot unavailable.',
      new Error('network down'),
    )

    const result = await makeCoordinator().run()

    expect(result).toMatchObject({
      pullSucceeded: false,
      pullError: 'Remote snapshot unavailable.',
      attempted: 0,
      transientFailures: 1,
    })
    expect(profiles.calls).toEqual(['list:account-a'])
    expect(await repository.listOutbox(accountA)).toHaveLength(1)
    expect((await repository.getSyncMetadata(accountA, 'bike-profile', bike.id))?.state)
      .toBe('pending-upload')
  })

  it('pushes profile create, AnalysisRun create/delete and profile delete in dependency order', async () => {
    const bike = makeProfile()
    const saved = await repository.saveBikeProfile(bike, null, accountA)
    const run = makeRun('sync-analysis-a', bike)
    await repository.createAnalysisRun(run, accountA)
    await repository.deleteAnalysisRun(accountA, run.id)
    await repository.deleteBikeProfile(accountA, bike.id, saved.revision)

    const result = await makeCoordinator().run()

    expect(result).toMatchObject({
      accountId: accountA,
      attempted: 4,
      acknowledged: 4,
      recoveredIdempotentWrites: 0,
      conflicts: 0,
      blocked: 0,
      transientFailures: 0,
      authenticationRequired: false,
      readyRemaining: 0,
    })
    expect(profiles.records.has(bike.id)).toBe(false)
    expect(runs.records.has(run.id)).toBe(false)
    expect(await repository.getBikeProfile(accountA, bike.id)).toBeNull()
    expect(await repository.getAnalysisRun(accountA, run.id)).toBeNull()
    expect(profiles.calls.map((item) => item.split(':')[0]).filter((item) => item !== 'list'))
      .toEqual(['save', 'delete'])
    expect(runs.calls.map((item) => item.split(':')[0]).filter((item) => item !== 'list'))
      .toEqual(['create', 'delete'])
  })

  it('recovers a profile create whose remote write succeeded before the local acknowledgement', async () => {
    const bike = makeProfile('crash-recovery-bike')
    await repository.saveBikeProfile(bike, null, accountA)
    profiles.records.set(bike.id, {
      profile: clone(bike),
      revision: 1,
      savedAt: fixedNow.toISOString(),
    })

    const result = await makeCoordinator().run()

    expect(result.acknowledged).toBe(1)
    expect(result.recoveredIdempotentWrites).toBe(1)
    expect(result.conflicts).toBe(0)
    expect(await repository.listOutbox(accountA)).toEqual([])
    expect((await repository.getSyncMetadata(accountA, 'bike-profile', bike.id))?.remoteRevision)
      .toBe(1)
  })

  it('recovers an immutable AnalysisRun create after a duplicate-ID retry when snapshots match', async () => {
    const bike = makeProfile('recovery-source-bike')
    const saved = await repository.saveBikeProfile(bike, null, accountA)
    const createProfile = (await repository.listOutbox(accountA))[0]
    await profiles.save(bike, null, sessionA)
    await repository.acknowledgeProfileUpsert(accountA, createProfile.operationId, 1)

    const run = makeRun('crash-recovery-analysis', bike)
    await repository.createAnalysisRun(run, accountA)
    runs.records.set(run.id, { run: clone(run), savedAt: fixedNow.toISOString() })

    const result = await makeCoordinator().run()

    expect(result.acknowledged).toBe(1)
    expect(result.recoveredIdempotentWrites).toBe(1)
    expect(await repository.listOutbox(accountA)).toEqual([])
    expect((await repository.getSyncMetadata(accountA, 'analysis-run', run.id))?.state)
      .toBe('synced')
    expect(saved.revision).toBe(1)
  })

  it('preserves a local profile and marks a true remote content conflict without overwriting', async () => {
    const local = makeProfile('conflicting-bike', 'Local edited copy')
    await repository.saveBikeProfile(local, null, accountA)
    const remote = makeProfile('conflicting-bike', 'Different remote copy')
    profiles.records.set(remote.id, {
      profile: remote,
      revision: 4,
      savedAt: fixedNow.toISOString(),
    })

    const result = await makeCoordinator().run()

    expect(result.conflicts).toBe(1)
    expect(result.acknowledged).toBe(0)
    expect((await repository.getBikeProfile(accountA, local.id))?.profile.name)
      .toBe('Local edited copy')
    expect((await repository.getSyncMetadata(accountA, 'bike-profile', local.id))?.state)
      .toBe('conflict')
    expect(profiles.records.get(remote.id)?.profile.name).toBe('Different remote copy')
    expect(result.readyRemaining).toBe(0)
    expect(result.pendingRemaining).toBe(1)
    await expect(repository.listConflicts(accountA)).resolves.toMatchObject([{
      entityType: 'bike-profile',
      entityId: local.id,
      operationId: expect.any(String),
      baseRemoteRevision: null,
      observedRemoteRevision: 4,
      localPayload: { name: 'Local edited copy' },
      remotePayload: { name: 'Different remote copy' },
      resolutionState: 'unresolved',
    }])
  })

  it('records a new conflict if the remote Bike Profile changes after merge but before the CAS upload', async () => {
    const bikeId = 'merge-cas-race-bike'
    const local = {
      ...makeProfile(bikeId, 'Local geometry'),
      identity: { ...syntheticSinglePivotProfile.identity, manufacturer: 'Local manufacturer' },
    }
    const remote = {
      ...makeProfile(bikeId, 'Remote geometry'),
      identity: { ...syntheticSinglePivotProfile.identity, manufacturer: 'Remote manufacturer' },
    }
    profiles.records.set(remote.id, {
      profile: remote,
      revision: 4,
      savedAt: fixedNow.toISOString(),
    })
    await repository.saveBikeProfile(local, null, accountA)

    const firstSync = await makeCoordinator().run()
    expect(firstSync.conflicts).toBe(1)
    const [originalConflict] = await repository.listConflicts(accountA)
    expect(originalConflict).toMatchObject({
      localPayload: local,
      remotePayload: remote,
      observedRemoteRevision: 4,
    })

    const merge = mergeBikeProfileConflict(local, remote, {
      '/identity/manufacturer': 'local',
      '/name': 'local',
    }, fixedNow.toISOString())
    if (!merge.ok) throw new Error(merge.issues.map((issue) => issue.message).join('; '))
    await repository.resolveConflict(accountA, originalConflict.conflictId, 'merge', merge.profile)
    expect((await repository.listOutbox(accountA))[0]).toMatchObject({
      entityId: bikeId,
      baseRemoteRevision: 4,
      payload: merge.profile,
    })

    let releaseSave!: () => void
    const saveGate = new Promise<void>((resolve) => { releaseSave = resolve })
    let notifySaveEntered!: () => void
    const saveEntered = new Promise<void>((resolve) => { notifySaveEntered = resolve })
    profiles.waitBeforeSave = saveGate
    profiles.onSaveWait = notifySaveEntered

    const secondSyncPromise = makeCoordinator().run()
    await saveEntered

    const newerRemote = {
      ...remote,
      name: 'Remote geometry changed after the merge review',
      updatedAt: '2026-12-23T12:01:00.000Z',
    }
    profiles.records.set(remote.id, {
      profile: newerRemote,
      revision: 5,
      savedAt: newerRemote.updatedAt,
    })
    profiles.onSaveWait = null
    releaseSave()

    const secondSync = await secondSyncPromise
    expect(secondSync.conflicts).toBe(1)
    expect(secondSync.acknowledged).toBe(0)
    expect(secondSync.pendingRemaining).toBe(1)
    expect(profiles.records.get(remote.id)).toMatchObject({
      profile: newerRemote,
      revision: 5,
    })
    expect((await repository.getBikeProfile(accountA, bikeId))?.profile).toEqual(merge.profile)
    expect((await repository.getSyncMetadata(accountA, 'bike-profile', bikeId))?.state)
      .toBe('conflict')
    expect(await repository.listConflictHistory(accountA)).toMatchObject([{
      conflictId: originalConflict.conflictId,
      resolutionState: 'resolved',
      resolution: { action: 'merge', resultingEntityId: bikeId },
    }, {
      entityType: 'bike-profile',
      entityId: bikeId,
      baseRemoteRevision: 4,
      observedRemoteRevision: 5,
      localPayload: merge.profile,
      remotePayload: newerRemote,
      resolutionState: 'unresolved',
    }])
    expect(await repository.listConflicts(accountA)).toMatchObject([{
      entityId: bikeId,
      resolutionState: 'unresolved',
      observedRemoteRevision: 5,
    }])
    // Conflicted work remains durable, but the ready queue must not send it.
    expect(await repository.listOutbox(accountA)).toEqual([])
    expect(await repository.listAllOutbox(accountA)).toMatchObject([{
      entityId: bikeId,
      baseRemoteRevision: 4,
      lastError: { code: 'sync-conflict' },
      payload: merge.profile,
    }])
  })

  it('preserves conflicting immutable AnalysisRun snapshots for explicit reconciliation', async () => {
    const bike = makeProfile('analysis-conflict-bike')
    await repository.saveBikeProfile(bike, null, accountA)
    await makeCoordinator().run()

    const localRun = makeRun('conflicting-analysis-run', bike)
    await repository.createAnalysisRun(localRun, accountA)
    const remoteRun: KinematicAnalysisRunDocument = {
      ...localRun,
      name: 'Remote immutable snapshot',
    }
    runs.records.set(remoteRun.id, {
      run: remoteRun,
      savedAt: fixedNow.toISOString(),
    })

    const result = await makeCoordinator().run()
    expect(result.conflicts).toBe(1)
    expect(await repository.getAnalysisRun(accountA, localRun.id)).not.toBeNull()
    expect((await repository.getSyncMetadata(accountA, 'analysis-run', localRun.id))?.state)
      .toBe('conflict')
    await expect(repository.listConflicts(accountA)).resolves.toMatchObject([{
      entityType: 'analysis-run',
      entityId: localRun.id,
      baseRemoteRevision: null,
      observedRemoteRevision: null,
      localPayload: { name: localRun.name },
      remotePayload: { name: 'Remote immutable snapshot' },
      resolutionState: 'unresolved',
    }])
  })

  it('stores a bounded retry timestamp for transient network failures', async () => {
    const bike = makeProfile('retry-bike')
    await repository.saveBikeProfile(bike, null, accountA)
    profiles.failNextWith = new SupabaseTransportError('Temporary network failure.', new Error('offline'))

    const result = await makeCoordinator().run()

    expect(result.transientFailures).toBe(1)
    expect(result.acknowledged).toBe(0)
    expect(result.readyRemaining).toBe(0)
    const queued = (await repository.listOutbox(accountA, {
      readyAt: new Date(fixedNow.getTime() + 2_000).toISOString(),
    }))[0]
    expect(queued.nextAttemptAt).toBe('2026-12-23T12:00:02.000Z')
    expect(queued.attemptCount).toBe(1)
  })

  it('retries server throttling and 5xx responses but blocks forbidden writes', async () => {
    const throttled = makeProfile('throttled-bike')
    await repository.saveBikeProfile(throttled, null, accountA)
    profiles.failNextWith = new SupabaseRestError(503, 'service_unavailable', 'Service unavailable.', null)

    const serverResult = await makeCoordinator().run()
    expect(serverResult.transientFailures).toBe(1)
    expect(serverResult.blocked).toBe(0)
    expect(await repository.listOutbox(accountA, {
      readyAt: new Date(fixedNow.getTime() + 2_000).toISOString(),
    })).toHaveLength(1)
  })

  it('does not endlessly retry an authorization denial as a transport failure', async () => {
    const bike = makeProfile('forbidden-bike')
    await repository.saveBikeProfile(bike, null, accountA)
    profiles.failNextWith = new SupabaseRestError(403, '42501', 'Permission denied.', null)

    const result = await makeCoordinator().run()
    expect(result).toMatchObject({
      attempted: 1,
      acknowledged: 0,
      transientFailures: 0,
      blocked: 1,
      authenticationRequired: false,
    })
    expect(await repository.getSyncMetadata(accountA, 'bike-profile', bike.id))
      .toMatchObject({ state: 'blocked', lastError: { code: '42501' } })
  })

  it('pauses without changing the outbox when the user is signed out', async () => {
    const bike = makeProfile('signed-out-bike')
    await repository.saveBikeProfile(bike, null, accountA)

    const result = await makeCoordinator([null]).run()

    expect(result.authenticationRequired).toBe(true)
    expect(result.attempted).toBe(0)
    expect(await repository.listOutbox(accountA)).toHaveLength(1)
    expect((await repository.getSyncMetadata(accountA, 'bike-profile', bike.id))?.state)
      .toBe('pending-upload')
  })

  it('classifies a transient Auth session lookup failure before pull without changing the outbox', async () => {
    const bike = makeProfile('auth-refresh-before-pull')
    await repository.saveBikeProfile(bike, null, accountA)

    const result = await makeCoordinator([
      new TypeError('Failed to fetch'),
    ]).run()

    expect(result).toMatchObject({
      pullSucceeded: false,
      pullError: 'Failed to fetch',
      attempted: 0,
      transientFailures: 1,
      blocked: 0,
      authenticationRequired: false,
    })
    expect(profiles.calls).toEqual([])
    expect(await repository.listOutbox(accountA)).toHaveLength(1)
    expect((await repository.getSyncMetadata(accountA, 'bike-profile', bike.id))?.state)
      .toBe('pending-upload')
  })

  it('defers the current operation when Auth refresh fails before a push', async () => {
    const bike = makeProfile('auth-refresh-before-push')
    await repository.saveBikeProfile(bike, null, accountA)

    const result = await makeCoordinator([
      sessionA, // successful pull session
      new TypeError('Failed to fetch'), // refresh before the first push
    ]).run()

    expect(result).toMatchObject({
      pullSucceeded: true,
      attempted: 0,
      acknowledged: 0,
      transientFailures: 1,
      blocked: 0,
      authenticationRequired: false,
      readyRemaining: 0,
      pendingRemaining: 1,
    })
    const [queued] = await repository.listOutbox(accountA, {
      readyAt: new Date(fixedNow.getTime() + 2_000).toISOString(),
    })
    expect(queued).toMatchObject({
      entityId: bike.id,
      attemptCount: 1,
      nextAttemptAt: '2026-12-23T12:00:02.000Z',
      lastError: { code: 'TypeError', message: 'Failed to fetch' },
    })
    expect(profiles.calls).toEqual(['list:account-a'])
    expect(profiles.records.has(bike.id)).toBe(false)
    expect((await repository.getSyncMetadata(accountA, 'bike-profile', bike.id))?.state)
      .toBe('pending-upload')
  })

  it('pauses before push and preserves the outbox when Auth reports an expired session', async () => {
    const bike = makeProfile('auth-expired-before-push')
    await repository.saveBikeProfile(bike, null, accountA)

    const result = await makeCoordinator([
      sessionA,
      new SupabaseRestError(401, 'invalid_token', 'Session expired.', null),
    ]).run()

    expect(result).toMatchObject({
      pullSucceeded: true,
      attempted: 0,
      acknowledged: 0,
      transientFailures: 0,
      authenticationRequired: true,
      pendingRemaining: 1,
    })
    expect(await repository.listOutbox(accountA)).toHaveLength(1)
    expect((await repository.getSyncMetadata(accountA, 'bike-profile', bike.id))?.state)
      .toBe('pending-upload')
    expect(profiles.records.has(bike.id)).toBe(false)
  })

  it('treats an expired refresh token as a sign-in requirement, not a blocked write', async () => {
    const bike = makeProfile('expired-refresh-token')
    await repository.saveBikeProfile(bike, null, accountA)
    const refreshError = Object.assign(
      new Error('Invalid Refresh Token: Already Used'),
      {
        name: 'AuthApiError',
        status: 400,
        code: 'refresh_token_already_used',
      },
    )

    const result = await makeCoordinator([
      sessionA,
      refreshError,
    ]).run()

    expect(result).toMatchObject({
      pullSucceeded: true,
      attempted: 0,
      acknowledged: 0,
      authenticationRequired: true,
      transientFailures: 0,
      blocked: 0,
      pendingRemaining: 1,
    })
    expect(await repository.listOutbox(accountA)).toHaveLength(1)
    expect((await repository.getSyncMetadata(accountA, 'bike-profile', bike.id))?.state)
      .toBe('pending-upload')
    expect(profiles.records.has(bike.id)).toBe(false)
  })

  it('refuses an account switch before sending queued data under another account', async () => {
    const bike = makeProfile('account-switch-bike')
    await repository.saveBikeProfile(bike, null, accountA)

    await expect(makeCoordinator([{
      accessToken: 'account-b-token',
      userId: accountB,
    }]).run()).rejects.toBeInstanceOf(SupabaseAccountMismatchError)

    expect(profiles.calls).toEqual([])
    expect(await repository.listOutbox(accountA)).toHaveLength(1)
  })

  it('re-checks account identity between operations and does not send later data after a switch', async () => {
    const first = makeProfile('account-switch-first')
    const second = makeProfile('account-switch-second')
    await repository.saveBikeProfile(first, null, accountA)
    await repository.saveBikeProfile(second, null, accountA)

    const coordinator = makeCoordinator([
      sessionA, // initial pull
      sessionA, // first push
      { accessToken: 'account-b-token', userId: accountB }, // next operation must stop
    ])
    await expect(coordinator.run()).rejects.toBeInstanceOf(SupabaseAccountMismatchError)

    expect(profiles.calls).toEqual([
      'list:account-a',
      'save:account-a:account-switch-first',
    ])
    expect(profiles.records.has(first.id)).toBe(true)
    expect(profiles.records.has(second.id)).toBe(false)
    expect(await repository.listOutbox(accountA)).toHaveLength(1)
  })

  it('blocks a second independent coordinator while another tab owns the shared sync lock', async () => {
    const bike = makeProfile('cross-tab-lock-bike')
    await repository.saveBikeProfile(bike, null, accountA)

    let held = false
    const sharedLock: CrossTabSyncLockProvider = {
      async runExclusive<T>(operation: () => Promise<T>): Promise<T> {
        if (held) throw new CrossTabSyncLockBusyError()
        held = true
        try {
          return await operation()
        } finally {
          held = false
        }
      },
    }
    const gate: { release: () => void } = { release: () => {} }
    profiles.waitBeforeSave = new Promise<void>((resolve) => { gate.release = resolve })
    let signalStarted!: () => void
    const started = new Promise<void>((resolve) => { signalStarted = resolve })
    profiles.onSaveWait = signalStarted
    const first = makeCoordinator([sessionA], 2_000, sharedLock)
    const second = makeCoordinator([sessionA], 2_000, sharedLock)

    const firstRun = first.run()
    await started
    await expect(second.run()).rejects.toBeInstanceOf(AccountSyncAlreadyRunningError)
    expect(profiles.calls.filter((call) => call.startsWith('save:'))).toHaveLength(1)
    expect(await repository.listOutbox(accountA)).toHaveLength(1)

    gate.release()
    const result = await firstRun
    expect(result.acknowledged).toBe(1)
    expect(await repository.listOutbox(accountA)).toHaveLength(0)
  })

  it('throws when another run is started on the same coordinator concurrently', async () => {
    const bike = makeProfile('single-flight-bike')
    await repository.saveBikeProfile(bike, null, accountA)

    const gate: { release: () => void } = { release: () => {} }
    profiles.waitBeforeSave = new Promise<void>((resolve) => {
      gate.release = resolve
    })
    const coordinator = makeCoordinator()
    const firstRun = coordinator.run()
    await expect(coordinator.run()).rejects.toBeInstanceOf(AccountSyncAlreadyRunningError)
    gate.release()
    await firstRun
  })
})
