export const ACCOUNT_SYNC_LOCK_NAME = 'mtb-suspension-lab:account-sync:v1'

export class CrossTabSyncLockBusyError extends Error {
  constructor() {
    super('Another browser tab is already synchronizing this account workspace.')
    this.name = 'CrossTabSyncLockBusyError'
  }
}

export class CrossTabSyncLockUnavailableError extends Error {
  constructor() {
    super('Safe cross-tab synchronization is unavailable in this browser. Update your browser or use a supported secure context; local saving remains available.')
    this.name = 'CrossTabSyncLockUnavailableError'
  }
}

export interface CrossTabSyncLockProvider {
  runExclusive<T>(operation: () => Promise<T>): Promise<T>
}

/**
 * Coordinates the application outbox across tabs on this origin.
 *
 * This lock is deliberately separate from Supabase Auth's token-refresh
 * coordination. It covers the full pull/reconcile/push operation so two tabs
 * cannot independently select and upload the same durable outbox entry.
 */
export class BrowserCrossTabSyncLockProvider implements CrossTabSyncLockProvider {
  private readonly lockManager: Pick<LockManager, 'request'> | null

  constructor(
    lockManager: Pick<LockManager, 'request'> | null =
      typeof navigator === 'undefined' ? null : navigator.locks ?? null,
  ) {
    this.lockManager = lockManager
  }

  async runExclusive<T>(operation: () => Promise<T>): Promise<T> {
    if (!this.lockManager) throw new CrossTabSyncLockUnavailableError()

    return this.lockManager.request(
      ACCOUNT_SYNC_LOCK_NAME,
      { mode: 'exclusive', ifAvailable: true },
      async (lock) => {
        if (!lock) throw new CrossTabSyncLockBusyError()
        return operation()
      },
    )
  }
}
