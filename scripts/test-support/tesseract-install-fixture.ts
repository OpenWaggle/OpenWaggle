import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const FIXTURE_FILES = path.resolve(
  import.meta.dirname,
  '..',
  '..',
  'tests',
  'fixtures',
  'ocr-worker',
  'tesseract-install',
)
/**
 * Stands in for each of tesseract.js's worker modules. The stand-ins are TypeScript files written
 * without type syntax, so each is installed as is under the package file's `.js` name.
 */
const MODULE_FILE = path.join(FIXTURE_FILES, 'module.ts')
/** tesseract.js's manifest, so the package resolves by name. */
const PACKAGE_FILE = path.join(FIXTURE_FILES, 'tesseract.js-package.json')
/** A tesseract.js-core build: a factory that starts the core. */
const CORE_FILE = path.join(FIXTURE_FILES, 'core.ts')

const WORKER_MODULE_FILES = [
  'tesseract.js/src/index.js',
  'tesseract.js/src/worker-script/index.js',
  'tesseract.js/src/worker-script/node/gunzip.js',
  'tesseract.js/src/worker-script/node/cache.js',
  'wasm-feature-detect/index.js',
]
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

/**
 * A tesseract.js install for the probe to load from, with every core, full ones included as in dev;
 * returns its main module, as `resolve('tesseract.js')` would.
 */
export function tesseractFixture(options: {
  readonly missingCore?: string
  readonly notACore?: string
  /** A worker module to leave out, relative to `node_modules`. */
  readonly missingFile?: string
}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-tesseract-'))
  fixtureDirectories.push(root)
  const install = (source: string, file: string) => {
    const target = path.join(root, 'node_modules', file)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.copyFileSync(source, target)
  }
  install(PACKAGE_FILE, 'tesseract.js/package.json')
  for (const file of WORKER_MODULE_FILES) {
    if (file !== options.missingFile) install(MODULE_FILE, file)
  }
  for (const core of TESSERACT_CORE_FILES) {
    if (core === options.missingCore) continue
    install(core === options.notACore ? MODULE_FILE : CORE_FILE, `tesseract.js-core/${core}`)
  }
  return path.join(root, 'node_modules', 'tesseract.js', 'src', 'index.js')
}

/** The root of the install `tesseractEntry` (from `tesseractFixture`) belongs to. */
export function tesseractFixtureRoot(tesseractEntry: string) {
  return path.resolve(tesseractEntry, '..', '..', '..', '..')
}
