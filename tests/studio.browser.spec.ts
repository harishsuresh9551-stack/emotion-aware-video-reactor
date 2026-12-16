import { expect, test, type Page } from '@playwright/test'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const fixture = (name: string) => resolve('tests/fixtures', name)

async function cameraFixture(page: Page) {
  await page.route('**/__test/astronaut.jpg', (route) => route.fulfill({
    path: fixture('astronaut.jpg'), contentType: 'image/jpeg',
  }))
  await page.addInitScript(() => {
    const state = window as Window & {
      fixtureFace: boolean; fixtureTrack?: MediaStreamTrack; fixtureLight: number; fixtureRoll: number; fixtureFreeze?: boolean
    }
    state.fixtureFace = true
    state.fixtureLight = 1
    state.fixtureRoll = 0
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async () => {
        const image = new Image()
        image.src = new URL('./__test/astronaut.jpg', document.baseURI).href
        await image.decode()
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 400
        const context = canvas.getContext('2d')!
        const draw = () => {
          context.fillStyle = state.fixtureLight === 0 ? '#030305' : '#6d6377'
          context.fillRect(0, 0, 400, 400)
          if (state.fixtureFace && state.fixtureLight > 0) {
            context.save()
            context.translate(200, 200)
            context.rotate(state.fixtureRoll)
            context.filter = 'brightness(' + state.fixtureLight + ')'
            context.drawImage(image, 100, 5, 250, 250, -200, -200, 400, 400)
            context.restore()
          }
        }
        draw()
        const stream = canvas.captureStream(20)
        const track = stream.getVideoTracks()[0]
        state.fixtureTrack = track
        const timer = setInterval(() => {
          if (track.readyState === 'ended') clearInterval(timer)
          else if (!state.fixtureFreeze) draw()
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

test('Pages project path serves UI assets, browser camera, and all local models', async ({ page, request, baseURL }) => {
  const home = await page.goto('./')
  expect(home?.ok()).toBe(true)
  expect(page.url()).toBe(baseURL)
  if (!process.env.SENTIENCE_TEST_URL) {
    expect(home?.headers()['permissions-policy']).toContain('camera=(self)')
    expect(home?.headers()['permissions-policy']).toContain('microphone=()')
    expect(home?.headers()['content-security-policy']).toContain("'wasm-unsafe-eval'")
  }
  expect(await page.evaluate(() => isSecureContext && typeof navigator.mediaDevices?.getUserMedia === 'function')).toBe(true)
  await expect(page.getByRole('heading', { name: 'Reactor Studio' })).toBeVisible()
  const [icon, poster] = await page.evaluate(() => {
    const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]')?.href
    const screen = document.querySelector('.screen')
    const poster = screen && getComputedStyle(screen).backgroundImage.match(/url\("([^"]+)"\)/)?.[1]
    return [favicon, poster]
  })
  expect(icon).toBe(new URL('./mark.svg', baseURL).href)
  expect(poster?.startsWith(new URL('./assets/', baseURL).href)).toBe(true)
  expect((await request.head(icon!)).headers()['content-type']).toContain('image/svg+xml')
  expect((await request.head(poster!)).headers()['content-type']).toContain('image/jpeg')

  const assets = [
    'face_landmarker.task',
    'emotion-ferplus-12-int8.onnx',
    'mediapipe/vision_wasm_internal.js',
    'mediapipe/vision_wasm_internal.wasm',
    'mediapipe/vision_wasm_nosimd_internal.js',
    'mediapipe/vision_wasm_nosimd_internal.wasm',
    'ort/ort-wasm-simd-threaded.mjs',
    'ort/ort-wasm-simd-threaded.wasm',
  ]
  await Promise.all(assets.map(async (path) => {
    const response = await request.head('./ai-assets/v1/' + path)
    expect(response.ok(), path).toBe(true)
    const headers = response.headers()
    expect(headers['content-type'] ?? '', path).not.toContain('text/html')
    if (headers['content-length']) {
      expect(Number(headers['content-length']), path).toBeGreaterThan(0)
      expect(Number(headers['content-length']), path).toBeLessThanOrEqual(25 * 1024 * 1024)
    }
    if (path.endsWith('.wasm')) expect(headers['content-type'], path).toContain('application/wasm')
  }))
})

test('desktop and mobile layouts, playback controls, drag and drop, modes, and fullscreen', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto('./')
  await expect(page.getByRole('heading', { name: 'Reactor Studio' })).toBeVisible()
  await expect(page.locator('.orb-canvas canvas')).toBeVisible({ timeout: 15_000 })
  await page.evaluate(() => document.fonts.ready)
  if (process.env.SENTIENCE_SCREENSHOTS) await page.screenshot({ path: 'docs/studio.jpg', quality: 85, fullPage: true, animations: 'disabled' })

  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByRole('button', { name: 'Start monitoring' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await page.getByRole('button', { name: 'Expand navigation' }).click()
  await expect(page.getByRole('button', { name: 'Collapse navigation' })).toHaveAttribute('aria-expanded', 'true')
  await page.setViewportSize({ width: 320, height: 760 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  await page.getByRole('button', { name: 'Collapse navigation' }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  const expressionList = page.getByRole('list', { name: 'Expression probabilities' })
  await expressionList.scrollIntoViewIfNeeded()
  await expect(expressionList.getByText('Neutral')).toBeInViewport()
  const orb = await page.locator('.orb-canvas').boundingBox()
  const expressions = await expressionList.boundingBox()
  expect(orb!.x + orb!.width + 8).toBeLessThanOrEqual(expressions!.x)
  await page.evaluate(() => window.scrollTo(0, 0))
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
  await page.getByLabel('Video volume').fill('0.65')
  await page.getByLabel('Video volume').fill('0')
  await page.getByRole('button', { name: 'Unmute video', exact: true }).click()
  expect(await media.evaluate((video: HTMLVideoElement) => video.volume)).toBeCloseTo(0.65)
  expect(await media.evaluate((video: HTMLVideoElement) => video.muted)).toBe(false)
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
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.tagName)).toBe('MAIN')
  await page.getByRole('group', { name: 'Viewing mode' }).getByRole('button', { name: 'Study', exact: true }).click()
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull()
  await page.getByLabel('Study notes').fill('Compare the two scenes.')
  await page.getByRole('button', { name: 'Start timer' }).click()
  await expect(page.getByRole('timer')).toHaveText('24:59', { timeout: 3000 })
  await page.getByRole('button', { name: 'Pause timer' }).click()
  await page.getByRole('button', { name: 'Reset timer' }).click()
  await expect(page.getByRole('timer')).toHaveText('25:00')
  if (process.env.SENTIENCE_SCREENSHOTS) await page.screenshot({ path: 'docs/study.jpg', quality: 85, fullPage: true, animations: 'disabled' })
  await page.getByRole('button', { name: 'Studio', exact: true }).click()

  const transfer = await page.evaluateHandle(() => {
    const event = new DataTransfer()
    event.items.add(new File([new Uint8Array([1, 2, 3])], 'invalid.webm', { type: 'video/webm' }))
    return event
  })
  await page.getByLabel('Video player', { exact: true }).dispatchEvent('drop', { dataTransfer: transfer })
  await expect(page.getByRole('alert')).toContainText('video codec')
  await expect(page.getByRole('button', { name: 'Play video', exact: true })).toBeDisabled()
  await upload(page)
  await expect(page.getByRole('button', { name: 'Play video', exact: true })).toBeEnabled()
  expect(errors).toEqual([])
})

test('real MediaPipe landmarks and FER+ predictions, absence, saved history, and camera teardown', async ({ page, baseURL }) => {
  const failures: string[] = []
  const outsideSite: string[] = []
  page.on('console', (message) => {
    // MediaPipe writes its delegate startup information to stderr.
    if (message.type() === 'error' && message.text() !== 'INFO: Created TensorFlow Lite XNNPACK delegate for CPU.') failures.push(message.text())
  })
  page.on('request', (request) => {
    if (!request.url().startsWith(baseURL!) && !request.url().startsWith('blob:')) outsideSite.push(request.url())
  })
  await cameraFixture(page)
  await page.goto('./')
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
  await expect(page.getByText('Awake', { exact: true })).toBeVisible()
  const probabilities = await page.getByRole('list', { name: 'Expression probabilities' }).locator('li span:last-child').allTextContents()
  expect(probabilities).toHaveLength(8)
  expect(probabilities.reduce((sum, value) => sum + Number.parseInt(value), 0)).toBeGreaterThanOrEqual(96)
  expect(probabilities.reduce((sum, value) => sum + Number.parseInt(value), 0)).toBeLessThanOrEqual(104)
  expect(await page.locator('.landmark-overlay').evaluate((canvas: HTMLCanvasElement) =>
    canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data.some((value) => value !== 0))).toBe(true)
  await expect(page.getByRole('button', { name: /at 00:/ }).first()).toBeVisible()
  await expect(page.locator('.recharts-bar-rectangle').first()).toBeAttached()
  await expect(page.locator('.live-signal .signal-line')).toBeAttached()
  await page.evaluate(() => { Object.assign(window, { fixtureLight: 0.66, fixtureRoll: 0.20 }) })
  await expect(page.locator('.head-position')).toHaveAttribute('title', /roll -?1[0-7]°/)
  await expect(page.getByText('Awake', { exact: true })).toBeVisible()
  await expect(page.locator('.orb-block').getByText(/model confidence/)).toBeVisible()
  await page.getByRole('button', { name: 'Cinema', exact: true }).click()
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.tagName)).toBe('MAIN')
  const preview = page.getByLabel('Local camera preview')
  const beforeCinema = await preview.evaluate((video: HTMLVideoElement) => video.getVideoPlaybackQuality().totalVideoFrames)
  await expect.poll(() => preview.evaluate((video: HTMLVideoElement) => video.getVideoPlaybackQuality().totalVideoFrames)).toBeGreaterThan(beforeCinema)
  await page.getByRole('button', { name: 'Studio', exact: true }).click()
  await page.evaluate(() => { Object.assign(window, { fixtureFreeze: true }) })
  await expect(page.getByText('Waiting for fresh camera frames.')).toBeVisible()
  await expect(page.locator('.orb-block').getByText('Awaiting signal')).toBeVisible()
  await page.evaluate(() => { Object.assign(window, { fixtureFreeze: false, fixtureRoll: 0 }) })
  await expect(page.getByText('Awake', { exact: true })).toBeVisible()
  await expect(page.locator('.orb-block').getByText(/model confidence/)).toBeVisible()
  if (process.env.SENTIENCE_SCREENSHOTS) await page.screenshot({ path: 'docs/live.jpg', quality: 85, fullPage: true, animations: 'disabled' })
  await page.evaluate(() => { Object.assign(window, { fixtureLight: 0 }) })
  await expect(page.getByText('Use soft light in front of your face.')).toBeVisible()
  await expect(page.locator('.orb-block').getByText('Awaiting signal')).toBeVisible()
  await expect.poll(() => media.evaluate((video: HTMLVideoElement) => video.paused)).toBe(false)
  await page.evaluate(() => { Object.assign(window, { fixtureFace: false, fixtureLight: 1 }) })
  await expect(page.getByText('Face Not Detected', { exact: true })).toBeVisible()
  await expect(page.getByText('Paused while you were away.', { exact: false })).toBeVisible()
  await expect.poll(() => media.evaluate((video: HTMLVideoElement) => video.paused)).toBe(true)
  await page.getByRole('button', { name: 'Stop monitoring' }).click()
  await expect.poll(() => page.evaluate(() => (window as Window & { fixtureTrack: MediaStreamTrack }).fixtureTrack.readyState)).toBe('ended')
  await upload(page)
  await expect(page.getByText('No reactions recorded', { exact: true })).toBeVisible()
  await expect(page.getByRole('main').getByRole('button', { name: 'Download report' })).toBeDisabled()
  await page.reload()
  await page.getByRole('button', { name: 'Session history', exact: true }).click()
  await page.getByRole('button', { name: /flower.webm/ }).first().click()
  await expect(page.getByRole('heading', { name: 'flower.webm' })).toBeVisible()
  await expect(page.getByText('Viewer absent', { exact: true })).toBeVisible()
  const fileDownload = page.waitForEvent('download')
  await page.getByRole('dialog', { name: 'Session history' }).getByRole('button', { name: 'Download report' }).click()
  const report = await fileDownload
  expect(report.suggestedFilename()).toMatch(/^sentience-session-.*\.html$/)
  const html = await readFile(await report.path()!, 'utf8')
  expect(html).toContain('flower.webm')
  expect(html).toContain('Eye openness over the session')
  expect(html).toContain('Viewer absent')
  expect(html).toContain('Mean model probabilities')
  expect(outsideSite).toEqual([])
  expect(failures).toEqual([])
})

test('camera permission denial is recoverable', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true,
      value: () => Promise.reject(new DOMException('Denied by test', 'NotAllowedError')),
    })
  })
  await page.goto('./')
  await page.getByRole('button', { name: 'Start monitoring' }).click()
  await expect(page.getByRole('alert')).toContainText('Camera access was blocked')
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
})

