import type { BikeProfileDocument } from '../bikeProfile'

/**
 * Deliberately synthetic fixtures for schema and migration tests.
 * These values are not specifications for any production bicycle.
 */
export const syntheticSinglePivotProfile: BikeProfileDocument = {
  documentType: 'mtb-suspension-lab/bike-profile',
  schemaVersion: 1,
  id: 'fixture-single-pivot-bike',
  name: 'Synthetic Single Pivot Test Bike',
  recordKind: 'synthetic-study',
  identity: {
    manufacturer: 'Example only',
    model: 'Synthetic S',
    modelYear: 2026,
    category: 'enduro',
    description: 'Test fixture. Not a real bicycle or manufacturer specification.',
  },
  createdAt: '2026-12-22T00:00:00.000Z',
  updatedAt: '2026-12-22T00:00:00.000Z',
  coordinateSystems: [
    {
      id: 'frame-m-bb',
      name: 'M frame side view',
      kind: 'frame-side-view',
      origin: 'bottom-bracket',
      positiveX: 'toward-front-wheel',
      positiveY: 'up',
      units: { length: 'mm', angle: 'rad' },
    },
    {
      id: 'frame-l-bb',
      name: 'L frame side view',
      kind: 'frame-side-view',
      origin: 'bottom-bracket',
      positiveX: 'toward-front-wheel',
      positiveY: 'up',
      units: { length: 'mm', angle: 'rad' },
    },
  ],
  frameSizes: [
    {
      id: 'size-m',
      label: 'M',
      coordinateSystemId: 'frame-m-bb',
      geometry: {
        headAngleDeg: 64,
        seatTubeAngleDeg: 78,
        reachMm: 450,
        stackMm: 620,
        wheelbaseMm: 1240,
        chainstayLengthMm: 435,
        bbDropMm: 20,
      },
      notes: 'Synthetic test values only.',
    },
    {
      id: 'size-l',
      label: 'L',
      coordinateSystemId: 'frame-l-bb',
      geometry: {
        headAngleDeg: 64,
        seatTubeAngleDeg: 78,
        reachMm: 475,
        stackMm: 635,
        wheelbaseMm: 1265,
        chainstayLengthMm: 435,
        bbDropMm: 20,
      },
      notes: 'Synthetic test values only.',
    },
  ],
  suspensionModels: [
    {
      id: 'suspension-m',
      name: 'M single pivot reference',
      frameSizeId: 'size-m',
      coordinateSystemId: 'frame-m-bb',
      referencePose: 'top-out',
      topology: {
        type: 'single-pivot',
        solverAdapter: 'single-pivot-v1',
        pivot: { x: 0, y: 0 },
        axleAtTopOut: { x: 420, y: 20 },
        movingShockEyeAtTopOut: { x: 220, y: 70 },
        fixedShockEye: { x: 100, y: 260 },
      },
    },
    {
      id: 'suspension-l',
      name: 'L single pivot reference',
      frameSizeId: 'size-l',
      coordinateSystemId: 'frame-l-bb',
      referencePose: 'top-out',
      topology: {
        type: 'single-pivot',
        solverAdapter: 'single-pivot-v1',
        pivot: { x: 0, y: 0 },
        axleAtTopOut: { x: 425, y: 20 },
        movingShockEyeAtTopOut: { x: 225, y: 70 },
        fixedShockEye: { x: 105, y: 260 },
      },
    },
  ],
  configurations: [
    {
      id: 'config-m-low',
      name: 'M · Low / Anchor 1',
      frameSizeId: 'size-m',
      suspensionModelId: 'suspension-m',
      stateSelections: [
        { systemId: 'geometry-flip-chip', systemName: 'Geometry flip-chip', optionId: 'low', label: 'Low' },
        { systemId: 'shock-anchor', systemName: 'Shock anchor', optionId: 'position-1', label: 'Position 1' },
      ],
      components: [
        {
          id: 'shock-m',
          role: 'rear-shock',
          brand: 'Example only',
          model: 'Synthetic air shock',
          specifications: { eyeToEyeLengthMm: 230, strokeMm: 65 },
          notes: 'Synthetic test values only.',
        },
      ],
    },
    {
      id: 'config-m-high',
      name: 'M · High / Anchor 2',
      frameSizeId: 'size-m',
      suspensionModelId: 'suspension-m',
      stateSelections: [
        { systemId: 'geometry-flip-chip', systemName: 'Geometry flip-chip', optionId: 'high', label: 'High' },
        { systemId: 'shock-anchor', systemName: 'Shock anchor', optionId: 'position-2', label: 'Position 2' },
      ],
      components: [
        {
          id: 'shock-m-high',
          role: 'rear-shock',
          specifications: { eyeToEyeLengthMm: 230, strokeMm: 65 },
        },
      ],
    },
    {
      id: 'config-l-low',
      name: 'L · Low / Anchor 1',
      frameSizeId: 'size-l',
      suspensionModelId: 'suspension-l',
      stateSelections: [
        { systemId: 'geometry-flip-chip', systemName: 'Geometry flip-chip', optionId: 'low', label: 'Low' },
        { systemId: 'shock-anchor', systemName: 'Shock anchor', optionId: 'position-1', label: 'Position 1' },
      ],
      components: [
        {
          id: 'shock-l',
          role: 'rear-shock',
          specifications: { eyeToEyeLengthMm: 230, strokeMm: 65 },
        },
      ],
    },
  ],
  geometryObservations: [
    {
      id: 'observation-m-reach',
      target: { kind: 'frame-dimension', frameSizeId: 'size-m', field: 'reachMm' },
      source: { kind: 'synthetic', label: 'Generated test fixture' },
      method: 'synthetic-fixture',
      verification: 'unverified',
      uncertainty: { value: 0, unit: 'mm' },
      notes: 'Only exists to test the document contract.',
    },
  ],
}

