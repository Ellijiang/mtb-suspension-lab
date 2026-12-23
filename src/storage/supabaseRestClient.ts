export interface SupabaseSessionSnapshot {
  readonly accessToken: string
  readonly userId: string
}

export interface SupabaseSessionProvider {
  /** Return the current authenticated user and access token, or null when signed out. */
  getSession(): Promise<SupabaseSessionSnapshot | null>
}


export interface SupabaseAuthClientLike {
  getSession(): Promise<{
    readonly data: {
      readonly session: {
        readonly access_token: string
        readonly user: { readonly id: string }
      } | null
    }
    readonly error: unknown | null
  }>
}

/**
 * Structural adapter for the official Supabase Auth client.
 * In browser usage, auth.getSession() uses the SDK's persisted session and
 * refresh lifecycle; no refresh token or privileged key is exposed here.
 */
export class SupabaseAuthSessionProvider implements SupabaseSessionProvider {
  constructor(private readonly auth: SupabaseAuthClientLike) {}

  async getSession(): Promise<SupabaseSessionSnapshot | null> {
    const result = await this.auth.getSession()
    if (result.error) {
      throw result.error instanceof Error
        ? result.error
        : new Error('Unable to retrieve the current Supabase Auth session.')
    }

    const session = result.data.session
    if (!session) return null
    if (
      typeof session.access_token !== 'string' ||
      !session.access_token.trim() ||
      typeof session.user?.id !== 'string' ||
      !session.user.id.trim()
    ) {
      throw new TypeError('Supabase Auth returned an incomplete session.')
    }

    return {
      accessToken: session.access_token,
      userId: session.user.id,
    }
  }
}

export interface SupabaseRestClientOptions {
  readonly url: string
  readonly publishableKey: string
  readonly sessionProvider: SupabaseSessionProvider
  readonly fetcher?: typeof fetch
  /** Maximum duration for an HTTP request, including reading its response body. Defaults to 30 seconds. */
  readonly requestTimeoutMs?: number
}

export interface SupabaseRestRequestOptions {
  readonly method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  readonly body?: unknown
  readonly prefer?: string
}

export class SupabaseSessionRequiredError extends Error {
  constructor() {
    super('A signed-in Supabase session is required for this operation.')
    this.name = 'SupabaseSessionRequiredError'
  }
}

export class SupabaseAccountMismatchError extends Error {
  constructor(
    readonly expectedAccountId: string,
    readonly actualAccountId: string,
  ) {
    super(
      'Supabase session belongs to a different account than this workspace. Expected ' +
      expectedAccountId + ', received ' + actualAccountId + '.',
    )
    this.name = 'SupabaseAccountMismatchError'
  }
}

export class SupabaseTransportError extends Error {
  constructor(message: string, readonly originalError: unknown) {
    super(message)
    this.name = 'SupabaseTransportError'
  }
}

/**
 * Pins every PostgREST request to one account workspace. A tab/session switch
 * cannot silently send account A's queued payload using account B's JWT.
 */
export class AccountScopedSupabaseSessionProvider implements SupabaseSessionProvider {
  constructor(
    private readonly source: SupabaseSessionProvider,
    readonly expectedAccountId: string,
  ) {
    if (!expectedAccountId.trim()) throw new TypeError('Expected account ID is required.')
  }

  async getSession(): Promise<SupabaseSessionSnapshot | null> {
    const session = await this.source.getSession()
    if (!session) return null
    if (session.userId !== this.expectedAccountId) {
      throw new SupabaseAccountMismatchError(this.expectedAccountId, session.userId)
    }
    return session
  }
}

export class SupabaseRestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
    message: string,
    readonly details: unknown,
  ) {
    super(message)
    this.name = 'SupabaseRestError'
  }
}

/**
 * Small provider adapter around the PostgREST HTTP API.
 *
 * The application supplies a session provider (normally backed by Supabase
 * Auth). This client only uses a publishable key plus the current user's JWT;
 * it has no service-role key, admin endpoint or cross-user privilege.
 */
export class SupabaseRestClient {
  private readonly baseUrl: URL
  private readonly fetcher: typeof fetch
  private readonly requestTimeoutMs: number

  constructor(private readonly options: SupabaseRestClientOptions) {
    if (!options.url.trim()) throw new TypeError('Supabase URL is required.')
    if (!options.publishableKey.trim()) throw new TypeError('Supabase publishable key is required.')

    this.baseUrl = new URL(options.url.endsWith('/') ? options.url : options.url + '/')
    // Native browser fetch requires its global receiver; calling it as a class property
    // would bind `this` to the SupabaseRestClient instance and throw Illegal invocation.
    this.fetcher = (options.fetcher ?? globalThis.fetch).bind(globalThis)
    this.requestTimeoutMs = options.requestTimeoutMs ?? 30_000
    if (!Number.isSafeInteger(this.requestTimeoutMs) || this.requestTimeoutMs <= 0) {
      throw new TypeError('Supabase request timeout must be a positive integer number of milliseconds.')
    }
  }

  async request<T>(
    table: 'bike_profiles' | 'analysis_runs',
    params: URLSearchParams,
    options: SupabaseRestRequestOptions = {},
    sessionOverride?: SupabaseSessionSnapshot,
  ): Promise<T> {
    const session = sessionOverride ?? await this.options.sessionProvider.getSession()
    if (!session || !session.accessToken.trim() || !session.userId.trim()) {
      throw new SupabaseSessionRequiredError()
    }

    const endpoint = new URL('rest/v1/' + table, this.baseUrl)
    endpoint.search = params.toString()

    const headers: Record<string, string> = {
      apikey: this.options.publishableKey,
      Authorization: 'Bearer ' + session.accessToken,
    }
    if (options.body !== undefined) headers['Content-Type'] = 'application/json'
    if (options.prefer) headers.Prefer = options.prefer

    let response: Response
    let text: string
    const controller = new AbortController()
    const timeoutHandle = setTimeout(() => controller.abort(), this.requestTimeoutMs)
    try {
      response = await this.fetcher(endpoint.toString(), {
        method: options.method ?? 'GET',
        headers,
        signal: controller.signal,
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      })
      // Keep the deadline active until the body has been consumed. A server
      // that sends headers and then stalls is still a timed-out request.
      text = await response.text()
    } catch (error) {
      const message = controller.signal.aborted
        ? 'Supabase request timed out after ' + this.requestTimeoutMs + ' ms.'
        : 'Supabase request failed before a complete HTTP response was received: ' +
          (error instanceof Error ? error.message : String(error))
      throw new SupabaseTransportError(message, error)
    } finally {
      clearTimeout(timeoutHandle)
    }
    let data: unknown = null
    if (text) {
      try {
        data = JSON.parse(text) as unknown
      } catch {
        data = text
      }
    }

    if (!response.ok) {
      const detail = typeof data === 'object' && data !== null && !Array.isArray(data)
        ? data as Record<string, unknown>
        : null
      throw new SupabaseRestError(
        response.status,
        typeof detail?.code === 'string' ? detail.code : null,
        typeof detail?.message === 'string'
          ? detail.message
          : 'Supabase REST request failed with HTTP ' + response.status + '.',
        data,
      )
    }

    return data as T
  }

  async getCurrentSession(): Promise<SupabaseSessionSnapshot> {
    const session = await this.options.sessionProvider.getSession()
    if (!session || !session.accessToken.trim() || !session.userId.trim()) {
      throw new SupabaseSessionRequiredError()
    }
    return session
  }
}
