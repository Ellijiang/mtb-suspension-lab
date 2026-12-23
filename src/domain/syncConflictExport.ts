import type { BikeProfileDocument } from './bikeProfile'
import { exportBikeProfileJson } from './bikeProfileJson'
import type { KinematicAnalysisRunDocument } from './analysisRun'
import { exportKinematicAnalysisRunJson } from './analysisRunJson'
import {
  validateSyncConflictRecord,
  type SyncConflictRecord,
} from './sync'
import { safeFileBaseName } from '../utils/safeFileBaseName'

export type SyncConflictPayloadSide = 'local' | 'remote'

export interface SyncConflictPayloadExport {
  readonly filename: string
  readonly json: string
}

/** Export one validated, immutable side of a saved sync conflict. */
export function exportSyncConflictPayload(
  conflict: SyncConflictRecord,
  side: SyncConflictPayloadSide,
): SyncConflictPayloadExport | null {
  const validation = validateSyncConflictRecord(conflict)
  if (!validation.valid || !validation.value) {
    throw new TypeError(
      'Cannot export an invalid sync conflict: ' +
      validation.issues.map((item) => item.path + ' — ' + item.message).join('; '),
    )
  }

  const payload = side === 'local' ? conflict.localPayload : conflict.remotePayload
  if (payload === null) return null

  const snapshotName = conflict.entityType === 'bike-profile'
    ? (payload as BikeProfileDocument).name
    : (payload as KinematicAnalysisRunDocument).name
  const fallback = conflict.entityType === 'bike-profile' ? 'bike-profile' : 'analysis-run'
  const filename = safeFileBaseName(snapshotName, fallback) +
    '-' + side + '-conflict.json'
  const json = conflict.entityType === 'bike-profile'
    ? exportBikeProfileJson(payload as BikeProfileDocument)
    : exportKinematicAnalysisRunJson(payload as KinematicAnalysisRunDocument)

  return { filename, json }
}
