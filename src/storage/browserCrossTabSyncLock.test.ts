import { describe, expect, it, vi } from 'vitest'
import {
  ACCOUNT_SYNC_LOCK_NAME,
  BrowserCrossTabSyncLockProvider,
  CrossTabSyncLockBusyError,
  CrossTabSyncLockUnavailableError,
} from './browserCrossTabSyncLock'

describe('BrowserCrossTabSyncLockProvider', () => {
  it('requests one origin-wide exclusive lock and holds it through async work', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const request = vi.fn(async (
      name: string,
      options: { readonly mode: 'exclusive'; readonly ifAvailable: true },
      callback: (lock: Lock | null) => Promise<string>,
    ) => {
      expect(name).toBe(ACCOUNT_SYNC_LOCK_NAME)
      expect(options).toEqual({ mode: 'exclusive', ifAvailable: true })
      return callback({ name, mode: 'exclusive' } as Lock)
    })
    const provider = new BrowserCrossTabSyncLockProvider({
      request,
    } as unknown as Pick<LockManager, 'request'>)

    let finished = false
    const task = provider.runExclusive(async () => {
      await gate
      finished = true
      return 'complete'
    })

    await Promise.resolve()
    expect(finished).toBe(false)
    expect(request).toHaveBeenCalledTimes(1)
    release()
    await expect(task).resolves.toBe('complete')
    expect(finished).toBe(true)
  })

  it('refuses a second tab when the project-wide lock is already held', async () => {
    const provider = new BrowserCrossTabSyncLockProvider({
      request: async (
        _name: string,
        _options: { readonly mode: 'exclusive'; readonly ifAvailable: true },
        callback: (lock: Lock | null) => Promise<string>,
      ) => callback(null),
    } as unknown as Pick<LockManager, 'request'>)

    const operation = vi.fn(async () => 'must not run')
    await expect(provider.runExclusive(operation)).rejects.toBeInstanceOf(
      CrossTabSyncLockBusyError,
    )
    expect(operation).not.toHaveBeenCalled()
  })

  it('fails closed when the browser does not expose Web Locks', async () => {
    const provider = new BrowserCrossTabSyncLockProvider(null)
    await expect(provider.runExclusive(async () => 'unsafe')).rejects.toBeInstanceOf(
      CrossTabSyncLockUnavailableError,
    )
  })

  it('propagates a sync failure so the browser lock is released by the platform', async () => {
    const failure = new Error('sync failed')
    const request = vi.fn(async (
      _name: string,
      _options: { readonly mode: 'exclusive'; readonly ifAvailable: true },
      callback: (lock: Lock | null) => Promise<never>,
    ) => callback({ name: ACCOUNT_SYNC_LOCK_NAME, mode: 'exclusive' } as Lock))
    const provider = new BrowserCrossTabSyncLockProvider({
      request,
    } as unknown as Pick<LockManager, 'request'>)

    await expect(provider.runExclusive(async () => { throw failure })).rejects.toBe(failure)
    expect(request).toHaveBeenCalledOnce()
  })
})
