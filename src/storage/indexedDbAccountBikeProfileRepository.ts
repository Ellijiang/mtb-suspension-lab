import type { BikeProfileDocument } from '../domain/bikeProfile'
import type {
  BikeProfileRepository,
  StoredBikeProfile,
} from './bikeProfileRepository'
import type { IndexedDbAccountWorkspaceRepository } from './indexedDbAccountWorkspaceRepository'

/**
 * Maps the established BikeProfileRepository contract onto one private account
 * partition in IndexedDB. Writes and their sync outbox operations are atomic.
 * Remote sync remains an explicit, separate user action.
 */
export class IndexedDbAccountBikeProfileRepository implements BikeProfileRepository {
  constructor(
    readonly accountId: string,
    private readonly workspace: IndexedDbAccountWorkspaceRepository,
  ) {
    if (!accountId.trim()) throw new TypeError('A signed-in account ID is required.')
  }

  async save(
    profile: BikeProfileDocument,
    expectedRevision: number | null,
  ): Promise<StoredBikeProfile> {
    const stored = await this.workspace.saveBikeProfile(
      profile,
      expectedRevision,
      this.accountId,
    )
    return {
      profile: stored.profile,
      revision: stored.revision,
      savedAt: stored.savedAt,
    }
  }

  async get(id: string): Promise<StoredBikeProfile | null> {
    const stored = await this.workspace.getBikeProfile(this.accountId, id)
    if (!stored) return null
    return {
      profile: stored.profile,
      revision: stored.revision,
      savedAt: stored.savedAt,
    }
  }

  async list(): Promise<readonly StoredBikeProfile[]> {
    const stored = await this.workspace.listBikeProfiles(this.accountId)
    return stored.map((record) => ({
      profile: record.profile,
      revision: record.revision,
      savedAt: record.savedAt,
    }))
  }

  async delete(id: string, expectedRevision: number): Promise<void> {
    await this.workspace.deleteBikeProfile(this.accountId, id, expectedRevision)
  }
}
