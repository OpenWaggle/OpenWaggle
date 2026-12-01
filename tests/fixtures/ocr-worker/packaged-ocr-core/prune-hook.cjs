// Preloaded with `--require` (Node also runs it in every worker thread): makes the tesseract.js-core
// files packaging prunes (OCR_TEST_PRUNED) unloadable and unreadable, as they are in app.asar, and
// records each core file the OCR worker asks for (OCR_TEST_REQUESTED_LOG).
const fs = require('node:fs')
const Module = require('node:module')
const path = require('node:path')

const coreRoot = process.env.OCR_TEST_CORE_ROOT
const pruned = new Set(JSON.parse(process.env.OCR_TEST_PRUNED))

function missingModule(request) {
  return Object.assign(new Error(`Cannot find module '${request}'`), { code: 'MODULE_NOT_FOUND' })
}

function missingFile(file) {
  return Object.assign(new Error(`ENOENT: no such file or directory, open '${file}'`), {
    code: 'ENOENT',
  })
}

function isPrunedFile(file) {
  return (
    typeof file === 'string' && path.dirname(file) === coreRoot && pruned.has(path.basename(file))
  )
}

const resolveFilename = Module._resolveFilename
Module._resolveFilename = function resolvePrunedAware(request, ...rest) {
  const resolved = resolveFilename.call(this, request, ...rest)
  if (path.dirname(resolved) !== coreRoot) return resolved
  fs.appendFileSync(process.env.OCR_TEST_REQUESTED_LOG, `${path.basename(resolved)}\n`)
  if (pruned.has(path.basename(resolved))) throw missingModule(request)
  return resolved
}

// The cores read the .wasm beside them through fs.
const { readFileSync, readFile } = fs
fs.readFileSync = function readFileSyncPrunedAware(file, ...rest) {
  if (isPrunedFile(file)) throw missingFile(file)
  return readFileSync.call(this, file, ...rest)
}
fs.readFile = function readFilePrunedAware(file, ...rest) {
  if (!isPrunedFile(file)) return readFile.call(this, file, ...rest)
  const callback = rest.at(-1)
  process.nextTick(() => callback(missingFile(file)))
}
const readFilePromise = fs.promises.readFile
fs.promises.readFile = function readFilePromisePrunedAware(file, ...rest) {
  if (isPrunedFile(file)) return Promise.reject(missingFile(file))
  return readFilePromise.call(this, file, ...rest)
}

// A CPU without relaxed WASM SIMD.
if (process.env.OCR_TEST_NO_RELAXED_SIMD === '1') {
  const id = require.resolve('wasm-feature-detect', {
    paths: [process.env.OCR_TEST_TESSERACT_ROOT],
  })
  const stub = new Module(id)
  stub.exports = { ...require(id), relaxedSimd: async () => false }
  stub.loaded = true
  require.cache[id] = stub
}
