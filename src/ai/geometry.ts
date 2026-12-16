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

  return {
    ear: (eye(LEFT_EYE) + eye(RIGHT_EYE)) / 2,
    mouth: distance(13, 14) / Math.max(distance(78, 308), 0.001),
    yaw: yaw * degrees,
    pitch: pitch * degrees,
    roll: roll * degrees,
  }
}

export function softmax(scores: ArrayLike<number>): number[] {
  const maximum = Math.max(...Array.from(scores))
  const weights = Array.from(scores, (score) => Math.exp(score - maximum))
  const sum = weights.reduce((total, weight) => total + weight, 0)
  return weights.map((weight) => weight / sum)
}
