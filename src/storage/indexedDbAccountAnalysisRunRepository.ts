import type { KinematicAnalysisRunDocument } from '../domain/analysisRun'
import type { IndexedDbAccountWorkspaceRepository } from './indexedDbAccountWorkspaceRepository'
import type {
  AnalysisRunRepository,
  StoredAnalysisRun,
} from './analysisRunRepository'

/**
 * Account-scoped AnalysisRun adapter.
 *
 * Creates and deletes are written through the account workspace so the
 * snapshot, sync metadata and durable outbox operation commit atomically.
 * Remote transfer remains an explicit action owned by AccountSyncCoordinator.
 */
export class IndexedDbAccountAnalysisRunRepository implements AnalysisRunRepository {
  constructor(
    readonly accountId: string,
    private readonly workspace: IndexedDbAccountWorkspaceRepository,
  ) {
    if (!accountId.trim()) throw new TypeError('A signed-in account ID is required.')
  }

  async create(run: KinematicAnalysisRunDocument): Promise<StoredAnalysisRun> {
    const stored = await this.workspace.createAnalysisRun(run, this.accountId)
    return { run: stored.run, savedAt: stored.savedAt }
  }

  async get(id: string): Promise<StoredAnalysisRun | null> {
    const stored = await this.workspace.getAnalysisRun(this.accountId, id)
    return stored ? { run: stored.run, savedAt: stored.savedAt } : null
  }

  async list(profileId?: string): Promise<readonly StoredAnalysisRun[]> {
    const records = await this.workspace.listAnalysisRuns(this.accountId)
    return records
      .filter((record) => profileId === undefined || record.run.source.profileId === profileId)
      .map((record) => ({ run: record.run, savedAt: record.savedAt }))
  }

  async delete(id: string): Promise<void> {
    await this.workspace.deleteAnalysisRun(this.accountId, id)
  }
}
