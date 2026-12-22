import type {
  FourBarModel,
  FourBarResult,
} from '../engine/kinematics/fourBar'
import type {
  KinematicSample,
  KinematicsDiagnostic,
  KinematicsResult,
  Point2,
  SinglePivotModel,
} from '../engine/kinematics/types'
import { solveFourBar } from '../engine/kinematics/fourBar'
import { solveSinglePivot } from '../engine/kinematics/singlePivot'
import {
  buildKinematicsModel,
} from './buildKinematicsModel'
import type {
  BikeConfiguration,
  BikeProfileDocument,
  CoordinateSystem2D,
  FrameSize,
  GeometryObservation,
  SuspensionModel,
} from './bikeProfile'

export const ANALYSIS_RUN_DOCUMENT_TYPE = 'mtb-suspension-lab/analysis-run' as const
export const ANALYSIS_RUN_SCHEMA_VERSION = 1 as const
export const KINEMATICS_METRIC_DEFINITION_VERSION = '1.0.0' as const

export interface AnalysisRunSource {
  readonly profileId: string | null
  readonly profileRevision: number | null
  readonly profileName: string
}

export type AnalysisSolverInput =
  | { readonly mechanism: 'single-pivot'; readonly model: SinglePivotModel }
  | { readonly mechanism: 'four-bar'; readonly model: FourBarModel }

export interface AnalysisRunInputSnapshot {
  readonly coordinateSystem: CoordinateSystem2D
  readonly frameSize: FrameSize
  readonly configuration: BikeConfiguration
  readonly suspensionModel: SuspensionModel
  readonly relevantGeometryObservations: readonly GeometryObservation[]
  readonly solverInput: AnalysisSolverInput
  readonly assumptions: readonly string[]
}

export interface AnalysisMetricDefinition {
  readonly id: string
  readonly label: string
  readonly unit: 'mm' | 'ratio'
  readonly numerator: string
  readonly denominator: string
  readonly definitionVersion: typeof KINEMATICS_METRIC_DEFINITION_VERSION
}

export interface AnalysisRunSolverMetadata {
  readonly adapterId: 'single-pivot-v1' | 'four-bar-coupler-axle-v1'
  /** Exact source revision supplied by the application build/release process. */
  readonly solverRevision: string
}

export type AnalysisRunResult =
  | {
      readonly mechanism: 'single-pivot'
      readonly solverResult: KinematicsResult
    }
  | {
      readonly mechanism: 'four-bar'
      readonly solverResult: FourBarResult
    }

export interface KinematicAnalysisRunDocument {
  readonly documentType: typeof ANALYSIS_RUN_DOCUMENT_TYPE
  readonly schemaVersion: typeof ANALYSIS_RUN_SCHEMA_VERSION
  readonly id: string
  readonly name: string
  readonly createdAt: string
  readonly source: AnalysisRunSource
  readonly inputSnapshot: AnalysisRunInputSnapshot
  readonly solver: AnalysisRunSolverMetadata
  readonly metricDefinitions: readonly AnalysisMetricDefinition[]
  readonly result: AnalysisRunResult
}

export interface AnalysisRunValidationIssue {
  readonly path: string
  readonly message: string
}

export interface AnalysisRunValidationResult {
  readonly valid: boolean
  readonly issues: readonly AnalysisRunValidationIssue[]
}

export interface CreateAnalysisRunOptions {
  readonly id: string
  readonly name: string
  readonly solverRevision: string
  readonly sweepDegrees: number
  readonly sampleCount?: number
  readonly createdAt?: string
}

export type CreateAnalysisRunResult =
  | { readonly ok: true; readonly run: KinematicAnalysisRunDocument }
  | { readonly ok: false; readonly issues: readonly string[] }

