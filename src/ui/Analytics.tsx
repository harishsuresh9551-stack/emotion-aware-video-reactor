import { lazy, memo, Suspense, useId, useMemo } from 'react'
import { Activity, AudioLines, ChartNoAxesColumnIncreasing, Clock3, Eye, ListMusic, ScanLine, TriangleAlert } from 'lucide-react'
import { EXPRESSIONS, type Probabilities } from '../ai/types'
import type { Reaction, Session } from '../session'
import { reactionLabel } from '../report'
import { Badge, formatTime, PanelHeader } from './primitives'

const Orb = lazy(() => import('./Orb'))
const ProbabilityChart = lazy(() => import('./ProbabilityChart'))
const colors = ['#65e3e8', '#b49bff', '#fab979', '#80a7fb', '#f57e9e', '#9ccc84', '#a99af2', '#e872c2']
const hues = { alarm: '#ff728c', drowsy: '#f9ae75', yawn: '#f7cc97', absence: '#8ea4f8' }

export const ExpressionPanel = memo(function ExpressionPanel({ probabilities, loading, still }: { probabilities: Probabilities | null; loading: boolean; still: boolean }) {
  const winner = probabilities ? probabilities.indexOf(Math.max(...probabilities)) : -1
  const data = EXPRESSIONS.map((name, index) => ({ name, probability: probabilities?.[index] ?? 0, index }))
  const captionId = useId()
  return (
    <section className="panel expression-panel" aria-label="Expression analysis" aria-describedby={captionId}>
      <PanelHeader icon={ChartNoAxesColumnIncreasing} title="Expression Analysis" right={<Badge tone={probabilities ? 'violet' : 'muted'}>{probabilities ? 'Live' : loading ? 'Loading' : 'Idle'}</Badge>} />
      <div className="expression-content">
        <div className="orb-block">
          <div className="orb-visual">
            <Suspense fallback={null}><Orb expression={winner} confidence={probabilities?.[winner] ?? 0} still={still} /></Suspense>
          </div>
          <strong>{winner >= 0 ? EXPRESSIONS[winner] : 'Awaiting signal'}</strong>
          <span>{winner >= 0 && probabilities ? Math.round(probabilities[winner] * 100) + '% model confidence' : 'No face sample'}</span>
        </div>
        <div className="probabilities">
          <ul aria-label="Expression probabilities">{data.map((item) => <li key={item.name}><span>{item.name}</span><i className="probability-rail" aria-hidden="true" /><span>{probabilities ? Math.round(item.probability * 100) + '%' : '—'}</span></li>)}</ul>
          {probabilities && <Suspense fallback={null}>
            <ProbabilityChart data={data.map((item) => ({ ...item, fill: colors[item.index] }))} />
          </Suspense>}
        </div>
      </div>
      <p id={captionId} className="panel-footnote">Estimates visible expressions. A person’s feelings may differ.</p>
    </section>
  )
})

type TimelineProps = { events: Reaction[]; time: number; duration: number; onSeek?: (time: number) => void; usingVideo?: boolean }

const markerPriority = { expression: 0, absence: 1, yawn: 2, drowsy: 3, alarm: 4 }

export function Timeline({ events, time, duration, onSeek, usingVideo = true }: TimelineProps) {
  const span = duration || 0
  const visible = useMemo(() => {
    const buckets = new Map<number, Reaction>()
    for (const event of events) {
      if (event.time > span) continue
      const cell = span ? Math.round(event.time / span * 160) : 0
      const existing = buckets.get(cell)
      if (!existing || markerPriority[event.kind] >= markerPriority[existing.kind]) buckets.set(cell, event)
    }
    return [...buckets.values()].sort((a, b) => a.time - b.time)
  }, [events, span])
  const recent = events.slice(-4).reverse()

  return (
    <section className="panel timeline-panel" aria-label="Reaction timeline">
      <PanelHeader icon={AudioLines} title="Reaction Timeline" right={<span className="panel-meta">{events.length} {events.length === 1 ? 'reaction' : 'reactions'}</span>} />
      <div className="timeline-body">
        <div className="timeline-track">
          <div className="timeline-grid" aria-hidden="true" />
          <div className="timeline-line" aria-hidden="true" />
          <input type="range" min={0} max={span || 1} value={Math.min(time, span)} step={0.01}
            aria-label="Seek reaction timeline" disabled={!span || !onSeek} onChange={(event) => onSeek?.(Number(event.target.value))} />
          {visible.map((event) => {
            const label = reactionLabel(event) + ' at ' + formatTime(event.time)
            const style = {
              left: (span ? Math.min(99.5, Math.max(0.5, event.time / span * 100)) : 0) + '%',
              '--event-color': event.kind === 'expression' ? colors[EXPRESSIONS.indexOf(event.expression ?? 'Neutral')] : hues[event.kind],
            } as React.CSSProperties
            return onSeek
              ? <button type="button" className={'reaction-marker ' + event.kind} key={event.id} style={style} aria-label={label} title={label} onClick={() => onSeek(event.time)} />
              : <span className={'reaction-marker ' + event.kind} key={event.id} style={style} title={label} />
          })}
          {span > 0 && <i className="timeline-cursor" style={{ left: Math.min(100, time / span * 100) + '%' }} />}
          {!visible.length && <div className="timeline-empty"><Activity size={16} /> No reactions recorded</div>}
        </div>
        <div className="timeline-ticks">
          {[0, 0.25, 0.5, 0.75, 1].map((fraction, index) => <span key={index}>{span ? formatTime(span * fraction) : index === 0 ? '00:00' : '—'}</span>)}
        </div>
        {recent.length ? <ul className="reaction-list">
          {recent.map((event) => <li key={event.id}>
            {onSeek ? <button type="button" onClick={() => onSeek(event.time)}><span>{reactionLabel(event)}</span><time>{formatTime(event.time)}</time></button>
              : <span className="reaction-item"><span>{reactionLabel(event)}</span><time>{formatTime(event.time)}</time></span>}
          </li>)}
        </ul> : <p className="panel-footnote">{usingVideo ? 'Play a video with monitoring enabled to capture timestamped reactions.' : 'No samples were captured in this session.'}</p>}
      </div>
    </section>
  )
}

export function SessionStats({ session }: { session: Session | null }) {
  const stats = [
    { icon: Clock3, label: 'Monitored time', value: formatTime(session?.monitoredSeconds ?? 0) },
    { icon: ScanLine, label: 'Expression samples', value: session?.samples ?? 0 },
    { icon: Eye, label: 'Possible yawns', value: session?.yawns ?? 0 },
    { icon: TriangleAlert, label: 'Wake-up alarms', value: session?.alarms ?? 0 },
    { icon: Activity, label: 'Drowsiness events', value: session ? session.analysis?.drowsinessEvents ?? '—' : 0 },
  ]
  return <section className="panel session-panel" aria-label="Session statistics">
    <PanelHeader icon={ListMusic} title="Session Statistics" />
    <div className="session-stats">
      {stats.map(({ icon: Icon, label, value }) => <div key={label}><Icon size={17} /><span>{label}</span><strong>{value}</strong></div>)}
    </div>
  </section>
}
