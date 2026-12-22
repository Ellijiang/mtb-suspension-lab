import { describe, expect, it } from 'vitest'
import { syntheticSinglePivotProfile } from '../domain/fixtures/syntheticBikeProfiles'
import { BikeProfileRevisionConflictError } from './bikeProfileRepository'
import { SupabaseBikeProfileRepository } from './supabaseBikeProfileRepository'
import {
  SupabaseRestClient,
  SupabaseSessionRequiredError,
} from './supabaseRestClient'

const session = {
  accessToken: 'user-a-jwt',
  userId: 'user-a-id',
}

interface MockBikeProfileRow extends Record<string, unknown> {
  readonly id: string
  readonly owner_id: string
  readonly revision: number
  readonly updated_at: string
}

const rowFromBody = (body: Record<string, unknown>, revision: number): MockBikeProfileRow => ({
  ...body,
  id: String(body.id),
  owner_id: String(body.owner_id),
  revision,
  updated_at: revision === 1
    ? '2026-12-22T10:00:00.000Z'
    : '2026-12-22T11:00:00.000Z',
})

function makeHarness() {
  let rows: ReturnType<typeof rowFromBody>[] = []
  const calls: Array<{ url: URL; method: string; headers: Headers; body: unknown }> = []

  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(input.toString())
    const method = init?.method ?? 'GET'
    const headers = new Headers(init?.headers)
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : null
    calls.push({ url, method, headers, body })

    const authenticatedOwnerId = headers.get('authorization') === 'Bearer user-a-jwt' ? 'user-a-id' : null
    const id = url.searchParams.get('id')?.replace(/^eq\./, '') ?? null
    const revision = Number(url.searchParams.get('revision')?.replace(/^eq\./, ''))

    if (method === 'POST') {
      const duplicate = rows.some((row) => row.id === body?.id && row.owner_id === body?.owner_id)
      if (duplicate) return Response.json({ code: '23505', message: 'duplicate key' }, { status: 409 })
      const created = rowFromBody(body ?? {}, 1)
      rows.push(created)
      return Response.json([created], { status: 201 })
    }

    if (method === 'GET') {
      const found = rows.filter((row) =>
        row.owner_id === authenticatedOwnerId && (id === null || row.id === id),
      )
      return Response.json(found, { status: 200 })
    }

    if (method === 'PATCH') {
      const index = rows.findIndex((row) =>
        row.owner_id === authenticatedOwnerId && row.id === id && row.revision === revision,
      )
      if (index < 0) return Response.json([], { status: 200 })
      const updated = {
        ...rows[index],
        ...(body ?? {}),
        revision: rows[index].revision + 1,
        updated_at: '2026-12-22T11:00:00.000Z',
      }
      rows[index] = updated
      return Response.json([updated], { status: 200 })
    }

    if (method === 'DELETE') {
      const found = rows.filter((row) =>
        row.owner_id === authenticatedOwnerId && row.id === id && row.revision === revision,
      )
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
    repository: new SupabaseBikeProfileRepository(client),
    calls,
    getRows: () => rows,
  }
}

describe('SupabaseBikeProfileRepository', () => {
  it('uses only the publishable key and current user JWT for create and read', async () => {
    const harness = makeHarness()
    const stored = await harness.repository.save(syntheticSinglePivotProfile, null)
    const loaded = await harness.repository.get(syntheticSinglePivotProfile.id)

    expect(stored.revision).toBe(1)
    expect(loaded?.profile).toEqual(syntheticSinglePivotProfile)
    expect(harness.calls[0].headers.get('apikey')).toBe('sb_publishable_test-key')
    expect(harness.calls[0].headers.get('authorization')).toBe('Bearer user-a-jwt')
    expect(harness.calls[0].url.pathname).toBe('/rest/v1/bike_profiles')
    expect(harness.calls[0].method).toBe('POST')
    expect(harness.calls[0].body).toMatchObject({
      owner_id: 'user-a-id',
      id: syntheticSinglePivotProfile.id,
      schema_version: 1,
    })
  })

  it('uses server-managed revision CAS and reports the actual revision on stale writes', async () => {
    const harness = makeHarness()
    const first = await harness.repository.save(syntheticSinglePivotProfile, null)
    const changed = {
      ...syntheticSinglePivotProfile,
      name: 'Updated local copy',
      updatedAt: '2026-12-22T11:00:00.000Z',
    }
    const second = await harness.repository.save(changed, first.revision)

    expect(second.revision).toBe(2)
    expect(harness.calls.some((call) =>
      call.method === 'PATCH' && call.url.searchParams.get('revision') === 'eq.1',
    )).toBe(true)

    await expect(
      harness.repository.save(syntheticSinglePivotProfile, first.revision),
    ).rejects.toMatchObject({
      profileId: syntheticSinglePivotProfile.id,
      expectedRevision: 1,
      actualRevision: 2,
    } satisfies Partial<BikeProfileRevisionConflictError>)
  })

  it('lists and deletes only rows for the authenticated owner', async () => {
    const harness = makeHarness()
    const saved = await harness.repository.save(syntheticSinglePivotProfile, null)
    const listed = await harness.repository.list()
    expect(harness.calls.at(-1)?.url.searchParams.get('owner_id')).toBe('eq.user-a-id')
    expect(listed.map((record) => record.profile.id)).toEqual([syntheticSinglePivotProfile.id])

    await harness.repository.delete(syntheticSinglePivotProfile.id, saved.revision)
    expect(await harness.repository.get(syntheticSinglePivotProfile.id)).toBeNull()
    expect(harness.getRows()).toHaveLength(0)
  })

  it('requires an authenticated session before making a request', async () => {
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
    const repository = new SupabaseBikeProfileRepository(client)

    await expect(repository.list()).rejects.toBeInstanceOf(SupabaseSessionRequiredError)
    expect(fetchCount).toBe(0)
  })
})
