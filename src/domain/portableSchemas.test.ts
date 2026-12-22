import { readFile } from 'node:fs/promises'
import Ajv2020 from 'ajv/dist/2020'
import addFormats from 'ajv-formats'
import { describe, expect, it } from 'vitest'
import { createKinematicAnalysisRun } from './analysisRun'
import {
  syntheticFourBarProfile,
  syntheticSinglePivotProfile,
} from './fixtures/syntheticBikeProfiles'

async function loadValidator(path: string) {
  const text = await readFile(new URL(path, import.meta.url), 'utf8')
  const schema = JSON.parse(text) as object
  // `then.required` references a property declared in its parent schema.
  // That is valid JSON Schema 2020-12; Ajv's strictRequired guard is narrower.
  const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false })
  addFormats(ajv)
  return ajv.compile(schema)
}

function createRun(
  profile: typeof syntheticSinglePivotProfile | typeof syntheticFourBarProfile,
  configurationId: string,
  id: string,
) {
  const result = createKinematicAnalysisRun(profile, 1, configurationId, {
    id,
    name: 'JSON Schema validation fixture',
    solverRevision: 'a'.repeat(40),
    sweepDegrees: 10,
    sampleCount: 101,
    createdAt: '2026-12-22T10:00:00.000Z',
  })
  if (!result.ok) throw new Error(result.issues.join('; '))
  return result.run
}

describe('portable JSON Schema contracts (draft 2020-12)', () => {
  it('validates complete Single Pivot and Four-bar Bike Profile fixtures', async () => {
    const validate = await loadValidator('../../schemas/bike-profile.v1.schema.json')

    for (const profile of [syntheticSinglePivotProfile, syntheticFourBarProfile]) {
      expect(
        validate(profile),
        ajv.errorsText(validate.errors, { separator: '\n' }),
      ).toBe(true)
    }
  })

  it('rejects malformed Bike Profile payloads at the JSON Schema boundary', async () => {
    const schema = await loadSchema('../../schemas/bike-profile.v1.schema.json')
    const validate = ajv.compile(schema)

    expect(validate({
      documentType: 'mtb-suspension-lab/bike-profile',
      schemaVersion: 1,
      id: '',
      name: 'Missing required fields',
    })).toBe(false)
    expect(validate.errors?.length).toBeGreaterThan(0)
  })

  it('validates both Single Pivot and Four-bar AnalysisRun result branches', async () => {
    const validate = await loadValidator('../../schemas/analysis-run.v1.schema.json')
    const fixtures = [
      createRun(syntheticSinglePivotProfile, 'config-m-low', 'schema-single-pivot-run'),
      createRun(syntheticFourBarProfile, 'config-demo', 'schema-four-bar-run'),
    ]

    for (const run of fixtures) {
      expect(
        validate(run),
        ajv.errorsText(validate.errors, { separator: '\n' }),
      ).toBe(true)
    }
  })

  it('rejects an invalid AnalysisRun revision and malformed result branch', async () => {
    const schema = await loadSchema('../../schemas/analysis-run.v1.schema.json')
    const validate = ajv.compile(schema)
    const validRun = createRun(
      syntheticSinglePivotProfile,
      'config-m-low',
      'schema-invalid-run',
    )

    expect(validate({
      ...validRun,
      solver: {
        ...validRun.solver,
        solverRevision: 'not-a-git-commit',
      },
    })).toBe(false)
    expect(validate.errors?.length).toBeGreaterThan(0)

    expect(validate({
      ...validRun,
      result: { mechanism: 'unsupported-topology' },
    })).toBe(false)
    expect(validate.errors?.length).toBeGreaterThan(0)
  })
})
