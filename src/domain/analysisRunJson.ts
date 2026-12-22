import {
  validateKinematicAnalysisRun,
  type KinematicAnalysisRunDocument,
} from './analysisRun'
import type { AnalysisRunValidationIssue } from './analysisRun'

export type AnalysisRunImportResult =
  | { readonly ok: true; readonly run: KinematicAnalysisRunDocument }
  | { readonly ok: false; readonly issues: readonly AnalysisRunValidationIssue[] }

export function exportKinematicAnalysisRunJson(run: KinematicAnalysisRunDocument): string {
  const validation = validateKinematicAnalysisRun(run)
  if (!validation.valid) {
    throw new TypeError(
      'Cannot export an invalid Analysis Run: ' +
      validation.issues.map((issue) => issue.path + ' — ' + issue.message).join('; '),
    )
  }
  return JSON.stringify(run, null, 2)
}

export function importKinematicAnalysisRunJson(source: string): AnalysisRunImportResult {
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

  const validation = validateKinematicAnalysisRun(parsed)
  if (!validation.valid) return { ok: false, issues: validation.issues }
  return { ok: true, run: parsed as KinematicAnalysisRunDocument }
}
