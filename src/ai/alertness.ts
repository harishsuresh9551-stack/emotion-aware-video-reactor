import type { FaceMetrics } from './types'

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
export type AlertLevel = 'waiting' | 'calibrating' | 'tracking' | 'closed' | 'warning' | 'alarm' | 'absent' | 'reposition'
export type AlertSnapshot = {
  level: AlertLevel
  closure: number
  progress: number
  baseline: number | null
  threshold: number | null
  yawning: boolean
  absentPause: boolean
  alarmStarted: boolean
  yawnStarted: boolean
}

const MAX_GAP = 750
const MIN_OPEN_SAMPLES = 22

export class AlertnessMonitor {
  private samples: number[] = []
  private baseline: number | null = null
  private calibrationAt: number | null = null
  private last: number | null = null
  private closedAt: number | null = null
  private absentAt: number | null = null
  private absentHandled = false
  private mouthAt: number | null = null
  private yawnActive = false
  private alarm = false
  private suppressed = false
  private recoveryAt: number | null = null

  private resetTimers() {
    this.closedAt = null
    this.absentAt = null
    this.absentHandled = false
    this.mouthAt = null
    this.yawnActive = false
    this.recoveryAt = null
  }

  resetCalibration() {
    this.samples = []
    this.baseline = null
    this.calibrationAt = null
    this.resetTimers()
  }

  gap(): AlertSnapshot {
    this.last = null
    this.resetTimers()
    return this.snapshot('waiting')
  }

  dismiss() {
    this.alarm = false
    this.suppressed = true
    this.closedAt = null
  }

  private snapshot(level: AlertLevel, values: Partial<AlertSnapshot> = {}): AlertSnapshot {
    return {
      level: this.alarm ? 'alarm' : level,
      closure: 0, progress: this.baseline ? 1 : Math.min(1, this.samples.length / MIN_OPEN_SAMPLES),
      baseline: this.baseline, threshold: null, yawning: false,
      absentPause: false, alarmStarted: false, yawnStarted: false, ...values,
    }
  }

  update(metrics: FaceMetrics | null, now: number, settings: Settings, playing: boolean): AlertSnapshot {
    if (this.last !== null && now - this.last > MAX_GAP) this.resetTimers()
    this.last = now

    if (!metrics) {
      this.closedAt = this.mouthAt = this.recoveryAt = null
      this.yawnActive = false
      this.absentAt ??= now
      const pause = settings.pauseOnAbsence && playing && !this.absentHandled && now - this.absentAt >= 2000
      if (pause) this.absentHandled = true
      return this.snapshot('absent', { absentPause: pause })
    }
    this.absentAt = null
    this.absentHandled = false

    if (Math.abs(metrics.yaw) > 28 || Math.abs(metrics.pitch) > 27 || Math.abs(metrics.roll) > 31) {
      this.closedAt = this.mouthAt = this.recoveryAt = null
      this.yawnActive = false
      return this.snapshot('reposition')
    }

    if (!this.baseline) {
      if (metrics.ear > 0.15 && metrics.ear < 0.55) {
        this.calibrationAt ??= now
        this.samples.push(metrics.ear)
        if (this.samples.length >= MIN_OPEN_SAMPLES && now - this.calibrationAt >= 2100) {
          const sorted = [...this.samples].sort((a, b) => a - b)
          this.baseline = sorted[Math.floor(sorted.length * 0.65)]
        }
      }
      if (!this.baseline) return this.snapshot('calibrating')
    }

    const threshold = this.baseline * (0.50 + settings.sensitivity * 0.0027)
    const open = metrics.ear >= threshold * (this.closedAt === null ? 1 : 1.12)
    if (open) {
      this.closedAt = null
      this.recoveryAt ??= now
      if (this.suppressed && now - this.recoveryAt >= 500) this.suppressed = false
      if (metrics.ear > this.baseline * 0.84 && metrics.ear < this.baseline * 1.25) {
        this.baseline = this.baseline * 0.997 + metrics.ear * 0.003
      }
    } else {
      this.recoveryAt = null
      if (!this.suppressed) this.closedAt ??= now
    }

    if (metrics.mouth > 0.52) this.mouthAt ??= now
    else this.mouthAt = null
    const yawning = this.mouthAt !== null && now - this.mouthAt >= 1000
    const yawnStarted = yawning && !this.yawnActive
    this.yawnActive = yawning

    const closure = this.closedAt === null ? 0 : (now - this.closedAt) / 1000
    const alarmStarted = !this.alarm && closure >= settings.alarmSeconds
    if (alarmStarted) this.alarm = true
    const level = closure >= settings.warningSeconds ? 'warning' : this.closedAt !== null ? 'closed' : 'tracking'
    return this.snapshot(level, { threshold, closure, yawning, alarmStarted, yawnStarted })
  }
}
