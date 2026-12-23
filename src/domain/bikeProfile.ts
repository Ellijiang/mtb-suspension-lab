import type { Point2 } from '../engine/kinematics/types'

/**
 * Portable, versioned domain contract for a user's bicycle.
 *
 * Ownership and synchronization metadata are deliberately excluded from this
 * exported document. They belong to the storage/repository layer, not to the
 * physical description of the bicycle.
 */
export const BIKE_PROFILE_DOCUMENT_TYPE = 'mtb-suspension-lab/bike-profile' as const
export const BIKE_PROFILE_SCHEMA_VERSION = 1 as const

export type BikeRecordKind = 'real-bike' | 'custom-build' | 'synthetic-study'
export type BikeCategory = 'downhill' | 'enduro' | 'trail' | 'cross-country' | 'other'

export interface BikeIdentity {
  readonly manufacturer?: string
  readonly model?: string
  readonly modelYear?: number
  readonly category?: BikeCategory
  readonly description?: string
}

export interface CoordinateSystem2D {
  readonly id: string
  readonly name: string
  readonly kind: 'frame-side-view'
  readonly origin: 'bottom-bracket' | 'custom'
  /** Custom origin offset expressed in the BB-origin frame, in millimetres. */
  readonly originOffsetMm?: Point2
  /** The project-wide side-view convention is +X forward and +Y upward. */
  readonly positiveX: 'toward-front-wheel'
  readonly positiveY: 'up'
  readonly units: {
    readonly length: 'mm'
    readonly angle: 'rad'
  }
}

export interface FrameGeometry {
  readonly headAngleDeg?: number
  readonly seatTubeAngleDeg?: number
  readonly reachMm?: number
  readonly stackMm?: number
  readonly wheelbaseMm?: number
  readonly chainstayLengthMm?: number
  readonly bbDropMm?: number
  readonly bbHeightMm?: number
  readonly seatTubeLengthMm?: number
  readonly effectiveTopTubeLengthMm?: number
  readonly frontCentreMm?: number
}

export interface FrameSize {
  readonly id: string
  readonly label: string
  readonly coordinateSystemId: string
  /** Manufacturer-published or independently measured frame dimensions. */
  readonly geometry: FrameGeometry
  readonly notes?: string
}

export interface SinglePivotTopology {
  readonly type: 'single-pivot'
  readonly solverAdapter: 'single-pivot-v1'
  readonly pivot: Point2
  readonly axleAtTopOut: Point2
  readonly movingShockEyeAtTopOut: Point2
  readonly fixedShockEye: Point2
}

export interface FourBarTopology {
  readonly type: 'four-bar'
  /**
   * This adapter intentionally matches the current solver: its rear axle is
   * attached to the coupler. Other axle/body attachments remain unsupported.
   */
  readonly solverAdapter: 'four-bar-coupler-axle-v1'
  readonly crankPivot: Point2
  readonly rockerPivot: Point2
  readonly crankLengthMm: number
  readonly couplerLengthMm: number
  readonly rockerLengthMm: number
  readonly inputAngleAtTopOutRad: number
  readonly assemblyBranch: 1 | -1
  readonly axleOnCoupler: Point2
  readonly shockMount: {
    readonly link: 'crank' | 'coupler' | 'rocker'
    readonly local: Point2
  }
  readonly fixedShockEye: Point2
}

export interface UnsupportedTopology {
  readonly type: 'unsupported'
  readonly solverAdapter: null
  readonly label: string
  readonly description?: string
}

export type SuspensionTopology =
  | SinglePivotTopology
  | FourBarTopology
  | UnsupportedTopology

export interface SuspensionModel {
  readonly id: string
  readonly name: string
  readonly frameSizeId: string
  readonly coordinateSystemId: string
  /** The default solver reference pose is full extension. */
  readonly referencePose: 'top-out' | 'user-defined'
  readonly topology: SuspensionTopology
  readonly notes?: string
}

export type ComponentRole =
  | 'fork'
  | 'rear-shock'
  | 'front-wheel'
  | 'rear-wheel'
  | 'front-tyre'
  | 'rear-tyre'
  | 'other'

export type ComponentSpecValue = string | number | boolean | null

