import { useMemo, useState } from 'react'
import { solveFourBar } from './engine/kinematics/fourBar'
import type { FourBarModel, FourBarMovingLink, FourBarSample } from './engine/kinematics/fourBar'
import { solveSinglePivot } from './engine/kinematics/singlePivot'
import type { SinglePivotModel } from './engine/kinematics/types'
import type { KinematicsResult, Point2 } from './engine/kinematics/types'

type Mechanism = 'single-pivot' | 'four-bar'
type Segment = { from: Point2; to: Point2; kind: 'frame' | 'link' | 'shock' }

const singlePivotModel: SinglePivotModel = {
  id: 'generic-single-pivot-demo',
  name: 'Generic single-pivot example',
  pivot: { x: 0, y: 0 },
  axleAtTopOut: { x: 420, y: 20 },
  shockMountAtTopOut: { x: 220, y: 70 },
  fixedShockEye: { x: 100, y: 260 },
  shockStrokeMm: 75,
  sweepEndRad: 0.3,
  sampleCount: 101,
}

const fourBarModel: FourBarModel = {
  id: 'generic-four-bar-demo',
  name: 'Generic planar four-bar example',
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

const fmt = (value: number | null | undefined, digits = 1) =>
  value == null || !Number.isFinite(value) ? '—' : value.toFixed(digits)

const rotate = (point: Point2, angle: number): Point2 => ({
  x: point.x * Math.cos(angle) - point.y * Math.sin(angle),
  y: point.x * Math.sin(angle) + point.y * Math.cos(angle),
})

function App() {
  const [mechanism, setMechanism] = useState<Mechanism>('single-pivot')
  const [sweepDegrees, setSweepDegrees] = useState(17.2)
  const [geometry, setGeometry] = useState({
    pivotSpacingMm: 120,
    crankLengthMm: 45,
    couplerLengthMm: 150,
    rockerLengthMm: 100,
    axleXmm: 80,
    axleYmm: 20,
    shockXmm: 70,
    shockYmm: 45,
    fixedShockXmm: 80,
    fixedShockYmm: 110,
    assemblyBranch: -1 as 1 | -1,
    shockMountLink: 'coupler' as FourBarMovingLink,
  })
  const updateGeometry = (key: keyof typeof geometry, value: number) => {
    setGeometry((current) => ({ ...current, [key]: value }))
  }
  const activeFourBarModel: FourBarModel = {
    ...fourBarModel,
    rockerPivot: { x: geometry.pivotSpacingMm, y: 0 },
    crankLengthMm: geometry.crankLengthMm,
    couplerLengthMm: geometry.couplerLengthMm,
    rockerLengthMm: geometry.rockerLengthMm,
    axleOnCoupler: { x: geometry.axleXmm, y: geometry.axleYmm },
    shockMount: { link: geometry.shockMountLink, local: { x: geometry.shockXmm, y: geometry.shockYmm } },
    fixedShockEye: { x: geometry.fixedShockXmm, y: geometry.fixedShockYmm },
    assemblyBranch: geometry.assemblyBranch,
  }

  const result = useMemo<KinematicsResult>(() => {
    if (mechanism === 'single-pivot') {
      return solveSinglePivot({
        ...singlePivotModel,
        sweepEndRad: (sweepDegrees * Math.PI) / 180,
      })
    }
    return solveFourBar({
      ...activeFourBarModel,
      endAngleRad: activeFourBarModel.startAngleRad + (sweepDegrees * Math.PI) / 180,
    })
  }, [mechanism, sweepDegrees, geometry])

  const last = result.samples.at(-1)
  const points = result.samples.map((sample) => sample.axle)
  const curveSamples = result.samples.filter(
    (sample) => sample.verticalLeverageRatio !== null && sample.pathMotionRatio !== null,
  )
  const travelValues = curveSamples.map((sample) => sample.verticalWheelTravelMm)
  const ratioValues = curveSamples.flatMap((sample) => [
    sample.verticalLeverageRatio!,
    sample.pathMotionRatio!,
  ])
  const curveMinX = Math.min(...travelValues, 0)
  const curveMaxX = Math.max(...travelValues, 1)
  const curveMinY = Math.min(...ratioValues, 0)
  const curveMaxY = Math.max(...ratioValues, 1)
  const curveWidth = Math.max(curveMaxX - curveMinX, 1e-6)
  const curveHeight = Math.max(curveMaxY - curveMinY, 1e-6)
  const curvePath = (key: 'verticalLeverageRatio' | 'pathMotionRatio') =>
    curveSamples.map((sample, index) => {
      const x = 30 + ((sample.verticalWheelTravelMm - curveMinX) / curveWidth) * 276
      const y = 124 - (((sample[key] ?? 0) - curveMinY) / curveHeight) * 106
      return `${index === 0 ? 'M' : 'L'} ${x.toFixed(2)} ${y.toFixed(2)}`
    }).join(' ')
  const safePoints = points.length > 0 ? points : [{ x: 0, y: 0 }]
  const minX = Math.min(...safePoints.map((point) => point.x))
  const maxX = Math.max(...safePoints.map((point) => point.x))
  const minY = Math.min(...safePoints.map((point) => point.y))
  const maxY = Math.max(...safePoints.map((point) => point.y))
  const width = Math.max(maxX - minX, 1)
  const height = Math.max(maxY - minY, 1)
  const path = points.map((point, index) => {
    const x = 28 + ((point.x - minX) / width) * 280
    const y = 154 - ((point.y - minY) / height) * 112
    return `${index === 0 ? 'M' : 'L'} ${x.toFixed(2)} ${y.toFixed(2)}`
  }).join(' ')

  const fourBarLast = mechanism === 'four-bar'
    ? result.samples.at(-1) as FourBarSample | undefined
    : undefined
  const movingShockEye: Point2 | undefined = mechanism === 'four-bar' && fourBarLast
    ? (() => {
        const link = activeFourBarModel.shockMount.link
        const origin = link === 'crank'
          ? activeFourBarModel.crankPivot
          : link === 'coupler'
            ? fourBarLast.crankEnd
            : activeFourBarModel.rockerPivot
        const angle = link === 'crank'
          ? fourBarLast.angleRad
          : link === 'coupler'
            ? fourBarLast.couplerAngleRad
            : Math.atan2(
                fourBarLast.rockerEnd.y - activeFourBarModel.rockerPivot.y,
                fourBarLast.rockerEnd.x - activeFourBarModel.rockerPivot.x,
              )
        const offset = rotate(activeFourBarModel.shockMount.local, angle)
        return { x: origin.x + offset.x, y: origin.y + offset.y }
      })()
    : mechanism === 'single-pivot' && last
      ? {
          x: singlePivotModel.pivot.x + rotate(
            {
              x: singlePivotModel.shockMountAtTopOut.x - singlePivotModel.pivot.x,
              y: singlePivotModel.shockMountAtTopOut.y - singlePivotModel.pivot.y,
            },
            (sweepDegrees * Math.PI) / 180,
          ).x,
          y: singlePivotModel.pivot.y + rotate(
            {
              x: singlePivotModel.shockMountAtTopOut.x - singlePivotModel.pivot.x,
              y: singlePivotModel.shockMountAtTopOut.y - singlePivotModel.pivot.y,
            },
            (sweepDegrees * Math.PI) / 180,
          ).y,
        }
      : undefined

  const diagramSegments: Segment[] = mechanism === 'four-bar' && fourBarLast
    ? [
        { from: activeFourBarModel.crankPivot, to: activeFourBarModel.rockerPivot, kind: 'frame' },
        { from: activeFourBarModel.crankPivot, to: fourBarLast.crankEnd, kind: 'link' },
        { from: fourBarLast.crankEnd, to: fourBarLast.rockerEnd, kind: 'link' },
        { from: fourBarLast.rockerEnd, to: activeFourBarModel.rockerPivot, kind: 'link' },
        { from: activeFourBarModel.fixedShockEye, to: movingShockEye!, kind: 'shock' },
        { from: fourBarLast.crankEnd, to: fourBarLast.axle, kind: 'link' },
      ]
    : last && movingShockEye
      ? [
          { from: singlePivotModel.pivot, to: last.axle, kind: 'link' },
          { from: singlePivotModel.pivot, to: movingShockEye, kind: 'link' },
          { from: singlePivotModel.fixedShockEye, to: movingShockEye, kind: 'shock' },
        ]
      : []

  const diagramPoints = diagramSegments.flatMap((segment) => [segment.from, segment.to])
  const diagramMinX = Math.min(...diagramPoints.map((point) => point.x), -1)
  const diagramMaxX = Math.max(...diagramPoints.map((point) => point.x), 1)
  const diagramMinY = Math.min(...diagramPoints.map((point) => point.y), -1)
  const diagramMaxY = Math.max(...diagramPoints.map((point) => point.y), 1)
  const diagramScale = Math.min(280 / Math.max(diagramMaxX - diagramMinX, 1), 112 / Math.max(diagramMaxY - diagramMinY, 1))
  const project = (point: Point2) => ({
    x: 168 + (point.x - (diagramMinX + diagramMaxX) / 2) * diagramScale,
    y: 76 - (point.y - (diagramMinY + diagramMaxY) / 2) * diagramScale,
  })

  const mechanismName = mechanism === 'single-pivot' ? 'Single pivot' : 'Planar four-bar'
  const shockStroke = mechanism === 'single-pivot' ? singlePivotModel.shockStrokeMm : activeFourBarModel.shockStrokeMm
  const instantCentreText = mechanism === 'four-bar'
    ? fourBarLast?.instantCenter
      ? `${fmt(fourBarLast.instantCenter.x)}, ${fmt(fourBarLast.instantCenter.y)} mm`
      : 'At infinity / undefined'
    : `${fmt(singlePivotModel.pivot.x)}, ${fmt(singlePivotModel.pivot.y)} mm`

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="wordmark" href="#" aria-label="MTB Suspension Lab home">
          <span className="mark">M</span>
          <span>MTB <strong>SUSPENSION LAB</strong></span>
        </a>
        <div className="topbar-meta"><span className="status-dot" /> LOCAL WORKSPACE <span className="version">0.7.0 DEV</span></div>
      </header>

      <section className="intro">
        <p className="eyebrow">ENGINEERING WORKSPACE / 01</p>
        <h1>Understand how<br /><em>your suspension moves.</em></h1>
        <p className="intro-copy">A clear view of the mechanics behind the ride. Start with a linkage, follow its motion, and inspect the numbers without losing sight of the assumptions.</p>
      </section>

      <nav className="module-nav" aria-label="Product modules">
        <span className="active">Kinematics Lab</span>
        <span>Geometry Lab <small>PLANNED</small></span>
        <span>Suspension Lab <small>PLANNED</small></span>
        <span>Learn & Explore <small>PLANNED</small></span>
      </nav>

      <section className="workspace-heading">
        <div><p className="eyebrow">KINEMATICS / {mechanismName.toUpperCase()}</p><h2>Linkage overview</h2></div>
        <span className="model-tag">GENERIC MODEL · NOT OEM DATA</span>
      </section>

      <div className="mechanism-switch" role="group" aria-label="Select linkage mechanism">
        <button className={mechanism === 'single-pivot' ? 'selected' : ''} onClick={() => setMechanism('single-pivot')}>Single pivot</button>
        <button className={mechanism === 'four-bar' ? 'selected' : ''} onClick={() => setMechanism('four-bar')}>Four-bar linkage</button>
      </div>

      <section className="workspace">
        <article className="panel motion-panel">
          <div className="panel-heading"><div><span className="step">01</span><h3>Linkage geometry</h3></div><span className="unit">END OF SWEEP · MM</span></div>
          <div className="linkage-diagram">
            <svg viewBox="0 0 336 152" role="img" aria-label={`${mechanismName} linkage geometry at the end of the selected sweep`}>
              {diagramSegments.map((segment, index) => {
                const from = project(segment.from)
                const to = project(segment.to)
                return <line key={index} className={`diagram-${segment.kind}`} x1={from.x} y1={from.y} x2={to.x} y2={to.y} />
              })}
              {diagramPoints.map((point, index) => {
                const p = project(point)
                return <circle key={index} className="diagram-joint" cx={p.x} cy={p.y} r="3.2" />
              })}
              {last && <circle className="diagram-axle" cx={project(last.axle).x} cy={project(last.axle).y} r="5" />}
            </svg>
            <div className="chart-legend"><span><i className="legend-line" /> Linkage</span><span><i className="legend-shock" /> Shock</span><span>Side view · planar</span></div>
          </div>
          <div className="panel-divider" />
          <div className="panel-heading"><div><span className="step">02</span><h3>Rear axle path</h3></div><span className="unit">FRAME-RELATIVE · MM</span></div>
          <div className="chart-wrap">
            <svg viewBox="0 0 336 184" role="img" aria-label="Rear axle path over the selected suspension sweep">
              <path className="axis" d="M 20 154 H 320 M 28 12 V 162" />
              <path className="gridline" d="M 28 66 H 320 M 28 110 H 320" />
              <path className="trajectory" d={path} />
              {points.length > 0 && <circle className="start-point" cx="28" cy="154" r="4" />}
              {last && <circle className="end-point" cx={28 + ((last.axle.x - minX) / width) * 280} cy={154 - ((last.axle.y - minY) / height) * 112} r="4.5" />}
            </svg>
          </div>
          <div className="sweep-control">
            <label htmlFor="travel-sweep"><span>Suspension sweep</span><strong>{sweepDegrees.toFixed(1)}°</strong></label>
            <input id="travel-sweep" type="range" min="5" max="25" step="0.1" value={sweepDegrees} onChange={(event) => setSweepDegrees(Number(event.target.value))} />
            <div className="range-caption"><span>5°</span><span>25°</span></div>
          </div>
          {mechanism === 'four-bar' && (
            <section className="geometry-editor">
              <div className="editor-heading"><strong>Four-bar geometry</strong><span>EDITABLE · MM</span></div>
              <div className="geometry-grid">
                <label>Pivot spacing<input type="number" min="1" step="1" value={geometry.pivotSpacingMm} onChange={(event) => updateGeometry('pivotSpacingMm', Number(event.target.value))} /></label>
                <label>Crank length<input type="number" min="1" step="1" value={geometry.crankLengthMm} onChange={(event) => updateGeometry('crankLengthMm', Number(event.target.value))} /></label>
                <label>Coupler length<input type="number" min="1" step="1" value={geometry.couplerLengthMm} onChange={(event) => updateGeometry('couplerLengthMm', Number(event.target.value))} /></label>
                <label>Rocker length<input type="number" min="1" step="1" value={geometry.rockerLengthMm} onChange={(event) => updateGeometry('rockerLengthMm', Number(event.target.value))} /></label>
                <label>Axle offset X<input type="number" step="1" value={geometry.axleXmm} onChange={(event) => updateGeometry('axleXmm', Number(event.target.value))} /></label>
                <label>Axle offset Y<input type="number" step="1" value={geometry.axleYmm} onChange={(event) => updateGeometry('axleYmm', Number(event.target.value))} /></label>
                <label>Shock mount X<input type="number" step="1" value={geometry.shockXmm} onChange={(event) => updateGeometry('shockXmm', Number(event.target.value))} /></label>
                <label>Shock mount Y<input type="number" step="1" value={geometry.shockYmm} onChange={(event) => updateGeometry('shockYmm', Number(event.target.value))} /></label>
                <label>Shock attached to<select value={geometry.shockMountLink} onChange={(event) => setGeometry((current) => ({ ...current, shockMountLink: event.target.value as FourBarMovingLink }))}><option value="crank">Crank</option><option value="coupler">Coupler</option><option value="rocker">Rocker</option></select></label>
                <label>Fixed shock X<input type="number" step="1" value={geometry.fixedShockXmm} onChange={(event) => updateGeometry('fixedShockXmm', Number(event.target.value))} /></label>
                <label>Fixed shock Y<input type="number" step="1" value={geometry.fixedShockYmm} onChange={(event) => updateGeometry('fixedShockYmm', Number(event.target.value))} /></label>
              </div>
              <div className="branch-control">
                <span>Assembly branch</span>
                <div>
                  <button className={geometry.assemblyBranch === -1 ? 'selected' : ''} onClick={() => setGeometry((current) => ({ ...current, assemblyBranch: -1 }))}>−1</button>
                  <button className={geometry.assemblyBranch === 1 ? 'selected' : ''} onClick={() => setGeometry((current) => ({ ...current, assemblyBranch: 1 }))}>+1</button>
                </div>
              </div>
            </section>
          )}
          <p className="panel-note">Idealized planar mechanism with rigid links and fixed frame pivots. This generic demonstration is not a manufacturer frame reconstruction.</p>
        </article>

        <article className="panel metrics-panel">
          <div className="panel-heading"><div><span className="step">03</span><h3>Motion metrics</h3></div><span className="unit">END OF SWEEP</span></div>
          <div className="metric-grid">
            <div className="metric"><span>Shock compression</span><strong>{fmt(last?.shockCompressionMm)} <small>mm</small></strong></div>
            <div className="metric"><span>Vertical wheel travel</span><strong>{fmt(last?.verticalWheelTravelMm)} <small>mm</small></strong></div>
            <div className="metric"><span>Vertical leverage ratio</span><strong>{fmt(last?.verticalLeverageRatio, 2)} <small>: 1</small></strong></div>
            <div className="metric"><span>Path motion ratio</span><strong>{fmt(last?.pathMotionRatio, 2)} <small>: 1</small></strong></div>
          </div>
          <div className="curve-chart">
            <div className="curve-heading"><strong>Motion ratio through travel</strong><span>RATIO · :1</span></div>
            <svg viewBox="0 0 336 148" role="img" aria-label="Vertical leverage and path motion ratios plotted against vertical wheel travel">
              <path className="curve-grid" d="M 30 18 H 306 M 30 71 H 306 M 30 124 H 306" />
              <path className="curve-axis" d="M 30 12 V 124 H 306" />
              {curveSamples.length > 1 && <path className="curve-vertical" d={curvePath('verticalLeverageRatio')} />}
              {curveSamples.length > 1 && <path className="curve-path" d={curvePath('pathMotionRatio')} />}
              {last && last.verticalLeverageRatio !== null && <circle className="curve-current" cx={30 + ((last.verticalWheelTravelMm - curveMinX) / curveWidth) * 276} cy={124 - ((last.verticalLeverageRatio - curveMinY) / curveHeight) * 106} r="3.5" />}
            </svg>
            <div className="curve-legend"><span><i className="curve-key vertical" /> Vertical leverage</span><span><i className="curve-key path" /> Path motion ratio</span></div>
            <p className="curve-axis-label">Vertical wheel travel · mm</p>
          </div>
          <div className="metric-footer"><span>Shock stroke limit</span><strong>{fmt(shockStroke)} mm</strong><span>Axle path length</span><strong>{fmt(last?.axlePathMm)} mm</strong></div>
          <div className="metric-footer secondary"><span>Solver samples</span><strong>{result.samples.length}</strong><span>Assembly</span><strong>{mechanism === 'four-bar' ? (activeFourBarModel.assemblyBranch === 1 ? 'Branch +1' : 'Branch −1') : 'Single pivot'}</strong></div>
          <div className="metric-footer secondary"><span>Instant centre (X, Y)</span><strong>{instantCentreText}</strong></div>
        </article>
      </section>

      <section className="assumption-strip">
        <div><span className="assumption-icon">i</span><div><strong>Model assumptions</strong><p>{mechanism === 'four-bar' ? '2D side view · rigid crank/coupler/rocker · explicit assembly branch · push-shock convention' : '2D side view · rigid swingarm · fixed main pivot · push-shock convention · top-out reference'}</p></div></div>
        <span className={result.valid ? 'valid-state' : 'invalid-state'}>{result.valid ? 'MODEL VALID' : 'CHECK MODEL'}</span>
      </section>

      {result.diagnostics.length > 0 && (
        <div className="diagnostic-note" role="status">
          {result.diagnostics.map((item, index) => <p key={index}>{item.message}</p>)}
        </div>
      )}

      <footer className="footer"><span>MTB SUSPENSION LAB</span><span>ENGINEERING FOUNDATION · 0.7.0</span><span>MORE MECHANISMS COMING NEXT</span></footer>
    </main>
  )
}

export default App
