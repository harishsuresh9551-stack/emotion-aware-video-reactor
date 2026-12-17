# SENTIENCE

[Open SENTIENCE on GitHub Pages](https://harishsuresh9551-stack.github.io/emotion-aware-video-reactor/)

SENTIENCE runs facial expression, attention and drowsiness inference in your browser. Start monitoring to grant camera access. Pause monitoring to release the camera and silence warnings.

- **Expression** shows animated facial landmarks, the current FER+ probability distribution and a 3D orb that follows the classifier. Facial expressions cannot establish how someone feels. FER+ includes contempt as an additional label.
- **Study** detects sustained head turns and vertical gaze deviations, prolonged eye closure, possible yawning and absence. EfficientDet-Lite0 detects visible phones. The app combines a downward gaze with a phone below eye level to flag possible distraction. Focus history stores only time, duration and distraction counts in local browser storage.
- **Driving** is experimental. Test only in a stationary or simulated environment. Do not rely on it as a vehicle safety system. A calibrated continuous eye closure over three seconds triggers a repeating alarm. Sustained distraction triggers a warning and escalates two seconds later if it persists.

For attention modes, look straight at the center of the display with your eyes open for a few seconds. Use **Calibrate gaze** if you move the camera or change your position. Gaze is a relative estimate and can be limited by face angle, lighting and eyewear. Settings controls the distraction delay, eye sensitivity, tone and volume. Use **Test alarm sound** to check browser audio.

Camera frames are processed locally with MediaPipe Face Landmarker, EAR and blink cues, and MediaPipe EfficientDet-Lite0. FER+ runs through ONNX Runtime Web. The build pins and verifies the models and serves model and runtime assets from the same site. Camera footage is never uploaded or recorded.

## Development

Use the Node version in `.nvmrc`. Install dependencies with `npm ci`, then use `npm run dev`. Run `npm test` and `npm run build`. Install Chromium with `npx playwright install chromium` and run `npm run test:browser` after the build. Playwright runs on the Pages project path against a prerecorded still image and simulated landmarks for the alarm tests. Physical webcam behavior and audible speaker output require an actual device.

The existing GitHub Actions workflow builds and deploys the static site to GitHub Pages on pushes to `main`.

## Models and credits

- [MediaPipe Face Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker) and [EfficientDet-Lite0 Object Detector](https://developers.google.com/edge/mediapipe/solutions/vision/object_detector) use the MediaPipe runtime. See [Apache 2.0](public/licenses/APACHE-2.0.txt).
- The [ONNX Model Zoo FER+ quantized classifier](https://github.com/onnx/models/tree/main/validated/vision/body_analysis/emotion_ferplus) is distributed under [MIT](public/licenses/FERPLUS-MIT.txt).

Designed and developed by HARISH SAI KRISHNAN S.
