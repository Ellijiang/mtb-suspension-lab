import { describe, expect, it } from 'vitest'
import { createKinematicAnalysisRun } from './analysisRun'
import { syntheticSinglePivotProfile } from './fixtures/syntheticBikeProfiles'
import { exportSyncConflictPayload } from './syncConflictExport'
import type { SyncConflictRecord } from './sync'

const bikeConflict = (): SyncConflictRecord => ({
  documentType: 'mtb-suspension-lab/sync-conflict',
  schemaVersion: 1,
  conflictId: 'conflict-bike-1',
  accountId: 'account-a',
  entityType: 'bike-profile',
  entityId: syntheticSinglePivotProfile.id,
  operationId: 'operation-bike-1',
  detectedAt: '2026-12-23T12:00:00.000Z',
  baseRemoteRevision: 3,
  observedRemoteRevision: 3,
  localPayload: { ...syntheticSinglePivotProfile, name: '本地保留车架' },
  remotePayload: { ...syntheticSinglePivotProfile, name: '远端版本车架' },
  reason: 'Two profile snapshots differ.',
  resolutionState: 'unresolved',
})

const analysisConflict = (): SyncConflictRecord => {
  const created = createKinematicAnalysisRun(syntheticSinglePivotProfile, 1, 'config-m-low', {
    id: 'analysis-conflict-1',
    name: '本地分析快照',
    solverRevision: 'a'.repeat(40),
    sweepDegrees: 10,
    sampleCount: 101,
    createdAt: '2026-12-23T12:00:00.000Z',
  })
  if (!created.ok) throw new Error(created.issues.map((item) => item.message).join('; '))
  return {
    documentType: 'mtb-suspension-lab/sync-conflict',
    schemaVersion: 1,
    conflictId: 'conflict-analysis-1',
    accountId: 'account-a',
    entityType: 'analysis-run',
    entityId: created.run.id,
    operationId: 'operation-analysis-1',
    detectedAt: '2026-12-23T12:00:00.000Z',
    baseRemoteRevision: null,
    observedRemoteRevision: null,
    localPayload: created.run,
    remotePayload: { ...created.run, name: '远端分析快照' },
    reason: 'Two immutable AnalysisRun snapshots share an ID.',
    resolutionState: 'unresolved',
  }
}

describe('exportSyncConflictPayload', () => {
  it('exports validated local and remote Bike Profile snapshots with Unicode filenames', () => {
    const conflict = bikeConflict()
    const local = exportSyncConflictPayload(conflict, 'local')
    const remote = exportSyncConflictPayload(conflict, 'remote')

    expect(local?.filename).toBe('本地保留车架-local-conflict.json')
    expect(JSON.parse(local?.json ?? 'null')).toEqual(conflict.localPayload)
    expect(remote?.filename).toBe('远端版本车架-remote-conflict.json')
    expect(JSON.parse(remote?.json ?? 'null')).toEqual(conflict.remotePayload)
  })

  it('exports both immutable AnalysisRun snapshots without changing their IDs or content', () => {
    const conflict = analysisConflict()
    const local = exportSyncConflictPayload(conflict, 'local')
    const remote = exportSyncConflictPayload(conflict, 'remote')

    expect(local?.filename).toBe('本地分析快照-local-conflict.json')
    expect(JSON.parse(local?.json ?? 'null')).toEqual(conflict.localPayload)
    expect(remote?.filename).toBe('远端分析快照-remote-conflict.json')
    expect(JSON.parse(remote?.json ?? 'null')).toEqual(conflict.remotePayload)
  })

  it('returns no remote export when the remote record is missing', () => {
    const conflict = { ...bikeConflict(), remotePayload: null }
    expect(exportSyncConflictPayload(conflict, 'local')).not.toBeNull()
    expect(exportSyncConflictPayload(conflict, 'remote')).toBeNull()
  })

  it('rejects malformed conflict payloads before exporting', () => {
    const conflict = { ...bikeConflict(), localPayload: { id: 'wrong-id' } }
    expect(() => exportSyncConflictPayload(conflict as unknown as SyncConflictRecord, 'local'))
      .toThrow('Cannot export an invalid sync conflict')
  })
})
