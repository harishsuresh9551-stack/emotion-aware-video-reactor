import { expect, test, type Page } from '@playwright/test'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

const fixture = (name: string) => resolve('tests/fixtures', name)

async function cameraFixture(page: Page) {
  await page.route('/__test/astronaut.jpg', (route) => route.fulfill({
    path: fixture('astronaut.jpg'), contentType: 'image/jpeg',
  }))
  await page.addInitScript(() => {
    const state = window as Window & { fixtureFace: boolean; fixtureTrack?: MediaStreamTrack }
    state.fixtureFace = true
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async () => {
        const image = new Image()
        image.src = '/__test/astronaut.jpg'
        await image.decode()
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 400
        const context = canvas.getContext('2d')!
        const draw = () => {
          context.fillStyle = '#26212a'
          context.fillRect(0, 0, 400, 400)
          if (state.fixtureFace) context.drawImage(image, 100, 5, 250, 250, 0, 0, 400, 400)
        }
        draw()
        const stream = canvas.captureStream(20)
        const track = stream.getVideoTracks()[0]
        state.fixtureTrack = track
        const timer = setInterval(() => {
          if (track.readyState === 'ended') clearInterval(timer)
          else draw()
        }, 50)
        return stream
      },
    })
  })
}

async function waitForTracking(page: Page) {
  await expect(page.locator('.camera-panel .badge')).toHaveText('Tracking', { timeout: 35_000 })
}

async function upload(page: Page) {
  await page.locator('input[type=file]').setInputFiles(fixture('flower.webm'))
  const media = page.getByLabel('Loaded video')
  await expect.poll(() => media.evaluate((video: HTMLVideoElement) => video.duration)).toBeGreaterThan(3)
  return media
}

test('desktop and mobile layouts, playback controls, drag and drop, modes, and fullscreen', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Reactor Studio' })).toBeVisible()
  await expect(page.locator('.orb-canvas canvas')).toBeVisible({ timeout: 15_000 })
  await page.evaluate(() => document.fonts.ready)
  if (process.env.SENTIENCE_SCREENSHOTS) await page.screenshot({ path: 'docs/studio.jpg', quality: 85, fullPage: true, animations: 'disabled' })

  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByRole('button', { name: 'Start monitoring' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  if (process.env.SENTIENCE_SCREENSHOTS) await page.screenshot({ path: 'docs/mobile.jpg', quality: 85, fullPage: true, animations: 'disabled' })
  await page.setViewportSize({ width: 1440, height: 1000 })

  const media = await upload(page)
  await page.getByRole('button', { name: 'Play video', exact: true }).click()
  await expect.poll(() => media.evaluate((video: HTMLVideoElement) => video.paused)).toBe(false)
  await page.getByRole('button', { name: 'Pause video', exact: true }).click()
  await expect.poll(() => media.evaluate((video: HTMLVideoElement) => video.paused)).toBe(true)
  await page.getByLabel('Playback speed').selectOption('1.5')
  expect(await media.evaluate((video: HTMLVideoElement) => video.playbackRate)).toBe(1.5)
  await page.getByRole('button', { name: 'Mute video', exact: true }).click()
  expect(await media.evaluate((video: HTMLVideoElement) => video.muted)).toBe(true)
  await page.getByLabel('Seek video', { exact: true }).fill('2')
  await expect.poll(() => media.evaluate((video: HTMLVideoElement) => video.currentTime)).toBeCloseTo(2, 1)
  await page.getByRole('button', { name: 'Fullscreen', exact: true }).click()
  await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true)
  await page.getByRole('button', { name: 'Exit fullscreen', exact: true }).click()

  await page.getByRole('button', { name: 'Focus', exact: true }).click()
  await expect(page.getByLabel('Live webcam')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Expression Analysis' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Cinema', exact: true }).click()
  await expect(page.getByLabel('Live webcam')).toBeHidden()
  await page.getByRole('button', { name: 'Studio', exact: true }).click()

  const transfer = await page.evaluateHandle(() => {
    const event = new DataTransfer()
    event.items.add(new File([new Uint8Array([1, 2, 3])], 'invalid.webm', { type: 'video/webm' }))
    return event
  })
  await page.getByLabel('Video player', { exact: true }).dispatchEvent('drop', { dataTransfer: transfer })
  await expect(page.getByRole('alert')).toContainText('video codec')
  expect(errors).toEqual([])
})

