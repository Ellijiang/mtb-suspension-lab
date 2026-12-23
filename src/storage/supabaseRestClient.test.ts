import { describe, expect, it, vi } from 'vitest'
import {
  AccountScopedSupabaseSessionProvider,
  SupabaseAccountMismatchError,
  SupabaseAuthSessionProvider,
  SupabaseRestClient,
  SupabaseRestError,
  SupabaseSessionRequiredError,
} from './supabaseRestClient'

describe('SupabaseAuthSessionProvider', () => {
  it('maps the official Auth SDK session to the repository identity/token contract', async () => {
    const auth = {
      getSession: vi.fn().mockResolvedValue({
        data: {
          session: {
            access_token: 'fresh-user-access-token',
            user: { id: 'authenticated-user-id' },
          },
        },
        error: null,
      }),
    }
    const provider = new SupabaseAuthSessionProvider(auth)

    await expect(provider.getSession()).resolves.toEqual({
      accessToken: 'fresh-user-access-token',
      userId: 'authenticated-user-id',
    })
    expect(auth.getSession).toHaveBeenCalledTimes(1)
  })

  it('returns null when the user has signed out', async () => {
    const provider = new SupabaseAuthSessionProvider({
      getSession: async () => ({ data: { session: null }, error: null }),
    })
    await expect(provider.getSession()).resolves.toBeNull()
  })

  it('propagates Auth errors and rejects incomplete sessions', async () => {
    const authError = new Error('refresh token expired')
    const providerWithError = new SupabaseAuthSessionProvider({
      getSession: async () => ({ data: { session: null }, error: authError }),
    })
    await expect(providerWithError.getSession()).rejects.toBe(authError)

    const providerWithInvalidSession = new SupabaseAuthSessionProvider({
      getSession: async () => ({
        data: { session: { access_token: '', user: { id: 'user-a' } } },
        error: null,
      }),
    })
    await expect(providerWithInvalidSession.getSession()).rejects.toThrow(
      'incomplete session',
    )
  })
})

describe('AccountScopedSupabaseSessionProvider', () => {
  it('permits only the account whose local outbox is being synchronized', async () => {
    const source = {
      getSession: async () => ({
        accessToken: 'account-a-token',
        userId: 'account-a',
      }),
    }
    const scoped = new AccountScopedSupabaseSessionProvider(source, 'account-a')
    await expect(scoped.getSession()).resolves.toEqual({
      accessToken: 'account-a-token',
      userId: 'account-a',
    })

    const otherAccount = new AccountScopedSupabaseSessionProvider(source, 'account-b')
    await expect(otherAccount.getSession()).rejects.toBeInstanceOf(SupabaseAccountMismatchError)
  })

  it('preserves signed-out state without assigning the account cache to another session', async () => {
    const scoped = new AccountScopedSupabaseSessionProvider({
      getSession: async () => null,
    }, 'account-a')
    await expect(scoped.getSession()).resolves.toBeNull()
  })
})

