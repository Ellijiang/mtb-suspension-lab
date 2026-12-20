import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FourBarModel } from '../engine/kinematics/fourBar'
import type { SinglePivotModel } from '../engine/kinematics/types'
import { IndexedDbProjectStore } from './indexedDbProjectStore'
import { isProjectDocument } from './projectSchema'
import type { ProjectDocument } from './projectSchema'

const fourBarModel: FourBarModel = {
  id: 'fourbar-test',
  name: 'Four-bar test fixture',
  crankPivot: { x: 0, y: 0 },
  rockerPivot: { x: 120, y: 0 },
  crankLengthMm: 45,
  couplerLengthMm: 150,
  rockerLengthMm: 100,
  startAngleRad: Math.PI / 3,
  endAngleRad: Math.PI / 3 + 0.2,
  assemblyBranch: -1,
  axleOnCoupler: { x: 80, y: 20 },
  shockMount: { link: 'coupler', local: { x: 70, y: 45 } },
  fixedShockEye: { x: 80, y: 110 },
  shockStrokeMm: 80,
  sampleCount: 101,
}

const singlePivotModel: SinglePivotModel = {
  id: 'single-pivot-test',
  name: 'Single-pivot test fixture',
  pivot: { x: 0, y: 0 },
  axleAtTopOut: { x: 420, y: 20 },
  shockMountAtTopOut: { x: 220, y: 70 },
  fixedShockEye: { x: 100, y: 260 },
  shockStrokeMm: 75,
  sweepEndRad: 0.3,
  sampleCount: 101,
}

const project = (
  id: string,
  updatedAt: string,
  mechanism: ProjectDocument['mechanism'] = 'four-bar',
): ProjectDocument => ({
  schemaVersion: 1,
  id,
  name: `Project ${id}`,
  createdAt: '2026-12-21T00:00:00.000Z',
  updatedAt,
  mechanism,
  sweepDegrees: 17.2,
  model: mechanism === 'four-bar' ? fourBarModel : singlePivotModel,
})

let store: IndexedDbProjectStore
let databaseSequence = 0

beforeEach(() => {
  databaseSequence += 1
  store = new IndexedDbProjectStore(`mtb-suspension-lab-test-${databaseSequence}`)
})

afterEach(async () => {
  await store.close()
})

describe('Project document schema', () => {
  it('accepts valid single-pivot and four-bar project documents', () => {
    expect(isProjectDocument(project('single', '2026-12-21T01:00:00.000Z', 'single-pivot'))).toBe(true)
    expect(isProjectDocument(project('four', '2026-12-21T01:00:00.000Z', 'four-bar'))).toBe(true)
  })

  it('rejects unsupported schema versions and invalid sweep ranges', () => {
    expect(isProjectDocument({ ...project('bad-version', '2026-12-21T01:00:00.000Z'), schemaVersion: 2 })).toBe(false)
    expect(isProjectDocument({ ...project('bad-sweep', '2026-12-21T01:00:00.000Z'), sweepDegrees: 500 })).toBe(false)
  })

  it('rejects a mechanism/model type mismatch', () => {
    expect(isProjectDocument({
      ...project('mismatch', '2026-12-21T01:00:00.000Z'),
      mechanism: 'single-pivot',
      model: fourBarModel,
    })).toBe(false)
  })

  it('rejects non-positive mechanical dimensions', () => {
    expect(isProjectDocument({
      ...project('bad-length', '2026-12-21T01:00:00.000Z'),
      model: { ...fourBarModel, couplerLengthMm: 0 },
    })).toBe(false)
  })
})

describe('IndexedDbProjectStore', () => {
  it('saves and retrieves a project without changing its geometry', async () => {
    const source = project('saved', '2026-12-21T01:00:00.000Z')
    await store.save(source)
    const loaded = await store.get('saved')
    expect(loaded).toEqual(source)
  })

  it('stores single-pivot and four-bar projects in the same database', async () => {
    const single = project('single', '2026-12-21T01:00:00.000Z', 'single-pivot')
    const four = project('four', '2026-12-21T02:00:00.000Z', 'four-bar')
    await store.save(single)
    await store.save(four)
    expect(await store.get('single')).toEqual(single)
    expect(await store.get('four')).toEqual(four)
  })

  it('lists projects newest-updated first', async () => {
    const older = project('older', '2026-12-21T01:00:00.000Z')
    const newer = project('newer', '2026-12-21T02:00:00.000Z')
    await store.save(older)
    await store.save(newer)
    expect((await store.list()).map((item) => item.id)).toEqual(['newer', 'older'])
  })

  it('overwrites a project with the same id', async () => {
    const first = project('same-id', '2026-12-21T01:00:00.000Z')
    const second = { ...first, name: 'Updated name', updatedAt: '2026-12-21T02:00:00.000Z' }
    await store.save(first)
    await store.save(second)
    expect(await store.get('same-id')).toEqual(second)
  })

  it('deletes a project by id', async () => {
    await store.save(project('delete-me', '2026-12-21T01:00:00.000Z'))
    await store.delete('delete-me')
    expect(await store.get('delete-me')).toBeNull()
  })

  it('refuses to persist an invalid document', async () => {
    const invalid = { ...project('invalid', '2026-12-21T01:00:00.000Z'), schemaVersion: 9 } as unknown as ProjectDocument
    await expect(store.save(invalid)).rejects.toThrow('Project document failed schema validation.')
  })
})
