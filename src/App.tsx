import { useMemo, useState } from 'react'
import { solveSinglePivot } from './engine/kinematics/singlePivot'
import type { SinglePivotModel } from './engine/kinematics/types'

const demoModel: SinglePivotModel = {
  id: 'generic-demo',
  name: 'Generic single-pivot example',
  pivot: { x: 0, y: 0 },
  axleAtTopOut: { x: 420, y: 20 },
  shockMountAtTopOut: { x: 220, y: 70 },
  fixedShockEye: { x: 100, y: 260 },
  shockStrokeMm: 75,
  sweepEndRad: 0.3,
  sampleCount: 101,
}

const fmt = (value: number | null | undefined, digits = 1) =>
  value == null ? '—' : value.toFixed(digits)

function App() {
  const [sweepDegrees, setSweepDegrees] = useState(17.2)
  const result = useMemo(
    () => solveSinglePivot({ ...demoModel, sweepEndRad: (sweepDegrees * Math.PI) / 180 }),
    [sweepDegrees],
  )
  const last = result.samples.at(-1)
  const points = result.samples.map((sample) => sample.axle)
  const minX = Math.min(...points.map((point) => point.x))
  const maxX = Math.max(...points.map((point) => point.x))
  const minY = Math.min(...points.map((point) => point.y))
  const maxY = Math.max(...points.map((point) => point.y))
  const width = Math.max(maxX - minX, 1)
  const height = Math.max(maxY - minY, 1)
  const path = points.map((point, index) => {
    const x = 28 + ((point.x - minX) / width) * 280
    const y = 154 - ((point.y - minY) / height) * 112
    return `${index === 0 ? 'M' : 'L'} ${x.toFixed(2)} ${y.toFixed(2)}`
  }).join(' ')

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
        <div><p className="eyebrow">KINEMATICS / SINGLE PIVOT</p><h2>Linkage overview</h2></div>
        <span className="model-tag">GENERIC MODEL · NOT OEM DATA</span>
      </section>

      <section className="workspace">
        <article className="panel motion-panel">
          <div className="panel-heading"><div><span className="step">01</span><h3>Axle path</h3></div><span className="unit">FRAME-RELATIVE · MM</span></div>
          <div className="chart-wrap">
            <svg viewBox="0 0 336 184" role="img" aria-label="Rear axle path over the selected suspension sweep">
              <path className="axis" d="M 20 154 H 320 M 28 12 V 162" />
              <path className="gridline" d="M 28 66 H 320 M 28 110 H 320" />
              <path className="trajectory" d={path} />
              <circle className="start-point" cx="28" cy="154" r="4" />
              <circle className="end-point" cx={28 + ((last?.axle.x ?? minX) - minX) / width * 280} cy={154 - ((last?.axle.y ?? minY) - minY) / height * 112} r="4.5" />
            </svg>
            <div className="chart-legend"><span><i className="legend-line" /> Rear axle trajectory</span><span>Top-out → compressed</span></div>
          </div>
          <div className="sweep-control">
            <label htmlFor="travel-sweep"><span>Suspension sweep</span><strong>{sweepDegrees.toFixed(1)}°</strong></label>
            <input id="travel-sweep" type="range" min="5" max="25" step="0.1" value={sweepDegrees} onChange={(event) => setSweepDegrees(Number(event.target.value))} />
            <div className="range-caption"><span>5°</span><span>25°</span></div>
          </div>
          <p className="panel-note">Idealized planar motion around one fixed pivot. This is a generic demonstration model, not a manufacturer frame reconstruction.</p>
        </article>

        <article className="panel metrics-panel">
          <div className="panel-heading"><div><span className="step">02</span><h3>Motion metrics</h3></div><span className="unit">END OF SWEEP</span></div>
          <div className="metric-grid">
            <div className="metric"><span>Shock compression</span><strong>{fmt(last?.shockCompressionMm)} <small>mm</small></strong></div>
            <div className="metric"><span>Vertical wheel travel</span><strong>{fmt(last?.verticalWheelTravelMm)} <small>mm</small></strong></div>
            <div className="metric"><span>Vertical leverage ratio</span><strong>{fmt(last?.verticalLeverageRatio, 2)} <small>: 1</small></strong></div>
            <div className="metric"><span>Path motion ratio</span><strong>{fmt(last?.pathMotionRatio, 2)} <small>: 1</small></strong></div>
          </div>
          <div className="metric-footer"><span>Shock stroke limit</span><strong>75.0 mm</strong><span>Axle path length</span><strong>{fmt(last?.axlePathMm)} mm</strong></div>
        </article>
      </section>

      <section className="assumption-strip">
        <div><span className="assumption-icon">i</span><div><strong>Model assumptions</strong><p>2D side view · rigid swingarm · fixed front triangle · push-shock convention · top-out reference</p></div></div>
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
