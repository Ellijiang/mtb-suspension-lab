import { describe, expect, it } from 'vitest'
import { createKinematicAnalysisRun } from '../domain/analysisRun'
import type { KinematicAnalysisRunDocument } from '../domain/analysisRun'
import { syntheticSinglePivotProfile } from '../domain/fixtures/syntheticBikeProfiles'
import { AnalysisRunAlreadyExistsError } from './analysisRunRepository'
import { SupabaseAnalysisRunRepository } from './supabaseAnalysisRunRepository'
import { SupabaseRestClient } from './supabaseRestClient'

const session = {
  accessToken: 'user-a-jwt',
  userId: 'user-a-id',
}

const makeRun = (
  id = 'supabase-run-a',
  createdAt = '2026-12-22T10:00:00.000Z',
): KinematicAnalysisRunDocument => {
  const result = createKinematicAnalysisRun(
    syntheticSinglePivotProfile,
    2,
    'config-m-low',
    {
      id,
      name: 'Supabase adapter test',
      solverRevision: 'a'.repeat(40),
      sweepDegrees: 10,
      sampleCount: 101,
      createdAt,
    },
  )
  if (!result.ok) throw new Error(result.issues.join('; '))
  return result.run
}

function makeHarness() {
  let rows: Array<Record<string, unknown>> = []
  const calls: Array<{ url: URL; method: string; headers: Headers; body: unknown }> = []

  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(input.toString())
    const method = init?.method ?? 'GET'
    const headers = new Headers(init?.headers)
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : null
    calls.push({ url, method, headers, body })

    const authenticatedOwnerId = headers.get('authorization') === 'Bearer user-a-jwt' ? 'user-a-id' : null
    const id = url.searchParams.get('id')?.replace(/^eq\./, '') ?? null
    const sourceProfileId = url.searchParams.get('source_profile_id')?.replace(/^eq\./, '') ?? null
    const cursorFilter = url.searchParams.get('or')
    const cursorCreatedAt = cursorFilter?.match(/created_at\.lt\."((?:\\.|[^"])*)"/)?.[1] ?? null
    const cursorId = cursorFilter?.match(/id\.gt\."((?:\\.|[^"])*)"/)?.[1] ?? null
    const limit = Number(url.searchParams.get('limit') ?? '1000')

    if (method === 'POST') {
      const duplicate = rows.some((row) => row.id === body?.id && row.owner_id === body?.owner_id)
      if (duplicate) return Response.json({ code: '23505', message: 'duplicate key' }, { status: 409 })
      const created = {
        ...body,
        created_at: '2026-12-22T10:00:00.000Z',
      }
      rows.push(created)
      return Response.json([created], { status: 201 })
    }

    if (method === 'GET') {
      const found = rows.filter((row) => {
        if (row.owner_id !== authenticatedOwnerId ||
          (id !== null && row.id !== id) ||
          (sourceProfileId !== null && row.source_profile_id !== sourceProfileId)) return false
        if (cursorCreatedAt !== null && cursorId !== null) {
          return String(row.created_at) < cursorCreatedAt ||
            (String(row.created_at) === cursorCreatedAt && String(row.id) > cursorId)
        }
        return true
      }).sort((left, right) =>
        String(right.created_at).localeCompare(String(left.created_at)) ||
        String(left.id).localeCompare(String(right.id)),
      ).slice(0, limit)
      return Response.json(found, { status: 200 })
    }

    if (method === 'DELETE') {
      const found = rows.filter((row) => row.owner_id === authenticatedOwnerId && row.id === id)
      rows = rows.filter((row) => !found.includes(row))
      return Response.json(found.map((row) => ({ id: row.id })), { status: 200 })
    }

    return Response.json({ message: 'unsupported method' }, { status: 405 })
  }

  const client = new SupabaseRestClient({
    url: 'https://garage-poc.supabase.co',
    publishableKey: 'sb_publishable_test-key',
    sessionProvider: { getSession: async () => session },
    fetcher,
  })

  return {
    repository: new SupabaseAnalysisRunRepository(client),
    calls,
    getRows: () => rows,
    seedRuns: (runs: readonly KinematicAnalysisRunDocument[]) => {
      rows = runs.map((run) => ({
        id: run.id,
        owner_id: session.userId,
        schema_version: run.schemaVersion,
        source_profile_id: run.source.profileId,
        source_profile_revision: run.source.profileRevision,
        solver_revision: run.solver.solverRevision,
        run_json: run,
        created_at: run.createdAt,
      }))
    },
  }
}

