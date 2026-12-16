# SENTIENCE — Emotion-Aware Video Reactor

SENTIENCE is a private video studio that pairs local playback with browser-based facial expression and alertness monitoring. It turns visible reactions into a seekable video timeline and can pause playback and sound an alarm after sustained eye closure.

![SENTIENCE desktop studio with the video player, camera panel, reaction timeline, and expression analysis](docs/studio.jpg)

[Live inference screenshot](docs/live.jpg) · [Mobile screenshot](docs/mobile.jpg)

## Run locally

Requires Node.js 22 or newer and a current browser with WebAssembly and camera support. Use localhost for development and HTTPS for deployments.

```sh
npm ci
npm run dev
```

On first setup, the asset script downloads two pinned, SHA-256-verified models into `public/ai-assets/v1` and copies the matching WASM runtimes from npm. Both development and production builds serve those files from the app’s own origin. The generated model and runtime directory is ignored by Git.

1. Open or drop a local video into the player. Use an MP4 with H.264 or a WebM for the widest browser support.
2. Select **Start monitoring**, grant camera access, and face the camera with your eyes comfortably open during calibration.
3. Select **Enable alarm sound** if you want audible alerts. Use **Settings** to preview a tone and adjust its volume, the closure thresholds, absence pausing, and reduced motion.
4. Play the video. Select a reaction marker to seek to the corresponding video time. Use **Session History** to review or delete saved activity on this device.

The default warning starts at two seconds of continuous eye closure. At five seconds, SENTIENCE pauses the video and opens a full-screen wake-up alert. The alarm stays visible until dismissed, and playback resumes only when requested. **Focus** keeps the player and monitors visible. **Cinema** expands the player while continuing any active monitoring.

## Architecture

| Layer | Implementation |
| --- | --- |
| Playback | React, TypeScript, and Vite drive an HTML video element with a local object URL. Player controls and the reaction timeline share the same playback position. |
| Camera | A dedicated worker receives at most one transferred frame at a time, up to about 10 per second. MediaPipe Face Landmarker provides 478 landmarks and a face transform on a WASM CPU delegate. If the worker path is unavailable, inference can run on the main thread with frame throttling. |
| Expressions | ONNX Runtime Web runs the quantized FER+ model in single-threaded WASM. A square grayscale face crop feeds the classifier at up to about two samples per second. Softmax scores drive the Recharts probability display and the React Three Fiber particle orb. |
| Alertness | The monitor calculates aspect-correct eye ratios, learns an individual open-eye baseline, and uses a time-based closure detector. Tracking gaps, face loss, and large head turns interrupt closure timing. A sustained mouth opening is shown as a possible yawn. |
| Alarm | Web Audio generates three tones after a direct user gesture enables audio. The alert pauses playback and keeps the alarm latched until dismissed. |
| Storage | IndexedDB stores session metadata and sampled reactions. Settings stay in local storage. Timecodes are captured when frames are submitted, so inference latency does not shift reaction markers. |

The camera and local video stay on the device. The app requests camera access only, releases camera tracks when monitoring stops, and stores no footage or face landmarks. Session metadata can include local video filenames, expression scores, alert counts, and reaction times.

Expression scores estimate visible patterns. They cannot establish how someone feels. Lighting, glasses, pose, camera quality and the training data can affect results. Use the alertness monitor as a viewing aid only. It is unsuitable for driving, medical, or safety-critical use. Browser background throttling and muted device output can affect alarms.

## Verification

```sh
npm test
npm run build
npx playwright install chromium
npm run test:browser
```

The browser suite runs against the production preview and applies the same site-wide headers used by Cloudflare Pages. Set `SENTIENCE_BROWSER=chrome` to use an installed Chrome channel.

| Automated coverage | Method |
| --- | --- |
| Normal blinks, sustained closure at both default thresholds, calibration, yawn, absence, recovery | Unit tests with controlled timestamps and eye, mouth, and head measurements |
| Real landmark and FER+ inference, probability labels, timeline, absence pause, and session persistence | Browser worker with a public-domain portrait delivered through a test camera stream |
| Camera permission, denial, teardown, worker fallback, and failed expression download | Chromium's native test camera, a denied permission fixture, and intercepted asset requests |
| Wake-up dialog, alert over fullscreen playback, automatic pause, dismiss, and sound | Controlled metrics at the browser worker boundary and Web Audio PCM measurement |
| Upload, drag-and-drop, unsupported codec, seek, playback speed, mute, fullscreen, viewing modes, and responsive layout | Browser interaction with a CC0 WebM fixture |

### Manual hardware checks

Run these checks on the intended laptop and browser. The automated suite does not verify a physical camera or speakers.

1. Deny camera permissions from the browser prompt, confirm recovery is offered, then grant access and restart monitoring.
2. Check that the landmark overlay follows a real face in normal lighting. Calibrate with glasses on if you usually wear them. Blink naturally several times and verify that playback continues.
3. Close your eyes for about five seconds with sound enabled and a video playing. Verify the warning at about two seconds, the red alarm and pause at about five seconds, and audible output from your speakers or headphones. Dismiss the alarm and verify playback stays paused until you press play.
4. Try turning away, leaving the frame, and covering the camera. Check the absence setting, that brief loss clears closure timing, and that stopping monitoring turns off the webcam indicator.

## Deploy to Cloudflare Pages

Connect this repository to a Pages project, select `main`, and use the repository root. Choose the React (Vite) preset or set **Build command** to `npm run build` and **Build output directory** to `dist`. The `.nvmrc` selects Node 22. The build downloads model assets before bundling and requires no secrets, server, or Cloudflare Functions. Cloudflare serves the privacy and content headers from `public/_headers`. [Cloudflare Pages build configuration](https://developers.cloudflare.com/pages/configuration/build-configuration/)

## Model and asset attribution

- **MediaPipe Face Landmarker, float16 v1** by Google. Apache 2.0 terms accompany the runtime and model. [MediaPipe Face Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker) · [Apache 2.0 notice](public/licenses/APACHE-2.0.txt)
- **FER+ opset 12 int8** from the ONNX Model Zoo, quantized with Intel Neural Compressor. Original FER+ work by Emad Barsoum, Cha Zhang, Cristian Canton Ferrer, and Zhengyou Zhang at Microsoft. The model entry lists MIT, and the Model Zoo repository uses Apache 2.0. Both notices are included. [Model entry](https://github.com/onnx/models/tree/4c46cd00fbdb7cd30b6c1c17ab54f2e1f4f7b177/validated/vision/body_analysis/emotion_ferplus) · [FER+ MIT notice](public/licenses/FERPLUS-MIT.txt) · [Apache 2.0 notice](public/licenses/APACHE-2.0.txt)
- **Test fixtures** include NASA’s public-domain Eileen Collins portrait from scikit-image and MDN’s CC0 flower video. The live screenshot uses these fixtures. The idle eclipse artwork was generated for this project. [NASA portrait via scikit-image](https://scikit-image.org/docs/stable/api/skimage.data.html#skimage.data.astronaut) · [MDN CC0 clip](https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.webm)

**Designed and developed by HARISH SAI KRISHNAN S.**
