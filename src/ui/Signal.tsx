import { signalPath, type SignalPoint } from '../signals'

type Props = {
  samples: readonly SignalPoint[]
  start: number
  end: number
  threshold?: number | null
  label: string
  empty: string
}

export function Signal({ samples, start, end, threshold, label, empty }: Props) {
  const width = 480
  const height = 80
  const path = signalPath(samples, start, end, width, height)
  const thresholdY = threshold == null ? null : 3 + (1 - threshold / 100) * (height - 6)
  return <div className="signal-plot">
    <svg viewBox={'0 0 ' + width + ' ' + height} preserveAspectRatio="none" role="img" aria-label={label}>
      {[20, 40, 60].map((y) => <path key={y} d={'M0 ' + y + 'H' + width} className="signal-gridline" />)}
      {thresholdY !== null && <path d={'M0 ' + thresholdY + 'H' + width} className="signal-threshold" />}
      {path && <path d={path} className="signal-line" vectorEffect="non-scaling-stroke" />}
    </svg>
    {!path && <span className="signal-empty">{empty}</span>}
  </div>
}
