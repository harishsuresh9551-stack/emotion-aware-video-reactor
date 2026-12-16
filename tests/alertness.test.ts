import { describe, expect, it } from 'vitest'
import { AlertnessMonitor, defaultSettings } from '../src/ai/alertness'
import { faceMetrics, softmax, LEFT_EYE, RIGHT_EYE } from '../src/ai/geometry'
import type { FaceMetrics } from '../src/ai/types'

const open: FaceMetrics = { ear: 0.3, mouth: 0.1, yaw: 0, pitch: 0, roll: 0 }
const closed: FaceMetrics = { ...open, ear: 0.10 }
const updates = (monitor: AlertnessMonitor, from: number, to: number, metrics: FaceMetrics | null, settings = defaultSettings) => {
  for (let now = from; now < to; now += 100) monitor.update(metrics, now, settings, true)
  return monitor.update(metrics, to, settings, true)
}

describe('alertness', () => {
  it('calibrates, ignores blinks, warns at 2 seconds and alarms at 5 seconds', () => {
    const monitor = new AlertnessMonitor()
    expect(updates(monitor, 0, 2200, open).baseline).toBeCloseTo(0.3)
    expect(updates(monitor, 2300, 2500, closed).level).toBe('closed')
    expect(monitor.update(open, 2600, defaultSettings, true).level).toBe('tracking')
    expect(updates(monitor, 2700, 4600, closed).level).toBe('closed')
    expect(monitor.update(closed, 4700, defaultSettings, true).level).toBe('warning')
    expect(updates(monitor, 4800, 7600, closed).level).toBe('warning')
    expect(monitor.update(closed, 7700, defaultSettings, true).alarmStarted).toBe(true)
    expect(monitor.update(open, 7800, defaultSettings, true).level).toBe('alarm')
    monitor.dismiss()
    expect(updates(monitor, 7900, 14000, closed).alarmStarted).toBe(false)
    expect(updates(monitor, 14100, 14700, open).level).toBe('tracking')
    expect(updates(monitor, 14800, 19800, closed).alarmStarted).toBe(true)
  })

  it('interrupts closure when observation stalls, tracking disappears, or the head turns', () => {
    const monitor = new AlertnessMonitor()
    updates(monitor, 0, 2200, open)
    updates(monitor, 2300, 4600, closed)
    expect(monitor.update(closed, 7000, defaultSettings, true).closure).toBe(0)
    expect(monitor.update({ ...closed, yaw: 38 }, 7100, defaultSettings, true).level).toBe('reposition')
    expect(monitor.update(null, 7200, defaultSettings, true).level).toBe('absent')
    expect(monitor.update(closed, 7300, defaultSettings, true).closure).toBe(0)
    monitor.gap()
    expect(monitor.update(closed, 8200, defaultSettings, true).closure).toBe(0)
  })

  it('uses calibrated sensitivity and customizable times', () => {
    const monitor = new AlertnessMonitor()
    updates(monitor, 0, 2200, open)
    const intermediate = { ...open, ear: 0.20 }
    expect(monitor.update(intermediate, 2300, { ...defaultSettings, sensitivity: 0 }, true).level).toBe('tracking')
    const sensitive = { ...defaultSettings, sensitivity: 100, warningSeconds: 0.5, alarmSeconds: 1.5 }
    expect(updates(monitor, 2400, 2900, intermediate, sensitive).level).toBe('warning')
    expect(updates(monitor, 3000, 3900, intermediate, sensitive).level).toBe('alarm')
  })

  it('pauses on absence when enabled, and counts a sustained mouth opening once', () => {
    const monitor = new AlertnessMonitor()
    const settings = { ...defaultSettings, pauseOnAbsence: true }
    expect(updates(monitor, 0, 2000, null, settings).absentPause).toBe(true)
    expect(monitor.update(null, 2100, settings, true).absentPause).toBe(false)
    updates(monitor, 2200, 4500, open, settings)
    const yawn = { ...open, mouth: 0.62 }
    expect(updates(monitor, 4600, 5500, yawn, settings).yawnStarted).toBe(false)
    expect(monitor.update(yawn, 5600, settings, true).yawnStarted).toBe(true)
    expect(monitor.update(yawn, 5700, settings, true).yawnStarted).toBe(false)
  })
})

describe('inference postprocessing', () => {
  it('preserves aspect-correct eye geometry and normalizes model logits', () => {
    const points = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }))
    const samples = [[0.3, 0.5], [0.4, 0.45], [0.6, 0.45], [0.7, 0.5], [0.6, 0.55], [0.4, 0.55]]
    for (const eye of [LEFT_EYE, RIGHT_EYE]) {
      eye.forEach((index, i) => { points[index] = { x: samples[i][0], y: samples[i][1], z: 0 } })
    }
    expect(faceMetrics(points, 2).ear).toBeCloseTo(0.125)
    const result = softmax(Float32Array.of(1000, 1001, 999))
    expect(result.reduce((sum, item) => sum + item, 0)).toBeCloseTo(1)
    expect(result[1]).toBeGreaterThan(result[0])
    expect(result[0]).toBeGreaterThan(result[2])
  })
})
