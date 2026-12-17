import { FaceLandmarker, FilesetResolver, ObjectDetector } from '@mediapipe/tasks-vision'
import type { InferenceSession } from 'onnxruntime-web'
import { faceMetrics, smoothScores, softmax, usablePose } from './geometry'
import type { EngineState, FrameResult, Mode, PhoneDetection, Point, Probabilities, TrackingIssue } from './types'

type Image = ImageBitmap | HTMLVideoElement
type CanvasContext = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D
const SIZE = 64
const EXPRESSION_INTERVAL = 480
const LIGHT_INTERVAL = 350

function faceBounds(points: Point[], width: number, height: number) {
  const xs = points.map((point) => point.x)
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const minY = Math.min(...points.map((point) => point.y))
  const maxY = Math.max(...points.map((point) => point.y))
  const side = Math.min(width, height, 1.16 * Math.max((maxX - minX) * width, (maxY - minY) * height))
  return {
    side,
    x: Math.max(side / 2, Math.min(width - side / 2, (minX + maxX) * width / 2)),
    y: Math.max(side / 2, Math.min(height - side / 2, (minY + maxY) * height / 2)),
  }
}

function readCrop(context: CanvasContext, image: Image, points: Point[] | null, width: number, height: number) {
  context.save()
  const eyeCenters: { x: number; y: number }[] = []
  if (points) {
    const { side, x, y } = faceBounds(points, width, height)
    const left = points[33]
    const right = points[263]
    const rotation = Math.atan2((right.y - left.y) * height, (right.x - left.x) * width)
    const scale = SIZE / side
    const cosine = Math.cos(rotation)
    const sine = Math.sin(rotation)
    for (const [outer, inner] of [[33, 133], [263, 362]]) {
      const dx = (points[outer].x + points[inner].x) * width / 2 - x
      const dy = (points[outer].y + points[inner].y) * height / 2 - y
      eyeCenters.push({ x: SIZE / 2 + scale * (dx * cosine + dy * sine), y: SIZE / 2 + scale * (-dx * sine + dy * cosine) })
    }
    context.clearRect(0, 0, SIZE, SIZE)
    context.translate(SIZE / 2, SIZE / 2)
    context.rotate(-rotation)
    context.scale(scale, scale)
    context.drawImage(image, -x, -y)
  } else {
    context.drawImage(image, 0, 0, SIZE, SIZE)
  }
  context.restore()

  const rgba = context.getImageData(0, 0, SIZE, SIZE).data
  const gray = new Float32Array(SIZE * SIZE)
  let sum = 0
  let squared = 0
  let count = 0
  for (let row = 0; row < SIZE; row++) {
    for (let column = 0; column < SIZE; column++) {
      const pixel = row * SIZE + column
      const i = pixel * 4
      const luma = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]
      gray[pixel] = luma
      if (row < 14 || row >= 50 || column < 14 || column >= 50) continue
      sum += luma
      squared += luma * luma
      count++
    }
  }
  const mean = sum / count
  const glare = eyeCenters.some(({ x, y }) => {
    let clipped = 0
    let measured = 0
    for (let row = Math.max(0, Math.round(y) - 3); row <= Math.min(SIZE - 1, Math.round(y) + 3); row++) {
      for (let column = Math.max(0, Math.round(x) - 5); column <= Math.min(SIZE - 1, Math.round(x) + 5); column++) {
        measured++
        if (gray[row * SIZE + column] > 246) clipped++
      }
    }
    return measured >= 35 && clipped > measured * 0.58
  })
  return { gray, mean, contrast: Math.sqrt(Math.max(0, squared / count - mean * mean)), glare }
}

function normalizeCrop({ gray, mean, contrast }: ReturnType<typeof readCrop>) {
  const correction = Math.min(32, Math.max(0, 88 - mean)) - Math.min(25, Math.max(0, mean - 188))
  const gain = Math.max(1, Math.min(1.27, 36 / Math.max(1, contrast)))
  if (!correction && gain === 1) return gray
  return gray.map((luma) => Math.min(255, Math.max(0, mean + correction + gain * (luma - mean))))
}

