import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const TESSERACT_CORE_FILES = [
  'tesseract-core.js',
  'tesseract-core-lstm.js',
  'tesseract-core-simd.js',
  'tesseract-core-simd-lstm.js',
  'tesseract-core-relaxedsimd.js',
  'tesseract-core-relaxedsimd-lstm.js',
]
/**
 * Stands in for tesseract.js 7.0.0's `src/worker-script`: answers the `load` job the way it does,
 * through the adapter's `getCore`, then starts the core without catching a failed start
 * (`load` in its `index.js`), so that failure surfaces only as the worker's unhandled rejection.
 */
const WORKER_SCRIPT = `
let adapter
exports.setAdapter = (value) => { adapter = value }
exports.dispatchHandlers = (packet, send) => {
  const reply = (status, data) => send({ ...packet, payload: undefined, status, data })
  adapter.getCore(packet.payload.options.lstmOnly, undefined, { progress() {} }).then(
    (Core) => {
      if (typeof Core !== 'function') return reply('reject', 'not a core')
      Core({}).then(() => reply('resolve', { loaded: true }))
    },
    (error) => reply('reject', String(error)),
  )
}
`
const SILENT_WORKER_SCRIPT = 'exports.setAdapter = () => {}\nexports.dispatchHandlers = () => {}'
const WORKING_CORE = 'module.exports = async () => ({})'
const FAILING_CORE =
  "module.exports = () => Promise.reject(new Error('The core WASM failed to start.'))"
const fixtureDirectories: string[] = []

export function removeTesseractFixtures() {
  for (const directory of fixtureDirectories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true })
  }
}

/** A tesseract.js install the probe loads from; returns its main module, as `resolve` would. */
export function tesseractFixture(options: {
  readonly missingCore?: string
  readonly notACore?: string
  /** A core whose start rejects, as a missing or corrupt `.wasm` makes it. */
  readonly failingCore?: string
  /** A non-core file to leave out, relative to `node_modules`. */
  readonly missingFile?: string
  /** The worker script never answers a job. */
  readonly silentWorker?: boolean
}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-tesseract-'))
  fixtureDirectories.push(root)
  const write = (file: string, content: string) => {
    if (file === `node_modules/${options.missingFile}`) return
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), content)
  }
  const emptyModule = 'module.exports = {}'
  write('node_modules/tesseract.js/src/index.js', emptyModule)
  write(
    'node_modules/tesseract.js/src/worker-script/index.js',
    options.silentWorker === true ? SILENT_WORKER_SCRIPT : WORKER_SCRIPT,
  )
  write('node_modules/tesseract.js/src/worker-script/node/gunzip.js', emptyModule)
  write('node_modules/tesseract.js/src/worker-script/node/cache.js', emptyModule)
  write('node_modules/wasm-feature-detect/index.js', 'exports.relaxedSimd = async () => true')
  for (const core of TESSERACT_CORE_FILES) {
    if (core === options.missingCore) continue
    const factory = new Map([
      [options.notACore, emptyModule],
      [options.failingCore, FAILING_CORE],
    ]).get(core)
    write(`node_modules/tesseract.js-core/${core}`, factory ?? WORKING_CORE)
  }
  return path.join(root, 'node_modules/tesseract.js/src/index.js')
}
