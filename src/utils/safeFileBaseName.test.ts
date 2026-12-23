import { describe, expect, it } from 'vitest'
import { safeFileBaseName } from './safeFileBaseName'

describe('safeFileBaseName', () => {
  it('preserves Chinese, Latin and numeric characters', () => {
    expect(safeFileBaseName('山地速降测试车 M2', 'bike-profile')).toBe('山地速降测试车 M2')
  })

  it('normalizes Unicode and collapses whitespace', () => {
    expect(safeFileBaseName('  e\u0301  DH   bike  ', 'fallback')).toBe('é DH bike')
  })

  it('replaces path separators, reserved punctuation and control characters', () => {
    expect(safeFileBaseName('A/B\\C:?*|name\nnext', 'fallback')).toBe('A-B-C----name-next')
  })

  it('uses a fallback for empty or punctuation-only names', () => {
    expect(safeFileBaseName(' .  ', 'analysis-run')).toBe('analysis-run')
  })
})
