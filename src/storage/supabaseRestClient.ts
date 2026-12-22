export interface SupabaseSessionSnapshot {
  readonly accessToken: string
  readonly userId: string
}

export interface SupabaseSessionProvider {
  /** Return the current authenticated user and access token, or null when signed out. */
  getSession(): Promise<SupabaseSessionSnapshot | null>
}

export interface SupabaseRestClientOptions {
  readonly url: string
  readonly publishableKey: string
  readonly sessionProvider: SupabaseSessionProvider
  readonly fetcher?: typeof fetch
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

  constructor(private readonly options: SupabaseRestClientOptions) {
    if (!options.url.trim()) throw new TypeError('Supabase URL is required.')
    if (!options.publishableKey.trim()) throw new TypeError('Supabase publishable key is required.')

    this.baseUrl = new URL(options.url.endsWith('/') ? options.url : options.url + '/')
    this.fetcher = options.fetcher ?? fetch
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
    try {
      response = await this.fetcher(endpoint.toString(), {
        method: options.method ?? 'GET',
        headers,
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      })
    } catch (error) {
      throw new Error(
        'Supabase request failed before receiving an HTTP response: ' +
        (error instanceof Error ? error.message : String(error)),
      )
    }

    const text = await response.text()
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
