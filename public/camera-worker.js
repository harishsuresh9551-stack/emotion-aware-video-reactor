// MediaPipe uses importScripts, so keep the worker global classic even in Vite dev.
self.addEventListener('message', async function boot(event) {
  self.removeEventListener('message', boot)
  try {
    await import(event.data.entry)
    self.dispatchEvent(new MessageEvent('message', { data: event.data.request }))
  } catch (error) {
    self.postMessage({ type: 'error', message: String(error) })
  }
})
