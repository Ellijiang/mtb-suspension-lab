import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createKinematicAnalysisRun } from '../domain/analysisRun'
import type { KinematicAnalysisRunDocument } from '../domain/analysisRun'
import { syntheticSinglePivotProfile } from '../domain/fixtures/syntheticBikeProfiles'
import type { BikeProfileDocument } from '../domain/bikeProfile'
import {
  AnalysisRunAlreadyExistsError,
  type AnalysisRunRepository,
  type StoredAnalysisRun,
} from './analysisRunRepository'
import {
  BikeProfileRevisionConflictError,
  type BikeProfileRepository,
  type StoredBikeProfile,
} from './bikeProfileRepository'
import {
  SupabaseRestError,
} from './supabaseRestClient'
import { IndexedDbAccountWorkspaceRepository } from './indexedDbAccountWorkspaceRepository'
import { BikeGarageSyncWorker } from './bikeGarageSyncWorker'

const account = '123e4567-e89b-12d3-a456-426614174000'
const baseTime = Date.parse('2026-12-23T10:00:00.000Z')
const profile = (id: string, name: string): BikeProfileDocument => ({
  ...syntheticSinglePivotProfile,
  id,
  name,
  updatedAt: '2026-12-23T09:00:00.000Z',
})

function makeRun(id: string, source: BikeProfileDocument): KinematicAnalysisRunDocument {
  const result = createKinematicAnalysisRun(source, 1, 'config-m-low', {
    id,
    name: 'Sync worker test ' + id,
    solverRevision: 'a'.repeat(40),
    sweepDegrees: 10,
    sampleCount: 101,
    createdAt: '2026-12-23T09:30:00.000Z',
  })
  if (!result.ok) throw new Error(result.issues.join('; '))
  return result.run
}

function detachRun(run: KinematicAnalysisRunDocument): KinematicAnalysisRunDocument {
  return {
    ...run,
    source: {
      profileId: null,
      profileRevision: null,
      profileName: 'Detached study',
    },
  }
}

function createRemoteRepositories() {
  const bikes = new Map<string, StoredBikeProfile>()
  const runs = new Map<string, StoredAnalysisRun>()
  const calls: string[] = []
  let failNextProfileSave: unknown = null
  let failProfileDelete: unknown = null
  let failAnalysisCreate: unknown = null

  const bikeProfiles: BikeProfileRepository = {
    async save(value, expectedRevision) {
      calls.push('bike:save:' + value.id + ':' + String(expectedRevision))
      if (failNextProfileSave !== null) {
        const error = failNextProfileSave
        failNextProfileSave = null
        throw error
      }
      const current = bikes.get(value.id)
      const actualRevision = current?.revision ?? null
      if (actualRevision !== expectedRevision) {
        throw new BikeProfileRevisionConflictError(value.id, expectedRevision, actualRevision)
      }
      const saved = {
        profile: structuredClone(value),
        revision: actualRevision === null ? 1 : actualRevision + 1,
        savedAt: '2026-12-23T10:00:00.000Z',
      }
      bikes.set(value.id, saved)
      return saved
    },
    async get(id) {
      calls.push('bike:get:' + id)
      const value = bikes.get(id)
      return value ? structuredClone(value) : null
    },
    async list() {
      return [...bikes.values()].map((value) => structuredClone(value))
    },
    async delete(id, expectedRevision) {
      calls.push('bike:delete:' + id + ':' + expectedRevision)
      if (failProfileDelete !== null) {
        const error = failProfileDelete
        failProfileDelete = null
        throw error
      }
      const current = bikes.get(id)
      if (!current || current.revision !== expectedRevision) {
        throw new BikeProfileRevisionConflictError(id, expectedRevision, current?.revision ?? null)
      }
      bikes.delete(id)
    },
  }

  const analysisRuns: AnalysisRunRepository = {
    async create(value) {
      calls.push('run:create:' + value.id)
      if (failAnalysisCreate !== null) {
        const error = failAnalysisCreate
        failAnalysisCreate = null
        throw error
      }
      if (runs.has(value.id)) throw new AnalysisRunAlreadyExistsError(value.id)
      const stored = {
        run: structuredClone(value),
        savedAt: '2026-12-23T10:00:00.000Z',
      }
      runs.set(value.id, stored)
      return stored
    },
    async get(id) {
      calls.push('run:get:' + id)
      const value = runs.get(id)
      return value ? structuredClone(value) : null
    },
    async list(profileId) {
      return [...runs.values()]
        .filter((value) => profileId === undefined || value.run.source.profileId === profileId)
        .map((value) => structuredClone(value))
    },
    async delete(id) {
      calls.push('run:delete:' + id)
      runs.delete(id)
    },
  }

  return {
    bikeProfiles,
    analysisRuns,
    calls,
    bikes,
    runs,
    setFailNextProfileSave(error: unknown) { failNextProfileSave = error },
    setFailProfileDelete(error: unknown) { failProfileDelete = error },
    setFailAnalysisCreate(error: unknown) { failAnalysisCreate = error },
  }
}

