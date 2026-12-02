// Preloaded with `--require` (Node also runs it in every worker thread): makes the tesseract.js-core
// files packaging prunes (OCR_TEST_PRUNED) unloadable and unreadable, as they are in app.asar, and
// records each core file the OCR worker asks for (OCR_TEST_REQUESTED_LOG).
import fs from 'node:fs'
import Module, { createRequire } from 'node:module'
import path from 'node:path'

/** The test sets every variable: a missing one fails here rather than pruning nothing. */
function requiredEnv(name: string) {
  const value = process.env[name]
  if (value === undefined || value === '') throw new Error(`The prune hook needs ${name}.`)
  return value
}

function isStringList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

const coreRoot = requiredEnv('OCR_TEST_CORE_ROOT')
const requestedLog = requiredEnv('OCR_TEST_REQUESTED_LOG')
const prunedNames: unknown = JSON.parse(requiredEnv('OCR_TEST_PRUNED'))
if (!isStringList(prunedNames)) throw new Error('OCR_TEST_PRUNED is not a list of file names.')
const pruned = new Set(prunedNames)

type ResolveFilename = (this: unknown, request: string, ...rest: unknown[]) => string

function isResolveFilename(value: unknown): value is ResolveFilename {
  return typeof value === 'function'
}

function missingModule(request: string) {
  return Object.assign(new Error(`Cannot find module '${request}'`), { code: 'MODULE_NOT_FOUND' })
}

function missingFile(file: unknown) {
  return Object.assign(new Error(`ENOENT: no such file or directory, open '${String(file)}'`), {
    code: 'ENOENT',
  })
}

function isPrunedFile(file: unknown) {
  return (
    typeof file === 'string' && path.dirname(file) === coreRoot && pruned.has(path.basename(file))
  )
}

// Module._resolveFilename is Node's internal resolver, untyped, so it is read and replaced by name.
const resolveFilename: unknown = Reflect.get(Module, '_resolveFilename')
if (!isResolveFilename(resolveFilename))
  throw new Error('Module._resolveFilename is not a function.')
Reflect.set(
  Module,
  '_resolveFilename',
  function resolvePrunedAware(this: unknown, request: string, ...rest: unknown[]) {
    const resolved = Reflect.apply(resolveFilename, this, [request, ...rest])
    if (typeof resolved !== 'string' || path.dirname(resolved) !== coreRoot) return resolved
    fs.appendFileSync(requestedLog, `${path.basename(resolved)}\n`)
    if (pruned.has(path.basename(resolved))) throw missingModule(request)
    return resolved
  },
)

// The cores read the .wasm beside them through fs.
const { readFileSync, readFile } = fs
Reflect.set(fs, 'readFileSync', (file: unknown, ...rest: unknown[]): unknown => {
  if (isPrunedFile(file)) throw missingFile(file)
  return Reflect.apply(readFileSync, fs, [file, ...rest])
})
Reflect.set(fs, 'readFile', (file: unknown, ...rest: unknown[]): unknown => {
  if (!isPrunedFile(file)) return Reflect.apply(readFile, fs, [file, ...rest])
  const callback = rest.at(-1)
  process.nextTick(() => {
    if (typeof callback === 'function') Reflect.apply(callback, undefined, [missingFile(file)])
  })
  return undefined
})
const readFilePromise = fs.promises.readFile
Reflect.set(fs.promises, 'readFile', (file: unknown, ...rest: unknown[]): unknown => {
  if (isPrunedFile(file)) return Promise.reject(missingFile(file))
  return Reflect.apply(readFilePromise, fs.promises, [file, ...rest])
})

// A CPU without relaxed WASM SIMD.
if (process.env.OCR_TEST_NO_RELAXED_SIMD === '1') {
  const load = createRequire(import.meta.url)
  const id = load.resolve('wasm-feature-detect', {
    paths: [requiredEnv('OCR_TEST_TESSERACT_ROOT')],
  })
  const detect: unknown = load(id)
  const stub = new Module(id)
  stub.exports = { ...(typeof detect === 'object' ? detect : {}), relaxedSimd: async () => false }
  stub.loaded = true
  load.cache[id] = stub
}