test('browser camera permissions open and release a native Chromium test stream', async ({ context, page, baseURL }) => {
  await context.grantPermissions(['camera'], { origin: new URL(baseURL!).origin })
  await page.goto('./')
  await page.getByRole('button', { name: 'Start monitoring' }).click()
  await expect(page.getByText('Face Not Detected', { exact: true })).toBeVisible({ timeout: 35_000 })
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
  await page.goto('./')
  await page.getByRole('button', { name: 'Start monitoring' }).click()
  await waitForTracking(page)
  await expect(page.getByText('Compatibility', { exact: true })).toBeVisible()
  await expect(page.getByText(/Expression model unavailable/)).toBeVisible({ timeout: 25_000 })
  await expect(page.getByText('Awake', { exact: true })).toBeVisible()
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
  await page.goto('./')
  const media = await upload(page)
  await media.evaluate((video: HTMLVideoElement) => { video.loop = true })
  await page.getByRole('button', { name: 'Enable alarm sound' }).click()
  await expect(page.getByRole('button', { name: 'Alarm sound enabled' })).toBeVisible()
  await page.getByRole('button', { name: 'Play video', exact: true }).click()
  await page.getByRole('button', { name: 'Start monitoring' }).click()
  await expect(page.getByText('Awake', { exact: true })).toBeVisible()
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
  if (process.env.SENTIENCE_SCREENSHOTS) await page.screenshot({ path: 'docs/alarm.jpg', quality: 85, animations: 'disabled' })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  expect(await page.locator('.alarm-icon').evaluate((icon) => getComputedStyle(icon, '::before').animationName)).toBe('none')
  await page.evaluate(() => { Object.assign(window, { closureStart: Infinity }) })
  await expect(page.getByRole('heading', { name: 'Eyes open again' })).toBeVisible()
  await expect.poll(() => media.evaluate((video: HTMLVideoElement) => video.paused)).toBe(true)
  await expect.poll(() => page.evaluate(() => {
    const analyser = (window as Window & { fixtureAnalyser: AnalyserNode }).fixtureAnalyser
    const pcm = new Float32Array(analyser.fftSize)
    analyser.getFloatTimeDomainData(pcm)
    return Math.max(...pcm.map(Math.abs))
  })).toBeLessThan(0.001)
  await page.getByRole('button', { name: 'Resume video' }).click()
  await expect(page.getByRole('dialog', { name: 'Wake-up alarm' })).toHaveCount(0)
  await expect.poll(() => media.evaluate((video: HTMLVideoElement) => video.paused)).toBe(false)
})

test.beforeAll(() => {
  for (const name of ['astronaut.jpg', 'flower.webm']) expect(existsSync(fixture(name)), name).toBe(true)
})
