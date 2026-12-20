import type { FourBarModel } from '../engine/kinematics/fourBar'
import type { SinglePivotModel } from '../engine/kinematics/types'

export type ProjectMechanism = 'single-pivot' | 'four-bar'

export interface ProjectDocument {
  readonly schemaVersion: 1
  readonly id: string
  readonly name: string
  readonly createdAt: string
  readonly updatedAt: string
  readonly mechanism: ProjectMechanism
  readonly sweepDegrees: number
  readonly model: SinglePivotModel | FourBarModel
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

const isPositiveNumber = (value: unknown): value is number =>
  isFiniteNumber(value) && value > 0

const isValidSampleCount = (value: unknown): value is number =>
  Number.isInteger(value) && typeof value === 'number' && value >= 3 && value <= 2001

const isPoint = (value: unknown): value is { x: number; y: number } =>
  isRecord(value) && isFiniteNumber(value.x) && isFiniteNumber(value.y)

const isTimestamp = (value: unknown): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value))

function isSinglePivotModel(value: unknown): value is SinglePivotModel {
  if (!isRecord(value)) return false
  return typeof value.id === 'string' &&
    typeof value.name === 'string' &&
    isPoint(value.pivot) &&
    isPoint(value.axleAtTopOut) &&
    isPoint(value.shockMountAtTopOut) &&
    isPoint(value.fixedShockEye) &&
    isPositiveNumber(value.shockStrokeMm) &&
    isFiniteNumber(value.sweepEndRad) &&
    isValidSampleCount(value.sampleCount)
}

function isFourBarModel(value: unknown): value is FourBarModel {
  if (!isRecord(value)) return false
  const shockMount = value.shockMount
  return typeof value.id === 'string' &&
    typeof value.name === 'string' &&
    isPoint(value.crankPivot) &&
    isPoint(value.rockerPivot) &&
    isPositiveNumber(value.crankLengthMm) &&
    isPositiveNumber(value.couplerLengthMm) &&
    isPositiveNumber(value.rockerLengthMm) &&
    isFiniteNumber(value.startAngleRad) &&
    isFiniteNumber(value.endAngleRad) &&
    (value.assemblyBranch === 1 || value.assemblyBranch === -1) &&
    isPoint(value.axleOnCoupler) &&
    isRecord(shockMount) &&
    ['crank', 'coupler', 'rocker'].includes(String(shockMount.link)) &&
    isPoint(shockMount.local) &&
    isPoint(value.fixedShockEye) &&
    isPositiveNumber(value.shockStrokeMm) &&
    isValidSampleCount(value.sampleCount)
}

export function isProjectDocument(value: unknown): value is ProjectDocument {
  if (!isRecord(value)) return false
  if (value.schemaVersion !== 1) return false
  if (typeof value.id !== 'string' || value.id.trim().length === 0) return false
  if (typeof value.name !== 'string' || value.name.trim().length === 0) return false
  if (!isTimestamp(value.createdAt) || !isTimestamp(value.updatedAt)) return false
  if (!isFiniteNumber(value.sweepDegrees) || value.sweepDegrees < 0 || value.sweepDegrees > 360) return false
  if (value.mechanism === 'single-pivot') return isSinglePivotModel(value.model)
  if (value.mechanism === 'four-bar') return isFourBarModel(value.model)
  return false
}
