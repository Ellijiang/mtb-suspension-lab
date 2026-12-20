export interface Point2 {
  readonly x: number
  readonly y: number
}

export interface SinglePivotModel {
  readonly id: string
  readonly name: string
  /** Main pivot in the fixed front-triangle reference frame, millimetres. */
  readonly pivot: Point2
  /** Rear axle coordinate at top-out, millimetres. */
  readonly axleAtTopOut: Point2
  /** Moving shock eye coordinate at top-out, millimetres. */
  readonly shockMountAtTopOut: Point2
  /** Fixed shock eye in the frame reference, millimetres. */
  readonly fixedShockEye: Point2
  /** Maximum usable shock compression, millimetres. */
  readonly shockStrokeMm: number
  /** Input-link angle relative to top-out, radians. */
  readonly sweepEndRad: number
  readonly sampleCount: number
}

export interface KinematicSample {
  readonly angleRad: number
  readonly axle: Point2
  readonly shockLengthMm: number
  readonly shockCompressionMm: number
  readonly verticalWheelTravelMm: number
  readonly axlePathMm: number
  readonly verticalLeverageRatio: number | null
  readonly pathMotionRatio: number | null
}

export type DiagnosticCode =
  | 'invalid-model'
  | 'invalid-sample-count'
  | 'invalid-shock-stroke'
  | 'shock-over-travel'
  | 'shock-not-compressing'
  | 'undefined-derivative'
  | 'undefined-instant-centre'
  | 'unreachable-configuration'
  | 'toggle-singularity'
  | 'invalid-link-length'

export interface KinematicsDiagnostic {
  readonly code: DiagnosticCode
  readonly severity: 'warning' | 'error'
  readonly message: string
  readonly sampleIndex?: number
}

export interface KinematicsResult {
  readonly modelId: string
  readonly samples: readonly KinematicSample[]
  readonly diagnostics: readonly KinematicsDiagnostic[]
  readonly valid: boolean
}