describe('SupabaseAnalysisRunRepository', () => {
  it('creates and retrieves a validated immutable analysis snapshot', async () => {
    const harness = makeHarness()
    const run = makeRun()
    const saved = await harness.repository.create(run)
    const loaded = await harness.repository.get(run.id)

    expect(saved.run).toEqual(run)
    expect(loaded?.run).toEqual(run)
    expect(harness.calls[0].headers.get('apikey')).toBe('sb_publishable_test-key')
    expect(harness.calls[0].headers.get('authorization')).toBe('Bearer user-a-jwt')
    expect(harness.calls[0].body).toMatchObject({
      owner_id: 'user-a-id',
      id: run.id,
      source_profile_id: syntheticSinglePivotProfile.id,
      source_profile_revision: 2,
      solver_revision: 'a'.repeat(40),
    })
  })

  it('uses create-only semantics and rejects duplicate AnalysisRun ids', async () => {
    const harness = makeHarness()
    const run = makeRun()
    await harness.repository.create(run)

    await expect(harness.repository.create(run)).rejects.toBeInstanceOf(
      AnalysisRunAlreadyExistsError,
    )
    expect(harness.calls.some((call) => call.method === 'PATCH')).toBe(false)
  })

  it('filters history by source bike and deletes only the current user run', async () => {
    const harness = makeHarness()
    const runA = makeRun('run-filter-a')
    const sourceTemplate = makeRun('run-filter-b')
    const detachedRun: KinematicAnalysisRunDocument = {
      ...sourceTemplate,
      source: {
        profileId: null,
        profileRevision: null,
        profileName: 'Detached study',
      },
    }

    await harness.repository.create(runA)
    await harness.repository.create(detachedRun)

    const filtered = await harness.repository.list(syntheticSinglePivotProfile.id)
    expect(harness.calls.at(-1)?.url.searchParams.get('owner_id')).toBe('eq.user-a-id')
    expect(filtered.map((item) => item.run.id)).toEqual(['run-filter-a'])
    expect((await harness.repository.list()).length).toBe(2)

    await harness.repository.delete(runA.id)
    expect(await harness.repository.get(runA.id)).toBeNull()
    expect(harness.getRows()).toHaveLength(1)
  })

  it('paginates more than 500 immutable snapshots with a stable composite cursor', async () => {
    const harness = makeHarness()
    const snapshots = Array.from({ length: 501 }, (_, index) =>
      makeRun('pagination-' + String(index).padStart(4, '0')),
    )
    harness.seedRuns(snapshots)

    const history = await harness.repository.list()
    expect(history).toHaveLength(501)
    expect(history.map((item) => item.run.id)).toEqual(
      snapshots.map((item) => item.id).sort(),
    )

    const pageRequests = harness.calls.filter((call) => call.method === 'GET')
    expect(pageRequests).toHaveLength(2)
    expect(pageRequests[0].url.searchParams.get('limit')).toBe('500')
    expect(pageRequests[0].url.searchParams.has('or')).toBe(false)
    expect(pageRequests[1].url.searchParams.has('offset')).toBe(false)
    expect(pageRequests[1].url.searchParams.get('or')).toContain('created_at.lt.')
    expect(pageRequests[1].url.searchParams.get('or')).toContain('id.gt.')
  })

  it('reads a complete keyset snapshot beyond 500 same-timestamp AnalysisRuns', async () => {
    const harness = makeHarness()
    const runs = Array.from({ length: 501 }, (_, index) =>
      makeRun('pagination-run-' + String(index).padStart(3, '0')),
    )
    harness.seedRuns(runs)

    const listed = await harness.repository.list()

    expect(listed).toHaveLength(501)
    expect(listed[0].run.id).toBe('pagination-run-000')
    expect(listed[500].run.id).toBe('pagination-run-500')
    const requests = harness.calls.filter((call) => call.method === 'GET')
    expect(requests).toHaveLength(2)
    expect(requests[0].url.searchParams.get('order')).toBe('created_at.desc,id.asc')
    expect(requests[1].url.searchParams.get('or')).toContain('created_at.lt.')
    expect(requests.every((call) =>
      call.headers.get('authorization') === 'Bearer user-a-jwt',
    )).toBe(true)
  })

  it('requires an authenticated user before sending AnalysisRun requests', async () => {
    let fetchCount = 0
    const client = new SupabaseRestClient({
      url: 'https://garage-poc.supabase.co',
      publishableKey: 'sb_publishable_test-key',
      sessionProvider: { getSession: async () => null },
      fetcher: async () => {
        fetchCount += 1
        return Response.json([])
      },
    })
    const repository = new SupabaseAnalysisRunRepository(client)

    await expect(repository.list()).rejects.toThrow('signed-in Supabase session')
    expect(fetchCount).toBe(0)
  })
})