export const KINEMATICS_METRIC_DEFINITIONS: readonly AnalysisMetricDefinition[] = [
  {
    id: 'vertical-leverage-ratio',
    label: 'Vertical leverage ratio',
    unit: 'ratio',
    numerator: 'Vertical rear-axle displacement rate relative to frame',
    denominator: 'Rear-shock compression rate',
    definitionVersion: KINEMATICS_METRIC_DEFINITION_VERSION,
  },
  {
    id: 'path-motion-ratio',
    label: 'Path motion ratio',
    unit: 'ratio',
    numerator: 'Rear-axle path-length rate relative to frame',
    denominator: 'Rear-shock compression rate',
    definitionVersion: KINEMATICS_METRIC_DEFINITION_VERSION,
  },
  {
    id: 'vertical-wheel-travel',
    label: 'Vertical wheel travel',
    unit: 'mm',
    numerator: 'Vertical rear-axle displacement from the declared reference pose',
    denominator: 'Not applicable',
    definitionVersion: KINEMATICS_METRIC_DEFINITION_VERSION,
  },
  {
    id: 'shock-compression',
    label: 'Shock compression',
    unit: 'mm',
    numerator: 'Reference eye-to-eye length minus current eye-to-eye length',
    denominator: 'Not applicable',
    definitionVersion: KINEMATICS_METRIC_DEFINITION_VERSION,
  },
  {
    id: 'axle-path-length',
    label: 'Rear-axle path length',
    unit: 'mm',
    numerator: 'Cumulative sampled rear-axle path length',
    denominator: 'Not applicable',
    definitionVersion: KINEMATICS_METRIC_DEFINITION_VERSION,
  },
]

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

const isPositiveNumber = (value: unknown): value is number =>
  isFiniteNumber(value) && value > 0

const isTimestamp = (value: unknown): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value))

const isGitCommitSha = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{40}$/i.test(value)

const isPoint = (value: unknown): value is Point2 =>
  isRecord(value) && isFiniteNumber(value.x) && isFiniteNumber(value.y)

const isOptionalRatio = (value: unknown): value is number | null =>
  value === null || isFiniteNumber(value)

function validateSinglePivotModel(value: unknown): value is SinglePivotModel {
  if (!isRecord(value)) return false
  return isNonEmptyString(value.id) &&
    isNonEmptyString(value.name) &&
    isPoint(value.pivot) &&
    isPoint(value.axleAtTopOut) &&
    isPoint(value.shockMountAtTopOut) &&
    isPoint(value.fixedShockEye) &&
    isPositiveNumber(value.shockStrokeMm) &&
    isFiniteNumber(value.sweepEndRad) &&
    Number.isInteger(value.sampleCount) &&
    typeof value.sampleCount === 'number' &&
    value.sampleCount >= 3 && value.sampleCount <= 2001
}

function validateFourBarModel(value: unknown): value is FourBarModel {
  if (!isRecord(value) || !isRecord(value.shockMount)) return false
  return isNonEmptyString(value.id) &&
    isNonEmptyString(value.name) &&
    isPoint(value.crankPivot) &&
    isPoint(value.rockerPivot) &&
    isPositiveNumber(value.crankLengthMm) &&
    isPositiveNumber(value.couplerLengthMm) &&
    isPositiveNumber(value.rockerLengthMm) &&
    isFiniteNumber(value.startAngleRad) &&
    isFiniteNumber(value.endAngleRad) &&
    (value.assemblyBranch === 1 || value.assemblyBranch === -1) &&
    isPoint(value.axleOnCoupler) &&
    ['crank', 'coupler', 'rocker'].includes(String(value.shockMount.link)) &&
    isPoint(value.shockMount.local) &&
    isPoint(value.fixedShockEye) &&
    isPositiveNumber(value.shockStrokeMm) &&
    Number.isInteger(value.sampleCount) &&
    typeof value.sampleCount === 'number' &&
    value.sampleCount >= 3 && value.sampleCount <= 2001
}

function validateCommonSample(value: unknown): value is KinematicSample {
  if (!isRecord(value)) return false
  return isFiniteNumber(value.angleRad) &&
    isPoint(value.axle) &&
    isPositiveNumber(value.shockLengthMm) &&
    isFiniteNumber(value.shockCompressionMm) &&
    isFiniteNumber(value.verticalWheelTravelMm) &&
    isFiniteNumber(value.axlePathMm) &&
    isOptionalRatio(value.verticalLeverageRatio) &&
    isOptionalRatio(value.pathMotionRatio)
}

