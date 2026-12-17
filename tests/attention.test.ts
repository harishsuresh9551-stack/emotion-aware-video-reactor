import { describe, expect, it } from 'vitest'
import { AlertnessMonitor, defaultSettings } from '../src/ai/alertness'
import { AttentionMonitor } from '../src/ai/attention'
import type { FaceMetrics, FrameResult } from '../src/ai/types'

const neutral = { ear: 0.3, mouth: 0.1, yaw: 0, pitch: 0, roll: 0, gaze: 0 }
const eyeSignal = new AlertnessMonitor().gap()
const point = { x: 0, y: 0.45, z: 0 }
function frame(timestamp: number, changes: Partial<FaceMetrics> | null = {}): FrameResult {
  return { timestamp, metrics: changes && { ...neutral, ...changes }, aspect: 1,
    landmarks: changes ? Array.from({ length: 169 }, () => point) : null, probabilities: null, expressionSample: false }
}
function calibrated() {
  const monitor = new AttentionMonitor()
  for (let t = 0; t <= 2000; t += 100) monitor.update(frame(t), eyeSignal, 'study', 2)
  return monitor
}

describe('attention inference', () => {
  it('requires sustained head turns and restarts timing across a tracking gap', () => {
    const monitor = calibrated()
    for (let t = 2100; t < 3500; t += 100) expect(monitor.update(frame(t, { yaw: 31 }), eyeSignal, 'driving', 2).warning).toBe(false)
    expect(monitor.update(frame(4500, { yaw: 31 }), eyeSignal, 'driving', 2).warning).toBe(false)
    for (let t = 4600; t < 6500; t += 100) monitor.update(frame(t, { yaw: 31 }), eyeSignal, 'driving', 2)
    expect(monitor.update(frame(6500, { yaw: 31 }), eyeSignal, 'driving', 2)).toMatchObject({ reason: 'left', started: true })
    expect(monitor.update(frame(6600, { yaw: 31 }), eyeSignal, 'driving', 2).started).toBe(false)
  })

  it('requires a downward calibrated gaze with visible phone evidence and avoids duplicate warnings', () => {
    const monitor = calibrated()
    const phoneFrame = (t: number, gaze: number) => ({ ...frame(t, { gaze }), phone: { confidence: 0.8, y: 0.8 } })
    expect(monitor.update(phoneFrame(2100, 0), eyeSignal, 'study', 2).reason).toBeNull()
    expect(monitor.update(phoneFrame(2200, -0.2), eyeSignal, 'study', 2).reason).toBe('up')
    for (let t = 2300; t <= 4500; t += 100) monitor.update(phoneFrame(t, 0.2), eyeSignal, 'study', 2)
    expect(monitor.update(phoneFrame(4600, 0.2), eyeSignal, 'study', 2)).toMatchObject({ reason: 'phone', warning: true, started: false })
    expect(monitor.update(frame(4700, { gaze: 0.2 }), eyeSignal, 'study', 2)).toMatchObject({ reason: 'down', warning: true, started: false })
  })

  it('counts sustained absence in Study and ignores limited frames and absence in Driving', () => {
    const monitor = calibrated()
    expect(monitor.update({ ...frame(2100, null), issue: 'lighting' }, eyeSignal, 'study', 2).reason).toBeNull()
    for (let t = 2200; t < 4200; t += 100) expect(monitor.update(frame(t, null), eyeSignal, 'study', 2).warning).toBe(false)
    expect(monitor.update(frame(4200, null), eyeSignal, 'study', 2)).toMatchObject({ reason: 'away', started: true })
    expect(monitor.update(frame(4300, null), eyeSignal, 'driving', 2).reason).toBeNull()
  })

  it('alarms only after three continuous seconds in Driving', () => {
    const eyes = new AlertnessMonitor()
    eyes.dismiss()
    eyes.gap()
    const settings = { ...defaultSettings, warningSeconds: 1.5, alarmSeconds: 3.001 }
    for (let t = 0; t <= 2200; t += 100) eyes.update(neutral, t, settings)
    const closed = { ...neutral, ear: 0.1 }
    for (let t = 2300; t <= 5300; t += 100) expect(eyes.update(closed, t, settings).alarmStarted).toBe(false)
    expect(eyes.update(closed, 5400, settings).alarmStarted).toBe(true)
  })
})
