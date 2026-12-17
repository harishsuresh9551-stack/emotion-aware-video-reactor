import { expect, test, type Page } from '@playwright/test'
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

test('production Pages path ships all models and has a responsive monitoring interface', async ({ page, request }) => {
  expect((await page.goto('./'))?.ok()).toBe(true)
  await expect(page.getByRole('heading', { name: 'Expression monitor' })).toBeVisible()
  await expect(page.locator('input[type=file], video[controls]')).toHaveCount(0)
  await expect(page.locator('video')).toHaveCount(1)
  for (const model of ['face_landmarker.task', 'emotion-ferplus-12-int8.onnx', 'efficientdet_lite0_uint8.tflite']) {
    const response = await request.head('./ai-assets/v1/' + model)
    expect(response.ok(), model).toBe(true)
    expect(response.headers()['content-type']).not.toContain('text/html')
  }
  await page.setViewportSize({ width: 320, height: 760 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})

test('real local facial inference, calibration, phone model startup, and camera teardown', async ({ page, baseURL }) => {
  const outbound: string[] = []
  page.on('request', (request) => {
    if (!request.url().startsWith(baseURL!) && !request.url().startsWith('blob:')) outbound.push(request.url())
  })
  await cameraFixture(page)
  await page.goto('./')
  await page.getByRole('button', { name: 'Start monitoring' }).click()
  await waitForTracking(page)
  await expect(page.getByText(/% model confidence/)).toBeVisible({ timeout: 30_000 })
  const scores = await page.getByRole('list', { name: 'Expression probabilities' }).locator('li span:last-child').allTextContents()
  expect(scores).toHaveLength(8)
  const total = scores.reduce((sum, score) => sum + Number.parseInt(score), 0)
  expect(total).toBeGreaterThanOrEqual(96)
  expect(total).toBeLessThanOrEqual(104)
  await expect.poll(() => page.locator('.landmark-overlay').evaluate((canvas: HTMLCanvasElement) =>
    canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data.some(Boolean))).toBe(true)
  await page.getByRole('button', { name: 'Study', exact: true }).click()
  await expect(page.getByText('No phone seen')).toBeVisible({ timeout: 25_000 })
  await page.getByRole('button', { name: 'Calibrate gaze' }).click()
  await expect(page.getByText('Calibration complete')).toBeVisible({ timeout: 20_000 })
  await page.getByRole('button', { name: 'Done' }).click()
  await page.getByRole('button', { name: 'Start timer' }).click()
  await expect(page.getByRole('timer')).toHaveText('24:59')
  await page.evaluate(() => { Object.assign(window, { fixtureFace: false }) })
  await expect(page.locator('.timeline').getByText('Face out of frame')).toBeVisible({ timeout: 10_000 })
  await expect(page.getByLabel('Study dashboard').getByText('Focus distractions').locator('..').getByText('1', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Finish focus' }).click()
  await expect(page.getByRole('timer')).toHaveText('05:00')
  await page.getByRole('button', { name: 'Pause monitoring' }).click()
  await expect.poll(() => page.evaluate(() => (window as Window & { fixtureTrack: MediaStreamTrack }).fixtureTrack.readyState)).toBe('ended')
  await page.reload()
  await page.getByRole('button', { name: 'Study', exact: true }).click()
  await page.getByRole('button', { name: 'Focus history' }).click()
  await expect(page.getByRole('dialog').getByText('1 distraction')).toBeVisible()
  expect(outbound).toEqual([])
})

test('camera permission denial is recoverable', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: () => Promise.reject(new DOMException('Denied by test', 'NotAllowedError')),
    })
  })
  await page.goto('./')
  await page.getByRole('button', { name: 'Start monitoring' }).click()
  await expect(page.getByRole('alert')).toContainText('Camera access was blocked')
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
})

test('stationary simulation escalates eye closure and produces Web Audio output', async ({ page }) => {
  await cameraFixture(page)
  await page.addInitScript(() => {
    const state = window as Window & { eyesClosed: boolean; yaw?: number; analyser?: AnalyserNode }
    const post = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (message, ...rest: unknown[]) {
      if (message?.type === 'frame') Object.assign(message, { closed: state.eyesClosed, yaw: state.yaw ?? 0 })
      return Reflect.apply(post, this, [message, ...rest])
    }
    const connect = GainNode.prototype.connect
    GainNode.prototype.connect = function (...args: unknown[]) {
      if (args[0] instanceof AudioDestinationNode) {
        state.analyser ??= (this.context as AudioContext).createAnalyser()
        Reflect.apply(connect, this, [state.analyser])
      }
      return Reflect.apply(connect, this, args)
    } as typeof connect
  })
  await page.route('**/camera-worker.js', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: `self.onmessage = ({data}) => {
      if (data.request) return self.postMessage({type:'ready'});
      data.image.close();
      self.postMessage({type:'frame', result:{
        timestamp:data.timestamp, aspect:1, landmarks:null, probabilities:null, expressionSample:false,
        metrics:{ear:data.closed ? 0.09 : 0.31,mouth:0.1,yaw:data.yaw,pitch:0,roll:0,gaze:0}
      }});
    };`,
  }))
  await page.goto('./')
  await page.getByRole('button', { name: 'Driving', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Start monitoring' })).toBeDisabled()
  await page.getByRole('checkbox', { name: /stationary or simulated/ }).check()
  await page.getByRole('button', { name: 'Start monitoring' }).click()
  await expect(page.getByLabel('Driving dashboard').getByText('Monitoring', { exact: true })).toBeVisible()
  await page.evaluate(() => { Object.assign(window, { eyesClosed: true }) })
  await expect(page.getByRole('alert')).toContainText('Eyes closed')
  await expect(page.getByRole('alert')).toContainText('Eye closure alarm')
  const peak = () => page.evaluate(() => {
    const analyser = (window as Window & { analyser?: AnalyserNode }).analyser
    if (!analyser) return 0
    const samples = new Float32Array(analyser.fftSize)
    analyser.getFloatTimeDomainData(samples)
    return Math.max(...samples.map(Math.abs))
  })
  await expect.poll(peak).toBeGreaterThan(0.01)
  await page.getByRole('button', { name: 'Silence alarm' }).click()
  await expect.poll(peak).toBeLessThan(0.001)
  await expect(page.getByRole('button', { name: 'Silence alarm' })).toHaveCount(0)
  await page.evaluate(() => { Object.assign(window, { eyesClosed: false, yaw: 31 }) })
  await expect(page.getByRole('alert')).toContainText('Head turned left', { timeout: 7000 })
  await expect(page.getByRole('alert')).toContainText('Escalated warning', { timeout: 7000 })
  await expect.poll(peak).toBeGreaterThan(0.01)
  await page.getByRole('button', { name: 'Pause monitoring' }).click()
})
