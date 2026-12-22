import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { createKinematicAnalysisRun } from './analysisRun'
import {
  exportKinematicAnalysisRunJson,
  importKinematicAnalysisRunJson,
} from './analysisRunJson'
import { syntheticSinglePivotProfile } from './fixtures/syntheticBikeProfiles'

const createRun = () => {
  const result = createKinematicAnalysisRun(syntheticSinglePivotProfile, 2, 'config-m-low', {
    id: 'portable-analysis-run',
    name: 'Portable snapshot',
    solverRevision: 'a'.repeat(40),
    sweepDegrees: 10,
    sampleCount: 101,
    createdAt: '2026-12-22T04:00:00.000Z',
  })
  if (!result.ok) throw new Error(result.issues.join('; '))
  return result.run
}

describe('AnalysisRun JSON exchange', () => {
  it('exports and imports a validated analysis snapshot without changing its data', () => {
    const run = createRun()
    const json = exportKinematicAnalysisRunJson(run)
    const imported = importKinematicAnalysisRunJson(json)

    expect(imported.ok).toBe(true)
    if (!imported.ok) return
    expect(imported.run).toEqual(run)
  })

  it('rejects invalid JSON and unsupported analysis schema versions', () => {
    const malformed = importKinematicAnalysisRunJson('{ invalid')
    expect(malformed.ok).toBe(false)
    if (!malformed.ok) expect(malformed.issues[0].path).toBe('$')

    const unsupported = importKinematicAnalysisRunJson(JSON.stringify({
      ...createRun(),
      schemaVersion: 9,
    }))
    expect(unsupported.ok).toBe(false)
    if (!unsupported.ok) {
      expect(unsupported.issues.some((issue) => issue.path === 'schemaVersion')).toBe(true)
    }
  })

  it('refuses to export an inconsistent snapshot', () => {
    const run = createRun()
    const invalid = {
      ...run,
      result: {
        ...run.result,
        mechanism: 'four-bar',
      },
    } as unknown as typeof run
    expect(() => exportKinematicAnalysisRunJson(invalid)).toThrow('Cannot export an invalid Analysis Run')
  })

  it('ships a versioned JSON Schema requiring a reproducible Git commit', async () => {
    const schemaText = await readFile(
      new URL('../../schemas/analysis-run.v1.schema.json', import.meta.url),
      'utf8',
    )
    const schema = JSON.parse(schemaText) as {
      $schema?: string
      properties?: {
        documentType?: { const?: string }
        schemaVersion?: { const?: number }
      }
      $defs?: {
        solver?: { properties?: { solverRevision?: { pattern?: string } } }
      }
    }

    expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema')
    expect(schema.properties?.documentType?.const).toBe('mtb-suspension-lab/analysis-run')
    expect(schema.properties?.schemaVersion?.const).toBe(1)
    expect(schema.$defs?.solver?.properties?.solverRevision?.pattern)
      .toBe('^[0-9a-fA-F]{40}' + String.fromCharCode(36))
  })
})
