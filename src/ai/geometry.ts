import type { FaceMetrics, Point } from './types'

export const LEFT_EYE = [33, 160, 158, 133, 153, 144]
export const RIGHT_EYE = [362, 385, 387, 263, 373, 380]

export function faceMetrics(points: Point[], aspect: number, matrix?: number[]): FaceMetrics {
  const distance = (a: number, b: number) => {
    const p = points[a]
    const q = points[b]
    return Math.hypot((p.x - q.x) * aspect, p.y - q.y)
  }
  const eye = ([a, b, c, d, e, f]: number[]) =>
    (distance(b, f) + distance(c, e)) / Math.max(2 * distance(a, d), 0.001)

  // The MediaPipe transform has a column-major rotation and uniform scale.
  const yaw = matrix ? Math.atan2(matrix[8], matrix[10]) : 0
  const pitch = matrix ? Math.atan2(-matrix[9], Math.hypot(matrix[8], matrix[10])) : 0
  const roll = matrix ? Math.atan2(matrix[1], matrix[5]) : 0
  const degrees = 180 / Math.PI
  // Compensate for mild perspective compression within the usable pose range.
  const correction = Math.min(1.16, Math.max(0.85, Math.cos(yaw) / Math.max(0.85, Math.cos(pitch))))
  const eyes: [number, number] = [eye(LEFT_EYE) * correction, eye(RIGHT_EYE) * correction]

  // Project each iris onto its eye-local vertical axis to reduce roll sensitivity.
  function irisOffset(a: number, b: number, iris: number) {
    const center = points[iris]
    if (!center) return null
    const left = points[a]
    const right = points[b]
    const dx = (right.x - left.x) * aspect
    const dy = right.y - left.y
    const widthSquared = dx * dx + dy * dy
    if (widthSquared < 0.00001) return null
    return ((center.y - left.y) * dx - (center.x - left.x) * aspect * dy) / widthSquared
  }
  const leftGaze = irisOffset(33, 133, 468)
  const rightGaze = irisOffset(362, 263, 473)

  return {
    eyes,
    gaze: leftGaze === null || rightGaze === null ? undefined : (leftGaze + rightGaze) / 2,
    poseAvailable: Boolean(matrix),
    ear: (eyes[0] + eyes[1]) / 2,
    mouth: distance(13, 14) / Math.max(distance(78, 308), 0.001),
    yaw: yaw * degrees,
    pitch: pitch * degrees,
    roll: roll * degrees,
  }
}

export function usablePose({ yaw, pitch, roll }: FaceMetrics) {
  return Math.abs(yaw) <= 37 && Math.abs(pitch) <= 30 && Math.abs(roll) <= 37
}

export function smoothScores(previous: number[] | null, next: number[], elapsedMs: number) {
  if (!previous || elapsedMs > 1800) return next
  const weight = 1 - Math.exp(-Math.max(0, elapsedMs) / 650)
  return previous.map((score, index) => score + weight * (next[index] - score))
}

export function softmax(scores: ArrayLike<number>): number[] {
  const maximum = Math.max(...Array.from(scores))
  const weights = Array.from(scores, (score) => Math.exp(score - maximum))
  const sum = weights.reduce((total, weight) => total + weight, 0)
  return weights.map((weight) => weight / sum)
}