test('real MediaPipe landmarks and FER+ predictions, absence, saved history, and camera teardown', async ({ page }) => {
  const failures: string[] = []
  const thirdParty: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') failures.push(message.text())
  })
  page.on('request', (request) => {
    if (!request.url().startsWith('http://localhost:4173') && !request.url().startsWith('blob:')) thirdParty.push(request.url())
  })
  await cameraFixture(page)
  await page.goto('/')
  const media = await upload(page)
  await media.evaluate((video: HTMLVideoElement) => { video.loop = true })
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByLabel('Pause when I leave the frame').check()
  await page.getByRole('button', { name: 'Close dialog' }).click()
  await page.getByRole('button', { name: 'Play video', exact: true }).click()
  await page.getByRole('button', { name: 'Start monitoring' }).click()
  await waitForTracking(page)
  await expect(page.getByText('Live feed', { exact: true })).toBeVisible()
  await expect(page.locator('.orb-block').getByText(/model confidence/), failures.join(' ')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('Eyes open', { exact: true })).toBeVisible()
  const probabilities = await page.getByRole('list', { name: 'Expression probabilities' }).locator('li span:last-child').allTextContents()
  expect(probabilities).toHaveLength(8)
  expect(probabilities.reduce((sum, value) => sum + Number.parseInt(value), 0)).toBeGreaterThanOrEqual(96)
  expect(probabilities.reduce((sum, value) => sum + Number.parseInt(value), 0)).toBeLessThanOrEqual(104)
  expect(await page.locator('.landmark-overlay').evaluate((canvas: HTMLCanvasElement) =>
    canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data.some((value) => value !== 0))).toBe(true)
  await expect(page.getByRole('button', { name: /at 00:/ }).first()).toBeVisible()
  await expect(page.locator('.recharts-bar-rectangle').first()).toBeAttached()
  if (process.env.SENTIENCE_SCREENSHOTS) await page.screenshot({ path: 'docs/live.jpg', quality: 85, fullPage: true, animations: 'disabled' })

  await page.evaluate(() => { Object.assign(window, { fixtureFace: false }) })
  await expect(page.getByText('Face absent', { exact: true })).toBeVisible()
  await expect(page.getByText('Paused while you were away.', { exact: false })).toBeVisible()
  await expect.poll(() => media.evaluate((video: HTMLVideoElement) => video.paused)).toBe(true)
  await page.getByRole('button', { name: 'Stop monitoring' }).click()
  await expect.poll(() => page.evaluate(() => (window as Window & { fixtureTrack: MediaStreamTrack }).fixtureTrack.readyState)).toBe('ended')
  await page.reload()
  await page.getByRole('button', { name: 'Session history', exact: true }).click()
  await page.getByRole('button', { name: /flower.webm/ }).first().click()
  await expect(page.getByRole('heading', { name: 'flower.webm' })).toBeVisible()
  await expect(page.getByText('Viewer absent', { exact: true })).toBeVisible()
  expect(thirdParty).toEqual([])
})

test('camera permission denial is recoverable', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true,
      value: () => Promise.reject(new DOMException('Denied by test', 'NotAllowedError')),
    })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Start monitoring' }).click()
  await expect(page.getByRole('alert')).toContainText('Camera access was blocked')
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
})

test('browser camera permissions open and release a native Chromium test stream', async ({ context, page }) => {
  await context.grantPermissions(['camera'])
  await page.goto('/')
  await page.getByRole('button', { name: 'Start monitoring' }).click()
  await expect(page.getByText('Face absent', { exact: true })).toBeVisible({ timeout: 35_000 })
  const live = await page.getByLabel('Local camera preview').evaluateHandle((video: HTMLVideoElement) =>
    (video.srcObject as MediaStream).getVideoTracks()[0])
  expect(await live.evaluate((track) => track.readyState)).toBe('live')
  await page.getByRole('button', { name: 'Stop monitoring' }).click()
  expect(await live.evaluate((track) => track.readyState)).toBe('ended')
})

