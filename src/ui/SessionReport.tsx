import { memo } from 'react'
import { Activity, ArrowDownToLine } from 'lucide-react'
import { downloadSession, expressionDistribution } from '../report'
import type { Session } from '../session'
import { Signal } from './Signal'
import { formatTime, PanelHeader } from './primitives'

export const SessionReport = memo(function SessionReport({ session }: { session: Session | null }) {
  const analysis = session?.analysis
  const duration = session?.monitoredSeconds ?? 0
  return <section className="panel session-report" aria-label="Session report">
    <PanelHeader icon={Activity} title="Session Report" right={
      <button type="button" className="button compact" disabled={!session} onClick={() => { if (session) downloadSession(session) }}><ArrowDownToLine size={14} /> Download report</button>
    } />
    <div className="report-grid">
      <div>
        <div className="report-heading"><h3>Alertness over time</h3>{analysis && <span>{formatTime(analysis.validSeconds)} usable</span>}</div>
        <Signal samples={analysis?.alertness ?? []} start={0} end={duration || 1} label="Session eye openness relative to calibration" empty="No calibrated eye signal yet" />
        <div className="report-ticks"><span>00:00</span><span>{formatTime(duration)}</span></div>
        <p className="panel-footnote">Relative eye openness. Gaps indicate unreliable or missing tracking.</p>
      </div>
      <div>
        <div className="report-heading"><h3>Expression distribution</h3></div>
        <ul className="distribution" aria-label="Session expression distribution">
          {expressionDistribution(session).map(({ name, percentage }) => <li key={name}>
            <span>{name}</span><span className="distribution-track" aria-hidden="true"><i style={{ width: (percentage ?? 0) + '%' }} /></span>
            <span>{percentage === null ? '—' : Math.round(percentage) + '%'}</span>
          </li>)}
        </ul>
        <p className="panel-footnote">Mean scores across available expression samples.</p>
      </div>
    </div>
  </section>
})
