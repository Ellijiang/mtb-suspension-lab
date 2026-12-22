import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it } from 'vitest'
import { syntheticSinglePivotProfile } from '../domain/fixtures/syntheticBikeProfiles'
import { SupabaseAccountMismatchError } from './supabaseRestClient'
import {
  createSupabaseAccountSyncRuntime,
} from './createSupabaseAccountSyncRuntime'
import { IndexedDbAccountWorkspaceRepository } from './indexedDbAccountWorkspaceRepository'

const accountA = 'account-a'
const databaseName = 'mtb-suspension-lab-sync-runtime-factory-test'

describe('createSupabaseAccountSyncRuntime', () => {
  it('pins the coordinator to the workspace account and refuses another active session', async () => {
    const workspace = new IndexedDbAccountWorkspaceRepository({ databaseName })
    let remoteFetchCalls = 0
    try {
      await workspace.saveBikeProfile(syntheticSinglePivotProfile, null, accountA)
      const runtime = createSupabaseAccountSyncRuntime({
        url: 'https://garage-poc.supabase.co',
        publishableKey: 'sb_publishable_test-key',
        accountId: accountA,
        authSessionProvider: {
          getSession: async () => ({
            accessToken: 'account-b-token',
            userId: 'account-b',
          }),
        },
        workspace,
        fetcher: async () => {
          remoteFetchCalls += 1
          return Response.json([])
        },
      })

      await expect(runtime.coordinator.run()).rejects.toBeInstanceOf(
        SupabaseAccountMismatchError,
      )
      expect(remoteFetchCalls).toBe(0)
      expect(await workspace.listOutbox(accountA)).toHaveLength(1)
    } finally {
      await workspace.close()
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.deleteDatabase(databaseName)
        request.onsuccess = () => resolve()
        request.onerror = () => reject(request.error ?? new Error('Unable to clean sync runtime database.'))
        request.onblocked = () => reject(new Error('Sync runtime database cleanup was blocked.'))
      })
    }
  })
})
