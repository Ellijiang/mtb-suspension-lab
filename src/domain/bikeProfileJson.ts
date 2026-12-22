import {
  validateBikeProfile,
  type BikeProfileDocument,
  type ValidationIssue,
} from './bikeProfile'

export type BikeProfileImportResult =
  | { readonly ok: true; readonly profile: BikeProfileDocument }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] }

export function exportBikeProfileJson(profile: BikeProfileDocument): string {
  const validation = validateBikeProfile(profile)
  if (!validation.valid) {
    throw new TypeError(
      'Cannot export an invalid Bike Profile: ' +
      validation.issues.map((issue) => issue.path + ' — ' + issue.message).join('; '),
    )
  }
  return JSON.stringify(profile, null, 2)
}

export function importBikeProfileJson(source: string): BikeProfileImportResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(source) as unknown
  } catch (error) {
    return {
      ok: false,
      issues: [{
        path: '$',
        message: 'Invalid JSON: ' + (error instanceof Error ? error.message : String(error)),
      }],
    }
  }

  const validation = validateBikeProfile(parsed)
  if (!validation.valid) {
    return { ok: false, issues: validation.issues }
  }

  return { ok: true, profile: parsed as BikeProfileDocument }
}
