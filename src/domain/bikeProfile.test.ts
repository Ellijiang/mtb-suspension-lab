import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import {
  isBikeProfileDocument,
  validateBikeProfile,
} from './bikeProfile'
import {
  syntheticFourBarProfile,
  syntheticSinglePivotProfile,
} from './fixtures/syntheticBikeProfiles'

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

describe('Bike Profile document contract', () => {
  it('accepts a multi-size profile with independent flip-chip and shock-anchor states', () => {
    expect(isBikeProfileDocument(syntheticSinglePivotProfile)).toBe(true)
    expect(syntheticSinglePivotProfile.frameSizes).toHaveLength(2)
    expect(syntheticSinglePivotProfile.configurations).toHaveLength(3)

    const first = syntheticSinglePivotProfile.configurations[0]
    expect(first.stateSelections.map((state) => state.systemId)).toEqual([
      'geometry-flip-chip',
      'shock-anchor',
    ])
  })

  it('accepts the explicitly supported four-bar coupler-axle topology', () => {
    expect(isBikeProfileDocument(syntheticFourBarProfile)).toBe(true)
  })

  it('rejects geometry provenance that points to a non-existent point in the selected topology', () => {
    const invalid = clone(syntheticSinglePivotProfile)
    const geometryObservations = [
      ...invalid.geometryObservations,
      {
        id: 'observation-stale-four-bar-point',
        target: {
          kind: 'suspension-point' as const,
          suspensionModelId: 'suspension-m',
          pointId: 'crank-pivot',
        },
        source: { kind: 'user-input' as const, label: 'Stale four-bar point from a replaced topology' },
        method: 'manual-entry' as const,
        verification: 'unverified' as const,
      },
    ]

    const result = validateBikeProfile({ ...invalid, geometryObservations })
    expect(result.valid).toBe(false)
    expect(result.issues.some((issue) =>
      issue.path === 'geometryObservations[1].target.pointId' &&
      issue.message.includes('does not exist in this suspension topology'),
    )).toBe(true)
  })

  it('rejects unsupported document versions instead of silently migrating them', () => {
    const invalid = clone(syntheticSinglePivotProfile) as unknown as {
      schemaVersion: number
      [key: string]: unknown
    }
    invalid.schemaVersion = 2

    const result = validateBikeProfile(invalid)
    expect(result.valid).toBe(false)
    expect(result.issues.some((issue) => issue.path === 'schemaVersion')).toBe(true)
  })

  it('rejects a configuration that joins a model from a different frame size', () => {
    const invalid = clone(syntheticSinglePivotProfile)
    const configurations = [...invalid.configurations]
    configurations[0] = {
      ...configurations[0],
      suspensionModelId: 'suspension-l',
    }
    const result = validateBikeProfile({ ...invalid, configurations })

    expect(result.valid).toBe(false)
    expect(result.issues.some((issue) => issue.path === 'configurations[0].suspensionModelId')).toBe(true)
  })

  it('rejects duplicate adjustment-system selections within one configuration', () => {
    const invalid = clone(syntheticSinglePivotProfile)
    const configurations = [...invalid.configurations]
    configurations[0] = {
      ...configurations[0],
      stateSelections: [
        ...configurations[0].stateSelections,
        {
          systemId: 'shock-anchor',
          systemName: 'Shock anchor',
          optionId: 'position-3',
          label: 'Position 3',
        },
      ],
    }
    const result = validateBikeProfile({ ...invalid, configurations })

    expect(result.valid).toBe(false)
    expect(result.issues.some((issue) => issue.path === 'configurations[0].stateSelections')).toBe(true)
  })

  it('rejects non-finite component specifications and negative uncertainty', () => {
    const invalid = clone(syntheticSinglePivotProfile)
    const configurations = [...invalid.configurations]
    configurations[0] = {
      ...configurations[0],
      components: [{
        ...configurations[0].components[0],
        specifications: { strokeMm: Number.POSITIVE_INFINITY },
      }],
    }
    const observations = [...invalid.geometryObservations]
    observations[0] = {
      ...observations[0],
      uncertainty: { value: -0.5, unit: 'mm' },
    }
    const result = validateBikeProfile({ ...invalid, configurations, geometryObservations: observations })

    expect(result.valid).toBe(false)
    expect(result.issues.some((issue) => issue.path.includes('strokeMm'))).toBe(true)
    expect(result.issues.some((issue) => issue.path === 'geometryObservations[0].uncertainty')).toBe(true)
  })

  it('keeps a well-formed but unsupported topology as a saveable non-calculable draft', () => {
    const draft = clone(syntheticFourBarProfile)
    const suspensionModels = [...draft.suspensionModels]
    suspensionModels[0] = {
      ...suspensionModels[0],
      topology: {
        type: 'unsupported',
        solverAdapter: null,
        label: 'Virtual pivot / multi-link prototype',
        description: 'Saved for later analysis; no solver is assigned.',
      },
    }
    expect(isBikeProfileDocument({ ...draft, suspensionModels })).toBe(true)
  })

  it('does not strip unknown extension fields during validation', () => {
    const extended = {
      ...clone(syntheticSinglePivotProfile),
      futureExtension: { ownerNote: 'keep this field' },
    }
    expect(isBikeProfileDocument(extended)).toBe(true)
    const roundTripped = JSON.parse(JSON.stringify(extended)) as typeof extended
    expect(roundTripped.futureExtension.ownerNote).toBe('keep this field')
  })


  it('requires a defined transform offset when a custom origin is selected', () => {
    const invalid = clone(syntheticSinglePivotProfile)
    const coordinateSystems = [...invalid.coordinateSystems]
    coordinateSystems[0] = {
      ...coordinateSystems[0],
      origin: 'custom',
    }
    const result = validateBikeProfile({ ...invalid, coordinateSystems })

    expect(result.valid).toBe(false)
    expect(result.issues.some((issue) => issue.path === 'coordinateSystems[0]')).toBe(true)
  })

  it('rejects suspension coordinates expressed in a different frame-size coordinate system', () => {
    const invalid = clone(syntheticSinglePivotProfile)
    const suspensionModels = [...invalid.suspensionModels]
    suspensionModels[0] = {
      ...suspensionModels[0],
      coordinateSystemId: 'frame-l-bb',
    }
    const result = validateBikeProfile({ ...invalid, suspensionModels })

    expect(result.valid).toBe(false)
    expect(result.issues.some((issue) => issue.path === 'suspensionModels[0].coordinateSystemId')).toBe(true)
  })

  it('ships a parseable, versioned JSON Schema alongside the runtime validator', async () => {
    const schemaText = await readFile(
      new URL('../../schemas/bike-profile.v1.schema.json', import.meta.url),
      'utf8',
    )
    const schema = JSON.parse(schemaText) as {
      $schema?: string
      properties?: { documentType?: { const?: string }; schemaVersion?: { const?: number } }
    }

    expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema')
    expect(schema.properties?.documentType?.const).toBe('mtb-suspension-lab/bike-profile')
    expect(schema.properties?.schemaVersion?.const).toBe(1)
  })
})