export interface ComponentInstance {
  readonly id: string
  readonly role: ComponentRole
  readonly brand?: string
  readonly model?: string
  /**
   * Common numeric keys include travelMm, axleToCrownMm, offsetMm,
   * eyeToEyeLengthMm, strokeMm, nominalDiameterIn, measuredOuterDiameterMm,
   * widthMm and massG. Additional source-specific keys are preserved.
   */
  readonly specifications: Readonly<Record<string, ComponentSpecValue>>
  readonly notes?: string
}

export interface ConfigurationStateSelection {
  /** Stable system identity; e.g. geometry-flip-chip or shock-anchor. */
  readonly systemId: string
  readonly systemName: string
  readonly optionId: string
  readonly label: string
}

export interface BikeConfiguration {
  readonly id: string
  readonly name: string
  readonly frameSizeId: string
  readonly suspensionModelId: string
  /**
   * Different adjustment systems are separate records. A geometry flip-chip
   * selection must never be confused with a shock-anchor selection.
   */
  readonly stateSelections: readonly ConfigurationStateSelection[]
  readonly components: readonly ComponentInstance[]
  readonly notes?: string
}

export type GeometryObservationKind =
  | 'manufacturer-publication'
  | 'direct-measurement'
  | 'third-party-measurement'
  | 'calibrated-photo'
  | 'curve-digitization'
  | 'user-input'
  | 'inferred'
  | 'synthetic'

export type GeometryObservationMethod =
  | 'manufacturer-specification'
  | 'direct-measurement'
  | 'third-party-report'
  | 'photo-calibration'
  | 'curve-digitization'
  | 'manual-entry'
  | 'geometric-inference'
  | 'synthetic-fixture'

export type GeometryObservationTarget =
  | {
      readonly kind: 'frame-dimension'
      readonly frameSizeId: string
      readonly field: keyof FrameGeometry
    }
  | {
      readonly kind: 'suspension-point'
      readonly suspensionModelId: string
      readonly pointId: string
    }
  | {
      readonly kind: 'component-specification'
      readonly configurationId: string
      readonly componentId: string
      readonly specificationKey: string
    }

export interface GeometryObservation {
  readonly id: string
  readonly target: GeometryObservationTarget
  readonly source: {
    readonly kind: GeometryObservationKind
    readonly label: string
    readonly url?: string
    readonly publishedAt?: string
    readonly observedAt?: string
  }
  readonly method: GeometryObservationMethod
  readonly verification: 'verified' | 'unverified' | 'estimated'
  readonly uncertainty?: {
    readonly value: number
    readonly unit: 'mm' | 'deg' | 'percent'
  }
  readonly notes?: string
}

export interface BikeProfileDocument {
  readonly documentType: typeof BIKE_PROFILE_DOCUMENT_TYPE
  readonly schemaVersion: typeof BIKE_PROFILE_SCHEMA_VERSION
  readonly id: string
  readonly name: string
  readonly recordKind: BikeRecordKind
  readonly identity: BikeIdentity
  readonly createdAt: string
  readonly updatedAt: string
  readonly coordinateSystems: readonly CoordinateSystem2D[]
  readonly frameSizes: readonly FrameSize[]
  readonly suspensionModels: readonly SuspensionModel[]
  readonly configurations: readonly BikeConfiguration[]
  readonly geometryObservations: readonly GeometryObservation[]
}

export interface ValidationIssue {
  readonly path: string
  readonly message: string
}

export interface BikeProfileValidationResult {
  readonly valid: boolean
  readonly issues: readonly ValidationIssue[]
}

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

const isPoint = (value: unknown): value is Point2 =>
  isRecord(value) && isFiniteNumber(value.x) && isFiniteNumber(value.y)