export const syntheticFourBarProfile: BikeProfileDocument = {
  documentType: 'mtb-suspension-lab/bike-profile',
  schemaVersion: 1,
  id: 'fixture-four-bar-bike',
  name: 'Synthetic Four-bar Test Bike',
  recordKind: 'synthetic-study',
  identity: { category: 'downhill', description: 'Test fixture only.' },
  createdAt: '2026-12-22T00:00:00.000Z',
  updatedAt: '2026-12-22T00:00:00.000Z',
  coordinateSystems: [
    {
      id: 'frame-bb',
      name: 'Frame side view',
      kind: 'frame-side-view',
      origin: 'bottom-bracket',
      positiveX: 'toward-front-wheel',
      positiveY: 'up',
      units: { length: 'mm', angle: 'rad' },
    },
  ],
  frameSizes: [
    { id: 'size-demo', label: 'Demo', coordinateSystemId: 'frame-bb', geometry: {} },
  ],
  suspensionModels: [
    {
      id: 'suspension-four-bar',
      name: 'Four-bar coupler-axle reference',
      frameSizeId: 'size-demo',
      coordinateSystemId: 'frame-bb',
      referencePose: 'top-out',
      topology: {
        type: 'four-bar',
        solverAdapter: 'four-bar-coupler-axle-v1',
        crankPivot: { x: 0, y: 0 },
        rockerPivot: { x: 120, y: 0 },
        crankLengthMm: 45,
        couplerLengthMm: 150,
        rockerLengthMm: 100,
        inputAngleAtTopOutRad: Math.PI / 3,
        assemblyBranch: -1,
        axleOnCoupler: { x: 80, y: 20 },
        shockMount: { link: 'coupler', local: { x: 70, y: 45 } },
        fixedShockEye: { x: 80, y: 110 },
      },
    },
  ],
  configurations: [
    {
      id: 'config-demo',
      name: 'Demo configuration',
      frameSizeId: 'size-demo',
      suspensionModelId: 'suspension-four-bar',
      stateSelections: [],
      components: [
        {
          id: 'shock-demo',
          role: 'rear-shock',
          specifications: { eyeToEyeLengthMm: 230, strokeMm: 65 },
        },
      ],
    },
  ],
  geometryObservations: [],
}