function validateDiagnostics(
  value: unknown,
  sampleCount: number,
  path: string,
  issues: AnalysisRunValidationIssue[],
): value is readonly KinematicsDiagnostic[] {
  if (!Array.isArray(value)) {
    issues.push({ path, message: 'Expected a diagnostics array.' })
    return false
  }
  let valid = true
  value.forEach((diagnostic, index) => {
    const itemPath = path + '[' + index + ']'
    if (!isRecord(diagnostic) ||
      !isNonEmptyString(diagnostic.code) ||
      (diagnostic.severity !== 'warning' && diagnostic.severity !== 'error') ||
      !isNonEmptyString(diagnostic.message) ||
      (diagnostic.sampleIndex !== undefined &&
        (!Number.isInteger(diagnostic.sampleIndex) || typeof diagnostic.sampleIndex !== 'number' ||
          diagnostic.sampleIndex < 0 || diagnostic.sampleIndex >= sampleCount))) {
      issues.push({ path: itemPath, message: 'Invalid kinematics diagnostic.' })
      valid = false
    }
  })
  return valid
}

function validateResult(
  value: unknown,
  expectedMechanism: AnalysisSolverInput['mechanism'],
  modelId: string,
  expectedSampleCount: number,
  issues: AnalysisRunValidationIssue[],
): value is AnalysisRunResult {
  if (!isRecord(value) || value.mechanism !== expectedMechanism || !isRecord(value.solverResult)) {
    issues.push({ path: 'result', message: 'Result mechanism must match the solver input mechanism.' })
    return false
  }

  const result = value.solverResult
  if (result.modelId !== modelId || typeof result.valid !== 'boolean' ||
    !Array.isArray(result.samples)) {
    issues.push({ path: 'result.solverResult', message: 'Solver result identity, validity or samples are invalid.' })
    return false
  }

  let valid = true
  result.samples.forEach((sample, index) => {
    const path = 'result.solverResult.samples[' + index + ']'
    if (!validateCommonSample(sample)) {
      issues.push({ path, message: 'Sample contains invalid or non-finite kinematics values.' })
      valid = false
      return
    }

    if (expectedMechanism === 'four-bar' &&
      (!isRecord(sample) ||
        !isPoint(sample.crankEnd) ||
        !isPoint(sample.rockerEnd) ||
        !isFiniteNumber(sample.couplerAngleRad) ||
        !isFiniteNumber(sample.rockerAngleRad) ||
        !(sample.instantCenter === null || isPoint(sample.instantCenter)) ||
        !isFiniteNumber(sample.closureResidualMm) ||
        sample.closureResidualMm < 0)) {
      issues.push({ path, message: 'Four-bar sample is missing valid closure and link-pose outputs.' })
      valid = false
    }
  })

  if (result.valid && result.samples.length !== expectedSampleCount) {
    issues.push({ path: 'result.solverResult.samples', message: 'A valid solver result must contain the complete declared sample count.' })
    valid = false
  }
  if (!validateDiagnostics(result.diagnostics, expectedSampleCount, 'result.solverResult.diagnostics', issues)) {
    valid = false
  }
  const hasErrorDiagnostic = Array.isArray(result.diagnostics) && result.diagnostics.some(
    (diagnostic) => isRecord(diagnostic) && diagnostic.severity === 'error',
  )
  if (result.valid === hasErrorDiagnostic) {
    issues.push({ path: 'result.solverResult.valid', message: 'Solver validity must agree with the presence of error-severity diagnostics.' })
    valid = false
  }
  return valid
}

/**
 * Validation keeps extension fields intact and checks that the saved result
 * really belongs to the selected immutable input snapshot.
 */
