export type SignalPoint = { seconds: number; value: number | null }

export function signalPath(samples: readonly SignalPoint[], start: number, end: number, width: number, height: number) {
  const span = Math.max(0.01, end - start)
  let penDown = false
  const segments: string[] = []
  for (const sample of samples) {
    if (sample.seconds < start || sample.seconds > end || sample.value === null || !Number.isFinite(sample.value)) {
      penDown = false
      continue
    }
    const x = (sample.seconds - start) * width / span
    const y = (1 - Math.min(100, Math.max(0, sample.value)) / 100) * (height - 6) + 3
    segments.push((penDown ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1))
    if (!penDown) segments.push('l0.1 0')
    penDown = true
  }
  return segments.join(' ')
}
