import { useEffect, useRef, useState, type RefObject } from 'react'
import workerEntry from './camera.worker?worker&url'
import type { Engine } from './engine'
import type { CameraStatus, EngineMode, EngineState, FrameResult, Mode, TrackingIssue, WorkerReply, WorkerRequest } from './types'

const runtimeRoot = new URL(import.meta.env.BASE_URL, window.location.origin)
const assets = new URL('ai-assets/v1/', runtimeRoot).href
const interval = 100
const startupTimeout = 25_000
const frameTimeout = 4_000

function cameraError(error: unknown) {
  const name = error instanceof Error ? error.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Camera access was blocked. Allow this site to use your camera, then try again.'
  if (name === 'NotFoundError') return 'No camera found. Connect or enable a webcam, then try again.'
  if (name === 'NotReadableError' || name === 'AbortError') return 'The camera is unavailable. Close other apps using it, then try again.'
  return error instanceof Error ? error.message : 'Unable to start the camera.'
}

export function useCamera(enabled: boolean, videoRef: RefObject<HTMLVideoElement | null>, onFrame: (frame: FrameResult) => void, onGap: (issue?: TrackingIssue) => void, attempt: number, monitoringMode: Mode) {
  const frameCallback = useRef(onFrame)
  const gapCallback = useRef(onGap)
  const requestedMode = useRef(monitoringMode)
  requestedMode.current = monitoringMode
  frameCallback.current = onFrame
  gapCallback.current = onGap
  const [status, setStatus] = useState<CameraStatus>('off')
  const [error, setError] = useState<string | null>(null)
  const [mode, setMode] = useState<EngineMode | null>(null)
  const [model, setModel] = useState<EngineState>({ expressionLoading: true, expressionError: null })
  const [frame, setFrame] = useState<FrameResult | null>(null)
  const [stalled, setStalled] = useState(false)

  useEffect(() => {
    setFrame(null)
    setStalled(false)
    setMode(null)
    setError(null)
    if (!enabled) {
      setStatus('off')
      return
    }

    const video = videoRef.current
    if (!video || !navigator.mediaDevices?.getUserMedia) {
      setStatus('error')
      setError('Camera access requires HTTPS or localhost and a supported browser.')
      return
    }

    let stream: MediaStream | undefined
    let worker: Worker | undefined
    let engine: Engine | undefined
    let closed = false
    let busy = false
    let fallback = false
    let lastFrame = -Infinity
    let lastResult = performance.now()
    let lastVideoFrame = -1
    let discardBefore = -Infinity
    let reportedGap = false
    let cadence = interval
    let raf = 0
    let timeout = 0
    let watchdog = 0
    const stop = () => {
      closed = true
      cancelAnimationFrame(raf)
      clearTimeout(timeout)
      clearInterval(watchdog)
      worker?.terminate()
      engine?.dispose()
      for (const track of stream?.getTracks() ?? []) track.stop()
      video.srcObject = null
    }

    const fail = (message: string, cause?: unknown) => {
      if (closed) return
      if (cause) console.error(message, cause)
      stop()
      gapCallback.current()
      setFrame(null)
      setMode(null)
      setError(message)
      setStatus('error')
    }

    const state = (next: EngineState) => {
      if (!closed) setModel(next)
    }

    const clearTracking = (issue?: TrackingIssue) => {
      if (closed) return
      setFrame(null)
      setStalled(issue === 'stalled')
      gapCallback.current(issue)
    }

    const accept = (data: FrameResult) => {
      busy = false
      if (closed || document.hidden || data.timestamp < discardBefore) return
      lastResult = performance.now()
      if (reportedGap) {
        setStalled(false)
        reportedGap = false
      }
      const base = worker ? interval : 140
      cadence += (Math.max(base, Math.min(240, (lastResult - data.timestamp) * 2.2)) - cadence) * 0.2
      setFrame(data)
      frameCallback.current(data)
    }

    const loop = (now: number) => {
      if (closed) return
      raf = requestAnimationFrame(loop)
      if (document.hidden || busy || video.readyState < 2 || now - lastFrame < cadence) return
      const decodedFrames = video.getVideoPlaybackQuality?.().totalVideoFrames
      const videoFrame = decodedFrames || video.currentTime
      if (videoFrame === lastVideoFrame) return
      lastFrame = now
      lastVideoFrame = videoFrame
      busy = true
      const mode = requestedMode.current
      if (worker) {
        const activeWorker = worker
        const width = video.videoWidth
        const height = video.videoHeight
        const scale = Math.min(1, 560 / Math.max(width, height))
        const imagePromise = scale < 1 ? createImageBitmap(video, {
          resizeWidth: Math.round(width * scale), resizeHeight: Math.round(height * scale), resizeQuality: 'low',
        }) : createImageBitmap(video)
        imagePromise.then((image) => {
          if (closed || worker !== activeWorker || document.hidden || now < discardBefore) {
            image.close()
            if (worker === activeWorker) busy = false
            return
          }
          const request: WorkerRequest = { type: 'frame', image, timestamp: now, mode }
          try {
            activeWorker.postMessage(request, [image])
          } catch (error) {
            image.close()
            throw error
          }
        }).catch((error) => {
          if (!closed && worker === activeWorker) void startMain(error)
        })
      } else {
        try {
          if (engine) accept(engine.frame(video, now, mode))
        } catch (error) {
          fail('Face tracking stopped. Restart monitoring to retry.', error)
        }
      }
    }

    const ready = (next: EngineMode) => {
      clearTimeout(timeout)
      clearInterval(watchdog)
      if (closed) return
      lastResult = performance.now()
      cadence = next === 'worker' ? interval : 140
      reportedGap = false
      setMode(next)
      setStatus('live')
      raf = requestAnimationFrame(loop)
      watchdog = window.setInterval(() => {
        if (document.hidden) return
        const gap = performance.now() - lastResult
        if (gap > 850 && !reportedGap) {
          reportedGap = true
          discardBefore = performance.now()
          clearTracking('stalled')
        }
        if (gap > frameTimeout && busy) {
          if (worker) void startMain(new Error('Camera worker stopped responding'))
          else fail('Face tracking stopped responding. Restart monitoring to retry.')
        }
        if (gap > 12_000 && !busy) fail('The camera stopped sending frames. Restart monitoring to reconnect.')
      }, 500)
    }

    async function startMain(cause?: unknown) {
      if (closed || fallback) return
      fallback = true
      if (cause) console.info('Using throttled main-thread face tracking', cause)
      clearTimeout(timeout)
      clearInterval(watchdog)
      cancelAnimationFrame(raf)
      worker?.terminate()
      worker = undefined
      busy = false
      clearTracking()
      setStatus('loading')
      timeout = window.setTimeout(() => fail('Face tracking took too long to load. Check your connection and retry.'), startupTimeout)
      try {
        const { createEngine } = await import('./engine')
        const loaded = await createEngine(assets, state)
        if (closed) {
          loaded.dispose()
          return
        }
        engine = loaded
        ready('main')
      } catch (error) {
        fail('Face tracking could not load. Check your connection and browser, then restart monitoring.', error)
      }
    }

    function startWorker() {
      if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function' || typeof createImageBitmap !== 'function') {
        void startMain()
        return
      }

      try {
        worker = new Worker(new URL('camera-worker.js', runtimeRoot))
        worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
          if (closed || !worker) return
          if (data.type === 'ready') ready('worker')
          if (data.type === 'frame') accept(data.result)
          if (data.type === 'engine') state(data.state)
          if (data.type === 'error') void startMain(data.message)
        }
        worker.onerror = (event) => {
          event.preventDefault()
          void startMain(event.message)
        }
        timeout = window.setTimeout(() => void startMain(new Error('Worker initialization timed out')), startupTimeout)
        const request: WorkerRequest = { type: 'initialize', assets }
        worker.postMessage({ entry: new URL(workerEntry, window.location.href).href, request })
      } catch (error) {
        void startMain(error)
      }
    }

    const visibility = () => {
      lastResult = performance.now()
      discardBefore = lastResult
      reportedGap = false
      clearTracking()
    }
    const streamEnded = () => fail('The camera disconnected. Reconnect it and restart monitoring.')
    document.addEventListener('visibilitychange', visibility)
    setStatus('permission')
    setModel({ expressionLoading: true, expressionError: null })

    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 20, max: 30 }, facingMode: 'user' },
        })
        if (closed) {
          for (const track of stream.getTracks()) track.stop()
          return
        }
        for (const track of stream.getVideoTracks()) track.addEventListener('ended', streamEnded, { once: true })
        video.srcObject = stream
        setStatus('loading')
        timeout = window.setTimeout(() => fail('The camera did not deliver video. Check that it is available, then restart monitoring.'), startupTimeout)
        await video.play()
        if (!closed) {
          clearTimeout(timeout)
          startWorker()
        }
      } catch (error) {
        fail(cameraError(error))
      }
    })()

    return () => {
      document.removeEventListener('visibilitychange', visibility)
      for (const track of stream?.getVideoTracks() ?? []) track.removeEventListener('ended', streamEnded)
      stop()
    }
  }, [enabled, videoRef, attempt])

  return { status, mode, model, error, frame, stalled }
}
