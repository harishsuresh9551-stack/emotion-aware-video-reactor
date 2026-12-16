import { usablePose } from './geometry'
import type { FaceMetrics, TrackingIssue } from './types'

export const defaultSettings = {
  sensitivity: 55,
  warningSeconds: 2,
  alarmSeconds: 5,
  volume: 65,
  sound: 'Pulse' as 'Pulse' | 'Chime' | 'Siren',
  pauseOnAbsence: false,
  reducedMotion: false,
  showLandmarks: true,
}

export type Settings = typeof defaultSettings
export type AlertLevel = 'waiting' | 'calibrating' | 'awake' | 'warning' | 'drowsy' | 'alarm' | 'absent' | 'unreliable'
export type AlertSnapshot = {
  level: AlertLevel
  closure: number
  progress: number
  baseline: number | null
  threshold: number | null
  openness: number | null
  issue?: TrackingIssue
  yawning: boolean
  absentPause: boolean
  alarmStarted: boolean
  drowsyStarted: boolean
  yawnStarted: boolean
  recovered: boolean
}

export const ALERT_LABELS: Record<AlertLevel, string> = {
  waiting: 'Standby',
  calibrating: 'Calibrating',
  awake: 'Awake',
  warning: 'Warning',
  drowsy: 'Drowsy',
  alarm: 'Alarm',
  absent: 'Face Not Detected',
  unreliable: 'Tracking limited',
}

const MAX_GAP = 750
const CALIBRATION_MS = 2100
const MIN_OPEN_SAMPLES = 12
const OPEN_CONFIRMATION = 150
const RECOVERY_MS = 1200
type Eyes = [number, number]

export class AlertnessMonitor {
  private samples: Eyes[] = []
  private baseline: Eyes | null = null
  private reference: Eyes | null = null
  private calibrationAt: number | null = null
  private last: number | null = null
  private closedAt: number | null = null
  private absentAt: number | null = null
  private absentHandled = false
  private mouthAt: number | null = null
  private yawnActive = false
  private drowsyReported = false
  private alarm = false
  private recovered = false
  private suppressed = false
  private openAt: number | null = null
  private recoveryAt: number | null = null
  private openness: number | null = null

  private clearClosure() {
    this.closedAt = this.openAt = this.recoveryAt = this.mouthAt = null
    this.drowsyReported = this.yawnActive = false
    this.openness = null
  }

  resetCalibration() {
    this.samples = []
    this.baseline = this.reference = null
    this.calibrationAt = null
    this.clearClosure()
  }

  gap(issue?: TrackingIssue): AlertSnapshot {
    this.last = this.absentAt = null
    this.absentHandled = false
    this.clearClosure()
    if (!this.baseline) this.resetCalibration()
    return this.snapshot(issue ? 'unreliable' : 'waiting', { issue })
  }

  dismiss() {
    this.alarm = false
    this.suppressed = !this.recovered
    this.recovered = false
    this.clearClosure()
  }

  private snapshot(level: AlertLevel, values: Partial<AlertSnapshot> = {}): AlertSnapshot {
    return {
      level: this.alarm ? 'alarm' : level,
      closure: 0, progress: this.baseline ? 1 : Math.min(1, this.samples.length / MIN_OPEN_SAMPLES),
      baseline: this.baseline ? (this.baseline[0] + this.baseline[1]) / 2 : null,
      threshold: null, openness: this.openness, yawning: false,
      absentPause: false, alarmStarted: false, drowsyStarted: false, yawnStarted: false, recovered: this.recovered, ...values,
    }
  }

  private calibrate(eyes: Eyes, blink: Eyes | undefined, now: number) {
    if (eyes.some((eye) => eye <= 0.135 || eye >= 0.55) || blink?.some((score) => score > 0.48)) return
    this.calibrationAt ??= now
    this.samples.push(eyes)
    if (this.samples.length > 60) this.samples.shift()
    if (this.samples.length < MIN_OPEN_SAMPLES || now - this.calibrationAt < CALIBRATION_MS) return
    const percentile = (index: number) => {
      const sorted = this.samples.map((sample) => sample[index]).sort((a, b) => a - b)
      return sorted[Math.floor(sorted.length * 0.68)]
    }
    this.reference = [percentile(0), percentile(1)]
    this.baseline = [...this.reference]
    this.samples = []
  }

