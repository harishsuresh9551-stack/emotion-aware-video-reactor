import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision'
import type { InferenceSession } from 'onnxruntime-web'
import { faceMetrics, softmax } from './geometry'
import type { EngineState, FrameResult, Point, Probabilities } from './types'

type Image = ImageBitmap | HTMLVideoElement
const STEP = 450

function analyzeCrop(context: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D, image: Image, points: Point[], width: number, height: number) {
  let minX = 1, minY = 1, maxX = 0, maxY = 0
  for (const point of points) {
    minX = Math.min(minX, point.x)
    minY = Math.min(minY, point.y)
    maxX = Math.max(maxX, point.x)
    maxY = Math.max(maxY, point.y)
  }

  const side = Math.min(width, height, 1.12 * Math.max((maxX - minX) * width, (maxY - minY) * height))
  const x = Math.max(0, Math.min(width - side, (minX + maxX) * width / 2 - side / 2))
  const y = Math.max(0, Math.min(height - side, (minY + maxY) * height / 2 - side / 2))
  context.drawImage(image, x, y, side, side, 0, 0, 64, 64)

  const pixels = context.getImageData(0, 0, 64, 64).data
  return Float32Array.from({ length: 4096 }, (_, i) => {
    const index = i * 4
    return 0.299 * pixels[index] + 0.587 * pixels[index + 1] + 0.114 * pixels[index + 2]
  })
}

export async function createEngine(assets: string, onState: (state: EngineState) => void) {
  const fileset = await FilesetResolver.forVisionTasks(assets + 'mediapipe')
  const options = {
    runningMode: 'VIDEO' as const,
    numFaces: 1,
    minFaceDetectionConfidence: 0.55,
    minFacePresenceConfidence: 0.55,
    minTrackingConfidence: 0.55,
    outputFacialTransformationMatrixes: true,
  }
  const landmarker = await FaceLandmarker.createFromOptions(fileset, {
    ...options, baseOptions: { modelAssetPath: assets + 'face_landmarker.task', delegate: 'CPU' },
  })
  const canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(64, 64) : document.createElement('canvas')
  canvas.width = canvas.height = 64
  const context = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null
  let session: InferenceSession | null = null
  let ort: typeof import('onnxruntime-web/wasm') | null = null
  let disposed = false
  let lastExpression = -Infinity
  let probabilities: Probabilities | null = null
  let classifying = false

  const expressionFailed = () => {
    if (!disposed) onState({ expressionLoading: false, expressionError: 'Expression model unavailable. Eye tracking remains active. Restart monitoring to retry.' })
  }

  onState({ expressionLoading: true, expressionError: null })
  void (async () => {
    try {
      if (!context) throw new Error('Canvas unavailable')
      ort = await import('onnxruntime-web/wasm')
      ort.env.wasm.numThreads = 1
      ort.env.wasm.wasmPaths = assets + 'ort/'
      const loaded = await ort.InferenceSession.create(assets + 'emotion-ferplus-12-int8.onnx', {
        executionProviders: ['wasm'], graphOptimizationLevel: 'all',
      })
      if (disposed) {
        await loaded.release()
        return
      }
      session = loaded
      onState({ expressionLoading: false, expressionError: null })
    } catch (error) {
      console.error('FER+ initialization failed', error)
      expressionFailed()
    }
  })()

  return {
    async frame(image: Image, timestamp: number): Promise<FrameResult> {
      const width = 'videoWidth' in image ? image.videoWidth : image.width
      const height = 'videoHeight' in image ? image.videoHeight : image.height
      const aspect = width / height
      const result = landmarker.detectForVideo(image, timestamp)
      const landmarks = result.faceLandmarks[0] ?? null
      let expressionSample = false

      if (!landmarks) {
        probabilities = null
        lastExpression = -Infinity
      } else if (session && ort && context && !classifying && timestamp - lastExpression >= STEP) {
        const current = session
        const tensor = new ort.Tensor('float32', analyzeCrop(context, image, landmarks, width, height), [1, 1, 64, 64])
        classifying = true
        lastExpression = timestamp
        try {
          const outputs = await current.run({ [current.inputNames[0]]: tensor })
          try {
            const scores = outputs[current.outputNames[0]].data as Float32Array
            probabilities = softmax(scores)
            expressionSample = true
          } finally {
            for (const output of Object.values(outputs)) output.dispose()
          }
        } catch (error) {
          console.error('FER+ inference failed', error)
          session = null
          probabilities = null
          expressionFailed()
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
        timestamp, landmarks, probabilities, expressionSample, aspect,
        metrics: landmarks ? faceMetrics(landmarks, aspect, result.facialTransformationMatrixes[0]?.data) : null,
      }
    },
    dispose() {
      disposed = true
      landmarker.close()
      if (session && !classifying) {
        void session.release().catch(() => undefined)
        session = null
      }
    },
  }
}

export type Engine = Awaited<ReturnType<typeof createEngine>>
