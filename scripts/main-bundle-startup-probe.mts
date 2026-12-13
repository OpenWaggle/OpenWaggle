/**
 * The process `probeStartupExternals` (main-bundle-startup-externals.ts) starts once per argument
 * vector: `node main-bundle-startup-probe.ts <bundle> <electron exports JSON> ...argv`. It replaces
 * every external package with a stub that records its name, records the files beside the bundle it
 * requires by path (its lazy modules), requires the bundle with `argv` as its arguments, and prints
 * `{ loaded, files, error }` as its last line.
 *
 * Node runs this file by path with its types stripped, so it imports only Node built-ins.
 */
import Module, { builtinModules, createRequire } from 'node:module'
import path from 'node:path'

const FIRST_ARGUMENT_INDEX = 2
const ERROR_TEXT_LIMIT = 1000

type Loader = (this: unknown, request: string, ...rest: readonly unknown[]) => unknown

function isLoader(value: unknown): value is Loader {
  return typeof value === 'function'
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string')
}

const [bundle, electronExports, ...argv] = process.argv.slice(FIRST_ARGUMENT_INDEX)
if (bundle === undefined || electronExports === undefined) {
  throw new Error('Usage: main-bundle-startup-probe.mts <bundle> <electron exports JSON> ...argv')
}
const electronKeys: unknown = JSON.parse(electronExports)
if (!isStringArray(electronKeys)) throw new Error('The Electron exports are not a string array.')

const loaded: string[] = []
const files: string[] = []
const bundleDirectory = path.dirname(bundle)

/** Answers every property read, call and construction with itself, so any use of a stub works. */
const value: object = new Proxy(function stub() {}, {
  get(_target, key) {
    if (key === 'then') return undefined
    if (key === Symbol.toPrimitive) return () => ''
    if (key === Symbol.iterator) return function* empty() {}
    return value
  },
  apply: () => value,
  construct: () => value,
})

/** A module whose named exports are `keys`, so `__toESM(require(name))` copies each of them. */
function moduleStub(keys: readonly string[]) {
  return new Proxy(
    {},
    {
      get: (_target, key) => (key === 'then' || key === '__esModule' ? undefined : value),
      ownKeys: () => [...keys],
      getOwnPropertyDescriptor: (_target, key) =>
        typeof key === 'string' && keys.includes(key)
          ? { configurable: true, enumerable: true, writable: true, value }
          : undefined,
    },
  )
}

function packageName(request: string) {
  const parts = request.split('/')
  return request.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] ?? request)
}

// `Module._load` is the CommonJS loader every `require()` goes through; @types/node leaves it out.
const load: unknown = Reflect.get(Module, '_load')
if (!isLoader(load)) throw new Error('node:module has no _load.')
Reflect.set(Module, '_load', function loadOrStub(this: unknown, request: string, ...rest) {
  if (path.isAbsolute(request) && request !== bundle && path.dirname(request) === bundleDirectory) {
    const name = path.basename(request)
    if (!files.includes(name)) files.push(name)
  }
  if (
    request.startsWith('node:') ||
    builtinModules.includes(request) ||
    request.startsWith('.') ||
    path.isAbsolute(request)
  ) {
    return load.call(this, request, ...rest)
  }
  const name = packageName(request)
  if (!loaded.includes(name)) loaded.push(name)
  return moduleStub(name === 'electron' ? electronKeys : [])
} satisfies Loader)

Reflect.set(process, 'resourcesPath', path.dirname(bundle))
process.argv = [process.argv[0] ?? process.execPath, bundle, ...argv]
let error: string | null = null
try {
  createRequire(import.meta.url)(bundle)
} catch (thrown) {
  const stack = thrown instanceof Error ? thrown.stack : undefined
  error = (stack === undefined || stack === '' ? String(thrown) : stack).slice(0, ERROR_TEXT_LIMIT)
}
process.stdout.write(`${JSON.stringify({ loaded, files, error })}\n`)
process.exit(0)
