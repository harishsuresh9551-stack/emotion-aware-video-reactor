import type { Settings } from './ai/alertness'

const NOTES = {
  Pulse: [720, 950, 720],
  Chime: [523, 659, 784],
  Siren: [490, 880, 1050],
}

export class AlarmAudio {
  private context: AudioContext | null = null
  private interval: number | undefined
  private active = new Set<OscillatorNode>()

  get enabled() {
    return this.context?.state === 'running'
  }

  async unlock() {
    this.context ??= new AudioContext()
    if (this.context.state !== 'running') await this.context.resume()
    return this.enabled
  }

  preview(sound: Settings['sound'], volume: number) {
    const audio = this.context
    if (!audio || !this.enabled || !volume) return
    for (const [index, frequency] of NOTES[sound].entries()) {
      const start = audio.currentTime + 0.02 + index * 0.22
      const oscillator = audio.createOscillator()
      const gain = audio.createGain()
      oscillator.type = sound === 'Siren' ? 'triangle' : 'sine'
      oscillator.frequency.setValueAtTime(frequency, start)
      if (sound === 'Siren') oscillator.frequency.linearRampToValueAtTime(frequency * 1.2, start + 0.19)
      gain.gain.setValueAtTime(0.0001, start)
      gain.gain.exponentialRampToValueAtTime(Math.max(0.001, volume / 100 * 0.27), start + 0.025)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.20)
      oscillator.connect(gain).connect(audio.destination)
      oscillator.onended = () => {
        this.active.delete(oscillator)
        oscillator.disconnect()
        gain.disconnect()
      }
      this.active.add(oscillator)
      oscillator.start(start)
      oscillator.stop(start + 0.21)
    }
  }

  start(settings: () => Settings) {
    this.stop()
    if (!this.enabled) return
    const tick = () => {
      const { sound, volume } = settings()
      this.preview(sound, volume)
    }
    tick()
    this.interval = window.setInterval(tick, 1150)
  }

  stop() {
    window.clearInterval(this.interval)
    for (const oscillator of this.active) {
      try { oscillator.stop() } catch { /* Already stopped. */ }
    }
    this.active.clear()
  }

  dispose() {
    this.stop()
    void this.context?.close().catch(() => undefined)
    this.context = null
  }
}
