import { useEffect, useRef, type RefObject } from 'react'
import { Activity, AudioLines, Camera, ScanFace, ShieldCheck, Video, VideoOff } from 'lucide-react'
import type { AlertSnapshot } from '../ai/alertness'
import type { CameraStatus, EngineMode, EngineState, FrameResult } from '../ai/types'
import { LEFT_EYE, RIGHT_EYE } from '../ai/geometry'
import { Badge, PanelHeader } from './primitives'

const contour = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109]
const lips = [61, 40, 37, 0, 267, 270, 291, 321, 314, 17, 84, 91]
const brows = [[70, 63, 105, 66, 107], [336, 296, 334, 293, 300]]

function LandmarkOverlay({ frame }: { frame: FrameResult | null }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) return
    context.clearRect(0, 0, canvas.width, canvas.height)
    if (!frame?.landmarks) return

    // The preview and overlay share the same contain geometry and mirrored transform.
    canvas.width = 640
    canvas.height = Math.round(640 / frame.aspect)
    const points = frame.landmarks
    const x = (index: number) => points[index].x * canvas.width
    const y = (index: number) => points[index].y * canvas.height

    context.lineWidth = 1.6
    context.strokeStyle = '#8deee8cc'
    for (const indices of [contour, LEFT_EYE, RIGHT_EYE, lips, ...brows]) {
      context.beginPath()
      indices.forEach((index, i) => {
        if (!i) context.moveTo(x(index), y(index))
        else context.lineTo(x(index), y(index))
      })
      if (!brows.includes(indices)) context.closePath()
      context.stroke()
    }

    context.fillStyle = '#c2fff1'
    for (const index of [...contour, ...LEFT_EYE, ...RIGHT_EYE, 1, 13, 14, 168, 468, 473]) {
      context.beginPath()
      context.arc(x(index), y(index), 1.8, 0, Math.PI * 2)
      context.fill()
    }
  }, [frame])

  return <canvas className="landmark-overlay" ref={ref} aria-hidden="true" style={frame ? { aspectRatio: frame.aspect } : undefined} />
}

type CameraProps = {
  videoRef: RefObject<HTMLVideoElement | null>
  status: CameraStatus
  mode: EngineMode | null
  frame: FrameResult | null
  error: string | null
  model: EngineState
  onStart: () => void
  showLandmarks: boolean
}

export function CameraPanel({ videoRef, status, mode, frame, error, model, onStart, showLandmarks }: CameraProps) {
  const live = status === 'live'
  const hasFace = Boolean(frame?.landmarks)
  return (
    <section className="panel camera-panel" aria-label="Live webcam">
      <PanelHeader icon={ScanFace} title="Face Tracking" right={<Badge tone={live && hasFace ? 'cyan' : status === 'error' ? 'red' : 'muted'}>
        {live ? hasFace ? 'Tracking' : 'Searching' : status === 'loading' ? 'Loading' : status === 'permission' ? 'Permission' : status === 'error' ? 'Unavailable' : 'Offline'}
      </Badge>} />
      <div className={'camera-view' + (live ? ' live' : '')}>
        <video ref={videoRef} aria-label="Local camera preview" autoPlay playsInline muted className={live ? 'visible' : ''} />
        {live && showLandmarks && <LandmarkOverlay frame={frame} />}
        <div className="camera-guides" aria-hidden="true"><i /><i /><i /><i /></div>
        {!live && <div className="camera-idle">
          <div className="camera-idle-icon">{status === 'error' ? <VideoOff size={23} /> : <Camera size={23} />}</div>
          <strong>{status === 'permission' ? 'Allow camera access' : status === 'loading' ? 'Loading face tracking' : status === 'error' ? 'Camera unavailable' : 'Camera is off'}</strong>
          {error ? <span className="camera-error" role="alert">{error}</span> : null}
          {(status === 'off' || status === 'error') && <button className="camera-action" onClick={onStart} type="button">{status === 'error' ? 'Try again' : 'Enable camera'}</button>}
        </div>}
        {live && !hasFace && <div className="tracking-instruction">Center your face in the frame</div>}
      </div>
      <div className="camera-footer">
        <span><ShieldCheck size={13} /> On-device processing</span>
        <span title={mode === 'main' ? 'Throttled compatibility mode' : undefined}><Video size={13} /> {live ? mode === 'main' ? 'Compatibility' : 'Live feed' : 'Standby'}</span>
      </div>
      {live && model.expressionError && <p className="model-error" role="status">{model.expressionError}</p>}
    </section>
  )
}

const descriptions = {
  waiting: 'Standby',
  calibrating: 'Calibrating',
  tracking: 'Eyes open',
  closed: 'Eyes closed',
  warning: 'Closure warning',
  alarm: 'Alarm active',
  absent: 'Face absent',
  reposition: 'Face the camera',
}

export function AlertnessPanel({ alert, frame, soundEnabled, onSound }: { alert: AlertSnapshot; frame: FrameResult | null; soundEnabled: boolean; onSound: () => void }) {
  const tone = alert.level === 'alarm' ? 'red' : alert.level === 'warning' ? 'amber' : alert.level === 'tracking' ? 'cyan' : 'muted'
  const metrics = frame?.metrics
  const head = !metrics ? '—' : alert.level === 'reposition' ? 'Off center' : 'Centered'
  return (
    <section className="panel alertness-panel" aria-label="Alertness monitor">
      <PanelHeader icon={Activity} title="Alertness Monitor" right={<Badge tone={tone}>{descriptions[alert.level]}</Badge>} />
      <div className="metrics">
        <div><span>Eye ratio</span><strong>{metrics?.ear.toFixed(3) ?? '—'}</strong></div>
        <div><span>Head position</span><strong>{head}</strong></div>
        <div><span>Yawning</span><strong>{metrics ? alert.yawning ? 'Possible' : 'Clear' : '—'}</strong></div>
      </div>
      {alert.level === 'calibrating' && <div className="calibration"><progress value={alert.progress} max={1} aria-label="Calibration progress" /><span>Look forward with your eyes open.</span></div>}
      <div className="alertness-footer">
        <button type="button" className={soundEnabled ? 'sound-enabled' : ''} onClick={onSound}><AudioLines size={14} /> {soundEnabled ? 'Alarm sound enabled' : 'Enable alarm sound'}</button>
      </div>
    </section>
  )
}
