import { describe, expect, it } from 'vitest'
import {
  exportBikeProfileJson,
  importBikeProfileJson,
} from './bikeProfileJson'
import { syntheticSinglePivotProfile } from './fixtures/syntheticBikeProfiles'

describe('Bike Profile JSON exchange', () => {
  it('exports a validated, portable document and imports it without changes', () => {
    const json = exportBikeProfileJson(syntheticSinglePivotProfile)
    const imported = importBikeProfileJson(json)

    expect(imported.ok).toBe(true)
    if (!imported.ok) return
    expect(imported.profile).toEqual(syntheticSinglePivotProfile)
  })

  it('preserves extension fields through a JSON round trip', () => {
    const extended = {
      ...syntheticSinglePivotProfile,
      futureVendorData: { frameCode: 'X-42' },
    }
    const imported = importBikeProfileJson(JSON.stringify(extended))

    expect(imported.ok).toBe(true)
    if (!imported.ok) return
    expect((imported.profile as unknown as { futureVendorData: { frameCode: string } }).futureVendorData.frameCode)
      .toBe('X-42')
  })

  it('rejects malformed JSON and reports a root-level issue', () => {
    const imported = importBikeProfileJson('{ invalid')
    expect(imported.ok).toBe(false)
    if (imported.ok) return
    expect(imported.issues[0].path).toBe('$')
    expect(imported.issues[0].message).toContain('Invalid JSON')
  })

  it('rejects unsupported schema versions rather than dropping fields or downgrading', () => {
    const imported = importBikeProfileJson(JSON.stringify({
      ...syntheticSinglePivotProfile,
      schemaVersion: 99,
    }))
    expect(imported.ok).toBe(false)
    if (imported.ok) return
    expect(imported.issues.some((issue) => issue.path === 'schemaVersion')).toBe(true)
  })
})
