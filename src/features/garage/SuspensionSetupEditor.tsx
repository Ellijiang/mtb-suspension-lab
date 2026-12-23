import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import {
  createKinematicAnalysisRun,
} from '../../domain/analysisRun'
import type { KinematicAnalysisRunDocument } from '../../domain/analysisRun'
import { exportKinematicAnalysisRunJson } from '../../domain/analysisRunJson'
import type {
  BikeProfileDocument,
  FourBarTopology,
  SinglePivotTopology,
  SuspensionModel,
  GeometryObservation,
} from '../../domain/bikeProfile'
import type { Point2 } from '../../engine/kinematics/types'
import type { StoredBikeProfile } from '../../storage/bikeProfileRepository'
import type { AnalysisRunRepository, StoredAnalysisRun } from '../../storage/analysisRunRepository'
import { safeFileBaseName } from '../../utils/safeFileBaseName'

type Mechanism = 'single-pivot' | 'four-bar'

interface SuspensionSetupEditorProps {
  readonly record: StoredBikeProfile
  readonly analysisRepository: AnalysisRunRepository
  readonly onSaveProfile: (
    profile: BikeProfileDocument,
    expectedRevision: number,
  ) => Promise<StoredBikeProfile>
}

type SetupFields = Record<string, string>

const initialFields: SetupFields = {
  shockStrokeMm: '',
  pivotX: '', pivotY: '', axleX: '', axleY: '', movingShockX: '', movingShockY: '', fixedShockX: '', fixedShockY: '',
  crankPivotX: '', crankPivotY: '', rockerPivotX: '', rockerPivotY: '',
  crankLengthMm: '', couplerLengthMm: '', rockerLengthMm: '',
  inputAngleDeg: '60', assemblyBranch: '-1',
  axleLocalX: '', axleLocalY: '', shockLink: 'coupler',
  shockLocalX: '', shockLocalY: '',
}

const makeId = (prefix: string) => prefix + '-' + (
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : Date.now().toString(36) + Math.random().toString(36).slice(2)
)

