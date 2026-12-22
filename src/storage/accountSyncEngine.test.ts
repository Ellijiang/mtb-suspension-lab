import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createKinematicAnalysisRun,
} from '../domain/analysisRun'
import type { KinematicAnalysisRunDocument } from '../domain/analysisRun'
import { syntheticSinglePivotProfile } from '../domain/fixtures/syntheticBikeProfiles'
import {
  AnalysisRunAlreadyExistsError,
} from './analysisRunRepository'
import type { StoredAnalysisRun } from './analysisRunRepository'
import { BikeProfileRevisionConflictError } from './bikeProfileRepository'
import type { StoredBikeProfile } from './bikeProfileRepository'
import { IndexedDbAccountWorkspaceRepository } from './indexedDbAccountWorkspaceRepository'
import {
  AccountSyncEngine,
} from './accountSyncEngine'
import type { SupabaseSessionProvider, SupabaseSessionSnapshot } from './supabaseRestClient'
import {
  SupabaseRestError,
  SupabaseTransportError,
} from './supabaseRestClient'

const accountA = '123e4567-e89b-12d3-a456-426614174000'
const nowValue = Date.parse('2026-12-23T12:00:00.000Z')
const databaseName = 'mtb-suspension-lab-sync-engine-test'
const fixedSession: SupabaseSessionSnapshot = {
  accessToken: 'account-a-jwt',
  userId: accountA,
}

function makeProfile(id: string, name: string) {
  return {
    ...syntheticSinglePivotProfile,
    id,
    name,
    updatedAt: '2026-12-23T11:00:00.000Z',
  }
}

function makeRun(profile: ReturnType<typeof makeProfile>, id: string): KinematicAnalysisRunDocument {
  const result = createKinematicAnalysisRun(profile, 1, 'config-m-low', {
    id,
    name: 'Sync engine test ' + id,
    solverRevision: 'a'.repeat(40),
    sweepDegrees: 10,
    sampleCount: 101,
    createdAt: '2026-12-23T11:30:00.000Z',
  })
  if (!result.ok) throw new Error(result.issues.join('; '))
  return result.run
}

function createRemote() {
  const profiles = new Map<string, StoredBikeProfile>()
  const runs = new Map<string, StoredAnalysisRun>()
  const calls: string[] = []
  let nextProfileSaveError: Error | null = null

  const bikeProfiles = {
    async save(profile: StoredBikeProfile['profile'], expectedRevision: number | null) {
      calls.push('profile.save:' + profile.id)
      if (nextProfileSaveError) {
        const error = nextProfileSaveError
        nextProfileSaveError = null
        throw error
      }
      const current = profiles.get(profile.id) ?? null
      if (expectedRevision === null) {
        if (current) throw new BikeProfileRevisionConflictError(profile.id, null, current.revision)
        const stored = { profile, revision: 1, savedAt: new Date(nowValue).toISOString() }
        profiles.set(profile.id, stored)
        return stored
      }
      if (!current || current.revision !== expectedRevision) {
        throw new BikeProfileRevisionConflictError(
          profile.id,
          expectedRevision,
          current?.revision ?? null,
        )
      }
      const stored = {
        profile,
        revision: current.revision + 1,
        savedAt: new Date(nowValue + 1000).toISOString(),
      }
      profiles.set(profile.id, stored)
      return stored
    },
    async get(id: string) {
      calls.push('profile.get:' + id)
      return profiles.get(id) ?? null
    },
    async delete(id: string, expectedRevision: number) {
      calls.push('profile.delete:' + id)
      const current = profiles.get(id) ?? null
      if (!current || current.revision !== expectedRevision) {
        throw new BikeProfileRevisionConflictError(id, expectedRevision, current?.revision ?? null)
      }
      profiles.delete(id)
    },
  }

  const analysisRuns = {
    async create(run: KinematicAnalysisRunDocument) {
      calls.push('analysis.create:' + run.id)
      if (runs.has(run.id)) throw new AnalysisRunAlreadyExistsError(run.id)
      const stored = { run, savedAt: new Date(nowValue).toISOString() }
      runs.set(run.id, stored)
      return stored
    },
    async get(id: string) {
      calls.push('analysis.get:' + id)
      return runs.get(id) ?? null
    },
    async delete(id: string) {
      calls.push('analysis.delete:' + id)
      runs.delete(id)
    },
  }

  return {
    bikeProfiles,
    analysisRuns,
    calls,
    profiles,
    runs,
    failNextProfileSave(error: Error) { nextProfileSaveError = error },
    seedProfile(record: StoredBikeProfile) { profiles.set(record.profile.id, record) },
    seedRun(record: StoredAnalysisRun) { runs.set(record.run.id, record) },
  }
}