export function validateKinematicAnalysisRun(
  value: unknown,
): AnalysisRunValidationResult {
  const issues: AnalysisRunValidationIssue[] = []
  const issue = (path: string, message: string) => issues.push({ path, message })

  if (!isRecord(value)) {
    return { valid: false, issues: [{ path: '$', message: 'Expected an Analysis Run JSON object.' }] }
  }

  if (value.documentType !== ANALYSIS_RUN_DOCUMENT_TYPE) issue('documentType', 'Unexpected analysis document type.')
  if (value.schemaVersion !== ANALYSIS_RUN_SCHEMA_VERSION) issue('schemaVersion', 'Unsupported Analysis Run schema version.')
  if (!isNonEmptyString(value.id)) issue('id', 'Analysis Run id is required.')
  if (!isNonEmptyString(value.name)) issue('name', 'Analysis Run name is required.')
  if (!isTimestamp(value.createdAt)) issue('createdAt', 'A valid timestamp is required.')

  const source = value.source
  if (!isRecord(source)) {
    issue('source', 'Expected a source record.')
  } else {
    if (source.profileId !== null && !isNonEmptyString(source.profileId)) {
      issue('source.profileId', 'Profile id must be a non-empty string or null.')
    }
    if (source.profileRevision !== null &&
      (!Number.isInteger(source.profileRevision) || typeof source.profileRevision !== 'number' ||
        source.profileRevision < 1)) {
      issue('source.profileRevision', 'Profile revision must be a positive integer or null.')
    }
    if (source.profileId === null && source.profileRevision !== null) {
      issue('source.profileRevision', 'A detached study cannot claim a source profile revision.')
    }
    if (!isNonEmptyString(source.profileName)) issue('source.profileName', 'Source profile name is required.')
  }

  const snapshot = value.inputSnapshot
  let expectedMechanism: AnalysisSolverInput['mechanism'] | null = null
  let expectedSampleCount = 0
  let modelId = ''

  if (!isRecord(snapshot)) {
    issue('inputSnapshot', 'Expected an immutable input snapshot.')
  } else {
    const coordinate = snapshot.coordinateSystem
    const frameSize = snapshot.frameSize
    const configuration = snapshot.configuration
    const suspension = snapshot.suspensionModel
    const observations = snapshot.relevantGeometryObservations

    const coordinateValid = isRecord(coordinate) &&
      isNonEmptyString(coordinate.id) &&
      coordinate.kind === 'frame-side-view' &&
      coordinate.positiveX === 'toward-front-wheel' &&
      coordinate.positiveY === 'up' &&
      (coordinate.origin === 'bottom-bracket' || coordinate.origin === 'custom') &&
      isRecord(coordinate.units) &&
      coordinate.units.length === 'mm' &&
      coordinate.units.angle === 'rad' &&
      (coordinate.origin !== 'custom' || isPoint(coordinate.originOffsetMm))
    if (!coordinateValid) {
      issue('inputSnapshot.coordinateSystem', 'Invalid coordinate-system snapshot.')
    }
    const coordinateId = coordinateValid ? coordinate.id : null

    const frameSizeValid = isRecord(frameSize) &&
      isNonEmptyString(frameSize.id) &&
      isNonEmptyString(frameSize.label) &&
      isNonEmptyString(frameSize.coordinateSystemId) &&
      isRecord(frameSize.geometry)
    if (!frameSizeValid) {
      issue('inputSnapshot.frameSize', 'Invalid frame-size snapshot.')
    } else if (coordinateId === null || frameSize.coordinateSystemId !== coordinateId) {
      issue('inputSnapshot.frameSize.coordinateSystemId', 'Frame size must use the captured coordinate system.')
    }
    const frameSizeId = frameSizeValid ? frameSize.id : null

    const configurationValid = isRecord(configuration) &&
      isNonEmptyString(configuration.id) &&
      isNonEmptyString(configuration.name) &&
      isNonEmptyString(configuration.frameSizeId) &&
      isNonEmptyString(configuration.suspensionModelId) &&
      Array.isArray(configuration.components) &&
      Array.isArray(configuration.stateSelections)
    if (!configurationValid) {
      issue('inputSnapshot.configuration', 'Invalid bike configuration snapshot.')
    } else if (frameSizeId === null || configuration.frameSizeId !== frameSizeId) {
      issue('inputSnapshot.configuration.frameSizeId', 'Configuration must use the captured frame size.')
    }
    const configurationSuspensionId = configurationValid ? configuration.suspensionModelId : null

    if (!isRecord(suspension) ||
      !isNonEmptyString(suspension.id) ||
      !isNonEmptyString(suspension.name) ||
      !isNonEmptyString(suspension.frameSizeId) ||
      !isNonEmptyString(suspension.coordinateSystemId) ||
      (suspension.referencePose !== 'top-out' && suspension.referencePose !== 'user-defined')) {
      issue('inputSnapshot.suspensionModel', 'Invalid suspension model snapshot.')
    } else if (suspension.frameSizeId !== frameSizeId ||
      suspension.coordinateSystemId !== coordinateId ||
      suspension.id !== configurationSuspensionId) {
      issue('inputSnapshot.suspensionModel', 'Suspension model must match the captured size, configuration and coordinate system.')
    }

    if (!Array.isArray(observations) ||
      !observations.every((observation) => isRecord(observation) && isNonEmptyString(observation.id))) {
      issue('inputSnapshot.relevantGeometryObservations', 'Expected a list of source observation snapshots.')
    }
    if (!Array.isArray(snapshot.assumptions) || !snapshot.assumptions.every(isNonEmptyString)) {
      issue('inputSnapshot.assumptions', 'Assumptions must be a list of non-empty strings.')
    }

    const solverInput = snapshot.solverInput
    if (!isRecord(solverInput) ||
      (solverInput.mechanism !== 'single-pivot' && solverInput.mechanism !== 'four-bar')) {
      issue('inputSnapshot.solverInput', 'Unsupported solver input type.')
    } else if (solverInput.mechanism === 'single-pivot' &&
      validateSinglePivotModel(solverInput.model)) {
      expectedMechanism = 'single-pivot'
      expectedSampleCount = solverInput.model.sampleCount
      modelId = solverInput.model.id
      if (!isRecord(suspension) || !isRecord(suspension.topology) ||
        suspension.topology.type !== 'single-pivot') {
        issue('inputSnapshot.solverInput', 'Single Pivot solver input must match a Single Pivot topology.')
      } else if (
        !isPoint(suspension.topology.pivot) ||
        suspension.topology.pivot.x !== solverInput.model.pivot.x ||
        suspension.topology.pivot.y !== solverInput.model.pivot.y ||
        !isPoint(suspension.topology.axleAtTopOut) ||
        suspension.topology.axleAtTopOut.x !== solverInput.model.axleAtTopOut.x ||
        suspension.topology.axleAtTopOut.y !== solverInput.model.axleAtTopOut.y) {
        issue('inputSnapshot.solverInput', 'Single Pivot solver geometry must match the captured topology.')
      }
    } else if (solverInput.mechanism === 'four-bar' &&
      validateFourBarModel(solverInput.model)) {
      expectedMechanism = 'four-bar'
      expectedSampleCount = solverInput.model.sampleCount
      modelId = solverInput.model.id
      if (!isRecord(suspension) || !isRecord(suspension.topology) ||
        suspension.topology.type !== 'four-bar') {
        issue('inputSnapshot.solverInput', 'Four-bar solver input must match a four-bar topology.')
      } else if (
        !isPoint(suspension.topology.crankPivot) ||
        suspension.topology.crankPivot.x !== solverInput.model.crankPivot.x ||
        suspension.topology.crankPivot.y !== solverInput.model.crankPivot.y ||
        !isPoint(suspension.topology.rockerPivot) ||
        suspension.topology.rockerPivot.x !== solverInput.model.rockerPivot.x ||
        suspension.topology.rockerPivot.y !== solverInput.model.rockerPivot.y ||
        suspension.topology.assemblyBranch !== solverInput.model.assemblyBranch) {
        issue('inputSnapshot.solverInput', 'Four-bar solver geometry must match the captured topology.')
      }
    } else {
      issue('inputSnapshot.solverInput.model', 'Solver input model failed validation.')
    }

    if (configurationValid) {
      const components = configuration.components as unknown[]
      const componentRecords = components.filter(isRecord)
      const componentsValid = componentRecords.length === components.length &&
        componentRecords.every((component) =>
          isNonEmptyString(component.id) &&
          isNonEmptyString(component.role) &&
          isRecord(component.specifications))
      if (!componentsValid) {
        issue('inputSnapshot.configuration.components', 'Invalid component snapshots.')
      } else {
        const rearShocks = componentRecords.filter((component) => component.role === 'rear-shock')
        if (rearShocks.length !== 1) {
          issue('inputSnapshot.configuration.components', 'Exactly one rear-shock component must be captured.')
        } else {
          const rearShock = rearShocks[0]
          if (!isRecord(rearShock) || !isRecord(rearShock.specifications)) {
            issue('inputSnapshot.configuration.components', 'Rear-shock specifications are missing.')
          } else if (expectedMechanism !== null &&
            rearShock.specifications.strokeMm !== (expectedMechanism === 'single-pivot'
              ? (snapshot.solverInput as { model: SinglePivotModel }).model.shockStrokeMm
              : (snapshot.solverInput as { model: FourBarModel }).model.shockStrokeMm)) {
            issue('inputSnapshot.configuration.components', 'Captured rear-shock stroke must match the solver input.')
          }
        }
      }
    }
  }

  const solver = value.solver
  if (!isRecord(solver) ||
    !['single-pivot-v1', 'four-bar-coupler-axle-v1'].includes(String(solver.adapterId)) ||
    !isGitCommitSha(solver.solverRevision)) {
    issue('solver', 'Solver adapter id and exact source revision are required.')
  } else if (expectedMechanism === 'single-pivot' && solver.adapterId !== 'single-pivot-v1') {
    issue('solver.adapterId', 'Solver adapter does not match the Single Pivot input.')
  } else if (expectedMechanism === 'four-bar' && solver.adapterId !== 'four-bar-coupler-axle-v1') {
    issue('solver.adapterId', 'Solver adapter does not match the Four-bar input.')
  }

  const metricDefinitions = value.metricDefinitions
  if (!Array.isArray(metricDefinitions) || metricDefinitions.length === 0) {
    issue('metricDefinitions', 'At least one versioned metric definition must be captured.')
  } else {
    const metricIds = new Set<string>()
    metricDefinitions.forEach((metric, index) => {
      const path = 'metricDefinitions[' + index + ']'
      if (!isRecord(metric) ||
        !isNonEmptyString(metric.id) ||
        !isNonEmptyString(metric.label) ||
        (metric.unit !== 'mm' && metric.unit !== 'ratio') ||
        !isNonEmptyString(metric.numerator) ||
        !isNonEmptyString(metric.denominator) ||
        metric.definitionVersion !== KINEMATICS_METRIC_DEFINITION_VERSION) {
        issue(path, 'Metric needs a stable id, label, unit, formula description and definition version.')
      } else if (metricIds.has(metric.id)) {
        issue(path + '.id', 'Metric ids must be unique within an Analysis Run.')
      } else {
        metricIds.add(metric.id)
      }
    })
  }

  if (expectedMechanism !== null) {
    validateResult(value.result, expectedMechanism, modelId, expectedSampleCount, issues)
  } else {
    issue('result', 'Cannot validate a result without a valid solver input snapshot.')
  }

  return { valid: issues.length === 0, issues }
}

