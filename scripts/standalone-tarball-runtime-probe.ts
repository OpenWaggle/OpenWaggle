/**
 * Runs inside an extracted standalone Host tarball, on its bundled Node, started by path by
 * `scripts/standalone-tarball-probe.ts` (Node strips the types). Two modes:
 *
 *   resolve <root> <required packages JSON>
 *     Every required root resolves from `app/`: `require.resolve`, or Node's ESM lookup of its
 *     `package.json` for a package whose `exports` has no `require` condition.
 *   runtime <root> <expected Node version> <required packages JSON>
 *     The above, then the bundled Node's version, better-sqlite3, node-pty, sharp,
 *     onnxruntime-node and a lazy main module load from `app/`.
 *
 * Dependency-free: it runs from a checkout with no install, against the tarball's `node_modules`.
 */
import fs from 'node:fs'
import * as nodeModule from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { isInvokedDirectly } from './support/direct-invocation.ts'

const MODE_ARG = 2
const PTY_TIMEOUT_MS = 15_000
const PTY_MARKER = 'host-pty-ok'
const SQL_SUM = 2
const PTY_COLUMNS = 80
const PTY_ROWS = 24
const RGBA_CHANNELS = 4

type AnyFunction = (...args: readonly unknown[]) => unknown
type AnyConstructor = new (...args: readonly unknown[]) => unknown

function isFunction(value: unknown): value is AnyFunction {
  return typeof value === 'function'
}

function isConstructor(value: unknown): value is AnyConstructor {
  return typeof value === 'function'
}

function member(target: unknown, key: string) {
  if ((typeof target !== 'object' || target === null) && typeof target !== 'function') {
    return undefined
  }
  const value: unknown = Reflect.get(target, key)
  return value
}

function invoke(target: unknown, method: string, args: readonly unknown[] = []) {
  const fn = member(target, method)
  if (!isFunction(fn)) throw new Error(`${method} is not a method of the loaded module.`)
  return fn.apply(target, [...args])
}

function parsePackages(json: string | undefined) {
  const parsed: unknown = JSON.parse(json ?? 'null')
  if (!Array.isArray(parsed) || !parsed.every((name) => typeof name === 'string')) {
    throw new Error('The required packages argument must be a JSON array of names.')
  }
  const names: readonly string[] = parsed.filter((name) => typeof name === 'string')
  return names
}

function appLoader(rootDirectory: string) {
  const appPackageJson = path.join(rootDirectory, 'app', 'package.json')
  return { appPackageJson, appRequire: nodeModule.createRequire(appPackageJson) }
}

/**
 * Node's ESM lookup of a package's `package.json` (`module.findPackageJSON`, Node 22.14+), for a
 * package whose `exports` has no `require` condition. Bun, which runs this probe's tests, lacks it.
 */
function findPackageJson(name: string, appPackageJson: string) {
  const find = member(nodeModule, 'findPackageJSON')
  if (!isFunction(find)) return undefined
  return find(name, pathToFileURL(appPackageJson))
}

/** The packages of `names` that cannot be resolved from `<root>/app`, each with its error code. */
export function unresolvedPackages(rootDirectory: string, names: readonly string[]) {
  const { appPackageJson, appRequire } = appLoader(rootDirectory)
  const unresolved: string[] = []
  for (const name of names) {
    try {
      appRequire.resolve(name)
    } catch (requireError) {
      try {
        if (findPackageJson(name, appPackageJson) === undefined) throw requireError
      } catch (error) {
        const code = member(error, 'code')
        unresolved.push(`${name} (${typeof code === 'string' ? code : String(error)})`)
      }
    }
  }
  return unresolved
}

function probeSqlite(load: (id: string) => unknown) {
  const Database = load('better-sqlite3')
  if (!isConstructor(Database)) throw new Error('better-sqlite3 did not export a constructor.')
  const database = new Database(':memory:')
  const row = invoke(invoke(database, 'prepare', ['SELECT 1 + 1 AS sum']), 'get')
  invoke(database, 'close')
  if (member(row, 'sum') !== SQL_SUM) throw new Error('better-sqlite3 returned a wrong result.')
}

function probePty(load: (id: string) => unknown, cwd: string) {
  const pty = load('node-pty')
  const terminal = invoke(pty, 'spawn', [
    '/bin/sh',
    ['-c', `printf ${PTY_MARKER}`],
    { cols: PTY_COLUMNS, rows: PTY_ROWS, cwd, env: process.env },
  ])
  return new Promise<void>((resolve, reject) => {
    let output = ''
    const timer = setTimeout(() => {
      reject(new Error('node-pty did not finish its probe command in time.'))
    }, PTY_TIMEOUT_MS)
    invoke(terminal, 'onData', [
      (chunk: unknown) => {
        output += String(chunk)
      },
    ])
    invoke(terminal, 'onExit', [
      (event: unknown) => {
        clearTimeout(timer)
        const exitCode = member(event, 'exitCode')
        if (exitCode !== 0) {
          reject(new Error(`node-pty's command exited with ${String(exitCode)}.`))
          return
        }
        if (!output.includes(PTY_MARKER)) {
          reject(new Error(`node-pty printed ${output}.`))
          return
        }
        resolve()
      },
    ])
  })
}

async function probeSharp(load: (id: string) => unknown) {
  const sharp = load('sharp')
  if (!isFunction(sharp)) throw new Error('sharp did not export a function.')
  const create = {
    width: 1,
    height: 1,
    channels: RGBA_CHANNELS,
    background: { r: 0, g: 0, b: 0, alpha: 1 },
  }
  const png: unknown = await invoke(invoke(sharp({ create }), 'png'), 'toBuffer')
  const metadata: unknown = await invoke(sharp(png), 'metadata')
  if (member(metadata, 'format') !== 'png') throw new Error('sharp did not read back its PNG.')
}

async function runtimeProbe(rootDirectory: string, expectedNodeVersion: string | undefined) {
  if (process.versions.node !== expectedNodeVersion) {
    throw new Error(
      `Expected bundled Node ${String(expectedNodeVersion)}, got ${process.versions.node}.`,
    )
  }
  const { appRequire } = appLoader(rootDirectory)
  const load = (id: string) => {
    const loaded: unknown = appRequire(id)
    return loaded
  }
  probeSqlite(load)
  await probePty(load, rootDirectory)
  await probeSharp(load)
  if (!isFunction(member(load('onnxruntime-node'), 'InferenceSession'))) {
    throw new Error('onnxruntime-node did not export InferenceSession.')
  }
  const lazyModule = path.join(rootDirectory, 'app', 'out', 'main', 'jiti-module.js')
  if (!fs.existsSync(lazyModule)) throw new Error(`Missing lazy module ${lazyModule}.`)
  load(lazyModule)
}

async function main() {
  const [mode, rootDirectory, ...rest] = process.argv.slice(MODE_ARG)
  if ((mode !== 'resolve' && mode !== 'runtime') || rootDirectory === undefined) {
    throw new Error('Usage: standalone-tarball-runtime-probe.ts resolve|runtime <root> …')
  }
  const packages = parsePackages(mode === 'resolve' ? rest[0] : rest[1])
  const unresolved = unresolvedPackages(rootDirectory, packages)
  if (unresolved.length > 0) {
    throw new Error(`Not resolvable from app/: ${unresolved.join(', ')}`)
  }
  if (mode === 'runtime') await runtimeProbe(rootDirectory, rest[0])
  console.log(JSON.stringify({ mode, resolved: packages.length }))
}

if (isInvokedDirectly(import.meta.url)) {
  void main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