const uniqueIds = (items: readonly unknown[], getId: (item: Record<string, unknown>) => unknown) => {
  const seen = new Set<string>()
  return items.every((item) => {
    if (!isRecord(item) || !isNonEmptyString(getId(item))) return false
    const id = getId(item) as string
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
}

const frameGeometryKeys: readonly (keyof FrameGeometry)[] = [
  'headAngleDeg',
  'seatTubeAngleDeg',
  'reachMm',
  'stackMm',
  'wheelbaseMm',
  'chainstayLengthMm',
  'bbDropMm',
  'bbHeightMm',
  'seatTubeLengthMm',
  'effectiveTopTubeLengthMm',
  'frontCentreMm',
]

function validateTopology(value: unknown, path: string, issues: ValidationIssue[]): value is SuspensionTopology {
  if (!isRecord(value)) {
    issues.push({ path, message: 'Expected a suspension topology object.' })
    return false
  }

  if (value.type === 'single-pivot') {
    const valid = value.solverAdapter === 'single-pivot-v1' &&
      isPoint(value.pivot) &&
      isPoint(value.axleAtTopOut) &&
      isPoint(value.movingShockEyeAtTopOut) &&
      isPoint(value.fixedShockEye)
    if (!valid) issues.push({ path, message: 'Single Pivot topology is missing valid coordinates or its supported solver adapter.' })
    return valid
  }

  if (value.type === 'four-bar') {
    const mount = value.shockMount
    const valid = value.solverAdapter === 'four-bar-coupler-axle-v1' &&
      isPoint(value.crankPivot) &&
      isPoint(value.rockerPivot) &&
      isPositiveNumber(value.crankLengthMm) &&
      isPositiveNumber(value.couplerLengthMm) &&
      isPositiveNumber(value.rockerLengthMm) &&
      isFiniteNumber(value.inputAngleAtTopOutRad) &&
      (value.assemblyBranch === 1 || value.assemblyBranch === -1) &&
      isPoint(value.axleOnCoupler) &&
      isRecord(mount) &&
      ['crank', 'coupler', 'rocker'].includes(String(mount.link)) &&
      isPoint(mount.local) &&
      isPoint(value.fixedShockEye)
    if (!valid) issues.push({ path, message: 'Four-bar topology does not match the supported coupler-axle solver contract.' })
    return valid
  }

  if (value.type === 'unsupported') {
    const valid = value.solverAdapter === null &&
      isNonEmptyString(value.label) &&
      (value.description === undefined || typeof value.description === 'string')
    if (!valid) issues.push({ path, message: 'Unsupported topology needs a label and a null solver adapter.' })
    return valid
  }

  issues.push({ path: path + '.type', message: 'Unknown suspension topology. Preserve it as an unsupported draft instead of attempting to calculate it.' })
  return false
}

const suspensionTopologyPointIds = (topology: unknown): readonly string[] => {
  if (!isRecord(topology)) return []
  if (topology.type === 'single-pivot') {
    return ['main-pivot', 'rear-axle-top-out', 'moving-shock-eye-top-out', 'fixed-shock-eye']
  }
  if (topology.type === 'four-bar') {
    return [
      'crank-pivot',
      'rocker-pivot',
      'rear-axle-coupler-local',
      'moving-shock-eye-link-local',
      'fixed-shock-eye',
    ]
  }
  return []
}

function validateComponent(value: unknown, path: string, issues: ValidationIssue[]): value is ComponentInstance {
  if (!isRecord(value) || !isNonEmptyString(value.id)) {
    issues.push({ path, message: 'Component needs a non-empty id.' })
    return false
  }
  const roles: readonly string[] = ['fork', 'rear-shock', 'front-wheel', 'rear-wheel', 'front-tyre', 'rear-tyre', 'other']
  if (!roles.includes(String(value.role))) {
    issues.push({ path: path + '.role', message: 'Unknown component role.' })
    return false
  }
  if (!isRecord(value.specifications)) {
    issues.push({ path: path + '.specifications', message: 'Expected a component specifications object.' })
    return false
  }
  for (const [key, spec] of Object.entries(value.specifications)) {
    if (spec !== null && typeof spec !== 'string' && typeof spec !== 'boolean' && !isFiniteNumber(spec)) {
      issues.push({ path: path + '.specifications.' + key, message: 'Component values must be strings, finite numbers, booleans or null.' })
      return false
    }
  }
  const stroke = value.specifications.strokeMm
  if (stroke !== undefined && !isPositiveNumber(stroke)) {
    issues.push({ path: path + '.specifications.strokeMm', message: 'Shock/fork stroke must be a positive finite value when supplied.' })
    return false
  }
  return true
}

/**
 * Validate without normalizing or stripping unknown fields. This lets clients
 * retain forward-compatible metadata when reading and re-exporting a document.
 */
export function validateBikeProfile(value: unknown): BikeProfileValidationResult {
  const issues: ValidationIssue[] = []
  const issue = (path: string, message: string) => issues.push({ path, message })

  if (!isRecord(value)) {
    return { valid: false, issues: [{ path: '$', message: 'Expected a Bike Profile JSON object.' }] }
  }

  if (value.documentType !== BIKE_PROFILE_DOCUMENT_TYPE) issue('documentType', 'Unexpected document type.')
  if (value.schemaVersion !== BIKE_PROFILE_SCHEMA_VERSION) issue('schemaVersion', 'Unsupported Bike Profile schema version.')
  if (!isNonEmptyString(value.id)) issue('id', 'A non-empty document id is required.')
  if (!isNonEmptyString(value.name)) issue('name', 'A non-empty bike profile name is required.')
  if (!['real-bike', 'custom-build', 'synthetic-study'].includes(String(value.recordKind))) issue('recordKind', 'Unknown record kind.')
  if (!isRecord(value.identity)) issue('identity', 'Expected an identity object.')
  else {
    if (value.identity.modelYear !== undefined &&
      (!Number.isInteger(value.identity.modelYear) || typeof value.identity.modelYear !== 'number' ||
        value.identity.modelYear < 1880 || value.identity.modelYear > 2200)) {
      issue('identity.modelYear', 'Model year must be an integer between 1880 and 2200.')
    }
    if (value.identity.category !== undefined &&
      !['downhill', 'enduro', 'trail', 'cross-country', 'other'].includes(String(value.identity.category))) {
      issue('identity.category', 'Unknown bike category.')
    }
  }
  if (!isTimestamp(value.createdAt)) issue('createdAt', 'Expected a valid ISO-compatible timestamp.')
  if (!isTimestamp(value.updatedAt)) issue('updatedAt', 'Expected a valid ISO-compatible timestamp.')

  const coordinateSystems = Array.isArray(value.coordinateSystems) ? value.coordinateSystems : []
  const frameSizes = Array.isArray(value.frameSizes) ? value.frameSizes : []
  const suspensionModels = Array.isArray(value.suspensionModels) ? value.suspensionModels : []
  const configurations = Array.isArray(value.configurations) ? value.configurations : []
  const observations = Array.isArray(value.geometryObservations) ? value.geometryObservations : []

  if (!Array.isArray(value.coordinateSystems)) issue('coordinateSystems', 'Expected an array.')
  if (!Array.isArray(value.frameSizes)) issue('frameSizes', 'Expected an array.')
  if (!Array.isArray(value.suspensionModels)) issue('suspensionModels', 'Expected an array.')
  if (!Array.isArray(value.configurations)) issue('configurations', 'Expected an array.')
  if (!Array.isArray(value.geometryObservations)) issue('geometryObservations', 'Expected an array.')

  if (!uniqueIds(coordinateSystems, (item) => item.id)) issue('coordinateSystems', 'Coordinate-system ids must be non-empty and unique.')
  if (!uniqueIds(frameSizes, (item) => item.id)) issue('frameSizes', 'Frame-size ids must be non-empty and unique.')
  if (!uniqueIds(suspensionModels, (item) => item.id)) issue('suspensionModels', 'Suspension-model ids must be non-empty and unique.')
  if (!uniqueIds(configurations, (item) => item.id)) issue('configurations', 'Configuration ids must be non-empty and unique.')
  if (!uniqueIds(observations, (item) => item.id)) issue('geometryObservations', 'Observation ids must be non-empty and unique.')

  const coordinateIds = new Set(coordinateSystems.filter(isRecord).map((item) => String(item.id)))
  const frameSizeById = new Map(frameSizes.filter(isRecord).map((item) => [String(item.id), item]))
  const suspensionById = new Map(suspensionModels.filter(isRecord).map((item) => [String(item.id), item]))
  const configurationById = new Map(configurations.filter(isRecord).map((item) => [String(item.id), item]))

  coordinateSystems.forEach((item, index) => {
    const path = 'coordinateSystems[' + index + ']'
    if (!isRecord(item)) {
      issue(path, 'Expected a coordinate-system object.')
      return
    }
    if (!isNonEmptyString(item.name) || item.kind !== 'frame-side-view' ||
      (item.origin !== 'bottom-bracket' && item.origin !== 'custom') ||
      item.positiveX !== 'toward-front-wheel' || item.positiveY !== 'up' ||
      (item.origin === 'custom' && !isPoint(item.originOffsetMm)) ||
      (item.origin === 'bottom-bracket' && item.originOffsetMm !== undefined && !isPoint(item.originOffsetMm)) ||
      !isRecord(item.units) || item.units.length !== 'mm' || item.units.angle !== 'rad') {
      issue(path, 'Coordinate system must explicitly use a 2D frame view, +X forward, +Y up, millimetres and radians.')
    }
  })

  frameSizes.forEach((item, index) => {
    const path = 'frameSizes[' + index + ']'
    if (!isRecord(item)) {
      issue(path, 'Expected a frame-size object.')
      return
    }
    if (!isNonEmptyString(item.label)) issue(path + '.label', 'Frame-size label is required.')
    if (!coordinateIds.has(String(item.coordinateSystemId))) issue(path + '.coordinateSystemId', 'Referenced coordinate system does not exist.')
    if (!isRecord(item.geometry)) {
      issue(path + '.geometry', 'Expected a frame geometry object.')
    } else {
      for (const key of frameGeometryKeys) {
        const dimension = item.geometry[key]
        if (dimension !== undefined && !isFiniteNumber(dimension)) {
          issue(path + '.geometry.' + key, 'Frame geometry values must be finite numbers.')
        }
      }
    }
  })

  suspensionModels.forEach((item, index) => {
    const path = 'suspensionModels[' + index + ']'
    if (!isRecord(item)) {
      issue(path, 'Expected a suspension-model object.')
      return
    }
    if (!isNonEmptyString(item.name)) issue(path + '.name', 'Suspension-model name is required.')
    const frameSize = frameSizeById.get(String(item.frameSizeId))
    if (!frameSize) issue(path + '.frameSizeId', 'Referenced frame size does not exist.')
    if (!coordinateIds.has(String(item.coordinateSystemId))) issue(path + '.coordinateSystemId', 'Referenced coordinate system does not exist.')
    else if (frameSize && String(frameSize.coordinateSystemId) !== String(item.coordinateSystemId)) {
      issue(path + '.coordinateSystemId', 'Suspension model and frame size must use the same coordinate system.')
    }
    if (item.referencePose !== 'top-out' && item.referencePose !== 'user-defined') {
      issue(path + '.referencePose', 'Reference pose must be top-out or explicitly user-defined.')
    }
    validateTopology(item.topology, path + '.topology', issues)
  })

  configurations.forEach((item, index) => {
    const path = 'configurations[' + index + ']'
    if (!isRecord(item)) {
      issue(path, 'Expected a bike configuration object.')
      return
    }
    if (!isNonEmptyString(item.name)) issue(path + '.name', 'Configuration name is required.')
    const frameSize = frameSizeById.get(String(item.frameSizeId))
    const suspension = suspensionById.get(String(item.suspensionModelId))
    if (!frameSize) issue(path + '.frameSizeId', 'Referenced frame size does not exist.')
    if (!suspension) issue(path + '.suspensionModelId', 'Referenced suspension model does not exist.')
    else if (String(suspension.frameSizeId) !== String(item.frameSizeId)) {
      issue(path + '.suspensionModelId', 'Suspension model must belong to the selected frame size.')
    }
    const states = Array.isArray(item.stateSelections) ? item.stateSelections : []
    if (!Array.isArray(item.stateSelections)) issue(path + '.stateSelections', 'Expected an array.')
    const stateIds = states.filter(isRecord).map((state) => String(state.systemId))
    if (new Set(stateIds).size !== stateIds.length) {
      issue(path + '.stateSelections', 'A configuration may select only one position per adjustment system.')
    }
    states.forEach((state, stateIndex) => {
      if (!isRecord(state) || !isNonEmptyString(state.systemId) ||
        !isNonEmptyString(state.systemName) || !isNonEmptyString(state.optionId) ||
        !isNonEmptyString(state.label)) {
        issue(path + '.stateSelections[' + stateIndex + ']', 'Each adjustment selection needs system, option and label identifiers.')
      }
    })
    const components = Array.isArray(item.components) ? item.components : []
    if (!Array.isArray(item.components)) issue(path + '.components', 'Expected an array.')
    if (!uniqueIds(components, (component) => component.id)) {
      issue(path + '.components', 'Component ids must be non-empty and unique within the configuration.')
    }
    components.forEach((component, componentIndex) => {
      validateComponent(component, path + '.components[' + componentIndex + ']', issues)
    })
  })

  observations.forEach((item, index) => {
    const path = 'geometryObservations[' + index + ']'
    if (!isRecord(item) || !isNonEmptyString(item.id) || !isRecord(item.source) || !isRecord(item.target)) {
      issue(path, 'Observation needs an id, source and target.')
      return
    }
    if (!['manufacturer-publication', 'direct-measurement', 'third-party-measurement',
      'calibrated-photo', 'curve-digitization', 'user-input', 'inferred', 'synthetic'].includes(String(item.source.kind))) {
      issue(path + '.source.kind', 'Unknown observation source kind.')
    }
    if (!isNonEmptyString(item.source.label)) issue(path + '.source.label', 'Observation source label is required.')
    if (!['manufacturer-specification', 'direct-measurement', 'third-party-report',
      'photo-calibration', 'curve-digitization', 'manual-entry', 'geometric-inference', 'synthetic-fixture'].includes(String(item.method))) {
      issue(path + '.method', 'Unknown observation method.')
    }
    if (!['verified', 'unverified', 'estimated'].includes(String(item.verification))) {
      issue(path + '.verification', 'Unknown verification state.')
    }
    if (item.uncertainty !== undefined) {
      if (!isRecord(item.uncertainty) || !isFiniteNumber(item.uncertainty.value) ||
        item.uncertainty.value < 0 || !['mm', 'deg', 'percent'].includes(String(item.uncertainty.unit))) {
        issue(path + '.uncertainty', 'Uncertainty must be a non-negative value with an explicit unit.')
      }
    }

    const target = item.target
    if (target.kind === 'frame-dimension') {
      const frame = frameSizeById.get(String(target.frameSizeId))
      if (!frame) issue(path + '.target.frameSizeId', 'Observation references a missing frame size.')
      if (!frameGeometryKeys.includes(String(target.field) as keyof FrameGeometry)) {
        issue(path + '.target.field', 'Observation references an unknown frame dimension.')
      }
    } else if (target.kind === 'suspension-point') {
      const suspension = suspensionById.get(String(target.suspensionModelId))
      if (!suspension) {
        issue(path + '.target.suspensionModelId', 'Observation references a missing suspension model.')
      }
      if (!isNonEmptyString(target.pointId)) {
        issue(path + '.target.pointId', 'Suspension point id is required.')
      } else if (suspension && isRecord(suspension.topology)) {
        const knownPointIds = suspensionTopologyPointIds(suspension.topology)
        if (knownPointIds.length > 0 && !knownPointIds.includes(target.pointId)) {
          issue(
            path + '.target.pointId',
            'Observation references a point that does not exist in this suspension topology.',
          )
        }
      }
    } else if (target.kind === 'component-specification') {
      const configuration = configurationById.get(String(target.configurationId))
      if (!configuration) {
        issue(path + '.target.configurationId', 'Observation references a missing configuration.')
      } else if (Array.isArray(configuration.components) &&
        !configuration.components.some((component) => isRecord(component) && component.id === target.componentId)) {
        issue(path + '.target.componentId', 'Observation references a missing component.')
      }
      if (!isNonEmptyString(target.specificationKey)) issue(path + '.target.specificationKey', 'Component specification key is required.')
    } else {
      issue(path + '.target.kind', 'Unknown observation target kind.')
    }
  })

  return { valid: issues.length === 0, issues }
}

export function isBikeProfileDocument(value: unknown): value is BikeProfileDocument {
  return validateBikeProfile(value).valid
}