let workspace: IndexedDbAccountWorkspaceRepository
let remote: ReturnType<typeof createRemote>
let sessionProvider: SupabaseSessionProvider
let currentNow: number
let engine: AccountSyncEngine

function createEngine(overrides: {
  readonly session?: SupabaseSessionProvider
  readonly baseRetryDelayMs?: number
} = {}) {
  engine = new AccountSyncEngine({
    accountId: accountA,
    sessionProvider: overrides.session ?? sessionProvider,
    workspace,
    bikeProfiles: remote.bikeProfiles,
    analysisRuns: remote.analysisRuns,
    now: () => currentNow,
    baseRetryDelayMs: overrides.baseRetryDelayMs ?? 1000,
    maxRetryDelayMs: 60_000,
  })
  return engine
}

beforeEach(() => {
  currentNow = nowValue
  workspace = new IndexedDbAccountWorkspaceRepository({
    databaseName,
    idFactory: (() => {
      let index = 0
      return (prefix) => prefix + '-engine-' + (++index)
    })(),
  })
  remote = createRemote()
  sessionProvider = { getSession: async () => fixedSession }
  createEngine()
})

afterEach(async () => {
  await workspace.close()
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(databaseName)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error ?? new Error('Unable to clean sync engine database.'))
    request.onblocked = () => reject(new Error('Sync engine database cleanup was blocked.'))
  })
})