test('blocked worker and missing expression model preserve real landmark and eye tracking', async ({ page }) => {
  await cameraFixture(page)
  await page.route('**/camera-worker.js', (route) => route.abort())
  await page.route('**/emotion-ferplus-12-int8.onnx', (route) => route.fulfill({ status: 404, body: 'Missing model' }))
  await page.goto('/')
  await page.getByRole('button', { name: 'Start monitoring' }).click()
  await waitForTracking(page)
  await expect(page.getByText('Compatibility', { exact: true })).toBeVisible()
  await expect(page.getByText(/Expression model unavailable/)).toBeVisible({ timeout: 25_000 })
  await expect(page.getByText('Eyes open', { exact: true })).toBeVisible()
})

test('alarm integration with deterministic landmark metrics, Web Audio output, and playback pause', async ({ page }) => {
  await page.addInitScript(() => {
    const state = window as Window & { closureStart: number; fixtureAnalyser?: AnalyserNode }
    state.closureStart = Infinity
    const postMessage = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (message, ...rest: unknown[]) {
      if (message?.type === 'frame') message.closed = performance.now() > state.closureStart
      return Reflect.apply(postMessage, this, [message, ...rest])
    }
    const connect = GainNode.prototype.connect
    GainNode.prototype.connect = function (...args: unknown[]) {
      if (args[0] instanceof AudioDestinationNode) {
        state.fixtureAnalyser ??= (this.context as AudioContext).createAnalyser()
        Reflect.apply(connect, this, [state.fixtureAnalyser])
      }
      return Reflect.apply(connect, this, args)
    } as typeof connect
  })

  await page.route('**/camera-worker.js', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: `
      self.onmessage = ({data}) => {
        if (data.request) return self.postMessage({type:'ready'});
        if (data.image) data.image.close();
        self.postMessage({type:'frame', result:{
          timestamp:data.timestamp, aspect:1, landmarks:null, probabilities:null, expressionSample:false,
          metrics:{ear:data.closed ? 0.09 : 0.31,mouth:0.1,yaw:0,pitch:0,roll:0}
        }});
      };
    `,
  }))
  await cameraFixture(page)
  await page.goto('/')
  const media = await upload(page)
  await media.evaluate((video: HTMLVideoElement) => { video.loop = true })
  await page.getByRole('button', { name: 'Enable alarm sound' }).click()
  await expect(page.getByRole('button', { name: 'Alarm sound enabled' })).toBeVisible()
  await page.getByRole('button', { name: 'Play video', exact: true }).click()
  await page.getByRole('button', { name: 'Start monitoring' }).click()
  await expect(page.getByText('Eyes open', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Fullscreen', exact: true }).click()
  await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true)
  await page.evaluate(() => { Object.assign(window, { closureStart: performance.now() }) })
  await expect(page.getByRole('alert')).toContainText('Eyes closed for', { timeout: 3500 })
  await expect.poll(() => media.evaluate((video: HTMLVideoElement) => video.paused)).toBe(false)
  await expect(page.getByRole('dialog', { name: 'Wake-up alarm' })).toBeVisible({ timeout: 5000 })
  await expect.poll(() => media.evaluate((video: HTMLVideoElement) => video.paused)).toBe(true)
  await expect.poll(() => page.evaluate(() => {
    const analyser = (window as Window & { fixtureAnalyser?: AnalyserNode }).fixtureAnalyser
    if (!analyser) return 0
    const pcm = new Float32Array(analyser.fftSize)
    analyser.getFloatTimeDomainData(pcm)
    return Math.max(...pcm.map(Math.abs))
  }), { timeout: 4500 }).toBeGreaterThan(0.01)
  await page.getByRole('button', { name: 'Dismiss alarm' }).click()
  await expect(page.getByRole('dialog', { name: 'Wake-up alarm' })).toHaveCount(0)
  await expect.poll(() => media.evaluate((video: HTMLVideoElement) => video.paused)).toBe(true)
})

test.beforeAll(() => {
  for (const name of ['astronaut.jpg', 'flower.webm']) expect(existsSync(fixture(name)), name).toBe(true)
})
