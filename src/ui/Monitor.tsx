import { useEffect, useRef, type RefObject } from 'react'
import { Activity, AudioLines, Camera, ScanFace, ShieldCheck, Video, VideoOff } from 'lucide-react'
import { ALERT_LABELS, type AlertSnapshot } from '../ai/alertness'
import type { CameraStatus, EngineMode, EngineState, FrameResult, Point, TrackingIssue } from '../ai/types'
import { LEFT_EYE, RIGHT_EYE } from '../ai/geometry'
import { Badge, PanelHeader } from './primitives'
import type { SignalPoint } from '../signals'
import { Signal } from './Signal'

const trackingTips: Record<TrackingIssue, string> = {
  lighting: 'Use soft light in front of your face.',
  glare: 'Reduce glare so both eyes are visible.',
  distance: 'Move a little closer to the camera.',
  pose: 'Turn toward the screen so both eyes are visible.',
  stalled: 'Waiting for fresh camera frames.',
}

const contour = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109]
const lips = [61, 40, 37, 0, 267, 270, 291, 321, 314, 17, 84, 91]
const brows = [[70, 63, 105, 66, 107], [336, 296, 334, 293, 300]]
const nose = [168, 6, 197, 1, 2]
const landmarksOnScreen = [10, 152, 234, 454, ...LEFT_EYE, ...RIGHT_EYE, 1, 13, 14, 168, 468, 473]

function LandmarkOverlay({ frame, still }: { frame: FrameResult | null; still: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const prior = useRef<{ points: Point[]; aspect: number } | null>(null)
  const points = frame?.landmarks
  const aspect = frame?.aspect ?? 1
  const limited = Boolean(frame?.issue)

  useEffect(() => {
    const canvas = ref.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) return
    if (!points || points.length <= 454) {
      context.clearRect(0, 0, canvas.width, canvas.height)
      prior.current = null
      return
    }

    const width = 640
    const height = Math.round(width / aspect)
    if (canvas.width !== width) canvas.width = width
    if (canvas.height !== height) canvas.height = height
    const previous = prior.current?.aspect === aspect ? prior.current.points : null
    prior.current = { points, aspect }

    function draw(progress: number) {
      if (!context || !points) return
      const x = (index: number) => (points[index].x + ((previous?.[index]?.x ?? points[index].x) - points[index].x) * (1 - progress)) * width
      const y = (index: number) => (points[index].y + ((previous?.[index]?.y ?? points[index].y) - points[index].y) * (1 - progress)) * height
      context.clearRect(0, 0, width, height)
      context.lineCap = 'round'
      context.lineJoin = 'round'
      const ink = limited ? '#f6bd86' : '#95f2ec'

      context.lineWidth = 1.05
      context.strokeStyle = ink
      context.globalAlpha = 0.51
      for (const indices of [contour, lips, nose, ...brows]) {
        context.beginPath()
        indices.forEach((index, i) => i ? context.lineTo(x(index), y(index)) : context.moveTo(x(index), y(index)))
        if (indices === contour || indices === lips) context.closePath()
        context.stroke()
      }

      context.globalAlpha = 0.89
      context.lineWidth = 1.65
      for (const eye of [LEFT_EYE, RIGHT_EYE]) {
        context.beginPath()
        eye.forEach((index, i) => i ? context.lineTo(x(index), y(index)) : context.moveTo(x(index), y(index)))
        context.closePath()
        context.stroke()
      }

      const left = Math.min(...contour.map(x)) - 10
      const right = Math.max(...contour.map(x)) + 10
      const top = Math.min(...contour.map(y)) - 9
      const bottom = Math.max(...contour.map(y)) + 9
      const arm = Math.min(14, (right - left) * 0.2)
      context.globalAlpha = 0.7
      context.beginPath()
      for (const [edgeX, directionX] of [[left, 1], [right, -1]]) {
        for (const [edgeY, directionY] of [[top, 1], [bottom, -1]]) {
          context.moveTo(edgeX + directionX * arm, edgeY)
          context.lineTo(edgeX, edgeY)
          context.lineTo(edgeX, edgeY + directionY * arm)
        }
      }
      context.stroke()

      context.fillStyle = ink
      context.globalAlpha = 1
      context.beginPath()
      for (const index of landmarksOnScreen) {
        if (!points[index]) continue
        context.moveTo(x(index) + 1.45, y(index))
        context.arc(x(index), y(index), 1.45, 0, Math.PI * 2)
      }
      context.fill()
    }

    if (still || !previous) {
      draw(1)
      return
    }
    const started = performance.now()
    let animation = 0
    function advance(now: number) {
      const progress = Math.min(1, (now - started) / 78)
      draw(1 - (1 - progress) ** 2)
      if (progress < 1) animation = requestAnimationFrame(advance)
    }
    animation = requestAnimationFrame(advance)
    return () => cancelAnimationFrame(animation)
  }, [points, aspect, limited, still])

  return <canvas className="landmark-overlay" ref={ref} aria-hidden="true" />
}

