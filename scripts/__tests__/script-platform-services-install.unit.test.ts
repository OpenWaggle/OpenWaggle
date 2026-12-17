import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * A script that runs in a process of its own and loads main-process code that reads the platform
 * services (ADR 0083) must install them: without a composition root, `platformPath()` and
 * `runPlatformEffect` throw, as the QA launcher's shutdown did (PR #635 QA D1). A script entry is
 * a script no other script imports; a module another script imports is checked through it. A test
 * fixture that a test builds or starts by path (`fixtures/`) is a process of its own too: the
 * Windows detached-process fixture ran the headless launcher without them (PR #635 CI).
 */
const ROOT = path.resolve(import.meta.dirname, '..', '..')
const SCRIPTS = path.join(ROOT, 'scripts')
const TEST_FIXTURES = path.join(ROOT, 'tests', 'fixtures')
const PLATFORM_SERVICES = path.join(ROOT, 'src', 'main', 'platform', 'platform-services.ts')
const INSTALL = path.join(ROOT, 'src', 'main', 'install-node-platform-services.ts')
const SOURCE_EXTENSIONS = ['.ts', '.mts', '.tsx']
/** Not script processes: build plugins run inside Vite, and tests and their support in Vitest. */
const NOT_SCRIPT_PROCESSES = ['vite', 'test-support', '__tests__']
/**
 * Vite plugins hand a script build settings and file names; a script that imports one for those
 * runs no main code through it, so the walk does not follow them.
 */
const VITE_PLUGINS = path.join(SCRIPTS, 'vite')
const IMPORT_PATTERN =
  /(?:^|[;\s])(?:import|export)\s+(?:type\s+)?(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/gu

function sourceFiles(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name)
    if (entry.isDirectory()) return sourceFiles(file)
    return SOURCE_EXTENSIONS.includes(path.extname(entry.name)) ? [file] : []
  })
}

/** Whether `file` runs as a process of its own rather than inside Vite or Vitest. */
function isScriptProcess(file: string) {
  const folders = path.relative(ROOT, path.dirname(file)).split(path.sep)
  if (folders.includes('fixtures')) return true
  return (
    !folders.some((folder) => NOT_SCRIPT_PROCESSES.includes(folder)) &&
    !/\.test(?:-harness)?\.m?ts$/u.test(file)
  )
}

function resolveImport(from: string, specifier: string) {
  const base = specifier.startsWith('@shared/')
    ? path.join(ROOT, 'src', 'shared', specifier.slice('@shared/'.length))
    : specifier.startsWith('.')
      ? path.resolve(path.dirname(from), specifier)
      : null
  if (base === null) return null
  const withoutJs = base.replace(/\.m?js$/u, '')
  const candidates = [
    base,
    ...SOURCE_EXTENSIONS.map((extension) => `${withoutJs}${extension}`),
    path.join(base, 'index.ts'),
  ]
  return candidates.find((candidate) => fs.statSync(candidate, { throwIfNoEntry: false })?.isFile())
}

/** The type-only imports are left out: they load nothing at run time. */
function runtimeImports(file: string) {
  const text = fs.readFileSync(file, 'utf8')
  const imports: string[] = []
  for (const match of text.matchAll(IMPORT_PATTERN)) {
    if (/^\s*(?:import|export)\s+type\s/u.test(match[0].replace(/^[;\s]+/u, ''))) continue
    const resolved = resolveImport(file, match[1] ?? match[2] ?? '')
    if (resolved) imports.push(resolved)
  }
  return imports
}

const importsByFile = new Map<string, readonly string[]>()
function importsOf(file: string) {
  let imports = importsByFile.get(file)
  if (!imports) {
    imports = runtimeImports(file)
    importsByFile.set(file, imports)
  }
  return imports
}

function reaches(entry: string, target: string) {
  const seen = new Set<string>()
  const pending = [entry]
  while (pending.length > 0) {
    const file = pending.pop()
    if (file === undefined || seen.has(file)) continue
    if (file === target) return true
    seen.add(file)
    if (file.startsWith(`${VITE_PLUGINS}${path.sep}`)) continue
    pending.push(...importsOf(file))
  }
  return false
}

/** A fixture may build the services itself and hand them to `installPlatformServices`. */
function installsItself(file: string) {
  return fs.readFileSync(file, 'utf8').includes('installPlatformServices(')
}

/**
 * Script entries that reach the platform services and never load the module that installs them.
 * The install may come through a script module the entry imports (the QA shutdown does it for
 * every launcher that stops a Host). A module a test imports runs under Vitest's setup, which
 * installs them.
 */
function scriptsMissingTheInstall(files: readonly string[]) {
  const imported = new Set(files.flatMap((file) => importsOf(file)))
  return files
    .filter(isScriptProcess)
    .filter((file) => !imported.has(file))
    .filter((file) => reaches(file, PLATFORM_SERVICES))
    .filter((file) => !reaches(file, INSTALL) && !installsItself(file))
    .map((file) => path.relative(ROOT, file))
}

describe('script processes and the platform services', () => {
  it('installs them in every script entry that loads main code reading them', () => {
    expect(
      scriptsMissingTheInstall([...sourceFiles(SCRIPTS), ...sourceFiles(TEST_FIXTURES)]),
    ).toEqual([])
  })

  it('finds a script run by path that reaches them without installing them', () => {
    const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'ow-platform-services-scan-'))
    try {
      const entry = path.join(fixture, 'echo-client.ts')
      const services = path.relative(fixture, PLATFORM_SERVICES).replace(/\.ts$/u, '')
      fs.writeFileSync(entry, `import { platformPath } from '${services}'\nplatformPath()\n`)
      expect(scriptsMissingTheInstall([entry])).toEqual([path.relative(ROOT, entry)])
    } finally {
      fs.rmSync(fixture, { recursive: true, force: true })
    }
  })
})
