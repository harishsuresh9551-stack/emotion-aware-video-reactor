import { useEffect, useRef, useState, type RefObject } from 'react'
import { Camera, ScanFace, ShieldCheck, Video, VideoOff } from 'lucide-react'
import type { CameraStatus, EngineMode, EngineState, FrameResult, Point, TrackingIssue } from '../ai/types'
import { LEFT_EYE, RIGHT_EYE } from '../ai/geometry'
import { Badge, PanelHeader } from './primitives'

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
  const [mesh, setMesh] = useState<readonly { start: number; end: number }[]>([])

  useEffect(() => {
    let active = true
    void import('@mediapipe/tasks-vision').then(({ FaceLandmarker }) => {
      if (!active) return
      const unique = new Map<string, { start: number; end: number }>()
      for (const edge of FaceLandmarker.FACE_LANDMARKS_TESSELATION) {
        unique.set(Math.min(edge.start, edge.end) + ':' + Math.max(edge.start, edge.end), edge)
      }
      setMesh([...unique.values()])
    }).catch(() => { /* The feature contours remain available. */ })
    return () => { active = false }
  }, [])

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

      context.strokeStyle = ink
      context.globalAlpha = 0.16
      context.lineWidth = 0.7
      context.beginPath()
      for (const { start, end } of mesh) {
        if (!points[start] || !points[end]) continue
        context.moveTo(x(start), y(start))
        context.lineTo(x(end), y(end))
      }
      context.stroke()

      context.lineWidth = 1.05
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
  }, [points, aspect, limited, still, mesh])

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
  warning: { title: string; detail: string; critical: boolean; dismiss?: () => void } | null
  onStart: () => void
  startDisabled: boolean
  showExpressionError: boolean
  showLandmarks: boolean
  still: boolean
}

export function CameraPanel({ videoRef, status, mode, frame, error, stalled, model, warning, onStart, startDisabled, showExpressionError, showLandmarks, still }: CameraProps) {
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
          {(status === 'off' || status === 'error') && <button className="camera-action" onClick={onStart} disabled={startDisabled} type="button">{status === 'error' ? 'Try again' : 'Enable camera'}</button>}
        </div>}
        {live && warning && <div className={'warning-overlay' + (warning.critical ? ' critical' : '')}>
          <div role="alert"><strong>{warning.title}</strong><span>{warning.detail}</span></div>
          {warning.dismiss && <button type="button" onClick={warning.dismiss}>Silence alarm</button>}
        </div>}
        {live && !warning && (issue || !hasFace) && <div className="tracking-instruction">{issue ? trackingTips[issue] : 'Center your face in the frame'}</div>}
      </div>
      <div className="camera-footer">
        <span><ShieldCheck size={13} /> On-device processing</span>
        <span title={mode === 'main' ? 'Throttled compatibility mode' : undefined}><Video size={13} /> {live ? mode === 'main' ? 'Compatibility' : 'Live feed' : 'Standby'}</span>
      </div>
      {live && showExpressionError && model.expressionError && <p className="model-error" role="status">{model.expressionError}</p>}
    </section>
  )
}