describe('AccountSyncEngine', () => {
  it('pushes a Bike Profile and acknowledges its remote revision', async () => {
    const bike = makeProfile('engine-create-bike', 'Engine Create Bike')
    await workspace.saveBikeProfile(bike, null, accountA)

    const result = await engine.sync()
    expect(result).toMatchObject({
      processed: 1,
      acknowledged: 1,
      transientFailures: 0,
      conflicts: 0,
      pending: 0,
      pauseReason: null,
    })
    expect(remote.profiles.get(bike.id)?.revision).toBe(1)
    expect(await workspace.getSyncMetadata(accountA, 'bike-profile', bike.id))
      .toMatchObject({ state: 'synced', remoteRevision: 1 })
  })

  it('re-reads the outbox after profile acknowledgement and uploads dependent AnalysisRuns', async () => {
    const bike = makeProfile('engine-source-bike', 'Engine Source Bike')
    const run = makeRun(bike, 'engine-dependent-run')
    await workspace.saveBikeProfile(bike, null, accountA)
    await workspace.createAnalysisRun(run, accountA)

    const result = await engine.sync({ maxOperations: 10 })
    expect(result).toMatchObject({ processed: 2, acknowledged: 2, pending: 0 })
    expect(remote.calls).toEqual([
      'profile.save:' + bike.id,
      'analysis.create:' + run.id,
    ])
    expect(await workspace.getSyncMetadata(accountA, 'analysis-run', run.id))
      .toMatchObject({ state: 'synced' })
  })

  it('uploads a dependent AnalysisRun before deleting its source Bike Profile', async () => {
    const bike = makeProfile('engine-delete-source', 'Delete Source')
    const run = makeRun(bike, 'engine-delete-dependent-run')
    const local = await workspace.saveBikeProfile(bike, null, accountA)
    await workspace.createAnalysisRun(run, accountA)
    await workspace.deleteBikeProfile(accountA, bike.id, local.revision)

    const result = await engine.sync({ maxOperations: 10 })
    expect(result).toMatchObject({ processed: 3, acknowledged: 3, pending: 0 })
    expect(remote.calls).toEqual([
      'profile.save:' + bike.id,
      'analysis.create:' + run.id,
      'profile.delete:' + bike.id,
    ])
    expect(remote.profiles.has(bike.id)).toBe(false)
    expect(remote.runs.has(run.id)).toBe(true)
  })

  it('treats an identical remote profile after an unacknowledged create as idempotent success', async () => {
    const bike = makeProfile('engine-idempotent-bike', 'Idempotent Bike')
    remote.seedProfile({
      profile: bike,
      revision: 1,
      savedAt: new Date(nowValue).toISOString(),
    })
    await workspace.saveBikeProfile(bike, null, accountA)

    const result = await engine.sync()
    expect(result).toMatchObject({
      acknowledged: 1,
      idempotentAcknowledgements: 1,
      conflicts: 0,
      pending: 0,
    })
    expect(remote.calls).toEqual([
      'profile.save:' + bike.id,
      'profile.get:' + bike.id,
    ])
  })

  it('preserves both sides and marks a remote geometry divergence as conflict', async () => {
    const localBike = makeProfile('engine-conflict-bike', 'Local Geometry')
    const remoteBike = makeProfile('engine-conflict-bike', 'Remote Geometry')
    remote.seedProfile({
      profile: remoteBike,
      revision: 7,
      savedAt: new Date(nowValue).toISOString(),
    })
    await workspace.saveBikeProfile(localBike, null, accountA)

    const result = await engine.sync()
    expect(result).toMatchObject({ conflicts: 1, acknowledged: 0, pending: 0 })
    expect((await workspace.getSyncMetadata(accountA, 'bike-profile', localBike.id))?.state)
      .toBe('conflict')
    expect((await workspace.getBikeProfile(accountA, localBike.id))?.profile.name)
      .toBe('Local Geometry')
    expect(remote.profiles.get(localBike.id)?.profile.name).toBe('Remote Geometry')
  })

  it('retries network failures with bounded backoff and keeps local work durable', async () => {
    const bike = makeProfile('engine-retry-bike', 'Retry Bike')
    await workspace.saveBikeProfile(bike, null, accountA)
    remote.failNextProfileSave(new SupabaseTransportError('network offline', new Error('offline')))

    const result = await engine.sync()
    expect(result).toMatchObject({
      processed: 1,
      transientFailures: 1,
      acknowledged: 0,
      moreWork: true,
    })
    const due = (await workspace.listOutbox(accountA, {
      readyAt: new Date(currentNow).toISOString(),
    }))
    expect(due).toHaveLength(0)
    const later = await workspace.listOutbox(accountA, {
      readyAt: new Date(currentNow + 2000).toISOString(),
    })
    expect(later).toHaveLength(1)
    expect(later[0].attemptCount).toBe(1)

    currentNow += 2_000
    const retryResult = await engine.sync()
    expect(retryResult).toMatchObject({ acknowledged: 1, pending: 0 })
    expect(remote.profiles.has(bike.id)).toBe(true)
  })

  it('counts dependency-blocked AnalysisRuns while their source profile upload is retry-delayed', async () => {
    const bike = makeProfile('engine-pending-source-bike', 'Pending Source Bike')
    const run = makeRun(bike, 'engine-pending-dependent-run')
    await workspace.saveBikeProfile(bike, null, accountA)
    await workspace.createAnalysisRun(run, accountA)
    remote.failNextProfileSave(new SupabaseTransportError('network offline', new Error('offline')))

    const result = await engine.sync()
    expect(result).toMatchObject({
      processed: 1,
      transientFailures: 1,
      pending: 2,
      moreWork: true,
    })
    expect(await workspace.listAllOutbox(accountA)).toHaveLength(2)
    expect(await workspace.listOutbox(accountA)).toHaveLength(0)
  })

  it('pauses without modifying the outbox when signed out or the active account changes', async () => {
    const bike = makeProfile('engine-account-switch-bike', 'Account Switch')
    await workspace.saveBikeProfile(bike, null, accountA)
    createEngine({ session: { getSession: async () => null } })

    const signedOut = await engine.sync()
    expect(signedOut.pauseReason).toBe('signed-out')
    expect(await workspace.listOutbox(accountA)).toHaveLength(1)

    createEngine({
      session: {
        getSession: async () => ({
          accessToken: 'account-b-jwt',
          userId: 'another-account',
        }),
      },
    })
    const switched = await engine.sync()
    expect(switched.pauseReason).toBe('account-session-mismatch')
    expect(remote.calls).toHaveLength(0)
    expect(await workspace.listOutbox(accountA)).toHaveLength(1)
  })

  it('pauses for expired auth and leaves the queued operation untouched', async () => {
    const bike = makeProfile('engine-auth-expired-bike', 'Auth Expired')
    await workspace.saveBikeProfile(bike, null, accountA)
    remote.failNextProfileSave(new SupabaseRestError(
      401,
      'invalid_token',
      'JWT expired',
      null,
    ))

    const result = await engine.sync()
    expect(result.pauseReason).toBe('authentication-required')
    expect(await workspace.listOutbox(accountA)).toHaveLength(1)
    expect((await workspace.getSyncMetadata(accountA, 'bike-profile', bike.id))?.state)
      .toBe('pending-upload')
  })
})
