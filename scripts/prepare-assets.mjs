import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

const destination = 'public/ai-assets/v1'
const models = [
  {
    name: 'efficientdet_lite0_uint8.tflite',
    url: 'https://storage.googleapis.com/mediapipe-tasks/object_detector/efficientdet_lite0_uint8.tflite',
    sha256: '2e04c53bfeac0ac2a30c057c7e2a777594ce39baaac35a92f74fb1e8c4fc4e0b',
  },
  {
    name: 'face_landmarker.task',
    url: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
    sha256: '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff',
  },
  {
    name: 'emotion-ferplus-12-int8.onnx',
    url: 'https://media.githubusercontent.com/media/onnx/models/4c46cd00fbdb7cd30b6c1c17ab54f2e1f4f7b177/validated/vision/body_analysis/emotion_ferplus/model/emotion-ferplus-12-int8.onnx',
    sha256: '3e47195d79e9593294df9e81a6d296a1e10969b68a717284081c29493a0ff5f1',
  },
]

await mkdir(destination, { recursive: true })

async function prepareModel({ name, url, sha256 }) {
  const path = join(destination, name)
  const existing = await readFile(path).catch(() => null)
  const verify = (file) => createHash('sha256').update(file).digest('hex') === sha256
  if (existing && verify(existing)) return
  console.log('Downloading ' + name)
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) })
  if (!response.ok) throw new Error(name + ' download failed with HTTP ' + response.status)
  const data = Buffer.from(await response.arrayBuffer())
  if (!verify(data)) throw new Error('Checksum mismatch for ' + name)
  await replaceFile(path, data)
}

async function replaceFile(path, data) {
  const temporary = path + '.' + process.pid + '.tmp'
  try {
    await writeFile(temporary, data)
    await rename(temporary, path)
  } finally {
    await rm(temporary, { force: true })
  }
}

const mediaPipeFiles = ['vision_wasm_internal.js', 'vision_wasm_internal.wasm', 'vision_wasm_nosimd_internal.js', 'vision_wasm_nosimd_internal.wasm']
const ortFiles = ['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs']
async function copyRuntime(packagePath, files, folder) {
  const target = join(destination, folder)
  await mkdir(target, { recursive: true })
  await Promise.all(files.map(async (file) => {
    const path = join(target, file)
    const [source, existing] = await Promise.all([
      readFile(join('node_modules', packagePath, file)),
      readFile(path).catch(() => null),
    ])
    if (!existing?.equals(source)) await replaceFile(path, source)
  }))
}

await Promise.all([
  ...models.map(prepareModel),
  copyRuntime('@mediapipe/tasks-vision/wasm', mediaPipeFiles, 'mediapipe'),
  copyRuntime('onnxruntime-web/dist', ortFiles, 'ort'),
])
