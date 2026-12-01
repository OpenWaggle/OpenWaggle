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
 * Stands in for tesseract.js's `src/worker-script`: answers the `load` job the way it does, through
 * the adapter's `getCore`, without running a real core.
 */
const WORKER_SCRIPT = `
let adapter
exports.setAdapter = (value) => { adapter = value }
exports.dispatchHandlers = (packet, send) => {
  const reply = (status, data) => send({ ...packet, payload: undefined, status, data })
  adapter.getCore(packet.payload.options.lstmOnly, undefined, { progress() {} }).then(
    (core) => typeof core === 'function' ? reply('resolve', { loaded: true }) : reply('reject', 'not a core'),
    (error) => reply('reject', String(error)),
  )
}
`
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
  /** A non-core file to leave out, relative to `node_modules`. */
  readonly missingFile?: string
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
  write('node_modules/tesseract.js/src/worker-script/index.js', WORKER_SCRIPT)
  write('node_modules/tesseract.js/src/worker-script/node/gunzip.js', emptyModule)
  write('node_modules/tesseract.js/src/worker-script/node/cache.js', emptyModule)
  write('node_modules/wasm-feature-detect/index.js', 'exports.relaxedSimd = async () => true')
  for (const core of TESSERACT_CORE_FILES) {
    if (core === options.missingCore) continue
    const factory = core === options.notACore ? emptyModule : 'module.exports = () => undefined'
    write(`node_modules/tesseract.js-core/${core}`, factory)
  }
  return path.join(root, 'node_modules/tesseract.js/src/index.js')
}
