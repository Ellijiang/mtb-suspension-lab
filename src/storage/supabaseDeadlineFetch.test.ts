import { describe, expect, it, vi } from 'vitest'
import { createSupabaseAuthDeadlineFetch } from './supabaseDeadlineFetch'

describe('createSupabaseAuthDeadlineFetch', () => {
  it('preserves the response status, headers and parsed payload', async () => {
    const fetcher: typeof fetch = async () => new Response(
      JSON.stringify({ access_token: 'session-token' }),
      {
        status: 200,
        headers: { 'content-type': 'application/json', 'x-auth-test': 'preserved' },
      },
    )
    const boundedFetch = createSupabaseAuthDeadlineFetch(100, fetcher)

    const response = await boundedFetch('https://auth.example.test/token')

    expect(response.status).toBe(200)
    expect(response.headers.get('x-auth-test')).toBe('preserved')
    await expect(response.json()).resolves.toEqual({ access_token: 'session-token' })
  })

  it('aborts a Supabase Auth request that stalls before response headers', async () => {
    let requestWasAborted = false
    const fetcher: typeof fetch = (_input, init) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal as AbortSignal
      signal.addEventListener('abort', () => {
        requestWasAborted = true
        reject(new DOMException('The request was aborted.', 'AbortError'))
      }, { once: true })
    })
    const boundedFetch = createSupabaseAuthDeadlineFetch(10, fetcher)

    await expect(boundedFetch('https://auth.example.test/token')).rejects.toMatchObject({
      name: 'TimeoutError',
      message: 'Supabase Auth request timed out after 10 ms.',
    })
    expect(requestWasAborted).toBe(true)
  })

  it('keeps the deadline active while the response body is being read', async () => {
    let bodyWasAborted = false
    const fetcher: typeof fetch = async (_input, init) => new Response(
      new ReadableStream<Uint8Array>({
        start(stream) {
          const signal = init?.signal as AbortSignal
          signal.addEventListener('abort', () => {
            bodyWasAborted = true
            stream.error(new DOMException('The response body was aborted.', 'AbortError'))
          }, { once: true })
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )
    const boundedFetch = createSupabaseAuthDeadlineFetch(10, fetcher)

    await expect(boundedFetch('https://auth.example.test/token')).rejects.toMatchObject({
      name: 'TimeoutError',
      message: 'Supabase Auth request timed out after 10 ms.',
    })
    expect(bodyWasAborted).toBe(true)
  })

  it('forwards caller cancellation to the underlying fetch', async () => {
    let requestWasAborted = false
    const fetcher: typeof fetch = (_input, init) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal as AbortSignal
      signal.addEventListener('abort', () => {
        requestWasAborted = true
        reject(signal.reason instanceof Error
          ? signal.reason
          : new DOMException('The request was aborted.', 'AbortError'))
      }, { once: true })
    })
    const boundedFetch = createSupabaseAuthDeadlineFetch(1_000, fetcher)
    const caller = new AbortController()
    const request = boundedFetch('https://auth.example.test/token', { signal: caller.signal })
    caller.abort(new DOMException('Cancelled by caller.', 'AbortError'))

    await expect(request).rejects.toMatchObject({ name: 'AbortError' })
    expect(requestWasAborted).toBe(true)
  })

  it('rejects invalid deadline configuration', () => {
    const fetcher = vi.fn<typeof fetch>()
    expect(() => createSupabaseAuthDeadlineFetch(0, fetcher)).toThrow(RangeError)
    expect(() => createSupabaseAuthDeadlineFetch(Number.POSITIVE_INFINITY, fetcher)).toThrow(RangeError)
  })
})
