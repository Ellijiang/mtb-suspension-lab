const DEFAULT_SUPABASE_AUTH_REQUEST_TIMEOUT_MS = 30_000

/**
 * Bounds a Supabase Auth fetch from request dispatch through complete response
 * body consumption. The Supabase SDK parses the returned Response only after
 * fetch resolves, so buffering the small Auth payload here keeps the deadline
 * active while headers and body bytes are both pending.
 */
export function createSupabaseAuthDeadlineFetch(
  timeoutMs = DEFAULT_SUPABASE_AUTH_REQUEST_TIMEOUT_MS,
  fetcher: typeof fetch = fetch,
): typeof fetch {
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1) {
    throw new RangeError('Supabase Auth request timeout must be a positive finite number.')
  }

  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const controller = new AbortController()
    const callerSignal = init?.signal
    const abortFromCaller = () => controller.abort(callerSignal?.reason)
    if (callerSignal?.aborted) abortFromCaller()
    else callerSignal?.addEventListener('abort', abortFromCaller, { once: true })

    let timedOut = false
    const timeout = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutMs)

    try {
      const response = await fetcher(input, {
        ...init,
        signal: controller.signal,
      })
      if (response.body === null) return response

      const body = await response.arrayBuffer()
      return new Response(body, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      })
    } catch (error) {
      if (timedOut) {
        throw new DOMException(
          'Supabase Auth request timed out after ' + timeoutMs + ' ms.',
          'TimeoutError',
        )
      }
      throw error
    } finally {
      clearTimeout(timeout)
      callerSignal?.removeEventListener('abort', abortFromCaller)
    }
  }
}