type CameraProps = {
  videoRef: RefObject<HTMLVideoElement | null>
  status: CameraStatus
  mode: EngineMode | null
  frame: FrameResult | null
  error: string | null
  stalled: boolean
  model: EngineState
  onStart: () => void
  showLandmarks: boolean
  still: boolean
}

export function CameraPanel({ videoRef, status, mode, frame, error, stalled, model, onStart, showLandmarks, still }: CameraProps) {
  const live = status === 'live'
  const hasFace = Boolean(frame?.landmarks)
  const issue = stalled ? 'stalled' : frame?.issue
  return (
    <section className="panel camera-panel" aria-label="Live webcam">
      <PanelHeader icon={ScanFace} title="Face Tracking" right={<Badge tone={status === 'error' ? 'red' : issue ? 'amber' : live && hasFace ? 'cyan' : 'muted'}>
        {live ? issue ? 'Limited' : hasFace ? 'Tracking' : 'Searching' : status === 'loading' ? 'Loading' : status === 'permission' ? 'Permission' : status === 'error' ? 'Unavailable' : 'Offline'}
      </Badge>} />
      <div className={'camera-view' + (live ? ' live' : '')}>
        <video ref={videoRef} aria-label="Local camera preview" autoPlay playsInline muted className={live && !stalled ? 'visible' : ''} />
        {live && showLandmarks && <LandmarkOverlay frame={frame} still={still} />}
        <div className="camera-guides" aria-hidden="true"><i /><i /><i /><i /></div>
        {!live && <div className="camera-idle">
          <div className="camera-idle-icon">{status === 'error' ? <VideoOff size={23} /> : <Camera size={23} />}</div>
          <strong>{status === 'permission' ? 'Allow camera access' : status === 'loading' ? 'Loading face tracking' : status === 'error' ? 'Camera unavailable' : 'Camera is off'}</strong>
          {error ? <span className="camera-error" role="alert">{error}</span> : null}
          {(status === 'off' || status === 'error') && <button className="camera-action" onClick={onStart} type="button">{status === 'error' ? 'Try again' : 'Enable camera'}</button>}
        </div>}
        {live && (issue || !hasFace) && <div className="tracking-instruction">{issue ? trackingTips[issue] : 'Center your face in the frame'}</div>}
      </div>
      <div className="camera-footer">
        <span><ShieldCheck size={13} /> On-device processing</span>
        <span title={mode === 'main' ? 'Throttled compatibility mode' : undefined}><Video size={13} /> {live ? mode === 'main' ? 'Compatibility' : 'Live feed' : 'Standby'}</span>
      </div>
      {live && model.expressionError && <p className="model-error" role="status">{model.expressionError}</p>}
    </section>
  )
}

export function AlertnessPanel({ alert, frame, signal, soundEnabled, onSound }: {
  alert: AlertSnapshot; frame: FrameResult | null; signal: readonly SignalPoint[]; soundEnabled: boolean; onSound: () => void
}) {
  const tone = alert.level === 'alarm' || alert.level === 'drowsy' ? 'red' :
    alert.level === 'warning' || alert.level === 'unreliable' ? 'amber' : alert.level === 'awake' ? 'cyan' : 'muted'
  const metrics = frame?.metrics
  const head = !metrics ? '—' : alert.issue === 'pose' ? 'Off center' : 'In range'
  const end = signal.at(-1)?.seconds ?? 0
  const threshold = alert.baseline && alert.threshold !== null ? alert.threshold / alert.baseline * 100 : null
  return (
    <section className="panel alertness-panel" aria-label="Alertness monitor">
      <PanelHeader icon={Activity} title="Alertness Monitor" right={<span role="status"><Badge tone={tone}>{ALERT_LABELS[alert.level]}</Badge></span>} />
      <div className="live-signal">
        <div className="signal-caption"><span>Eye openness</span><span>{alert.openness === null ? '—' : Math.round(alert.openness) + '%'}</span></div>
        <Signal samples={signal} start={end - 12} end={end} threshold={threshold} label="Eye openness over the last 12 seconds" empty="Waiting for calibrated signal" />
      </div>
      <div className="metrics">
        <div><span>Eye ratio</span><strong>{metrics?.ear.toFixed(3) ?? '—'}</strong></div>
        <div><span>Head position</span><strong className="head-position" title={metrics ?
          'Yaw ' + Math.round(metrics.yaw) + '°, pitch ' + Math.round(metrics.pitch) + '°, roll ' + Math.round(metrics.roll) + '°' : undefined}>{head}</strong></div>
        <div><span>Yawning</span><strong>{metrics ? alert.yawning ? 'Possible' : 'Clear' : '—'}</strong></div>
      </div>
      {alert.level === 'calibrating' && <div className="calibration"><progress value={alert.progress} max={1} aria-label="Calibration progress" /><span>Look forward with your eyes open.</span></div>}
      <div className="alertness-footer">
        <button type="button" className={soundEnabled ? 'sound-enabled' : ''} onClick={onSound}><AudioLines size={14} /> {soundEnabled ? 'Alarm sound enabled' : 'Enable alarm sound'}</button>
      </div>
    </section>
  )
}
