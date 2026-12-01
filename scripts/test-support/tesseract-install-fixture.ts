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
}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-tesseract-'))
  fixtureDirectories.push(root)
  const write = (file: string, content: string) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), content)
  }
  const emptyModule = 'module.exports = {}'
  write('node_modules/tesseract.js/src/index.js', emptyModule)
  write('node_modules/tesseract.js/src/worker-script/index.js', emptyModule)
  write('node_modules/tesseract.js/src/worker-script/node/gunzip.js', emptyModule)
  write('node_modules/tesseract.js/src/worker-script/node/cache.js', emptyModule)
  write('node_modules/wasm-feature-detect/index.js', emptyModule)
  for (const core of TESSERACT_CORE_FILES) {
    if (core === options.missingCore) continue
    const factory = core === options.notACore ? emptyModule : 'module.exports = () => undefined'
    write(`node_modules/tesseract.js-core/${core}`, factory)
  }
  return path.join(root, 'node_modules/tesseract.js/src/index.js')
}
