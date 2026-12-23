import { useEffect, useMemo, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import type {
  BikeCategory,
  BikeProfileDocument,
  BikeRecordKind,
  FrameGeometry,
  FrameSize,
  GeometryObservation,
} from '../../domain/bikeProfile'
import {
  exportBikeProfileJson,
  importBikeProfileJson,
} from '../../domain/bikeProfileJson'
import {
  IndexedDbBikeProfileRepository,
} from '../../storage/indexedDbBikeProfileRepository'
import type { BikeProfileRepository, StoredBikeProfile } from '../../storage/bikeProfileRepository'
import { IndexedDbAnalysisRunRepository } from '../../storage/indexedDbAnalysisRunRepository'
import type { AnalysisRunRepository } from '../../storage/analysisRunRepository'
import { safeFileBaseName } from '../../utils/safeFileBaseName'
import SuspensionSetupEditor from './SuspensionSetupEditor'

interface BikeGarageProps {
  readonly onOpenKinematics: () => void
  readonly accountId: string | null
  readonly accountRepository: BikeProfileRepository | null
  readonly accountAnalysisRepository: AnalysisRunRepository | null
  readonly refreshKey: number
  readonly accountPanel: ReactNode
}

interface BikeFormState {
  name: string
  recordKind: BikeRecordKind
  manufacturer: string
  model: string
  modelYear: string
  category: BikeCategory | ''
  sizeLabel: string
  headAngleDeg: string
  seatTubeAngleDeg: string
  reachMm: string
  stackMm: string
  wheelbaseMm: string
  chainstayLengthMm: string
  bbDropMm: string
}

const emptyBikeForm: BikeFormState = {
  name: '',
  recordKind: 'custom-build',
  manufacturer: '',
  model: '',
  modelYear: '',
  category: '',
  sizeLabel: 'M',
  headAngleDeg: '',
  seatTubeAngleDeg: '',
  reachMm: '',
  stackMm: '',
  wheelbaseMm: '',
  chainstayLengthMm: '',
  bbDropMm: '',
}

const makeId = (prefix: string) => {
  const randomId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2)
  return prefix + '-' + randomId
}