let repository: IndexedDbAccountWorkspaceRepository
let databaseSequence = 0
let operationSequence = 0
let clock = baseTime

beforeEach(() => {
  databaseSequence += 1
  operationSequence = 0
  clock = baseTime
  repository = new IndexedDbAccountWorkspaceRepository({
    databaseName: 'mtb-suspension-lab-sync-worker-test-' + databaseSequence,
    idFactory: (prefix) => prefix + '-worker-' + (++operationSequence),
  })
})

afterEach(async () => repository.close())

describe('BikeGarageSyncWorker', () => {
  it('uploads the source profile and immutable AnalysisRun before deleting the profile', async () => {
    const source = profile('worker-bike-pipeline', 'Pipeline Bike')
    const run = makeRun('worker-run-pipeline', source)
    const saved = await repository.saveBikeProfile(source, null, account)
    await repository.createAnalysisRun(run, account)
    await repository.deleteBikeProfile(account, source.id, saved.revision)

    const remote = createRemoteRepositories()
    const worker = new BikeGarageSyncWorker({
      workspace: repository,
      bikeProfiles: remote.bikeProfiles,
      analysisRuns: remote.analysisRuns,
      now: () => new Date(clock),
      makeConflictId: () => 'worker-conflict-id',
    })

    const result = await worker.runOnce(account)

    expect(result).toMatchObject({
      attempted: 3,
      succeeded: 3,
      conflicts: 0,
      blocked: 0,
      transientFailures: 0,
      readyRemaining: 0,
      stoppedBecause: 'idle',
    })
    expect(remote.calls).toEqual([
      'bike:save:worker-bike-pipeline:null',
      'run:create:worker-run-pipeline',
      'bike:delete:worker-bike-pipeline:1',
    ])
    expect(await repository.getBikeProfile(account, source.id)).toBeNull()
    expect(await repository.getAnalysisRun(account, run.id)).not.toBeNull()
    expect(await repository.listOutbox(account)).toEqual([])
  })

  it('persists a transient retry time and resumes the same profile operation after reconnect', async () => {
    const source = profile('worker-bike-retry', 'Retry Bike')
    await repository.saveBikeProfile(source, null, account)
    const remote = createRemoteRepositories()
    remote.setFailNextProfileSave(new TypeError('fetch failed'))

    const worker = new BikeGarageSyncWorker({
      workspace: repository,
      bikeProfiles: remote.bikeProfiles,
      analysisRuns: remote.analysisRuns,
      now: () => new Date(clock),
      makeConflictId: () => 'worker-conflict-id',
    })

    const first = await worker.runOnce(account, {
      baseRetryDelayMs: 1_000,
      maxRetryDelayMs: 10_000,
    })
    expect(first).toMatchObject({
      attempted: 1,
      transientFailures: 1,
      succeeded: 0,
      readyRemaining: 0,
      stoppedBecause: 'idle',
    })
    const deferred = (await repository.listOutbox(account, {
      readyAt: new Date(clock).toISOString(),
    }))
    expect(deferred).toEqual([])

    clock += 1_500
    const second = await worker.runOnce(account)
    expect(second).toMatchObject({
      attempted: 1,
      succeeded: 1,
      transientFailures: 0,
      readyRemaining: 0,
    })
    expect(remote.calls).toEqual([
      'bike:save:worker-bike-retry:null',
      'bike:save:worker-bike-retry:null',
    ])
    expect((await repository.getSyncMetadata(account, 'bike-profile', source.id))?.state)
      .toBe('synced')
  })

  it('persists both sides of a profile revision conflict and stops retrying that entity', async () => {
    const source = profile('worker-bike-conflict', 'Local Geometry')
    await repository.saveBikeProfile(source, null, account)
    const remote = createRemoteRepositories()
    const remoteProfile = profile(source.id, 'Remote Geometry')
    remote.bikes.set(source.id, {
      profile: remoteProfile,
      revision: 4,
      savedAt: '2026-12-23T09:55:00.000Z',
    })
    const worker = new BikeGarageSyncWorker({
      workspace: repository,
      bikeProfiles: remote.bikeProfiles,
      analysisRuns: remote.analysisRuns,
      now: () => new Date(clock),
      makeConflictId: () => 'conflict-worker-test',
    })

    const result = await worker.runOnce(account)
    expect(result).toMatchObject({
      attempted: 1,
      conflicts: 1,
      succeeded: 0,
      readyRemaining: 0,
    })
    expect((await repository.getSyncMetadata(account, 'bike-profile', source.id))?.state)
      .toBe('conflict')
    expect(await repository.listOutbox(account)).toEqual([])
    expect(await repository.listConflicts(account)).toMatchObject([{
      conflictId: 'conflict-worker-test',
      localPayload: { name: 'Local Geometry' },
      remotePayload: { name: 'Remote Geometry' },
      baseRemoteRevision: null,
      observedRemoteRevision: 4,
    }])
  })

  it('treats an identical remote AnalysisRun after a lost response as an idempotent success', async () => {
    const run = detachRun(makeRun('worker-run-idempotent', syntheticSinglePivotProfile))
    await repository.createAnalysisRun(run, account)
    const remote = createRemoteRepositories()
    remote.runs.set(run.id, {
      run: structuredClone(run),
      savedAt: '2026-12-23T09:59:00.000Z',
    })
    remote.setFailAnalysisCreate(new AnalysisRunAlreadyExistsError(run.id))
    const worker = new BikeGarageSyncWorker({
      workspace: repository,
      bikeProfiles: remote.bikeProfiles,
      analysisRuns: remote.analysisRuns,
      now: () => new Date(clock),
    })

    const result = await worker.runOnce(account)
    expect(result).toMatchObject({
      attempted: 1,
      succeeded: 1,
      conflicts: 0,
      blocked: 0,
    })
    expect((await repository.getSyncMetadata(account, 'analysis-run', run.id))?.state)
      .toBe('synced')
    expect(await repository.listOutbox(account)).toEqual([])
    expect(remote.calls).toEqual([
      'run:create:worker-run-idempotent',
      'run:get:worker-run-idempotent',
    ])
  })

  it('blocks authorization errors instead of retrying forever', async () => {
    const source = profile('worker-bike-forbidden', 'Forbidden Bike')
    await repository.saveBikeProfile(source, null, account)
    const remote = createRemoteRepositories()
    remote.setFailNextProfileSave(new SupabaseRestError(
      403,
      '42501',
      'row-level security policy violation',
      { code: '42501' },
    ))
    const worker = new BikeGarageSyncWorker({
      workspace: repository,
      bikeProfiles: remote.bikeProfiles,
      analysisRuns: remote.analysisRuns,
      now: () => new Date(clock),
    })

    const result = await worker.runOnce(account)
    expect(result).toMatchObject({
      attempted: 1,
      blocked: 1,
      transientFailures: 0,
      readyRemaining: 0,
    })
    expect((await repository.getSyncMetadata(account, 'bike-profile', source.id))?.state)
      .toBe('blocked')
    expect(await repository.listOutbox(account)).toEqual([])
  })

  it('returns already-running for a concurrent sync of the same account', async () => {
    const source = profile('worker-bike-lock', 'Lock Bike')
    await repository.saveBikeProfile(source, null, account)
    const remote = createRemoteRepositories()
    const controls: { releaseGate?: () => void; signalStarted?: () => void } = {}
    const gate = new Promise<void>((resolve) => { controls.releaseGate = resolve })
    const startedPromise = new Promise<void>((resolve) => { controls.signalStarted = resolve })
    // Replace the save method with a controllable in-flight operation.
    const originalSave = remote.bikeProfiles.save.bind(remote.bikeProfiles)
    remote.bikeProfiles.save = async (value, revision) => {
      controls.signalStarted?.()
      await gate
      return originalSave(value, revision)
    }
    const worker = new BikeGarageSyncWorker({
      workspace: repository,
      bikeProfiles: remote.bikeProfiles,
      analysisRuns: remote.analysisRuns,
      now: () => new Date(clock),
    })

    const pending = worker.runOnce(account)
    while (!started) await Promise.resolve()
    const parallel = await worker.runOnce(account)
    expect(parallel.stoppedBecause).toBe('already-running')
    controls.releaseGate?.()
    expect((await pending).succeeded).toBe(1)
  })
})
