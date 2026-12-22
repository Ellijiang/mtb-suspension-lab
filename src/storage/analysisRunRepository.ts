import type {
  KinematicAnalysisRunDocument,
  AnalysisRunValidationIssue,
} from '../domain/analysisRun'

export interface StoredAnalysisRun {
  readonly run: KinematicAnalysisRunDocument
  readonly savedAt: string
}

export interface AnalysisRunRepository {
  /** Create-only: an existing analysis snapshot must never be overwritten. */
  create(run: KinematicAnalysisRunDocument): Promise<StoredAnalysisRun>
  get(id: string): Promise<StoredAnalysisRun | null>
  list(profileId?: string): Promise<readonly StoredAnalysisRun[]>
  delete(id: string): Promise<void>
}

export class AnalysisRunAlreadyExistsError extends Error {
  constructor(readonly runId: string) {
    super('An Analysis Run with this id already exists: ' + runId)
    this.name = 'AnalysisRunAlreadyExistsError'
  }
}

export class InvalidAnalysisRunRecordError extends Error {
  constructor(
    readonly runId: string,
    readonly issues: readonly AnalysisRunValidationIssue[],
  ) {
    super('Analysis Run failed validation: ' + runId)
    this.name = 'InvalidAnalysisRunRecordError'
  }
}