  update(metrics: FaceMetrics | null, now: number, settings: Settings, playing: boolean, issue?: TrackingIssue): AlertSnapshot {
    const elapsed = this.last === null ? 100 : now - this.last
    if (elapsed > MAX_GAP || elapsed < 0) this.gap()
    this.last = now

    if (!metrics) {
      this.clearClosure()
      if (!this.baseline) this.resetCalibration()
      this.absentAt ??= now
      const pause = !issue && settings.pauseOnAbsence && playing && !this.absentHandled && now - this.absentAt >= 2000
      if (pause) this.absentHandled = true
      if (issue) this.absentAt = null
      return this.snapshot('absent', { absentPause: pause, issue })
    }
    this.absentAt = null
    this.absentHandled = false

    if (issue || !usablePose(metrics) || !Number.isFinite(metrics.ear)) {
      this.clearClosure()
      if (!this.baseline) this.resetCalibration()
      return this.snapshot('unreliable', { issue: issue ?? 'pose' })
    }

    const eyes = metrics.eyes ?? [metrics.ear, metrics.ear]
    if (!this.baseline) this.calibrate(eyes, metrics.blink, now)
    if (!this.baseline || !this.reference) return this.snapshot('calibrating')

    const ratio = 0.50 + settings.sensitivity * 0.0027
    const relative = eyes.map((eye, index) => eye / this.baseline![index])
    const release = this.closedAt === null ? ratio : ratio * 1.11
    const blinkSupport = metrics.blink?.every((value) => value >= 0.68)
    const closed = relative.every((eye) => eye < release) ||
      Boolean(blinkSupport && relative.every((eye) => eye < Math.max(release, 0.82)))
    const confidentlyOpen = relative.every((eye) => eye >= Math.max(0.78, ratio * 1.13)) &&
      !metrics.blink?.some((value) => value > 0.49)
    const openness = Math.max(0, Math.min(100, (relative[0] + relative[1]) * 50))
    this.openness = this.openness === null ? openness :
      this.openness + (1 - Math.exp(-Math.max(0, elapsed) / 100)) * (openness - this.openness)

    if (closed) {
      this.openAt = this.recoveryAt = null
      if (!this.suppressed) this.closedAt ??= now
    } else {
      this.openAt ??= now
      if (confidentlyOpen || now - this.openAt >= OPEN_CONFIRMATION) {
        this.closedAt = null
        this.drowsyReported = false
      }
      if (confidentlyOpen) {
        this.recoveryAt ??= now
        const openFor = now - this.recoveryAt
        if (this.suppressed && openFor >= 500) this.suppressed = false
        if (this.alarm && openFor >= RECOVERY_MS) this.recovered = true
        if (!this.alarm && openFor >= 450) {
          for (const index of [0, 1] as const) {
            if (relative[index] < 0.88 || relative[index] > 1.25) continue
            const adaptive = this.baseline[index] * 0.997 + eyes[index] * 0.003
            this.baseline[index] = Math.max(this.reference[index] * 0.88, Math.min(this.reference[index] * 1.2, adaptive))
          }
        }
      } else this.recoveryAt = null
    }

    if (metrics.mouth > 0.52) this.mouthAt ??= now
    else this.mouthAt = null
    const yawning = this.mouthAt !== null && now - this.mouthAt >= 1000
    const yawnStarted = yawning && !this.yawnActive
    this.yawnActive = yawning

    const closure = closed && this.closedAt !== null ? (now - this.closedAt) / 1000 : 0
    const drowsyDelay = settings.warningSeconds + (settings.alarmSeconds - settings.warningSeconds) * 0.5
    const drowsyStarted = !this.drowsyReported && closure >= drowsyDelay
    if (drowsyStarted) this.drowsyReported = true
    const alarmStarted = !this.alarm && closure >= settings.alarmSeconds
    if (alarmStarted) {
      this.alarm = true
      this.recovered = false
    }
    const level = closure >= drowsyDelay ? 'drowsy' : closure >= settings.warningSeconds ? 'warning' : 'awake'
    return this.snapshot(level, {
      threshold: (this.baseline[0] + this.baseline[1]) / 2 * ratio, closure, yawning, alarmStarted, drowsyStarted, yawnStarted,
    })
  }
}
