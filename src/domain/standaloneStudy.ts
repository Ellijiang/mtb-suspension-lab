import { isProjectDocument } from '../storage/projectSchema'
import type { ProjectDocument } from '../storage/projectSchema'
import type { FourBarModel } from '../engine/kinematics/fourBar'
import type { SinglePivotModel } from '../engine/kinematics/types'

export const STANDALONE_STUDY_DOCUMENT_TYPE = 'mtb-suspension-lab/standalone-study' as const
export const STANDALONE_STUDY_SCHEMA_VERSION = 1 as const

export interface StandaloneStudyDocument {
  readonly documentType: typeof STANDALONE_STUDY_DOCUMENT_TYPE
  readonly schemaVersion: typeof STANDALONE_STUDY_SCHEMA_VERSION
  readonly id: string
  readonly name: string
  readonly createdAt: string
  readonly updatedAt: string
  readonly mechanism: 'single-pivot' | 'four-bar'
  readonly sweepDegrees: number
  readonly model: SinglePivotModel | FourBarModel
  readonly source: {
    readonly documentType: 'legacy-project-document'
    readonly schemaVersion: 1
    readonly legacyId: string
  }
  /** Exact legacy payload retained so an import/export path never invents a Bike Profile. */
  readonly legacySnapshot: ProjectDocument
}

export type ProjectMigrationResult =
  | { readonly ok: true; readonly study: StandaloneStudyDocument }
  | { readonly ok: false; readonly issues: readonly string[] }

const cloneJson = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

/**
 * Converts the old kinematics workspace into a standalone study.
 *
 * A ProjectDocument v1 is not a complete bicycle record. The migration
 * therefore preserves its original mechanism and inputs as an independent
 * study instead of silently creating a partially fabricated Bike Profile.
 */
export function migrateProjectV1ToStandaloneStudy(value: unknown): ProjectMigrationResult {
  if (!isProjectDocument(value)) {
    return {
      ok: false,
      issues: ['The source is not a valid ProjectDocument schemaVersion 1. No migration was performed.'],
    }
  }

  const legacySnapshot = cloneJson(value)
  return {
    ok: true,
    study: {
      documentType: STANDALONE_STUDY_DOCUMENT_TYPE,
      schemaVersion: STANDALONE_STUDY_SCHEMA_VERSION,
      id: 'standalone-study:' + value.id,
      name: value.name,
      createdAt: value.createdAt,
      updatedAt: value.updatedAt,
      mechanism: value.mechanism,
      sweepDegrees: value.sweepDegrees,
      model: cloneJson(value.model),
      source: {
        documentType: 'legacy-project-document',
        schemaVersion: 1,
        legacyId: value.id,
      },
      legacySnapshot,
    },
  }
}

export function isStandaloneStudyDocument(value: unknown): value is StandaloneStudyDocument {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  if (record.documentType !== STANDALONE_STUDY_DOCUMENT_TYPE ||
    record.schemaVersion !== STANDALONE_STUDY_SCHEMA_VERSION ||
    typeof record.id !== 'string' || record.id.trim().length === 0 ||
    typeof record.name !== 'string' || record.name.trim().length === 0 ||
    typeof record.createdAt !== 'string' || !Number.isFinite(Date.parse(record.createdAt)) ||
    typeof record.updatedAt !== 'string' || !Number.isFinite(Date.parse(record.updatedAt)) ||
    (record.mechanism !== 'single-pivot' && record.mechanism !== 'four-bar') ||
    typeof record.sweepDegrees !== 'number' || !Number.isFinite(record.sweepDegrees) ||
    record.sweepDegrees < 0 || record.sweepDegrees > 360 ||
    typeof record.source !== 'object' || record.source === null || Array.isArray(record.source) ||
    !isProjectDocument(record.legacySnapshot)) {
    return false
  }

  const source = record.source as Record<string, unknown>
  return source.documentType === 'legacy-project-document' &&
    source.schemaVersion === 1 &&
    source.legacyId === record.legacySnapshot.id &&
    record.id === 'standalone-study:' + record.legacySnapshot.id &&
    record.name === record.legacySnapshot.name &&
    record.mechanism === record.legacySnapshot.mechanism &&
    record.sweepDegrees === record.legacySnapshot.sweepDegrees &&
    JSON.stringify(record.model) === JSON.stringify(record.legacySnapshot.model)
}
