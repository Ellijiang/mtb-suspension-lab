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

const makeRun = (id = 'supabase-run-a'): KinematicAnalysisRunDocument => {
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
      createdAt: '2026-12-22T10:00:00.000Z',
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

    const ownerId = url.searchParams.get('owner_id')?.replace(/^eq\./, '')
    const id = url.searchParams.get('id')?.replace(/^eq\./, '')
    const sourceProfileId = url.searchParams.get('source_profile_id')?.replace(/^eq\./, '')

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
      const found = rows.filter((row) =>
        row.owner_id === ownerId &&
        (id === null || row.id === id) &&
        (sourceProfileId === null || row.source_profile_id === sourceProfileId),
      )
      return Response.json(found, { status: 200 })
    }

    if (method === 'DELETE') {
      const found = rows.filter((row) => row.owner_id === ownerId && row.id === id)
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
    const runB = {
      ...makeRun('run-filter-b'),
      source: {
        profileId: 'another-bike',
        profileRevision: 1,
        profileName: 'Another bike',
      },
      inputSnapshot: {
        ...makeRun('run-filter-b').inputSnapshot,
      },
    }

    await harness.repository.create(runA)
    // The row fixture is intentionally filtered by a distinct source id. It
    // still has a schema-valid input snapshot whose source remains independent
    // from the relational query filter.
    const alternateRun = {
      ...runB,
      source: runB.source,
    }
    await harness.repository.create(alternateRun)

    expect((await harness.repository.list(syntheticSinglePivotProfile.id)).map((item) => item.run.id))
      .toEqual(['run-filter-a'])
    expect((await harness.repository.list()).length).toBe(2)

    await harness.repository.delete(runA.id)
    expect(await harness.repository.get(runA.id)).toBeNull()
    expect(harness.getRows()).toHaveLength(1)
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