export function isKinematicAnalysisRunDocument(
  value: unknown,
): value is KinematicAnalysisRunDocument {
  return validateKinematicAnalysisRun(value).valid
}

const cloneJson = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

function collectRelevantObservations(
  profile: BikeProfileDocument,
  frameSizeId: string,
  suspensionModelId: string,
  configurationId: string,
): readonly GeometryObservation[] {
  return profile.geometryObservations.filter((observation) => {
    if (observation.target.kind === 'frame-dimension') {
      return observation.target.frameSizeId === frameSizeId
    }
    if (observation.target.kind === 'suspension-point') {
      return observation.target.suspensionModelId === suspensionModelId
    }
    return observation.target.configurationId === configurationId
  })
}

/**
 * Runs one supported kinematics analysis and captures every input needed to
 * reproduce it later, independently of subsequent Bike Profile edits.
 * Solver-invalid sweeps are retained with their diagnostics rather than
 * silently discarded.
 */
export function createKinematicAnalysisRun(
  profile: BikeProfileDocument,
  profileRevision: number | null,
  configurationId: string,
  options: CreateAnalysisRunOptions,
): CreateAnalysisRunResult {
  if (!isNonEmptyString(options.id) || !isNonEmptyString(options.name)) {
    return { ok: false, issues: ['Analysis Run id and name are required.'] }
  }
  if (!isGitCommitSha(options.solverRevision)) {
    return { ok: false, issues: ['Exact solver source revision must be a 40-character hexadecimal Git commit SHA.'] }
  }
  if (profileRevision !== null && (!Number.isInteger(profileRevision) || profileRevision < 1)) {
    return { ok: false, issues: ['Profile revision must be null or a positive integer.'] }
  }

  const built = buildKinematicsModel(profile, configurationId, {
    sweepDegrees: options.sweepDegrees,
    sampleCount: options.sampleCount,
  })
  if (!built.ok) return built

  const configuration = profile.configurations.find((item) => item.id === configurationId)
  const frameSize = profile.frameSizes.find((item) => item.id === built.frameSizeId)
  const suspensionModel = profile.suspensionModels.find((item) => item.id === profile.configurations.find(
    (item) => item.id === configurationId,
  )?.suspensionModelId)
  const coordinateSystem = profile.coordinateSystems.find(
    (item) => item.id === frameSize?.coordinateSystemId,
  )

  if (!configuration || !frameSize || !suspensionModel || !coordinateSystem) {
    return {
      ok: false,
      issues: ['The selected configuration is missing its frame, suspension or coordinate-system source record.'],
    }
  }

  const solverInput: AnalysisSolverInput = built.mechanism === 'single-pivot'
    ? { mechanism: 'single-pivot', model: built.model }
    : { mechanism: 'four-bar', model: built.model }

  const solverResult = built.mechanism === 'single-pivot'
    ? solveSinglePivot(built.model)
    : solveFourBar(built.model)

  const run: KinematicAnalysisRunDocument = {
    documentType: ANALYSIS_RUN_DOCUMENT_TYPE,
    schemaVersion: ANALYSIS_RUN_SCHEMA_VERSION,
    id: options.id,
    name: options.name,
    createdAt: options.createdAt ?? new Date().toISOString(),
    source: {
      profileId: profile.id,
      profileRevision,
      profileName: profile.name,
    },
    inputSnapshot: {
      coordinateSystem: cloneJson(coordinateSystem),
      frameSize: cloneJson(frameSize),
      configuration: cloneJson(configuration),
      suspensionModel: cloneJson(suspensionModel),
      relevantGeometryObservations: cloneJson(collectRelevantObservations(
        profile,
        frameSize.id,
        suspensionModel.id,
        configuration.id,
      )),
      solverInput: cloneJson(solverInput),
      assumptions: [
        'Planar frame-side-view kinematics only; rear-axle path is frame-relative, not a ground/world trajectory.',
        'Reference pose is top-out (full extension).',
        'The rear shock stroke is read from the selected configuration component record.',
        'Spring force, damping force, tyre compliance and time-domain vehicle dynamics are not modelled.',
      ],
    },
    solver: {
      adapterId: built.mechanism === 'single-pivot'
        ? 'single-pivot-v1'
        : 'four-bar-coupler-axle-v1',
      solverRevision: options.solverRevision,
    },
    metricDefinitions: cloneJson(KINEMATICS_METRIC_DEFINITIONS),
    result: {
      mechanism: built.mechanism,
      solverResult: cloneJson(solverResult),
    } as AnalysisRunResult,
  }

  const validation = validateKinematicAnalysisRun(run)
  if (!validation.valid) {
    return {
      ok: false,
      issues: validation.issues.map((issue) => issue.path + ': ' + issue.message),
    }
  }
  return { ok: true, run }
}
