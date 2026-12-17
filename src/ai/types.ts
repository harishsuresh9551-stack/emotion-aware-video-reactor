export const EXPRESSIONS = ['Neutral', 'Happiness', 'Surprise', 'Sadness', 'Anger', 'Disgust', 'Fear', 'Contempt'] as const

export type Expression = typeof EXPRESSIONS[number]
export type Point = { x: number; y: number; z: number }
export type Mode = 'expression' | 'study' | 'driving'
export type PhoneDetection = { confidence: number; y: number }
export type FaceMetrics = {
  ear: number
  mouth: number
  yaw: number
  pitch: number
  roll: number
  eyes?: [number, number]
  gaze?: number
  poseAvailable?: boolean
  blink?: [number, number]
}
export type Probabilities = number[]
export type TrackingIssue = 'lighting' | 'glare' | 'distance' | 'pose' | 'stalled'

export type FrameResult = {
  timestamp: number
  landmarks: Point[] | null
  metrics: FaceMetrics | null
  probabilities: Probabilities | null
  expressionSample: boolean
  expressionTimestamp?: number
  issue?: TrackingIssue
  aspect: number
  phone?: PhoneDetection | null
}

export type CameraStatus = 'off' | 'permission' | 'loading' | 'live' | 'error'
export type EngineMode = 'worker' | 'main'
export type EngineState = { expressionError: string | null; expressionLoading: boolean; phone?: 'loading' | 'ready' | 'error' }
export type WorkerRequest =
  | { type: 'initialize'; assets: string }
  | { type: 'frame'; timestamp: number; image: ImageBitmap; mode: Mode }
export type WorkerReply =
  | { type: 'ready' }
  | { type: 'engine'; state: EngineState }
  | { type: 'frame'; result: FrameResult }
  | { type: 'error'; message: string }
