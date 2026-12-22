import type { FourBarModel } from '../engine/kinematics/fourBar'
import type { SinglePivotModel } from '../engine/kinematics/types'
import type { BikeProfileDocument, BikeConfiguration, SuspensionModel } from './bikeProfile'
import { validateBikeProfile } from './bikeProfile'

export type KinematicsModelBuildResult =
  | {
      readonly ok: true
      readonly mechanism: 'single-pivot'
      readonly model: SinglePivotModel
      readonly frameSizeId: string
      readonly configurationId: string
    }
  | {
      readonly ok: true
      readonly mechanism: 'four-bar'
      readonly model: FourBarModel
      readonly frameSizeId: string
      readonly configurationId: string
    }
  | {
      readonly ok: false
      readonly issues: readonly string[]
    }

export interface KinematicsModelBuildOptions {
  readonly sweepDegrees: number
  readonly sampleCount?: number
}

/**
 * Maps the versioned domain model onto one of the current, explicitly
 * supported solver contracts. It never fills unknown shock stroke or maps an
 * unsupported topology to a nearby solver.
 */
export function buildKinematicsModel(
  profile: BikeProfileDocument,
  configurationId: string,
  options: KinematicsModelBuildOptions,
): KinematicsModelBuildResult {
  const validation = validateBikeProfile(profile)
  if (!validation.valid) {
    return {
      ok: false,
      issues: validation.issues.map((issue) => issue.path + ': ' + issue.message),
    }
  }

  if (!Number.isFinite(options.sweepDegrees) || options.sweepDegrees < 0 || options.sweepDegrees > 360) {
    return { ok: false, issues: ['sweepDegrees must be a finite value between 0 and 360.'] }
  }

  const sampleCount = options.sampleCount ?? 101
  if (!Number.isInteger(sampleCount) || sampleCount < 3 || sampleCount > 2001) {
    return { ok: false, issues: ['sampleCount must be an integer between 3 and 2001.'] }
  }

  const configuration = profile.configurations.find((item) => item.id === configurationId)
  if (!configuration) {
    return { ok: false, issues: ['The selected bike configuration does not exist.'] }
  }

  const suspension = profile.suspensionModels.find(
    (item) => item.id === configuration.suspensionModelId,
  )
  if (!suspension) {
    return { ok: false, issues: ['The selected configuration does not reference a suspension model.'] }
  }

  const rearShocks = configuration.components.filter((component) => component.role === 'rear-shock')
  if (rearShocks.length !== 1) {
    return {
      ok: false,
      issues: ['The selected configuration must contain exactly one rear-shock component.'],
    }
  }

  const shockStroke = rearShocks[0].specifications.strokeMm
  if (typeof shockStroke !== 'number' || !Number.isFinite(shockStroke) || shockStroke <= 0) {
    return {
      ok: false,
      issues: ['The rear shock must provide a known, positive strokeMm value before kinematics can be solved.'],
    }
  }

  const modelName = profile.name + ' · ' + suspension.name
  const sweepRad = options.sweepDegrees * Math.PI / 180

  if (suspension.topology.type === 'single-pivot') {
    const topology = suspension.topology
    if (suspension.referencePose !== 'top-out') {
      return {
        ok: false,
        issues: ['The current Single Pivot adapter requires a top-out reference pose.'],
      }
    }

    return {
      ok: true,
      mechanism: 'single-pivot',
      frameSizeId: configuration.frameSizeId,
      configurationId,
      model: {
        id: profile.id + ':' + configuration.id + ':' + suspension.id,
        name: modelName,
        pivot: topology.pivot,
        axleAtTopOut: topology.axleAtTopOut,
        shockMountAtTopOut: topology.movingShockEyeAtTopOut,
        fixedShockEye: topology.fixedShockEye,
        shockStrokeMm: shockStroke,
        sweepEndRad: sweepRad,
        sampleCount,
      },
    }
  }

  if (suspension.topology.type === 'four-bar') {
    const topology = suspension.topology
    if (suspension.referencePose !== 'top-out') {
      return {
        ok: false,
        issues: ['The current Four-bar adapter requires a top-out reference pose.'],
      }
    }

    return {
      ok: true,
      mechanism: 'four-bar',
      frameSizeId: configuration.frameSizeId,
      configurationId,
      model: {
        id: profile.id + ':' + configuration.id + ':' + suspension.id,
        name: modelName,
        crankPivot: topology.crankPivot,
        rockerPivot: topology.rockerPivot,
        crankLengthMm: topology.crankLengthMm,
        couplerLengthMm: topology.couplerLengthMm,
        rockerLengthMm: topology.rockerLengthMm,
        startAngleRad: topology.inputAngleAtTopOutRad,
        endAngleRad: topology.inputAngleAtTopOutRad + sweepRad,
        assemblyBranch: topology.assemblyBranch,
        axleOnCoupler: topology.axleOnCoupler,
        shockMount: topology.shockMount,
        fixedShockEye: topology.fixedShockEye,
        shockStrokeMm: shockStroke,
        sampleCount,
      },
    }
  }

  return {
    ok: false,
    issues: [
      'This suspension topology is saved as a draft, but no compatible kinematics solver is currently available.',
    ],
  }
}

export function getSelectedConfiguration(
  profile: BikeProfileDocument,
  configurationId: string,
): BikeConfiguration | null {
  return profile.configurations.find((item) => item.id === configurationId) ?? null
}

export function getSuspensionForConfiguration(
  profile: BikeProfileDocument,
  configuration: BikeConfiguration,
): SuspensionModel | null {
  return profile.suspensionModels.find((item) => item.id === configuration.suspensionModelId) ?? null
}
