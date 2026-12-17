import type { FrameResult, Mode } from './types'
import type { AlertSnapshot } from './alertness'

export const REASON = {
  left: 'Head turned left',
  right: 'Head turned right',
  up: 'Looking up',
  down: 'Looking down',
  phone: 'Possible phone distraction',
  away: 'Face out of frame',
  eyes: 'Prolonged eye closure',
} as const
export type Reason = keyof typeof REASON
export type Attention = {
  head: 'Center' | 'Left' | 'Right' | null
  gaze: 'Center' | 'Up' | 'Down' | null
  reason: Reason | null
  duration: number
  started: boolean
  warning: boolean
  calibrated: boolean
  progress: number
}

const MAX_GAP = 750
const CALIBRATION_MS = 2000
const CALIBRATION_SAMPLES = 10

export class AttentionMonitor {
  private center: { gaze: number; yaw: number; pitch: number } | null = null
  private samples: { gaze: number; yaw: number; pitch: number }[] = []
  private sampleStart = 0
  private last = -Infinity
  private filtered: { gaze: number; yaw: number } | null = null
  private pending: Reason | null = null
  private since = 0
  private episode = false
  private clearSince: number | null = null

  gap(): Attention {
    this.last = -Infinity
    this.pending = this.clearSince = this.filtered = null
    this.episode = false
    this.samples = []
    return { head: null, gaze: null, reason: null, duration: 0, started: false, warning: false, calibrated: Boolean(this.center), progress: Number(Boolean(this.center)) }
  }

  update(frame: FrameResult, eyes: AlertSnapshot, mode: Mode, seconds: number): Attention {
    const { timestamp: now, metrics, issue, phone, landmarks } = frame
    if (now - this.last > MAX_GAP || now <= this.last) this.gap()
    this.last = now
    const reliable = Boolean(metrics && (!issue || issue === 'pose') && metrics.poseAvailable !== false)
    const gaze = metrics?.gaze
    if (!this.center) {
      const open = metrics && !issue && reliable && eyes.closure === 0 && metrics.ear >= 0.14 &&
        !metrics.blink?.some((score) => score > 0.45)
      if (open && gaze !== undefined && Number.isFinite(gaze) &&
          Math.abs(metrics.yaw) < 16 && Math.abs(metrics.pitch) < 20) {
        if (!this.samples.length) this.sampleStart = now
        this.samples.push({ gaze, yaw: metrics.yaw, pitch: metrics.pitch })
        if (this.samples.length >= CALIBRATION_SAMPLES && now - this.sampleStart >= CALIBRATION_MS) {
          const median = (key: 'gaze' | 'yaw' | 'pitch') => {
            const sorted = this.samples.map((sample) => sample[key]).sort((a, b) => a - b)
            return sorted[Math.floor(sorted.length / 2)]
          }
          this.center = { gaze: median('gaze'), yaw: median('yaw'), pitch: median('pitch') }
        }
      } else if (!reliable || issue) this.samples = []
    }

    let head: Attention['head'] = null
    let direction: Attention['gaze'] = null
    if (reliable && metrics && this.center) {
      const yaw = metrics.yaw - this.center.yaw
      const y = gaze === undefined ? 0 : gaze - this.center.gaze
      const recent = this.filtered ?? { yaw, gaze: y }
      this.filtered = { yaw: recent.yaw * 0.55 + yaw * 0.45, gaze: recent.gaze * 0.55 + y * 0.45 }
      // Camera-space positive X becomes screen-left in the mirrored preview.
      head = this.filtered.yaw > 21 ? 'Left' : this.filtered.yaw < -21 ? 'Right' : 'Center'
      if (!issue && gaze !== undefined && eyes.closure === 0 && (eyes.openness ?? 100) >= 70 &&
          head === 'Center' && Math.abs(metrics.pitch - this.center.pitch) < 18) {
        direction = this.filtered.gaze > 0.045 ? 'Down' : this.filtered.gaze < -0.045 ? 'Up' : 'Center'
      }
    } else this.filtered = null

    let reason: Reason | null = null
    if (mode !== 'expression') {
      if (mode === 'study' && !metrics && !issue) reason = 'away'
      else if (mode === 'study' && eyes.closure >= 1) reason = 'eyes'
      else if (head === 'Left' || head === 'Right') reason = head === 'Left' ? 'left' : 'right'
      else if (direction === 'Down') {
        const eyeLine = landmarks?.[168]?.y
        reason = mode === 'study' && phone && eyeLine !== undefined && phone.y > eyeLine + 0.08 ? 'phone' : 'down'
      } else if (direction === 'Up') reason = 'up'
    }

    if (reason) {
      // Related downward gaze and phone evidence share one continuous interval.
      const downward = (value: Reason | null) => value === 'phone' || value === 'down'
      if (reason !== this.pending && !(downward(reason) && downward(this.pending))) this.since = now
      this.pending = reason
      this.clearSince = null
    } else {
      this.pending = null
      this.clearSince ??= now
      if (now - this.clearSince >= 550) this.episode = false
    }
    const duration = reason === 'eyes' ? eyes.closure : reason ? (now - this.since) / 1000 : 0
    const warning = Boolean(reason && duration >= seconds)
    const started = warning && !this.episode
    if (started) this.episode = true
    return { head, gaze: direction, reason, duration, started, warning, calibrated: Boolean(this.center),
      progress: this.center ? 1 : Math.min(0.95, this.samples.length / CALIBRATION_SAMPLES, (now - this.sampleStart) / CALIBRATION_MS) }
  }
}
