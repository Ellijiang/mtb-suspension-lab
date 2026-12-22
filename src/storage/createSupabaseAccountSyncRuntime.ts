import { AccountSyncCoordinator } from './accountSyncCoordinator'
import type { AccountSyncCoordinatorOptions } from './accountSyncCoordinator'
import { createSupabaseAccountRepositories } from './createSupabaseAccountRepositories'
import type { SupabaseAccountRepositoryFactoryOptions } from './createSupabaseAccountRepositories'
import type { IndexedDbAccountWorkspaceRepository } from './indexedDbAccountWorkspaceRepository'

export interface SupabaseAccountSyncFactoryOptions
  extends Omit<SupabaseAccountRepositoryFactoryOptions, 'accountId'> {
  readonly accountId: string
  readonly workspace: IndexedDbAccountWorkspaceRepository
  readonly now?: AccountSyncCoordinatorOptions['now']
  readonly retryBaseMs?: number
  readonly retryMaxMs?: number
}

export interface SupabaseAccountSyncRuntime {
  readonly repositories: ReturnType<typeof createSupabaseAccountRepositories>
  readonly coordinator: AccountSyncCoordinator
}

/**
 * Composes the per-account Auth-pinned remote repositories with the durable
 * local workspace outbox. The application still chooses when to call run();
 * this factory does not start background or realtime synchronization.
 */
export function createSupabaseAccountSyncRuntime(
  options: SupabaseAccountSyncFactoryOptions,
): SupabaseAccountSyncRuntime {
  const repositories = createSupabaseAccountRepositories({
    url: options.url,
    publishableKey: options.publishableKey,
    accountId: options.accountId,
    authSessionProvider: options.authSessionProvider,
    ...(options.fetcher ? { fetcher: options.fetcher } : {}),
  })

  const coordinator = new AccountSyncCoordinator({
    accountId: options.accountId,
    sessionProvider: repositories.sessionProvider,
    bikeProfiles: repositories.bikeProfiles,
    analysisRuns: repositories.analysisRuns,
    workspace: options.workspace,
    ...(options.now ? { now: options.now } : {}),
    ...(options.retryBaseMs !== undefined ? { retryBaseMs: options.retryBaseMs } : {}),
    ...(options.retryMaxMs !== undefined ? { retryMaxMs: options.retryMaxMs } : {}),
  })

  return { repositories, coordinator }
}
