import { createEngine, type Engine } from './engine'
import type { WorkerReply, WorkerRequest } from './types'

let engine: Engine | null = null
const send = (message: WorkerReply) => self.postMessage(message)

self.addEventListener('message', async ({ data }: MessageEvent<WorkerRequest>) => {
  if (data.type === 'initialize') {
    try {
      engine = await createEngine(data.assets, (state) => send({ type: 'engine', state }))
      send({ type: 'ready' })
    } catch (error) {
      send({ type: 'error', message: String(error) })
    }
    return
  }

  try {
    if (engine) send({ type: 'frame', result: engine.frame(data.image, data.timestamp, data.mode) })
  } catch (error) {
    send({ type: 'error', message: String(error) })
  } finally {
    data.image.close()
  }
})