export async function createEngine(assets: string, onState: (state: EngineState) => void) {
  const fileset = await FilesetResolver.forVisionTasks(assets + 'mediapipe')
  const landmarker = await FaceLandmarker.createFromOptions(fileset, {
    runningMode: 'VIDEO',
    numFaces: 1,
    minFaceDetectionConfidence: 0.55,
    minFacePresenceConfidence: 0.55,
    minTrackingConfidence: 0.55,
    outputFaceBlendshapes: true,
    outputFacialTransformationMatrixes: true,
    baseOptions: { modelAssetPath: assets + 'face_landmarker.task', delegate: 'CPU' },
  })
  const canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(SIZE, SIZE) : document.createElement('canvas')
  canvas.width = canvas.height = SIZE
  const context = canvas.getContext('2d', { willReadFrequently: true }) as CanvasContext | null
  const modelDownload = new AbortController()
  let session: InferenceSession | null = null
  let ort: typeof import('onnxruntime-web/wasm') | null = null
  let disposed = false
  let classifying = false
  let epoch = 0
  let lastFrame = -Infinity
  let lastLight = -Infinity
  let lastClassified = -Infinity
  let lastScheduled = -Infinity
  let snapshot: { timestamp: number; values: Probabilities } | null = null
  let probabilities: Probabilities | null = null
  let phoneDetector: ObjectDetector | null = null
  let lastPhoneFrame = -Infinity
  let phone: PhoneDetection | null = null
  let valid = false
  let state: EngineState = { expressionLoading: true, expressionError: null }

  function updateState(changes: Partial<EngineState>) {
    if (disposed) return
    state = { ...state, ...changes }
    onState(state)
  }

  function detectPhone(image: Image, timestamp: number, height: number) {
    if (!state.phone) {
      updateState({ phone: 'loading' })
      void ObjectDetector.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: assets + 'efficientdet_lite0_uint8.tflite', delegate: 'CPU' },
        runningMode: 'VIDEO',
        categoryAllowlist: ['cell phone'],
        scoreThreshold: 0.45,
        maxResults: 1,
      }).then((detector) => {
        if (disposed) {
          detector.close()
          return
        }
        phoneDetector = detector
        updateState({ phone: 'ready' })
      }).catch((error) => {
        if (!disposed) console.error('Phone detector unavailable', error)
        updateState({ phone: 'error' })
      })
    }
    if (phoneDetector && timestamp - lastPhoneFrame >= 550) {
      lastPhoneFrame = timestamp
      try {
        const detection = phoneDetector.detectForVideo(image, timestamp).detections[0]
        const box = detection?.boundingBox
        phone = box ? { confidence: detection.categories[0].score, y: (box.originY + box.height / 2) / height } : null
      } catch (error) {
        console.error('Phone detection stopped', error)
        phoneDetector.close()
        phoneDetector = null
        updateState({ phone: 'error' })
      }
    }
    return state.phone === 'ready' && timestamp - lastPhoneFrame < 1100 ? phone : undefined
  }
  let faceInLastFrame = false
  let badLighting = false
  let glare = false

  function resetExpression() {
    if (valid) epoch++
    valid = false
    probabilities = null
    snapshot = null
    lastClassified = lastScheduled = -Infinity
  }

  function expressionFailed(error: unknown) {
    if (disposed) return
    console.error('FER+ model unavailable', error)
    updateState({ expressionLoading: false, expressionError: 'Expression model unavailable. Eye tracking remains active. Restart monitoring to retry.' })
  }

  updateState({ expressionLoading: true, expressionError: null })
  void (async () => {
    const timer = setTimeout(() => modelDownload.abort(), 25_000)
    try {
      if (!context) throw new Error('Canvas unavailable')
      ort = await import('onnxruntime-web/wasm')
      if (disposed) return
      ort.env.wasm.numThreads = 1
      ort.env.wasm.wasmPaths = assets + 'ort/'
      const response = await fetch(assets + 'emotion-ferplus-12-int8.onnx', { signal: modelDownload.signal })
      if (!response.ok) throw new Error('FER+ download returned HTTP ' + response.status)
      const model = await response.arrayBuffer()
      const loaded = await ort.InferenceSession.create(model, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' })
      if (disposed) {
        await loaded.release()
        return
      }
      session = loaded
      updateState({ expressionLoading: false, expressionError: null })
    } catch (error) {
      expressionFailed(error)
    } finally {
      clearTimeout(timer)
    }
  })()

  async function classify(current: InferenceSession, input: ReturnType<typeof normalizeCrop>, timestamp: number) {
    if (!ort) return
    const sampleEpoch = epoch
    const tensor = new ort.Tensor('float32', input, [1, 1, SIZE, SIZE])
    classifying = true
    lastScheduled = timestamp
    try {
      const outputs = await current.run({ [current.inputNames[0]]: tensor })
      try {
        const scores = outputs[current.outputNames[0]].data as Float32Array
        if (scores.length !== 8 || scores.some((score) => !Number.isFinite(score))) throw new Error('Unexpected FER+ logits')
        if (!disposed && epoch === sampleEpoch) {
          probabilities = smoothScores(probabilities, softmax(scores), timestamp - lastClassified)
          lastClassified = timestamp
          snapshot = { timestamp, values: probabilities }
        }
      } finally {
        for (const output of Object.values(outputs)) output.dispose()
      }
    } catch (error) {
      resetExpression()
      expressionFailed(error)
      session = null
      await current.release().catch(() => undefined)
    } finally {
      tensor.dispose()
      classifying = false
      if (disposed && session === current) {
        session = null
        await current.release().catch(() => undefined)
      }
    }
  }

  return {
    frame(image: Image, timestamp: number, mode: Mode): FrameResult {
      if (timestamp - lastFrame > 750) resetExpression()
      lastFrame = timestamp
      const width = 'videoWidth' in image ? image.videoWidth : image.width
      const height = 'videoHeight' in image ? image.videoHeight : image.height
      const aspect = width / height
      const result = landmarker.detectForVideo(image, timestamp)
      const landmarks = result.faceLandmarks[0] ?? null
      const metrics = landmarks ? faceMetrics(landmarks, aspect, result.facialTransformationMatrixes[0]?.data) : null
      const hasFace = Boolean(landmarks)
      let issue: TrackingIssue | undefined
      if (landmarks && metrics) {
        const categories = result.faceBlendshapes[0]?.categories
        const left = categories?.find((category) => category.categoryName === 'eyeBlinkLeft')?.score
        const right = categories?.find((category) => category.categoryName === 'eyeBlinkRight')?.score
        if (left !== undefined && right !== undefined) metrics.blink = [left, right]
        if (!usablePose(metrics)) issue = 'pose'
        else if (Math.abs(landmarks[263].x - landmarks[33].x) * width < 34) issue = 'distance'
      }

      const due = Boolean(mode === 'expression' && session && !classifying && timestamp - lastScheduled >= EXPRESSION_INTERVAL)
      const lightDue = timestamp - lastLight >= LIGHT_INTERVAL || hasFace !== faceInLastFrame
      const crop = context && (lightDue || (landmarks && due && !issue)) ? readCrop(context, image, landmarks, width, height) : null
      faceInLastFrame = hasFace
      if (crop) {
        lastLight = timestamp
        badLighting = crop.mean < 27 || crop.mean > 242 || (crop.contrast < 11 && (crop.mean < 48 || crop.mean > 222))
        glare = crop.glare
      }
      if (!issue && badLighting) issue = 'lighting'
      else if (!issue && glare) issue = 'glare'
      if (!landmarks || issue || mode !== 'expression') resetExpression()
      else {
        valid = true
        if (due && crop && session) void classify(session, normalizeCrop(crop), timestamp)
      }

      const completed = snapshot
      snapshot = null
      return { timestamp, landmarks, metrics, aspect, issue,
        phone: mode === 'study' ? detectPhone(image, timestamp, height) : undefined,
        probabilities: completed?.values ?? probabilities, expressionSample: Boolean(completed), expressionTimestamp: completed?.timestamp }
    },
    dispose() {
      disposed = true
      modelDownload.abort()
      landmarker.close()
      phoneDetector?.close()
      if (session && !classifying) {
        void session.release().catch(() => undefined)
        session = null
      }
    },
  }
}

export type Engine = Awaited<ReturnType<typeof createEngine>>