const numeric = (value: string): number | null => {
  if (value.trim() === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

const analysisMetric = (value: number | null | undefined, digits = 2): string =>
  value === null || value === undefined || !Number.isFinite(value)
    ? '—'
    : value.toFixed(digits)


const makePoint = (fields: SetupFields, xKey: string, yKey: string): Point2 | null => {
  const x = numeric(fields[xKey])
  const y = numeric(fields[yKey])
  return x === null || y === null ? null : { x, y }
}

const numberField = (
  key: string,
  label: string,
  value: string,
  onChange: (key: string, value: string) => void,
  step = '1',
) => (
  <label key={key}>{label}<input
    aria-label={label}
    type="number"
    step={step}
    value={value}
    onChange={(event) => onChange(key, event.target.value)}
  /></label>
)

const makePointObservations = (
  suspensionModelId: string,
  pointIds: readonly string[],
  timestamp: string,
): GeometryObservation[] => pointIds.map((pointId) => ({
  id: makeId('observation'),
  target: { kind: 'suspension-point', suspensionModelId, pointId },
  source: {
    kind: 'user-input',
    label: 'Entered in Bike Garage suspension setup',
    observedAt: timestamp,
  },
  method: 'manual-entry',
  verification: 'unverified',
}))

const topologyPointMap = (topology: SuspensionModel['topology']): Map<string, Point2> => {
  if (topology.type === 'single-pivot') {
    return new Map([
      ['main-pivot', topology.pivot],
      ['rear-axle-top-out', topology.axleAtTopOut],
      ['moving-shock-eye-top-out', topology.movingShockEyeAtTopOut],
      ['fixed-shock-eye', topology.fixedShockEye],
    ])
  }
  if (topology.type === 'four-bar') {
    return new Map([
      ['crank-pivot', topology.crankPivot],
      ['rocker-pivot', topology.rockerPivot],
      ['rear-axle-coupler-local', topology.axleOnCoupler],
      ['moving-shock-eye-link-local', topology.shockMount.local],
      ['fixed-shock-eye', topology.fixedShockEye],
    ])
  }
  return new Map()
}

const samePoint = (left: Point2 | undefined, right: Point2 | undefined): boolean =>
  left !== undefined && right !== undefined &&
  left.x === right.x && left.y === right.y

const buildTopology = (mechanism: Mechanism, fields: SetupFields): {
  topology: SinglePivotTopology | FourBarTopology | null
  observationPointIds: string[]
  issues: string[]
} => {
  const issues: string[] = []
  if (mechanism === 'single-pivot') {
    const pivot = makePoint(fields, 'pivotX', 'pivotY')
    const axleAtTopOut = makePoint(fields, 'axleX', 'axleY')
    const movingShockEyeAtTopOut = makePoint(fields, 'movingShockX', 'movingShockY')
    const fixedShockEye = makePoint(fields, 'fixedShockX', 'fixedShockY')
    if (!pivot) issues.push('Main pivot: enter finite X and Y coordinates.')
    if (!axleAtTopOut) issues.push('Rear axle at top-out: enter finite X and Y coordinates.')
    if (!movingShockEyeAtTopOut) issues.push('Moving shock eye at top-out: enter finite X and Y coordinates.')
    if (!fixedShockEye) issues.push('Fixed shock eye: enter finite X and Y coordinates.')
    if (issues.length > 0 || !pivot || !axleAtTopOut || !movingShockEyeAtTopOut || !fixedShockEye) {
      return { topology: null, observationPointIds: [], issues }
    }
    return {
      topology: {
        type: 'single-pivot',
        solverAdapter: 'single-pivot-v1',
        pivot,
        axleAtTopOut,
        movingShockEyeAtTopOut,
        fixedShockEye,
      },
      observationPointIds: ['main-pivot', 'rear-axle-top-out', 'moving-shock-eye-top-out', 'fixed-shock-eye'],
      issues: [],
    }
  }

  const crankPivot = makePoint(fields, 'crankPivotX', 'crankPivotY')
  const rockerPivot = makePoint(fields, 'rockerPivotX', 'rockerPivotY')
  const axleOnCoupler = makePoint(fields, 'axleLocalX', 'axleLocalY')
  const shockLocal = makePoint(fields, 'shockLocalX', 'shockLocalY')
  const fixedShockEye = makePoint(fields, 'fixedShockX', 'fixedShockY')
  const crankLengthMm = numeric(fields.crankLengthMm)
  const couplerLengthMm = numeric(fields.couplerLengthMm)
  const rockerLengthMm = numeric(fields.rockerLengthMm)
  const inputAngleDeg = numeric(fields.inputAngleDeg)
  if (!crankPivot) issues.push('Crank pivot: enter finite X and Y coordinates.')
  if (!rockerPivot) issues.push('Rocker pivot: enter finite X and Y coordinates.')
  if (crankLengthMm === null || crankLengthMm <= 0) issues.push('Crank length must be positive.')
  if (couplerLengthMm === null || couplerLengthMm <= 0) issues.push('Coupler length must be positive.')
  if (rockerLengthMm === null || rockerLengthMm <= 0) issues.push('Rocker length must be positive.')
  if (inputAngleDeg === null) issues.push('Top-out crank angle must be a finite number.')
  if (!axleOnCoupler) issues.push('Rear axle position on coupler: enter local X and Y coordinates.')
  if (!shockLocal) issues.push('Moving shock eye on its link: enter local X and Y coordinates.')
  if (!fixedShockEye) issues.push('Fixed shock eye: enter finite X and Y coordinates.')
  if (fields.shockLink !== 'crank' && fields.shockLink !== 'coupler' && fields.shockLink !== 'rocker') {
    issues.push('Choose a supported shock attachment link.')
  }
  if (issues.length > 0 || !crankPivot || !rockerPivot || !axleOnCoupler || !shockLocal ||
    !fixedShockEye || crankLengthMm === null || couplerLengthMm === null ||
    rockerLengthMm === null || inputAngleDeg === null) {
    return { topology: null, observationPointIds: [], issues }
  }

  return {
    topology: {
      type: 'four-bar',
      solverAdapter: 'four-bar-coupler-axle-v1',
      crankPivot,
      rockerPivot,
      crankLengthMm,
      couplerLengthMm,
      rockerLengthMm,
      inputAngleAtTopOutRad: inputAngleDeg * Math.PI / 180,
      assemblyBranch: fields.assemblyBranch === '1' ? 1 : -1,
      axleOnCoupler,
      shockMount: {
        link: fields.shockLink as FourBarTopology['shockMount']['link'],
        local: shockLocal,
      },
      fixedShockEye,
    },
    observationPointIds: [
      'crank-pivot',
      'rocker-pivot',
      'rear-axle-coupler-local',
      'moving-shock-eye-link-local',
      'fixed-shock-eye',
    ],
    issues: [],
  }
}

function exportAnalysisRun(run: KinematicAnalysisRunDocument) {
  const json = exportKinematicAnalysisRunJson(run)
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = safeFileBaseName(run.name, 'analysis-run') + '.analysis.json'
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function SuspensionSetupEditor({ record, analysisRepository, onSaveProfile }: SuspensionSetupEditorProps) {
  const [mechanism, setMechanism] = useState<Mechanism>('single-pivot')
  const [frameSizeId, setFrameSizeId] = useState(record.profile.frameSizes[0]?.id ?? '')
  const [modelName, setModelName] = useState('Rear suspension')
  const [editingConfigurationId, setEditingConfigurationId] = useState<string | null>(null)
  const [fields, setFields] = useState<SetupFields>(initialFields)
  const [sweepDegrees, setSweepDegrees] = useState('10')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [analysisHistory, setAnalysisHistory] = useState<readonly StoredAnalysisRun[]>([])

  const updateField = (key: string, value: string) => {
    setFields((current) => ({ ...current, [key]: value }))
  }

  const resetSuspensionEditor = () => {
    setEditingConfigurationId(null)
    setFrameSizeId(record.profile.frameSizes[0]?.id ?? '')
    setModelName('Rear suspension')
    setFields(initialFields)
  }

  const openSuspensionEditor = (configurationId: string) => {
    const configuration = record.profile.configurations.find((item) => item.id === configurationId)
    const suspension = configuration
      ? record.profile.suspensionModels.find((item) => item.id === configuration.suspensionModelId)
      : undefined
    if (!configuration || !suspension || suspension.topology.type === 'unsupported') {
      setError('This saved suspension model is unsupported and cannot be edited with the current solver.')
      return
    }

    const shockComponent = configuration.components.find((item) => item.role === 'rear-shock')
    const strokeValue = shockComponent?.specifications.strokeMm
    const stroke = typeof strokeValue === 'number' || typeof strokeValue === 'string'
      ? String(strokeValue)
      : ''

    const nextFields: SetupFields = { ...initialFields, shockStrokeMm: stroke }
    if (suspension.topology.type === 'single-pivot') {
      const topology = suspension.topology
      Object.assign(nextFields, {
        pivotX: String(topology.pivot.x),
        pivotY: String(topology.pivot.y),
        axleX: String(topology.axleAtTopOut.x),
        axleY: String(topology.axleAtTopOut.y),
        movingShockX: String(topology.movingShockEyeAtTopOut.x),
        movingShockY: String(topology.movingShockEyeAtTopOut.y),
        fixedShockX: String(topology.fixedShockEye.x),
        fixedShockY: String(topology.fixedShockEye.y),
      })
      setMechanism('single-pivot')
    } else {
      const topology = suspension.topology
      Object.assign(nextFields, {
        crankPivotX: String(topology.crankPivot.x),
        crankPivotY: String(topology.crankPivot.y),
        rockerPivotX: String(topology.rockerPivot.x),
        rockerPivotY: String(topology.rockerPivot.y),
        crankLengthMm: String(topology.crankLengthMm),
        couplerLengthMm: String(topology.couplerLengthMm),
        rockerLengthMm: String(topology.rockerLengthMm),
        inputAngleDeg: String(topology.inputAngleAtTopOutRad * 180 / Math.PI),
        assemblyBranch: String(topology.assemblyBranch),
        axleLocalX: String(topology.axleOnCoupler.x),
        axleLocalY: String(topology.axleOnCoupler.y),
        shockLink: topology.shockMount.link,
        shockLocalX: String(topology.shockMount.local.x),
        shockLocalY: String(topology.shockMount.local.y),
        fixedShockX: String(topology.fixedShockEye.x),
        fixedShockY: String(topology.fixedShockEye.y),
      })
      setMechanism('four-bar')
    }

    setEditingConfigurationId(configurationId)
    setFrameSizeId(configuration.frameSizeId)
    setModelName(suspension.name)
    setFields(nextFields)
    setError('')
    setMessage('Editing saved suspension setup. Existing analysis snapshots will remain unchanged.')
  }

  const saveSuspensionModel = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')
    setMessage('')
    const selectedFrame = record.profile.frameSizes.find((size) => size.id === frameSizeId)
    if (!selectedFrame) {
      setError('Choose a valid frame size first.')
      return
    }
    if (!modelName.trim()) {
      setError('Enter a name for this suspension model.')
      return
    }
    const stroke = numeric(fields.shockStrokeMm)
    if (stroke === null || stroke <= 0) {
      setError('Rear shock stroke must be a known positive value in mm.')
      return
    }
    const built = buildTopology(mechanism, fields)
    if (!built.topology) {
      setError(built.issues.join('\n'))
      return
    }

    const existingConfiguration = editingConfigurationId
      ? record.profile.configurations.find((item) => item.id === editingConfigurationId)
      : undefined
    const existingSuspension = existingConfiguration
      ? record.profile.suspensionModels.find((item) => item.id === existingConfiguration.suspensionModelId)
      : undefined
    if (editingConfigurationId && (!existingConfiguration || !existingSuspension)) {
      setError('The saved suspension setup no longer exists. Reload the bike profile and try again.')
      return
    }

    const existingShock = existingConfiguration?.components.find((item) => item.role === 'rear-shock')
    const suspensionModelId = existingSuspension?.id ?? makeId('suspension')
    const configurationId = existingConfiguration?.id ?? makeId('configuration')
    const shockComponentId = existingShock?.id ?? makeId('rear-shock')
    const existingStrokeValue = existingShock?.specifications.strokeMm
    const strokeChanged = existingShock === undefined || existingStrokeValue !== stroke
    const oldPointMap = existingSuspension
      ? topologyPointMap(existingSuspension.topology)
      : new Map<string, Point2>()
    const newPointMap = topologyPointMap(built.topology)
    const frameCoordinateSystemChanged = existingSuspension !== undefined &&
      existingSuspension.frameSizeId !== frameSizeId
    const changedPointIds = [...newPointMap.entries()]
      .filter(([pointId, point]) =>
        frameCoordinateSystemChanged || !samePoint(oldPointMap.get(pointId), point),
      )
      .map(([pointId]) => pointId)
    const obsoletePointIds = new Set([
      ...changedPointIds,
      ...[...oldPointMap.keys()].filter((pointId) => !newPointMap.has(pointId)),
    ])

    setBusy(true)
    try {
      const now = new Date().toISOString()
      const suspensionModel: SuspensionModel = {
        ...(existingSuspension ?? {}),
        id: suspensionModelId,
        name: modelName.trim(),
        frameSizeId,
        coordinateSystemId: selectedFrame.coordinateSystemId,
        referencePose: 'top-out',
        topology: built.topology,
        notes: 'User-entered kinematics geometry. Point coordinates are not OEM verified.',
      }
      const nextShockComponent = {
        ...(existingShock ?? {}),
        id: shockComponentId,
        role: 'rear-shock' as const,
        specifications: {
          ...(existingShock?.specifications ?? {}),
          strokeMm: stroke,
        },
        notes: existingShock?.notes ??
          'Shock stroke entered by user; eye-to-eye length is not required by the current kinematics adapter.',
      }
      const nextConfiguration = {
        ...(existingConfiguration ?? {}),
        id: configurationId,
        name: selectedFrame.label + ' · ' + modelName.trim(),
        frameSizeId,
        suspensionModelId,
        stateSelections: existingConfiguration?.stateSelections ?? [],
        components: existingConfiguration
          ? existingConfiguration.components.some((item) => item.role === 'rear-shock')
            ? existingConfiguration.components.map((item) =>
                item.id === existingShock?.id ? nextShockComponent : item,
              )
            : [...existingConfiguration.components, nextShockComponent]
          : [nextShockComponent],
      }

      const observationsWithoutStaleValues = record.profile.geometryObservations.filter((observation) => {
        const target = observation.target
        if (
          changedPointIds.length > 0 &&
          target.kind === 'suspension-point' &&
          target.suspensionModelId === suspensionModelId &&
          obsoletePointIds.has(target.pointId)
        ) return false
        if (
          strokeChanged &&
          target.kind === 'component-specification' &&
          target.configurationId === configurationId &&
          target.componentId === shockComponentId &&
          target.specificationKey === 'strokeMm'
        ) return false
        return true
      })
      const newObservations = [
        ...makePointObservations(suspensionModelId, changedPointIds, now),
        ...(strokeChanged ? [{
          id: makeId('observation'),
          target: {
            kind: 'component-specification' as const,
            configurationId,
            componentId: shockComponentId,
            specificationKey: 'strokeMm',
          },
          source: {
            kind: 'user-input' as const,
            label: 'Rear shock stroke entered in Bike Garage',
            observedAt: now,
          },
          method: 'manual-entry' as const,
          verification: 'unverified' as const,
        }] : []),
      ]
      const updated: BikeProfileDocument = {
        ...record.profile,
        updatedAt: now,
        suspensionModels: existingSuspension
          ? record.profile.suspensionModels.map((item) =>
              item.id === suspensionModelId ? suspensionModel : item,
            )
          : [...record.profile.suspensionModels, suspensionModel],
        configurations: existingConfiguration
          ? record.profile.configurations.map((item) =>
              item.id === configurationId ? nextConfiguration : item,
            )
          : [...record.profile.configurations, nextConfiguration],
        geometryObservations: [...observationsWithoutStaleValues, ...newObservations],
      }
      await onSaveProfile(updated, record.revision)
      setMessage(
        editingConfigurationId
          ? 'Suspension setup updated. Previous AnalysisRun snapshots remain unchanged.'
          : 'Suspension model saved. All entered geometry is marked unverified until you add a source or measurement.',
      )
      resetSuspensionEditor()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to save suspension model.')
    } finally {
      setBusy(false)
    }
  }

  const createAnalysis = async (configurationId: string) => {
    setError('')
    setMessage('')
    const sweep = numeric(sweepDegrees)
    if (sweep === null || sweep < 0 || sweep > 360) {
      setError('Suspension sweep must be between 0° and 360°.')
      return
    }
    const buildEnvironment = (import.meta as ImportMeta & { readonly env?: { readonly VITE_GIT_COMMIT_SHA?: string } }).env
    const solverRevision = buildEnvironment?.VITE_GIT_COMMIT_SHA
    if (!solverRevision || !/^[0-9a-f]{40}$/i.test(solverRevision)) {
      setError('This build has no exact Git commit embedded. For a reproducible Analysis Run, rebuild with VITE_GIT_COMMIT_SHA set to the 40-character source commit SHA.')
      return
    }

    setBusy(true)
    setMessage('Building analysis snapshot…')
    try {
      const created = createKinematicAnalysisRun(record.profile, record.revision, configurationId, {
        id: makeId('analysis'),
        name: record.profile.name + ' · ' + new Date().toLocaleString(),
        solverRevision,
        sweepDegrees: sweep,
        sampleCount: 101,
      })
      if (!created.ok) {
        setError(created.issues.join('\n'))
        return
      }

      setMessage('Saving analysis snapshot locally…')
      await analysisRepository.create(created.run)
      const history = await analysisRepository.list(record.profile.id)
      setAnalysisHistory(history)
      const valid = created.run.result.solverResult.valid
      const sampleCount = created.run.result.solverResult.samples.length
      setMessage(
        'Analysis snapshot saved. ' + sampleCount + ' samples; ' +
        (valid ? 'solver result valid.' : 'solver diagnostics recorded; review warnings/errors.'),
      )
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to save the analysis snapshot.')
    } finally {
      setBusy(false)
    }
  }

  const currentAnalyses = useMemo(() => {
    return record.profile.configurations.map((configuration) => {
      const suspension = record.profile.suspensionModels.find((item) => item.id === configuration.suspensionModelId)
      return { configuration, suspension }
    })
  }, [record.profile])

  useEffect(() => {
    let cancelled = false
    void analysisRepository.list(record.profile.id)
      .then((runs) => { if (!cancelled) setAnalysisHistory(runs) })
      .catch(() => { if (!cancelled) setAnalysisHistory([]) })
    return () => { cancelled = true }
  }, [analysisRepository, record.profile.id, record.revision])


  const selectedFrames = record.profile.frameSizes

  return (
    <section className="suspension-setup">
      <div className="garage-subheading"><strong>Suspension models & analysis</strong><span>{record.profile.suspensionModels.length} MODEL(S)</span></div>
      <p className="suspension-setup-intro">
        Enter measured or sourced coordinates to add a supported suspension mechanism. Coordinates and shock stroke are stored with unverified provenance until you attach evidence.
      </p>

      <form className="suspension-setup-form" onSubmit={saveSuspensionModel}>
        <div className="garage-form-grid">
          <label>Frame size<select
            aria-label="Suspension frame size"
            value={frameSizeId}
            disabled={busy || editingConfigurationId !== null}
            onChange={(event) => {
              const nextFrameSizeId = event.target.value
              setFrameSizeId(nextFrameSizeId)
              setFields((current) => ({
                ...initialFields,
                shockStrokeMm: current.shockStrokeMm,
                assemblyBranch: current.assemblyBranch,
                shockLink: current.shockLink,
              }))
              setError('')
              setMessage('Frame size changed. Re-enter geometry measured in this frame size coordinate system.')
            }}
          >
            {selectedFrames.map((size) => <option key={size.id} value={size.id}>{size.label}</option>)}
          </select></label>
          {editingConfigurationId && (
            <p className="suspension-setup-intro">
              Frame size is fixed while editing because each size has its own coordinate system. Create a separate setup for another size.
            </p>
          )}
          <label>Mechanism<select aria-label="Suspension mechanism" value={mechanism} onChange={(event) => setMechanism(event.target.value as Mechanism)}>
            <option value="single-pivot">Single Pivot</option>
            <option value="four-bar">Four-bar (coupler axle)</option>
          </select></label>
          <label>Model name<input aria-label="Suspension model name" value={modelName} onChange={(event) => setModelName(event.target.value)} /></label>
          {numberField('shockStrokeMm', 'Rear shock stroke · mm', fields.shockStrokeMm, updateField)}
        </div>

        {mechanism === 'single-pivot' ? (
          <>
            <div className="garage-subheading"><strong>Single Pivot geometry</strong><span>FRAME SIDE VIEW · BB ORIGIN · MM</span></div>
            <div className="garage-form-grid geometry-fields">
              {numberField('pivotX', 'Main pivot X · mm', fields.pivotX, updateField)}
              {numberField('pivotY', 'Main pivot Y · mm', fields.pivotY, updateField)}
              {numberField('axleX', 'Rear axle X · mm', fields.axleX, updateField)}
              {numberField('axleY', 'Rear axle Y · mm', fields.axleY, updateField)}
              {numberField('movingShockX', 'Moving shock eye X · mm', fields.movingShockX, updateField)}
              {numberField('movingShockY', 'Moving shock eye Y · mm', fields.movingShockY, updateField)}
              {numberField('fixedShockX', 'Fixed shock eye X · mm', fields.fixedShockX, updateField)}
              {numberField('fixedShockY', 'Fixed shock eye Y · mm', fields.fixedShockY, updateField)}
            </div>
          </>
        ) : (
          <>
            <div className="garage-subheading"><strong>Four-bar fixed pivots & links</strong><span>FRAME SIDE VIEW · MM</span></div>
            <div className="garage-form-grid geometry-fields">
              {numberField('crankPivotX', 'Crank pivot X · mm', fields.crankPivotX, updateField)}
              {numberField('crankPivotY', 'Crank pivot Y · mm', fields.crankPivotY, updateField)}
              {numberField('rockerPivotX', 'Rocker pivot X · mm', fields.rockerPivotX, updateField)}
              {numberField('rockerPivotY', 'Rocker pivot Y · mm', fields.rockerPivotY, updateField)}
              {numberField('crankLengthMm', 'Crank length · mm', fields.crankLengthMm, updateField)}
              {numberField('couplerLengthMm', 'Coupler length · mm', fields.couplerLengthMm, updateField)}
              {numberField('rockerLengthMm', 'Rocker length · mm', fields.rockerLengthMm, updateField)}
              {numberField('inputAngleDeg', 'Top-out crank angle · °', fields.inputAngleDeg, updateField, '0.1')}
            </div>
            <div className="garage-subheading"><strong>Coupler axle & shock attachment</strong><span>LOCAL LINK COORDINATES · MM</span></div>
            <div className="garage-form-grid geometry-fields">
              {numberField('axleLocalX', 'Axle local X · mm', fields.axleLocalX, updateField)}
              {numberField('axleLocalY', 'Axle local Y · mm', fields.axleLocalY, updateField)}
              <label>Shock attached to<select aria-label="Shock attachment link" value={fields.shockLink} onChange={(event) => updateField('shockLink', event.target.value)}>
                <option value="crank">Crank</option><option value="coupler">Coupler</option><option value="rocker">Rocker</option>
              </select></label>
              <label>Assembly branch<select aria-label="Assembly branch" value={fields.assemblyBranch} onChange={(event) => updateField('assemblyBranch', event.target.value)}>
                <option value="-1">−1</option><option value="1">+1</option>
              </select></label>
              {numberField('shockLocalX', 'Moving shock eye local X · mm', fields.shockLocalX, updateField)}
              {numberField('shockLocalY', 'Moving shock eye local Y · mm', fields.shockLocalY, updateField)}
              {numberField('fixedShockX', 'Fixed shock eye X · mm', fields.fixedShockX, updateField)}
              {numberField('fixedShockY', 'Fixed shock eye Y · mm', fields.fixedShockY, updateField)}
            </div>
          </>
        )}

        <div className="garage-form-footer">
          <span>{editingConfigurationId ? 'Corrected values replace the setup; saved analysis snapshots remain immutable.' : 'No geometry values are pre-filled. Use measured data or a documented source.'}</span>
          <div>
            {editingConfigurationId && (
              <button type="button" className="garage-secondary-button" disabled={busy} onClick={resetSuspensionEditor}>Cancel edit</button>
            )}
            <button className="garage-primary-button" type="submit" disabled={busy}>
              {busy ? 'Saving…' : editingConfigurationId ? 'Update suspension setup' : 'Save suspension model'}
            </button>
          </div>
        </div>
      </form>

      {currentAnalyses.length > 0 && (
        <div className="suspension-analysis-list">
          <div className="garage-subheading"><strong>Saved configurations</strong><span>{currentAnalyses.length} CONFIGURATION(S)</span></div>
          <div className="garage-form-grid suspension-analysis-controls">
            <label>Analysis sweep · °<input aria-label="Analysis sweep" type="number" min="0" max="360" step="0.5" value={sweepDegrees} onChange={(event) => setSweepDegrees(event.target.value)} /></label>
            <div className="analysis-count"><span>Saved analysis snapshots</span><strong>{analysisHistory.length}</strong></div>
          </div>
          {currentAnalyses.map(({ configuration, suspension }) => (
            <div className="suspension-configuration-row" key={configuration.id}>
              <div><strong>{configuration.name}</strong><span>{suspension?.topology.type ?? 'Unsupported'} · {configuration.components.find((item) => item.role === 'rear-shock')?.specifications.strokeMm ?? '—'} mm stroke</span></div>
              <div className="suspension-configuration-actions">
                <button
                  type="button"
                  className="garage-secondary-button"
                  disabled={busy || !suspension || suspension.topology.type === 'unsupported'}
                  onClick={() => openSuspensionEditor(configuration.id)}
                >Edit setup</button>
                <button
                  type="button"
                  className="garage-secondary-button"
                  disabled={busy || !suspension || suspension.topology.type === 'unsupported'}
                  onClick={() => void createAnalysis(configuration.id)}
                >{busy ? 'Saving…' : 'Run & save analysis'}</button>
              </div>
            </div>
          ))}

          {analysisHistory.length > 0 && (
            <div className="saved-analysis-history">
              <div className="garage-subheading"><strong>Analysis history</strong><span>IMMUTABLE SNAPSHOTS</span></div>
              {analysisHistory.map(({ run }) => {
                const solverResult = run.result.solverResult
                const finalSample = solverResult.samples.at(-1)
                const finalFourBarSample = run.result.mechanism === 'four-bar'
                  ? run.result.solverResult.samples.at(-1)
                  : null
                return (
                  <article className="saved-analysis-entry" key={run.id}>
                    <div className="saved-analysis-row">
                      <div>
                        <strong>{run.name}</strong>
                        <span>{new Date(run.createdAt).toLocaleString()} · {run.result.mechanism} · {solverResult.samples.length} samples · {run.solver.solverRevision.slice(0, 7)}</span>
                      </div>
                      <div className="saved-analysis-actions">
                        <span className={solverResult.valid ? 'analysis-valid' : 'analysis-warning'}>
                          {solverResult.valid ? 'VALID' : 'CHECK'}
                        </span>
                        <button className="garage-secondary-button" onClick={() => exportAnalysisRun(run)}>Export JSON</button>
                      </div>
                    </div>
                    <details className="saved-analysis-details">
                      <summary>View saved results</summary>
                      <div className="analysis-detail-grid">
                        <div><span>Shock eye-to-eye</span><strong>{analysisMetric(finalSample?.shockLengthMm)} mm</strong></div>
                        <div><span>Shock compression</span><strong>{analysisMetric(finalSample?.shockCompressionMm)} mm</strong></div>
                        <div><span>Vertical wheel travel</span><strong>{analysisMetric(finalSample?.verticalWheelTravelMm)} mm</strong></div>
                        <div><span>Axle path length</span><strong>{analysisMetric(finalSample?.axlePathMm)} mm</strong></div>
                        <div><span>Vertical leverage ratio</span><strong>{analysisMetric(finalSample?.verticalLeverageRatio)} : 1</strong></div>
                        <div><span>Path motion ratio</span><strong>{analysisMetric(finalSample?.pathMotionRatio)} : 1</strong></div>
                        <div><span>Rear axle X</span><strong>{analysisMetric(finalSample?.axle.x)} mm</strong></div>
                        <div><span>Rear axle Y</span><strong>{analysisMetric(finalSample?.axle.y)} mm</strong></div>
                        {finalFourBarSample && (
                          <>
                            <div><span>Four-bar closure residual</span><strong>{analysisMetric(finalFourBarSample.closureResidualMm, 4)} mm</strong></div>
                            <div><span>Instant centre X</span><strong>{analysisMetric(finalFourBarSample.instantCenter?.x)} mm</strong></div>
                            <div><span>Instant centre Y</span><strong>{analysisMetric(finalFourBarSample.instantCenter?.y)} mm</strong></div>
                          </>
                        )}
                      </div>
                      <div className="analysis-detail-section">
                        <strong>Model assumptions</strong>
                        <ul>
                          {run.inputSnapshot.assumptions.map((assumption, index) => (
                            <li key={index}>{assumption}</li>
                          ))}
                        </ul>
                      </div>
                      <div className="analysis-detail-section">
                        <strong>Solver diagnostics</strong>
                        {solverResult.diagnostics.length === 0 ? (
                          <p className="analysis-no-diagnostics">No solver diagnostics were recorded.</p>
                        ) : (
                          <ul className="analysis-diagnostics">
                            {solverResult.diagnostics.map((diagnostic, index) => (
                              <li key={index}>
                                <span className={diagnostic.severity === 'error' ? 'diagnostic-error' : 'diagnostic-warning'}>
                                  {diagnostic.severity.toUpperCase()}
                                </span>
                                <strong>{diagnostic.code}</strong>
                                <p>{diagnostic.message}</p>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                      <p className="analysis-snapshot-note">Read-only snapshot · source revision {run.solver.solverRevision}</p>
                    </details>
                  </article>
                )
              })}
            </div>
          )}
        </div>
      )}
      {error && <div className="garage-error" role="alert">{error}</div>}
      {message && <div className="garage-inline-success" role="status">{message}</div>}
      <div className="analysis-provenance-note">
        <strong>Analysis integrity</strong>
        <p>These runs are 2D frame-relative kinematics only. They do not calculate spring forces, damping, tire contact, chassis motion or time-domain ride dynamics. Saved runs preserve the source revision and exact input snapshot.</p>
      </div>
    </section>
  )
}

export default SuspensionSetupEditor