describe('SupabaseRestClient', () => {
  it('sends a signed request with only the publishable key and current user token', async () => {
    const requests: Array<{ url: string; headers: Headers }> = []
    const client = new SupabaseRestClient({
      url: 'https://garage-poc.supabase.co',
      publishableKey: 'sb_publishable_public-key',
      sessionProvider: {
        getSession: async () => ({
          accessToken: 'current-user-jwt',
          userId: 'user-a',
        }),
      },
      fetcher: async (input, init) => {
        requests.push({ url: input.toString(), headers: new Headers(init?.headers) })
        return Response.json([{ id: 'bike-a' }], { status: 200 })
      },
    })

    const result = await client.request<Array<{ id: string }>>(
      'bike_profiles',
      new URLSearchParams({ select: 'id', owner_id: 'eq.user-a' }),
    )

    expect(result).toEqual([{ id: 'bike-a' }])
    expect(new URL(requests[0].url).pathname).toBe('/rest/v1/bike_profiles')
    expect(new URL(requests[0].url).searchParams.get('owner_id')).toBe('eq.user-a')
    expect(requests[0].headers.get('apikey')).toBe('sb_publishable_public-key')
    expect(requests[0].headers.get('authorization')).toBe('Bearer current-user-jwt')
    expect(requests[0].headers.get('authorization')).not.toContain('service-role')
  })


  it('invokes the default browser fetch with its required global receiver', async () => {
    const browserFetch = vi.fn(function (this: unknown) {
      if (this !== globalThis) throw new TypeError('Illegal invocation')
      return Promise.resolve(Response.json([{ id: 'bike-a' }], { status: 200 }))
    }) as unknown as typeof fetch
    vi.stubGlobal('fetch', browserFetch)

    try {
      const client = new SupabaseRestClient({
        url: 'https://garage-poc.supabase.co',
        publishableKey: 'sb_publishable_public-key',
        sessionProvider: {
          getSession: async () => ({ accessToken: 'current-user-jwt', userId: 'user-a' }),
        },
      })

      await expect(client.request<Array<{ id: string }>>(
        'bike_profiles',
        new URLSearchParams(),
      )).resolves.toEqual([{ id: 'bike-a' }])
      expect(browserFetch).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
    }
  })


  it('does not call fetch when the current session is missing', async () => {
    let calls = 0
    const client = new SupabaseRestClient({
      url: 'https://garage-poc.supabase.co',
      publishableKey: 'sb_publishable_public-key',
      sessionProvider: { getSession: async () => null },
      fetcher: async () => {
        calls += 1
        return Response.json([])
      },
    })

    await expect(client.request('bike_profiles', new URLSearchParams()))
      .rejects.toBeInstanceOf(SupabaseSessionRequiredError)
    expect(calls).toBe(0)
  })

  it('aborts a stalled fetch after the configured request timeout', async () => {
    let requestWasAborted = false
    const client = new SupabaseRestClient({
      url: 'https://garage-poc.supabase.co',
      publishableKey: 'sb_publishable_public-key',
      requestTimeoutMs: 10,
      sessionProvider: {
        getSession: async () => ({ accessToken: 'user-jwt', userId: 'user-a' }),
      },
      fetcher: async (_input, init) => new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal as AbortSignal
        signal.addEventListener('abort', () => {
          requestWasAborted = true
          reject(new DOMException('The request was aborted.', 'AbortError'))
        }, { once: true })
      }),
    })

    await expect(client.request('bike_profiles', new URLSearchParams()))
      .rejects.toMatchObject({
        name: 'SupabaseTransportError',
        message: 'Supabase request timed out after 10 ms.',
      })
    expect(requestWasAborted).toBe(true)
  })

  it('aborts a response body that stalls after headers until the request deadline', async () => {
    let requestWasAborted = false
    const client = new SupabaseRestClient({
      url: 'https://garage-poc.supabase.co',
      publishableKey: 'sb_publishable_public-key',
      requestTimeoutMs: 10,
      sessionProvider: {
        getSession: async () => ({ accessToken: 'user-jwt', userId: 'user-a' }),
      },
      fetcher: async (_input, init) => ({
        ok: true,
        text: () => new Promise<string>((_resolve, reject) => {
          const signal = init?.signal as AbortSignal
          const abort = () => {
            requestWasAborted = true
            reject(new DOMException('The response body was aborted.', 'AbortError'))
          }
          if (signal.aborted) abort()
          else signal.addEventListener('abort', abort, { once: true })
        }),
      } as Response),
    })

    await expect(client.request('bike_profiles', new URLSearchParams()))
      .rejects.toMatchObject({
        name: 'SupabaseTransportError',
        message: 'Supabase request timed out after 10 ms.',
      })
    expect(requestWasAborted).toBe(true)
  })

  it('wraps response-body stream failures as transient transport errors', async () => {
    const response = new Response()
    Object.defineProperty(response, 'text', {
      value: vi.fn().mockRejectedValue(new Error('connection reset while reading body')),
    })
    const client = new SupabaseRestClient({
      url: 'https://garage-poc.supabase.co',
      publishableKey: 'sb_publishable_public-key',
      requestTimeoutMs: 1_000,
      sessionProvider: {
        getSession: async () => ({ accessToken: 'user-jwt', userId: 'user-a' }),
      },
      fetcher: async () => response,
    })

    await expect(client.request('bike_profiles', new URLSearchParams()))
      .rejects.toMatchObject({
        name: 'SupabaseTransportError',
        message: expect.stringContaining('connection reset while reading body'),
      })
  })

  it('rejects invalid request timeout configuration', () => {
    expect(() => new SupabaseRestClient({
      url: 'https://garage-poc.supabase.co',
      publishableKey: 'sb_publishable_public-key',
      requestTimeoutMs: 0,
      sessionProvider: { getSession: async () => null },
    })).toThrow('positive integer')
  })

  it('maps PostgREST errors without discarding status, code or details', async () => {
    const client = new SupabaseRestClient({
      url: 'https://garage-poc.supabase.co',
      publishableKey: 'sb_publishable_public-key',
      sessionProvider: {
        getSession: async () => ({ accessToken: 'user-jwt', userId: 'user-a' }),
      },
      fetcher: async () => Response.json({
        code: '42501',
        message: 'row-level security policy violation',
        details: 'bike_profiles',
      }, { status: 403 }),
    })

    await expect(client.request('bike_profiles', new URLSearchParams()))
      .rejects.toMatchObject({
        status: 403,
        code: '42501',
        message: 'row-level security policy violation',
        details: expect.objectContaining({ details: 'bike_profiles' }),
      } satisfies Partial<SupabaseRestError>)
  })
})
