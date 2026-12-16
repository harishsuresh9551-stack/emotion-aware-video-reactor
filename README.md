# SENTIENCE — Emotion-Aware Video Reactor

SENTIENCE is a private video studio that pairs local playback with browser-based facial expression and alertness monitoring. It turns visible reactions into a seekable video timeline and can pause playback and sound an alarm after sustained eye closure.

![SENTIENCE desktop studio with the video player, camera panel, reaction timeline, and expression analysis](docs/studio.jpg)

[Live inference](docs/live.jpg) · [Mobile studio](docs/mobile.jpg) · [Study mode](docs/study.jpg) · [Wake-up alarm](docs/alarm.jpg)

## Run locally

Use Node.js 22.12+ or Node.js 24 LTS and a current browser with WebAssembly and camera support. Use localhost for development and HTTPS for deployments.

```sh
npm ci
npm run dev
```

The default development address uses the GitHub Pages project path. [Open the local studio](http://localhost:5173/emotion-aware-video-reactor/)

On first setup, the asset script downloads two pinned, SHA-256-verified models into `public/ai-assets/v1` and copies the matching WASM runtimes from npm. Both development and production builds serve those files from the app’s own origin. The generated model and runtime directory is ignored by Git.

1. Open or drop a local video into the player. Use an MP4 with H.264 or a WebM for the widest browser support.
2. Select **Start monitoring**, grant camera access, and face the camera with your eyes comfortably open during calibration.
3. Select **Enable alarm sound** if you want audible alerts. Use **Settings** to preview a tone and adjust its volume, the closure thresholds, absence pausing, and reduced motion.
4. Play the video. Select a reaction marker to seek to the corresponding video time. Open **Session Report** during monitoring or from **Session History** to download a self-contained HTML report.

The default alert goes from **Awake** to **Warning** after two seconds of continuous eye closure, to **Drowsy** at 3.5 seconds, and to **Alarm** at five seconds. At the alarm threshold, SENTIENCE pauses playback and opens a red wake-up alert. Reopening both eyes for 1.2 seconds of usable tracking silences the alarm and offers **Resume video**. Dismissing an alarm early keeps playback paused and prevents immediate retriggering until the viewer opens their eyes again. **Face Not Detected** and **Tracking limited** interrupt closure timing.

- **Studio** brings together the playback controls, live eye-openness waveform, face tracking, expression probabilities, neural particle orb, timeline, and reporting.
- **Focus** keeps the player and monitoring panels visible with fewer distractions.
- **Study** adds a 25-minute study timer, a five-minute break timer, and a private local scratchpad.
- **Cinema** enters fullscreen on supported browsers and keeps active monitoring in the background. Use Escape or the player’s fullscreen control to return.

## Architecture

| Layer | Implementation |
| --- | --- |
| Playback | React, TypeScript, and Vite drive an HTML video element with a local object URL. Player controls and the reaction timeline share the same playback position. |
| Camera | A dedicated worker processes one transferred frame at a time, up to about 10 per second. MediaPipe runs on a WASM CPU delegate and returns 478 landmarks, head pose, and eye-blink coefficients. Frame cadence adapts to processing time. The mirrored overlay eases between measured positions and clears when landmarks disappear. A throttled main-thread path covers browsers without a working worker. |
| Expressions | ONNX Runtime Web runs quantized FER+ in single-threaded WASM. An aligned grayscale crop applies bounded contrast and brightness correction. Landmark frames continue while the classifier runs. Time-smoothed scores drive the Recharts probability graph and the React Three Fiber orb. The orb animates with a valid expression signal and pauses offscreen or with reduced motion. Scores clear when the input becomes unreliable. |
| Alertness | The monitor calibrates open-eye geometry separately for each eye, compensates for modest head angles, and checks both eyes before timing a sustained closure. A live waveform shows eye openness relative to calibration. The dashed line marks the current geometric threshold. |
| Alarm | Web Audio generates three selectable tones after a direct user gesture enables sound. An observed recovery silences the alarm and keeps its controls open for the viewer. |
| Storage | IndexedDB stores session duration, usable tracking time, averaged expression scores, eye-openness samples, drowsiness events, and timestamped reactions. Reports keep session time and video time separately. Older sessions remain readable and exportable. Settings and study notes stay in local storage. |

The camera and local video stay on the device. The app requests camera access only, releases camera tracks when monitoring stops, and stores no footage or face landmarks. Downloaded reports can contain local filenames, expression scores, eye-openness measurements, and reaction times. Eye openness measures the visible opening relative to the current calibration.

Expression scores estimate visible patterns. They cannot establish how someone feels. Lighting, glasses, pose, camera quality and the training data can affect results. Use the alertness monitor as a viewing aid only. It is unsuitable for driving, medical, or safety-critical use. Browser background throttling and muted device output can affect alarms.

## Verification

```sh
npm test
npm run build
npx playwright install chromium
npm run test:browser
```

The browser suite runs against the production preview at `/emotion-aware-video-reactor/`. Set `SENTIENCE_BROWSER=chrome` to use an installed Chrome channel. Set `SENTIENCE_TEST_URL` to the full app URL, including its path, to run the same suite against a published site. For Vite development, filter to the real-inference test with `--grep 'real MediaPipe'`.

| Automated coverage | Method |
| --- | --- |
| Blinks, winks, warning and drowsiness thresholds, alarm, automatic recovery, yawn, absence, smoothing, and older report formats | Unit tests with controlled timestamps, measurements, and saved records |
| Real landmark and FER+ inference, a dimmed and moderately rotated portrait, blackout handling, stalled frames, timeline, and persistence | Browser worker with a public-domain portrait delivered through a test camera stream |
| Camera permission, denial, teardown, worker fallback, and failed expression download | Chromium's native test camera, a denied permission fixture, and intercepted asset requests |
| Production project path and model delivery | Browser checks for a secure camera context, the favicon and player artwork, and same-origin model and WASM assets under the project path |
| Wake-up dialog over fullscreen playback, automatic pause, silencing after recovery, resume, and sound | Controlled metrics at the worker boundary and Web Audio PCM measurement |
| Upload, drag-and-drop, unsupported codec, seek, playback speed, mute, cinema, study tools, responsive layout, and report download | Browser interaction with a CC0 WebM fixture |

### Manual hardware checks

Run these checks on the intended laptop and browser. The automated suite does not verify a physical camera or speakers.

1. Deny camera permissions from the browser prompt, confirm recovery is offered, then grant access and restart monitoring.
2. Check that the landmark overlay follows a real face in daylight and in dimmer light. Calibrate with your usual glasses on, and try moderate turns and head tilt. Confirm the app indicates limited tracking when glare or pose obscures the eyes.
3. Blink naturally several times and confirm playback continues. Close both eyes for about five seconds with sound enabled. Verify Warning, Drowsy, the red alarm, video pause, and actual sound from the speakers or headphones.
4. Open both eyes and verify sound stops after a short delay, leaving the video paused. Try both **Resume video** and early **Dismiss alarm**. Leave the frame, cover the camera, and stop monitoring to verify absence handling and camera release on the device.

## Deploy to GitHub Pages

The [deployment workflow](.github/workflows/deploy.yml) installs the locked npm dependencies, runs the unit tests, builds the static site and model assets, and publishes `dist` on every push to `main`. The workflow also supports manual dispatch from the Actions tab. Use **GitHub Actions** as the publishing source in the repository’s **Settings → Pages**, and keep HTTPS enforced so the browser can grant camera access. [GitHub Pages workflow documentation](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages/)

Vite’s default base is `/emotion-aware-video-reactor/`. The built worker, model files, WASM runtimes, fonts, and interface assets are served from that path. The browser handles camera permissions and runs inference and session storage locally. [Vite static deployment guide](https://vite.dev/guide/static-deploy#github-pages)

## Deploy to Cloudflare Pages

Connect this repository to a Pages project, select `main`, and use the repository root. For a Cloudflare site hosted at its domain root, set **Build command** to `npm run build -- --base /` and **Build output directory** to `dist`. The `.nvmrc` selects Node 22. The build downloads model assets before bundling and requires no secrets, server, or Cloudflare Functions. Cloudflare serves the camera policy and content security headers from the built `dist/_headers`. [Cloudflare Pages build configuration](https://developers.cloudflare.com/pages/configuration/build-configuration/) · [Pages headers](https://developers.cloudflare.com/pages/configuration/headers/)

For an existing Direct Upload project, Wrangler deploys the same `dist` directory with `wrangler pages deploy dist --project-name <project-name> --branch main`. This requires a Cloudflare account with permission to deploy that project. Use the HTTPS URL returned by Pages and verify camera access in the browser. [Cloudflare Pages Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/)

## Model and asset attribution

- **MediaPipe Face Landmarker, float16 v1** by Google. Apache 2.0 terms accompany the runtime and model. [MediaPipe Face Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker) · [Apache 2.0 notice](public/licenses/APACHE-2.0.txt)
- **FER+ opset 12 int8** from the ONNX Model Zoo, quantized with Intel Neural Compressor. Original FER+ work by Emad Barsoum, Cha Zhang, Cristian Canton Ferrer, and Zhengyou Zhang at Microsoft. The model entry lists MIT, and the Model Zoo repository uses Apache 2.0. Both notices are included. [Model entry](https://github.com/onnx/models/tree/4c46cd00fbdb7cd30b6c1c17ab54f2e1f4f7b177/validated/vision/body_analysis/emotion_ferplus) · [FER+ MIT notice](public/licenses/FERPLUS-MIT.txt) · [Apache 2.0 notice](public/licenses/APACHE-2.0.txt)
- **Test fixtures** include NASA’s public-domain Eileen Collins portrait from scikit-image and MDN’s CC0 flower video. The live screenshot uses these fixtures. The idle eclipse artwork was generated for this project. [NASA portrait via scikit-image](https://scikit-image.org/docs/stable/api/skimage.data.html#skimage.data.astronaut) · [MDN CC0 clip](https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.webm)

**Designed and developed by HARISH SAI KRISHNAN S.**
