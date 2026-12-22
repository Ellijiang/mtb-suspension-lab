import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { syntheticSinglePivotProfile } from '../domain/fixtures/syntheticBikeProfiles'
import { IndexedDbAccountWorkspaceRepository } from './indexedDbAccountWorkspaceRepository'
import { IndexedDbAccountBikeProfileRepository } from './indexedDbAccountBikeProfileRepository'

let workspace: IndexedDbAccountWorkspaceRepository
let databaseName: string

beforeEach(() => {
  databaseName = 'mtb-suspension-lab-account-profile-repository-test-' + crypto.randomUUID()
  workspace = new IndexedDbAccountWorkspaceRepository({ databaseName })
})

afterEach(async () => {
  await workspace.close()
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(databaseName)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error ?? new Error('Unable to clean account profile repository DB.'))
    request.onblocked = () => reject(new Error('Account profile repository DB cleanup was blocked.'))
  })
})

describe('IndexedDbAccountBikeProfileRepository', () => {
  it('uses the authenticated account partition and atomically enqueues a profile create', async () => {
    const repoA = new IndexedDbAccountBikeProfileRepository('account-a', workspace)
    const repoB = new IndexedDbAccountBikeProfileRepository('account-b', workspace)
    const saved = await repoA.save(syntheticSinglePivotProfile, null)

    expect(saved.revision).toBe(1)
    expect(await repoA.get(syntheticSinglePivotProfile.id)).toEqual(saved)
    expect(await repoB.get(syntheticSinglePivotProfile.id)).toBeNull()
    expect(await repoB.list()).toEqual([])
    expect(await workspace.listOutbox('account-a')).toMatchObject([{
      entityType: 'bike-profile',
      action: 'upsert',
      payload: syntheticSinglePivotProfile,
    }])
    expect(await workspace.listOutbox('account-b')).toEqual([])
  })

  it('keeps revision compare-and-swap semantics on private account edits', async () => {
    const repo = new IndexedDbAccountBikeProfileRepository('account-a', workspace)
    const first = await repo.save(syntheticSinglePivotProfile, null)
    const updated = await repo.save({
      ...syntheticSinglePivotProfile,
      name: 'Updated private bike',
      updatedAt: '2026-12-23T15:00:00.000Z',
    }, first.revision)

    expect(updated.revision).toBe(2)
    await expect(repo.save(syntheticSinglePivotProfile, first.revision))
      .rejects.toThrow('revision conflict')
    expect((await repo.get(syntheticSinglePivotProfile.id))?.profile.name)
      .toBe('Updated private bike')
    expect(await workspace.listOutbox('account-a')).toHaveLength(1)
  })

  it('keeps a private delete as a pending tombstone until sync acknowledges it', async () => {
    const repo = new IndexedDbAccountBikeProfileRepository('account-a', workspace)
    const saved = await repo.save(syntheticSinglePivotProfile, null)
    await repo.delete(syntheticSinglePivotProfile.id, saved.revision)

    expect(await repo.get(syntheticSinglePivotProfile.id)).toMatchObject({
      profile: { id: syntheticSinglePivotProfile.id },
    })
    expect(await repo.list()).toEqual([])
    expect(await workspace.listAllOutbox('account-a')).toMatchObject([{
      entityType: 'bike-profile',
      action: 'upsert',
    }, {
      entityType: 'bike-profile',
      action: 'delete',
      baseRemoteRevision: null,
    }])
  })
})
