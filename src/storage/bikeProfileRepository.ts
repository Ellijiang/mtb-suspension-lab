import type { BikeProfileDocument, ValidationIssue } from '../domain/bikeProfile'

export interface StoredBikeProfile {
  readonly profile: BikeProfileDocument
  readonly revision: number
  readonly savedAt: string
}

export interface BikeProfileRepository {
  /**
   * Create with expectedRevision=null; update only when the caller's base
   * revision matches the currently stored version.
   */
  save(
    profile: BikeProfileDocument,
    expectedRevision: number | null,
  ): Promise<StoredBikeProfile>
  get(id: string): Promise<StoredBikeProfile | null>
  list(): Promise<readonly StoredBikeProfile[]>
  delete(id: string, expectedRevision: number): Promise<void>
}

export class BikeProfileRevisionConflictError extends Error {
  constructor(
    readonly profileId: string,
    readonly expectedRevision: number | null,
    readonly actualRevision: number | null,
  ) {
    super(
      'Bike profile revision conflict: expected ' +
      String(expectedRevision) +
      ', found ' +
      String(actualRevision) +
      '.',
    )
    this.name = 'BikeProfileRevisionConflictError'
  }
}

export class InvalidBikeProfileRecordError extends Error {
  constructor(
    readonly profileId: string,
    readonly issues: readonly ValidationIssue[],
  ) {
    super('Stored bike profile failed validation: ' + profileId)
    this.name = 'InvalidBikeProfileRecordError'
  }
}

export class BikeProfileNotFoundError extends Error {
  constructor(readonly profileId: string) {
    super('Bike profile not found: ' + profileId)
    this.name = 'BikeProfileNotFoundError'
  }
}
