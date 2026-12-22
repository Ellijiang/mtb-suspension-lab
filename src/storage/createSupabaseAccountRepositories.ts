import {
  AccountScopedSupabaseSessionProvider,
  SupabaseRestClient,
} from './supabaseRestClient'
import type { SupabaseSessionProvider } from './supabaseRestClient'
import { SupabaseBikeProfileRepository } from './supabaseBikeProfileRepository'
import { SupabaseAnalysisRunRepository } from './supabaseAnalysisRunRepository'

export interface SupabaseAccountRepositoryFactoryOptions {
  readonly url: string
  readonly publishableKey: string
  readonly accountId: string
  readonly authSessionProvider: SupabaseSessionProvider
  readonly fetcher?: typeof fetch
}

export interface SupabaseAccountRepositories {
  readonly sessionProvider: AccountScopedSupabaseSessionProvider
  readonly bikeProfiles: SupabaseBikeProfileRepository
  readonly analysisRuns: SupabaseAnalysisRunRepository
}

/**
 * Creates least-privilege cloud repositories pinned to one account. Every
 * PostgREST request obtains the current Auth session but refuses to use a JWT
 * belonging to another account if the user switches sessions mid-sync.
 */
export function createSupabaseAccountRepositories(
  options: SupabaseAccountRepositoryFactoryOptions,
): SupabaseAccountRepositories {
  if (!options.accountId.trim()) throw new TypeError('Account ID is required.')

  const sessionProvider = new AccountScopedSupabaseSessionProvider(
    options.authSessionProvider,
    options.accountId,
  )
  const client = new SupabaseRestClient({
    url: options.url,
    publishableKey: options.publishableKey,
    sessionProvider,
    ...(options.fetcher ? { fetcher: options.fetcher } : {}),
  })

  return {
    sessionProvider,
    bikeProfiles: new SupabaseBikeProfileRepository(client),
    analysisRuns: new SupabaseAnalysisRunRepository(client),
  }
}