const numberOrUndefined = (value: string): number | undefined => {
  if (value.trim() === '') return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

const geometryFromForm = (form: BikeFormState): FrameGeometry => {
  const geometry: Partial<Record<keyof FrameGeometry, number>> = {}
  const mappings: readonly [keyof FrameGeometry, string][] = [
    ['headAngleDeg', form.headAngleDeg],
    ['seatTubeAngleDeg', form.seatTubeAngleDeg],
    ['reachMm', form.reachMm],
    ['stackMm', form.stackMm],
    ['wheelbaseMm', form.wheelbaseMm],
    ['chainstayLengthMm', form.chainstayLengthMm],
    ['bbDropMm', form.bbDropMm],
  ]
  mappings.forEach(([key, value]) => {
    const parsed = numberOrUndefined(value)
    if (parsed !== undefined) geometry[key] = parsed
  })
  return geometry
}

const observationsForGeometry = (
  frameSizeId: string,
  geometry: FrameGeometry,
  timestamp: string,
): GeometryObservation[] =>
  Object.entries(geometry).map(([field]) => ({
    id: makeId('observation'),
    target: {
      kind: 'frame-dimension',
      frameSizeId,
      field: field as keyof FrameGeometry,
    },
    source: {
      kind: 'user-input',
      label: 'Entered in Bike Garage',
      observedAt: timestamp,
    },
    method: 'manual-entry',
    verification: 'unverified',
  }))

const formatDimension = (value: number | undefined, unit: string, digits = 0) =>
  value === undefined ? 'Not recorded' : value.toFixed(digits) + ' ' + unit

type FrameGeometryField = keyof FrameGeometry
type FrameGeometryEditForm = Record<FrameGeometryField, string>

const FRAME_GEOMETRY_FIELDS: readonly {
  readonly key: FrameGeometryField
  readonly label: string
  readonly unit: string
  readonly step: string
  readonly digits: number
}[] = [
  { key: 'headAngleDeg', label: 'Head angle', unit: '°', step: '0.1', digits: 1 },
  { key: 'seatTubeAngleDeg', label: 'Seat tube angle', unit: '°', step: '0.1', digits: 1 },
  { key: 'reachMm', label: 'Reach', unit: 'mm', step: '1', digits: 0 },
  { key: 'stackMm', label: 'Stack', unit: 'mm', step: '1', digits: 0 },
  { key: 'wheelbaseMm', label: 'Wheelbase', unit: 'mm', step: '1', digits: 0 },
  { key: 'chainstayLengthMm', label: 'Chainstay', unit: 'mm', step: '1', digits: 0 },
  { key: 'bbDropMm', label: 'BB drop', unit: 'mm', step: '1', digits: 0 },
  { key: 'bbHeightMm', label: 'BB height', unit: 'mm', step: '1', digits: 0 },
  { key: 'seatTubeLengthMm', label: 'Seat tube length', unit: 'mm', step: '1', digits: 0 },
  { key: 'effectiveTopTubeLengthMm', label: 'Effective top tube', unit: 'mm', step: '1', digits: 0 },
  { key: 'frontCentreMm', label: 'Front centre', unit: 'mm', step: '1', digits: 0 },
]

const geometryEditFormFromSize = (geometry: FrameGeometry): FrameGeometryEditForm =>
  Object.fromEntries(
    FRAME_GEOMETRY_FIELDS.map(({ key }) => [key, geometry[key]?.toString() ?? '']),
  ) as FrameGeometryEditForm

const geometryFromEditForm = (form: FrameGeometryEditForm): FrameGeometry => {
  const geometry: Partial<Record<FrameGeometryField, number>> = {}
  FRAME_GEOMETRY_FIELDS.forEach(({ key }) => {
    const value = numberOrUndefined(form[key])
    if (value !== undefined) geometry[key] = value
  })
  return geometry
}

function BikeGarage({
  onOpenKinematics,
  accountId,
  accountRepository,
  accountAnalysisRepository,
  refreshKey,
  accountPanel,
}: BikeGarageProps) {
  const localRepository = useMemo(() => new IndexedDbBikeProfileRepository(), [])
  const localAnalysisRepository = useMemo(() => new IndexedDbAnalysisRunRepository(), [])
  const [storageMode, setStorageMode] = useState<'device' | 'account'>('device')
  const repository = storageMode === 'account' && accountRepository
    ? accountRepository
    : localRepository
  const activeAnalysisRepository = storageMode === 'account' && accountAnalysisRepository
    ? accountAnalysisRepository
    : localAnalysisRepository
  const storageLabel = storageMode === 'account' ? 'PRIVATE ACCOUNT CACHE' : 'LOCAL ONLY'
  const savedLabel = storageMode === 'account' ? 'SAVED · PENDING SYNC' : 'SAVED LOCALLY'
  const [records, setRecords] = useState<readonly StoredBikeProfile[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('SAVED ON THIS DEVICE')
  const [error, setError] = useState('')
  const [form, setForm] = useState<BikeFormState>(emptyBikeForm)
  const [createOpen, setCreateOpen] = useState(false)
  const [newSizeLabel, setNewSizeLabel] = useState('L')
  const [newSizeGeometry, setNewSizeGeometry] = useState({
    headAngleDeg: '',
    reachMm: '',
    stackMm: '',
    chainstayLengthMm: '',
  })
  const [editName, setEditName] = useState('')
  const [editManufacturer, setEditManufacturer] = useState('')
  const [editModel, setEditModel] = useState('')
  const [editYear, setEditYear] = useState('')
  const [editRecordKind, setEditRecordKind] = useState<BikeRecordKind>('custom-build')
  const [editCategory, setEditCategory] = useState<BikeCategory | ''>('')
  const [editingFrameSizeId, setEditingFrameSizeId] = useState<string | null>(null)
  const [geometryEditForm, setGeometryEditForm] = useState<FrameGeometryEditForm>(
    () => geometryEditFormFromSize({}),
  )
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)

  const selectedRecord = records.find((record) => record.profile.id === selectedId) ?? null

  const refreshProfiles = async (selectId?: string) => {
    const nextRecords = await repository.list()
    setRecords(nextRecords)
    if (selectId) setSelectedId(selectId)
    else if (selectedId && nextRecords.some((record) => record.profile.id === selectedId)) {
      setSelectedId(selectedId)
    } else {
      setSelectedId(nextRecords[0]?.profile.id ?? null)
    }
  }

  useEffect(() => {
    if (storageMode === 'account' && !accountRepository) {
      setStorageMode('device')
    }
  }, [accountRepository, storageMode])

  useEffect(() => {
    let disposed = false
    setLoading(true)
    setError('')
    setRecords([])
    setSelectedId(null)
    repository.list()
      .then((loaded) => {
        if (!disposed) {
          setRecords(loaded)
          setSelectedId(loaded[0]?.profile.id ?? null)
          setStatus(storageMode === 'account' ? 'PRIVATE ACCOUNT CACHE READY' : 'SAVED ON THIS DEVICE')
        }
      })
      .catch((reason: unknown) => {
        if (!disposed) {
          setError(reason instanceof Error ? reason.message : 'Unable to load bike profiles.')
          setStatus(storageMode === 'account' ? 'PRIVATE ACCOUNT CACHE UNAVAILABLE' : 'LOCAL STORAGE UNAVAILABLE')
        }
      })
      .finally(() => {
        if (!disposed) setLoading(false)
      })
    return () => {
      disposed = true
    }
  }, [repository, refreshKey, storageMode])

  useEffect(() => {
    setEditingFrameSizeId(null)
    setConfirmDeleteOpen(false)
    if (!selectedRecord) {
      setEditName('')
      setEditManufacturer('')
      setEditModel('')
      setEditYear('')
      setEditRecordKind('custom-build')
      setEditCategory('')
      return
    }
    setEditName(selectedRecord.profile.name)
    setEditManufacturer(selectedRecord.profile.identity.manufacturer ?? '')
    setEditModel(selectedRecord.profile.identity.model ?? '')
    setEditYear(selectedRecord.profile.identity.modelYear?.toString() ?? '')
    setEditRecordKind(selectedRecord.profile.recordKind)
    setEditCategory(selectedRecord.profile.identity.category ?? '')
  }, [selectedRecord?.profile.id, selectedRecord?.revision])

  const updateForm = <K extends keyof BikeFormState>(key: K, value: BikeFormState[K]) => {
    setForm((current) => ({ ...current, [key]: value }))
  }

  const createBike = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!form.name.trim() || !form.sizeLabel.trim()) {
      setError('Bike name and first frame size are required.')
      return
    }
    const modelYear = numberOrUndefined(form.modelYear)
    if (modelYear !== undefined && (!Number.isInteger(modelYear) || modelYear < 1880 || modelYear > 2200)) {
      setError('Model year must be an integer between 1880 and 2200.')
      return
    }
    if ([form.headAngleDeg, form.seatTubeAngleDeg, form.reachMm, form.stackMm,
      form.wheelbaseMm, form.chainstayLengthMm, form.bbDropMm].some((value) =>
      value.trim() !== '' && numberOrUndefined(value) === undefined)) {
      setError('Geometry values must be finite numbers or left blank.')
      return
    }

    setBusy(true)
    setError('')
    try {
      const now = new Date().toISOString()
      const profileId = makeId('bike')
      const coordinateSystemId = makeId('coords')
      const frameSizeId = makeId('size')
      const geometry = geometryFromForm(form)
      const identity = {
        ...(form.manufacturer.trim() ? { manufacturer: form.manufacturer.trim() } : {}),
        ...(form.model.trim() ? { model: form.model.trim() } : {}),
        ...(modelYear !== undefined ? { modelYear } : {}),
        ...(form.category ? { category: form.category } : {}),
      }
      const profile: BikeProfileDocument = {
        documentType: 'mtb-suspension-lab/bike-profile',
        schemaVersion: 1,
        id: profileId,
        name: form.name.trim(),
        recordKind: form.recordKind,
        identity,
        createdAt: now,
        updatedAt: now,
        coordinateSystems: [{
          id: coordinateSystemId,
          name: form.sizeLabel.trim() + ' frame side view',
          kind: 'frame-side-view',
          origin: 'bottom-bracket',
          positiveX: 'toward-front-wheel',
          positiveY: 'up',
          units: { length: 'mm', angle: 'rad' },
        }],
        frameSizes: [{
          id: frameSizeId,
          label: form.sizeLabel.trim(),
          coordinateSystemId,
          geometry,
        }],
        suspensionModels: [],
        configurations: [],
        geometryObservations: observationsForGeometry(frameSizeId, geometry, now),
      }
      const saved = await repository.save(profile, null)
      await refreshProfiles(saved.profile.id)
      setCreateOpen(false)
      setForm(emptyBikeForm)
      setStatus(savedLabel)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to create this bike profile.')
    } finally {
      setBusy(false)
    }
  }

  const saveIdentity = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!selectedRecord || !editName.trim()) return
    const modelYear = numberOrUndefined(editYear)
    if (editYear.trim() !== '' &&
      (modelYear === undefined || !Number.isInteger(modelYear) || modelYear < 1880 || modelYear > 2200)) {
      setError('Model year must be an integer between 1880 and 2200.')
      return
    }

    setBusy(true)
    setError('')
    try {
      const { profile } = selectedRecord
      const updated: BikeProfileDocument = {
        ...profile,
        name: editName.trim(),
        recordKind: editRecordKind,
        identity: {
          ...(editManufacturer.trim() ? { manufacturer: editManufacturer.trim() } : {}),
          ...(editModel.trim() ? { model: editModel.trim() } : {}),
          ...(modelYear !== undefined ? { modelYear } : {}),
          ...(editCategory ? { category: editCategory } : {}),
          ...(profile.identity.description ? { description: profile.identity.description } : {}),
        },
        updatedAt: new Date().toISOString(),
      }
      await repository.save(updated, selectedRecord.revision)
      await refreshProfiles(updated.id)
      setStatus(savedLabel)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to save bike profile.')
      setStatus('SAVE FAILED')
    } finally {
      setBusy(false)
    }
  }

  const addFrameSize = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!selectedRecord || !newSizeLabel.trim()) return
    if (Object.values(newSizeGeometry).some((value) =>
      value.trim() !== '' && numberOrUndefined(value) === undefined)) {
      setError('Geometry values must be finite numbers or left blank.')
      return
    }
    if (selectedRecord.profile.frameSizes.some((size) =>
      size.label.toLowerCase() === newSizeLabel.trim().toLowerCase())) {
      setError('This frame size label already exists in the profile.')
      return
    }

    setBusy(true)
    setError('')
    try {
      const now = new Date().toISOString()
      const coordinateSystemId = makeId('coords')
      const frameSizeId = makeId('size')
      const geometry: FrameGeometry = {
        ...(numberOrUndefined(newSizeGeometry.headAngleDeg) !== undefined
          ? { headAngleDeg: numberOrUndefined(newSizeGeometry.headAngleDeg) } : {}),
        ...(numberOrUndefined(newSizeGeometry.reachMm) !== undefined
          ? { reachMm: numberOrUndefined(newSizeGeometry.reachMm) } : {}),
        ...(numberOrUndefined(newSizeGeometry.stackMm) !== undefined
          ? { stackMm: numberOrUndefined(newSizeGeometry.stackMm) } : {}),
        ...(numberOrUndefined(newSizeGeometry.chainstayLengthMm) !== undefined
          ? { chainstayLengthMm: numberOrUndefined(newSizeGeometry.chainstayLengthMm) } : {}),
      }
      const newSize: FrameSize = {
        id: frameSizeId,
        label: newSizeLabel.trim(),
        coordinateSystemId,
        geometry,
      }
      const updated: BikeProfileDocument = {
        ...selectedRecord.profile,
        updatedAt: now,
        coordinateSystems: [
          ...selectedRecord.profile.coordinateSystems,
          {
            id: coordinateSystemId,
            name: newSizeLabel.trim() + ' frame side view',
            kind: 'frame-side-view',
            origin: 'bottom-bracket',
            positiveX: 'toward-front-wheel',
            positiveY: 'up',
            units: { length: 'mm', angle: 'rad' },
          },
        ],
        frameSizes: [...selectedRecord.profile.frameSizes, newSize],
        geometryObservations: [
          ...selectedRecord.profile.geometryObservations,
          ...observationsForGeometry(frameSizeId, geometry, now),
        ],
      }
      await repository.save(updated, selectedRecord.revision)
      await refreshProfiles(updated.id)
      setNewSizeLabel('')
      setNewSizeGeometry({
        headAngleDeg: '',
        reachMm: '',
        stackMm: '',
        chainstayLengthMm: '',
      })
      setStatus('FRAME SIZE ADDED')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to add this frame size.')
      setStatus('SAVE FAILED')
    } finally {
      setBusy(false)
    }
  }

  const openGeometryEditor = (size: FrameSize) => {
    setEditingFrameSizeId(size.id)
    setGeometryEditForm(geometryEditFormFromSize(size.geometry))
    setError('')
  }

  const saveFrameGeometry = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!selectedRecord || !editingFrameSizeId) return
    if (FRAME_GEOMETRY_FIELDS.some(({ key }) =>
      geometryEditForm[key].trim() !== '' &&
      numberOrUndefined(geometryEditForm[key]) === undefined)) {
      setError('Geometry values must be finite numbers or left blank.')
      return
    }

    const currentSize = selectedRecord.profile.frameSizes.find((size) => size.id === editingFrameSizeId)
    if (!currentSize) {
      setError('The selected frame size no longer exists. Reload the bike profile and try again.')
      return
    }

    const nextGeometry = geometryFromEditForm(geometryEditForm)
    const changedFields = FRAME_GEOMETRY_FIELDS
      .filter(({ key }) => currentSize.geometry[key] !== nextGeometry[key])
      .map(({ key }) => key)

    if (changedFields.length === 0) {
      setEditingFrameSizeId(null)
      setStatus('NO GEOMETRY CHANGES')
      return
    }

    setBusy(true)
    setError('')
    try {
      const now = new Date().toISOString()
      const changedFieldSet = new Set<FrameGeometryField>(changedFields)
      const observationsWithoutStaleValues = selectedRecord.profile.geometryObservations.filter((observation) => {
        const target = observation.target
        return !(
          target.kind === 'frame-dimension' &&
          target.frameSizeId === editingFrameSizeId &&
          changedFieldSet.has(target.field)
        )
      })
      const changedGeometry: Partial<Record<FrameGeometryField, number>> = {}
      changedFields.forEach((key) => {
        const value = nextGeometry[key]
        if (value !== undefined) changedGeometry[key] = value
      })
      const updated: BikeProfileDocument = {
        ...selectedRecord.profile,
        updatedAt: now,
        frameSizes: selectedRecord.profile.frameSizes.map((size) =>
          size.id === editingFrameSizeId ? { ...size, geometry: nextGeometry } : size,
        ),
        geometryObservations: [
          ...observationsWithoutStaleValues,
          ...observationsForGeometry(editingFrameSizeId, changedGeometry, now),
        ],
      }
      await repository.save(updated, selectedRecord.revision)
      await refreshProfiles(updated.id)
      setEditingFrameSizeId(null)
      setStatus('GEOMETRY UPDATED')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to update frame geometry.')
      setStatus('SAVE FAILED')
    } finally {
      setBusy(false)
    }
  }

  const saveProfileRevision = async (
    profile: BikeProfileDocument,
    expectedRevision: number,
  ): Promise<StoredBikeProfile> => {
    const saved = await repository.save(profile, expectedRevision)
    await refreshProfiles(saved.profile.id)
    setStatus(savedLabel)
    return saved
  }

  const deleteSelected = async () => {
    if (!selectedRecord) return
    setBusy(true)
    setError('')
    try {
      await repository.delete(selectedRecord.profile.id, selectedRecord.revision)
      await refreshProfiles()
      setConfirmDeleteOpen(false)
      setStatus('PROFILE DELETED')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to delete this profile.')
    } finally {
      setBusy(false)
    }
  }

  const exportSelected = () => {
    if (!selectedRecord) return
    try {
      const json = exportBikeProfileJson(selectedRecord.profile)
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      const safeName = safeFileBaseName(selectedRecord.profile.name, 'bike-profile')
      link.href = url
      link.download = safeName + '.json'
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      setStatus('JSON EXPORTED')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to export this profile.')
    }
  }

  const [importJson, setImportJson] = useState('')
  const importSelected = async () => {
    const imported = importBikeProfileJson(importJson)
    if (!imported.ok) {
      setError(imported.issues.map((issue) => issue.path + ': ' + issue.message).join('\n'))
      return
    }
    setBusy(true)
    setError('')
    try {
      await repository.save(imported.profile, null)
      await refreshProfiles(imported.profile.id)
      setImportJson('')
      setStatus('JSON IMPORTED')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to import this profile.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="app-shell garage-shell">
      <header className="topbar garage-topbar">
        <a className="wordmark" href="#" aria-label="MTB Suspension Lab">
          <span className="mark">M</span>
          <span>MTB <strong>SUSPENSION LAB</strong></span>
        </a>
        <div className="topbar-right">
          <button className="garage-nav-back" onClick={onOpenKinematics}>Back to Kinematics Lab</button>
          <div className="garage-storage-switch" role="group" aria-label="Select Bike Garage storage">
            <button type="button" className={storageMode === 'device' ? 'selected' : ''} onClick={() => setStorageMode('device')}>This device</button>
            <button type="button" className={storageMode === 'account' ? 'selected' : ''} disabled={!accountId || !accountRepository} onClick={() => setStorageMode('account')}>Private account</button>
          </div>
          {accountPanel}
          <div className="topbar-meta"><span className="status-dot" /> {storageLabel} <span className="version">0.8.0 DEV</span></div>
        </div>
      </header>

      <section className="intro garage-intro">
        <p className="eyebrow">PERSONAL DATA / 01</p>
        <h1>Your <em>Bike Garage.</em></h1>
        <p className="intro-copy">Build a clean record of each bike, keep frame sizes and geometry together, and export your data whenever you need it. Missing measurements stay blank — no guessed numbers.</p>
        {storageMode === 'account' && (
          <p className="garage-account-note">This view is private to the signed-in account. Device-only bikes stay separate; export and import a Bike Profile JSON to move a bike deliberately.</p>
        )}
      </section>

      <nav className="module-nav garage-module-nav" aria-label="Product modules">
        <button type="button" onClick={onOpenKinematics}>Kinematics Lab</button>
        <span className="active">Bike Garage <small>{storageMode === 'account' ? 'PRIVATE ACCOUNT' : 'LOCAL DATA'}</small></span>
        <span>Suspension Lab <small>PLANNED</small></span>
        <span>Learn & Explore <small>PLANNED</small></span>
      </nav>

      <section className="workspace-heading garage-heading">
        <div>
          <p className="eyebrow">BIKE LIBRARY / PRIVATE TO THIS BROWSER</p>
          <h2>Saved bicycles</h2>
        </div>
        <div className="garage-heading-actions">
          <span className="model-tag">{records.length} PROFILE{records.length === 1 ? '' : 'S'}</span>
          <button className="garage-primary-button" onClick={() => { setCreateOpen((open) => !open); setError('') }}>
            {createOpen ? 'Close form' : '+ Add a bike'}
          </button>
        </div>
      </section>

      {error && <div className="garage-error" role="alert">{error}</div>}
      {loading && <div className="garage-empty">Loading local profiles…</div>}

      {createOpen && (
        <form className="garage-panel garage-create-form" onSubmit={createBike}>
          <div className="garage-panel-heading">
            <div><span className="step">NEW PROFILE</span><h3>Create a bike record</h3></div>
            <span className="unit">BLANKS ARE OK</span>
          </div>
          <div className="garage-form-grid">
            <label>Profile name *<input required value={form.name} onChange={(event) => updateForm('name', event.target.value)} placeholder="e.g. My DH race bike" /></label>
            <label>Record type<select value={form.recordKind} onChange={(event) => updateForm('recordKind', event.target.value as BikeRecordKind)}>
              <option value="real-bike">Real production bike</option>
              <option value="custom-build">Custom build</option>
              <option value="synthetic-study">Synthetic study</option>
            </select></label>
            <label>Manufacturer<input value={form.manufacturer} onChange={(event) => updateForm('manufacturer', event.target.value)} placeholder="Optional" /></label>
            <label>Model<input value={form.model} onChange={(event) => updateForm('model', event.target.value)} placeholder="Optional" /></label>
            <label>Model year<input type="number" min="1880" max="2200" step="1" value={form.modelYear} onChange={(event) => updateForm('modelYear', event.target.value)} placeholder="Optional" /></label>
            <label>Category<select value={form.category} onChange={(event) => updateForm('category', event.target.value as BikeCategory | '')}>
              <option value="">Not set</option><option value="downhill">Downhill</option><option value="enduro">Enduro</option><option value="trail">Trail</option><option value="cross-country">Cross-country</option><option value="other">Other</option>
            </select></label>
            <label>First frame size *<input required value={form.sizeLabel} onChange={(event) => updateForm('sizeLabel', event.target.value)} placeholder="e.g. M / L /  S3" /></label>
          </div>
          <div className="garage-subheading"><strong>Frame geometry</strong><span>MM / DEGREES · OPTIONAL</span></div>
          <div className="garage-form-grid geometry-fields">
            <label>Head angle · °<input type="number" step="0.1" value={form.headAngleDeg} onChange={(event) => updateForm('headAngleDeg', event.target.value)} /></label>
            <label>Seat tube angle · °<input type="number" step="0.1" value={form.seatTubeAngleDeg} onChange={(event) => updateForm('seatTubeAngleDeg', event.target.value)} /></label>
            <label>Reach · mm<input type="number" step="1" value={form.reachMm} onChange={(event) => updateForm('reachMm', event.target.value)} /></label>
            <label>Stack · mm<input type="number" step="1" value={form.stackMm} onChange={(event) => updateForm('stackMm', event.target.value)} /></label>
            <label>Wheelbase · mm<input type="number" step="1" value={form.wheelbaseMm} onChange={(event) => updateForm('wheelbaseMm', event.target.value)} /></label>
            <label>Chainstay · mm<input type="number" step="1" value={form.chainstayLengthMm} onChange={(event) => updateForm('chainstayLengthMm', event.target.value)} /></label>
            <label>BB drop · mm<input type="number" step="1" value={form.bbDropMm} onChange={(event) => updateForm('bbDropMm', event.target.value)} /></label>
          </div>
          <div className="garage-form-footer">
            <span>Geometry entered here is marked as user input / unverified.</span>
            <button type="submit" className="garage-primary-button" disabled={busy}>{busy ? 'Saving…' : 'Create bike profile'}</button>
          </div>
        </form>
      )}

      {!loading && (
        <section className="garage-layout">
          <aside className="garage-panel garage-list">
            <div className="garage-panel-heading"><div><span className="step">01</span><h3>Library</h3></div><span className="unit">ON THIS DEVICE</span></div>
            {records.length === 0 ? (
              <div className="garage-empty">No bike profiles yet. Create one above or import a JSON profile.</div>
            ) : records.map((record) => (
              <button
                key={record.profile.id}
                className={'garage-bike-card' + (record.profile.id === selectedId ? ' selected' : '')}
                onClick={() => { setSelectedId(record.profile.id); setError('') }}
              >
                <span className="garage-bike-mark">{record.profile.identity.category === 'downhill' ? 'DH' : 'BIKE'}</span>
                <span className="garage-bike-copy"><strong>{record.profile.name}</strong><small>{[record.profile.identity.manufacturer, record.profile.identity.model, record.profile.identity.modelYear].filter(Boolean).join(' · ') || 'Custom / unnamed manufacturer'}</small><small>{record.profile.frameSizes.length} frame size{record.profile.frameSizes.length === 1 ? '' : 's'} · {record.profile.configurations.length} configuration{record.profile.configurations.length === 1 ? '' : 's'}</small></span>
                <span className="garage-bike-chevron">›</span>
              </button>
            ))}
            <div className="garage-import">
              <div className="garage-subheading"><strong>Import JSON</strong><span>V1 PROFILE</span></div>
              <textarea value={importJson} onChange={(event) => setImportJson(event.target.value)} placeholder="Paste a Bike Profile JSON document…" rows={5} />
              <button className="garage-secondary-button" disabled={busy || !importJson.trim()} onClick={importSelected}>Validate & import</button>
            </div>
          </aside>

          <article className="garage-panel garage-detail">
            {selectedRecord ? (
              <>
                <div className="garage-panel-heading"><div><span className="step">02</span><h3>Profile details</h3></div><span className="unit">REVISION {selectedRecord.revision}</span></div>
                <form onSubmit={saveIdentity} className="garage-edit-form">
                  <label>Bike name<input required value={editName} onChange={(event) => setEditName(event.target.value)} /></label>
                  <div className="garage-form-grid">
                    <label>Manufacturer<input value={editManufacturer} onChange={(event) => setEditManufacturer(event.target.value)} /></label>
                    <label>Model<input value={editModel} onChange={(event) => setEditModel(event.target.value)} /></label>
                    <label>Model year<input type="number" min="1880" max="2200" step="1" value={editYear} onChange={(event) => setEditYear(event.target.value)} /></label>
                    <label>Record type<select value={editRecordKind} onChange={(event) => setEditRecordKind(event.target.value as BikeRecordKind)}>
                      <option value="real-bike">Real production bike</option>
                      <option value="custom-build">Custom build</option>
                      <option value="synthetic-study">Synthetic study</option>
                    </select></label>
                    <label>Category<select value={editCategory} onChange={(event) => setEditCategory(event.target.value as BikeCategory | '')}>
                      <option value="">Not set</option>
                      <option value="downhill">Downhill</option>
                      <option value="enduro">Enduro</option>
                      <option value="trail">Trail</option>
                      <option value="cross-country">Cross-country</option>
                      <option value="other">Other</option>
                    </select></label>
                  </div>
                  <div className="garage-form-footer">
                    <span>Schema v{selectedRecord.profile.schemaVersion} · Local revision {selectedRecord.revision}</span>
                    <button type="submit" className="garage-primary-button" disabled={busy}>{busy ? 'Saving…' : 'Save details'}</button>
                  </div>
                </form>

                <div className="garage-subheading"><strong>Frame sizes & geometry</strong><span>{selectedRecord.profile.frameSizes.length} SIZE(S)</span></div>
                <div className="garage-sizes">
                  {selectedRecord.profile.frameSizes.map((size) => (
                    <section className="garage-size-card" key={size.id}>
                      <div className="garage-size-title"><strong>Size {size.label}</strong><span>{size.geometry ? Object.keys(size.geometry).length : 0} dimensions recorded</span></div>
                      {editingFrameSizeId === size.id ? (
                        <form className="garage-geometry-edit" onSubmit={saveFrameGeometry}>
                          <div className="garage-form-grid geometry-fields">
                            {FRAME_GEOMETRY_FIELDS.map(({ key, label, unit, step }) => (
                              <label key={key}>
                                {label} · {unit}
                                <input
                                  type="number"
                                  step={step}
                                  aria-label={label + ' · ' + unit + ' (Size ' + size.label + ')'}
                                  value={geometryEditForm[key]}
                                  onChange={(event) => setGeometryEditForm((current) => ({
                                    ...current,
                                    [key]: event.target.value,
                                  }))}
                                />
                              </label>
                            ))}
                          </div>
                          <div className="garage-form-footer">
                            <span>Blank fields remove the stored measurement. Changed values are recorded as unverified manual input.</span>
                            <div>
                              <button
                                type="button"
                                className="garage-secondary-button"
                                disabled={busy}
                                onClick={() => setEditingFrameSizeId(null)}
                              >Cancel</button>
                              <button type="submit" className="garage-primary-button" disabled={busy}>
                                {busy ? 'Saving…' : 'Save geometry'}
                              </button>
                            </div>
                          </div>
                        </form>
                      ) : (
                        <>
                          <div className="garage-dimensions">
                            {FRAME_GEOMETRY_FIELDS.map(({ key, label, unit, digits }) => (
                              <div key={key}>
                                <span>{label}</span>
                                <strong>{formatDimension(size.geometry[key], unit, digits)}</strong>
                              </div>
                            ))}
                          </div>
                          <div className="garage-geometry-actions">
                            <button
                              type="button"
                              className="garage-secondary-button"
                              disabled={busy}
                              onClick={() => openGeometryEditor(size)}
                            >Edit geometry</button>
                          </div>
                        </>
                      )}
                    </section>
                  ))}
                </div>

                <SuspensionSetupEditor
                  key={`${storageMode}:${accountId ?? 'device'}:${selectedRecord.profile.id}`}
                  record={selectedRecord}
                  analysisRepository={activeAnalysisRepository}
                  onSaveProfile={saveProfileRevision}
                />

                <form className="garage-add-size" onSubmit={addFrameSize}>
                  <div className="garage-subheading"><strong>Add another frame size</strong><span>NEW COORDINATE SYSTEM</span></div>
                  <div className="garage-form-grid geometry-fields">
                    <label>Size label *<input required value={newSizeLabel} onChange={(event) => setNewSizeLabel(event.target.value)} placeholder="e.g. XL" /></label>
                    <label>Head angle · °<input type="number" step="0.1" value={newSizeGeometry.headAngleDeg} onChange={(event) => setNewSizeGeometry((current) => ({ ...current, headAngleDeg: event.target.value }))} /></label>
                    <label>Reach · mm<input type="number" step="1" value={newSizeGeometry.reachMm} onChange={(event) => setNewSizeGeometry((current) => ({ ...current, reachMm: event.target.value }))} /></label>
                    <label>Stack · mm<input type="number" step="1" value={newSizeGeometry.stackMm} onChange={(event) => setNewSizeGeometry((current) => ({ ...current, stackMm: event.target.value }))} /></label>
                    <label>Chainstay · mm<input type="number" step="1" value={newSizeGeometry.chainstayLengthMm} onChange={(event) => setNewSizeGeometry((current) => ({ ...current, chainstayLengthMm: event.target.value }))} /></label>
                  </div>
                  <div className="garage-form-footer">
                    <span>Each size gets its own frame-side coordinate system.</span>
                    <button className="garage-secondary-button" disabled={busy} type="submit">Add frame size</button>
                  </div>
                </form>

                <div className="garage-provenance">
                  <span className="provenance-icon">i</span>
                  <div><strong>Geometry provenance</strong><p>Manual entries are stored as unverified user input. A real production-bike identity does not mean its linkage pivot coordinates have been verified.</p></div>
                </div>

                <div className="garage-actions">
                  <button className="garage-secondary-button" onClick={exportSelected}>Export JSON</button>
                  <button
                    className="garage-danger-button"
                    disabled={busy}
                    onClick={() => setConfirmDeleteOpen(true)}
                  >Delete profile</button>
                </div>
                {confirmDeleteOpen && (
                  <div
                    className="garage-delete-confirmation"
                    role="alertdialog"
                    aria-labelledby="garage-delete-title"
                    aria-describedby="garage-delete-description"
                  >
                    <div>
                      <strong id="garage-delete-title">Delete {selectedRecord.profile.name}?</strong>
                      <p id="garage-delete-description">
                        {storageMode === 'account'
                          ? 'The local account copy will be removed and its deletion will be queued for account sync.'
                          : 'This bike profile will be removed from this browser. Export a JSON backup first if you need one.'}
                      </p>
                      <p>Saved AnalysisRun snapshots are retained separately and are not deleted with this bike profile.</p>
                    </div>
                    <div className="garage-delete-actions">
                      <button
                        type="button"
                        className="garage-secondary-button"
                        disabled={busy}
                        onClick={() => setConfirmDeleteOpen(false)}
                      >Cancel</button>
                      <button
                        type="button"
                        className="garage-danger-button"
                        disabled={busy}
                        onClick={() => void deleteSelected()}
                      >{busy ? 'Deleting…' : 'Delete bike profile'}</button>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="garage-empty garage-empty-detail"><strong>Choose a bike profile</strong><span>Select a bike from the library, create a new one, or import a JSON file.</span></div>
            )}
          </article>
        </section>
      )}

      <section className="garage-storage-note">
        <div>
          <span className="assumption-icon">i</span>
          <div>
            <strong>{storageMode === 'account' ? 'Private account workspace' : 'Device-only storage'}</strong>
            <p>{storageMode === 'account'
              ? 'Bike profiles and analysis snapshots are stored in this account partition on this browser. Changes enter a durable queue and are transferred only when you explicitly choose Sync now in a configured account environment.'
              : 'Bike profiles and analysis snapshots stay in this browser. Nothing is uploaded automatically; use JSON export to move records to another device.'}</p>
          </div>
        </div>
        <span className="valid-state">{status}</span>
      </section>

      <footer className="footer">
        <span>MTB SUSPENSION LAB</span>
        <span>BIKE GARAGE · 0.8.0 DEV</span>
        <span>{storageMode === 'account' ? 'ACCOUNT PARTITION · MANUAL SYNC' : 'DEVICE-ONLY DATA · JSON EXPORT'}</span>
      </footer>
    </main>
  )
}

export default BikeGarage
