import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * A script that runs in a process of its own and loads main-process code that reads the platform
 * services (ADR 0083) must install them: without a composition root, `platformPath()` and
 * `runPlatformEffect` throw, as the QA launcher's shutdown did (PR #635 QA D1) and the Windows
 * detached-process fixture did (PR #635 CI).
 *
 * A script entry is a file something runs as a process: a package.json script or a workflow names
 * it, some file starts it by path (a quoted file name outside an import: `spawn`, `fork`, a build of
 * a fixture), or it checks `import.meta.main`. Whether another file imports it does not matter: a
 * test that imports a script to check a helper does not make it a library.
 */
const ROOT = path.resolve(import.meta.dirname, '..', '..')
const SCRIPTS = path.join(ROOT, 'scripts')
const PLATFORM_SERVICES = path.join(ROOT, 'src', 'main', 'platform', 'platform-services.ts')
const INSTALL = path.join(ROOT, 'src', 'main', 'install-node-platform-services.ts')
const SOURCE_EXTENSIONS = ['.ts', '.mts', '.tsx']
/** Where a file that starts another by path may live. */
const STARTER_ROOTS = ['scripts', 'src', 'tests', 'packages', '.github'].map((folder) =>
  path.join(ROOT, folder),
)
const TEXT_EXTENSIONS = [...SOURCE_EXTENSIONS, '.yml', '.yaml', '.json', '.sh', '.ps1']
/**
 * Vite plugins hand a script build settings and file names; a script that imports one for those
 * runs no main code through it, so the walk does not follow them.
 */
const VITE_PLUGINS = path.join(SCRIPTS, 'vite')
const IMPORT_PATTERN =
  /(?:^|[;\s])(?:import|export)\s+(?:type\s+)?(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/gu
/** A quoted string that ends in a source file name: a path something may start. */
const QUOTED_SOURCE_NAME = /['"`]([^'"`\s]*?[\w.-]+\.m?ts)['"`]/gu
const SOURCE_NAME_TOKEN = /[\w./-]+\.m?ts\b/gu
const IMPORT_LINE = /^\s*(?:import|export)\s|\bimport\(\s*['"]/u
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*)/u

function filesUnder(directory: string, extensions: readonly string[]): string[] {
  if (!fs.existsSync(directory)) return []
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      return entry.name === 'node_modules' || entry.name === 'dist'
        ? []
        : filesUnder(file, extensions)
    }
    return extensions.includes(path.extname(entry.name)) ? [file] : []
  })
}

/** The source without its comment lines, so an import named in a comment loads nothing. */
function codeLines(text: string) {
  return text.split('\n').filter((line) => !COMMENT_LINE.test(line))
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

/** The file names package.json scripts, workflows and by-path starts run. */
function startedNames() {
  const names = new Set<string>()
  const packageScripts: unknown = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'),
  ).scripts
  for (const command of Object.values(packageScripts ?? {})) {
    for (const token of String(command).match(SOURCE_NAME_TOKEN) ?? []) {
      names.add(path.basename(token))
    }
  }
  for (const file of STARTER_ROOTS.flatMap((root) => filesUnder(root, TEXT_EXTENSIONS))) {
    for (const line of codeLines(fs.readFileSync(file, 'utf8'))) {
      if (IMPORT_LINE.test(line)) continue
      for (const match of line.matchAll(QUOTED_SOURCE_NAME)) {
        names.add(path.basename(match[1] ?? ''))
      }
      if (file.endsWith('.yml') || file.endsWith('.yaml')) {
        for (const token of line.match(SOURCE_NAME_TOKEN) ?? []) names.add(path.basename(token))
      }
    }
  }
  return names
}

/** A scan of script entries, reading `overrides[file]` instead of the file where one is given. */
function platformServicesScan(overrides: Readonly<Record<string, string>> = {}) {
  const read = (file: string) => overrides[file] ?? fs.readFileSync(file, 'utf8')
  const importsByFile = new Map<string, readonly string[]>()

  /** The type-only imports are left out: they load nothing at run time. */
  function importsOf(file: string) {
    const known = importsByFile.get(file)
    if (known) return known
    const imports: string[] = []
    for (const match of codeLines(read(file)).join('\n').matchAll(IMPORT_PATTERN)) {
      if (/^\s*(?:import|export)\s+type\s/u.test(match[0].replace(/^[;\s]+/u, ''))) continue
      const resolved = resolveImport(file, match[1] ?? match[2] ?? '')
      if (resolved) imports.push(resolved)
    }
    importsByFile.set(file, imports)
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

  /** The file's code, its comment lines left out: a comment neither installs nor runs anything. */
  const code = (file: string) => codeLines(read(file)).join('\n')

  /**
   * Whether a by-path start of this file's name means this file: a script, or a fixture anywhere.
   * A main-process module that a test or a check names by file runs inside the main process,
   * whose composition root installs the services.
   */
  const startable = (file: string) =>
    file.startsWith(`${SCRIPTS}${path.sep}`) ||
    path.relative(ROOT, file).split(path.sep).includes('fixtures')

  /** A fixture may build the services itself and hand them to `installPlatformServices`. */
  const installsItself = (file: string) => code(file).includes('installPlatformServices(')

  /**
   * The entries among `files` (named by `started`, or checking `import.meta.main`) that reach the
   * platform services and never load the module that installs them. The install may come through
   * a module the entry imports (the QA shutdown does it for every launcher that stops a Host).
   */
  return (files: readonly string[], started: ReadonlySet<string>) =>
    files
      .filter(
        (file) =>
          (startable(file) && started.has(path.basename(file))) ||
          code(file).includes('import.meta.main'),
      )
      .filter((file) => !/\.test\.m?tsx?$/u.test(file))
      .filter((file) => reaches(file, PLATFORM_SERVICES))
      .filter((file) => !reaches(file, INSTALL) && !installsItself(file))
      .map((file) => path.relative(ROOT, file))
}

/**
 * Every source file under the roots a by-path start is looked for in: scripts, and anywhere else a
 * process fixture or an `import.meta.main` entry may live.
 */
const SCANNED = STARTER_ROOTS.flatMap((root) => filesUnder(root, SOURCE_EXTENSIONS))
const STARTED = startedNames()

describe('script processes and the platform services', () => {
  it('scans every root a by-path start is looked for in, not scripts alone', () => {
    const scannedRoots = STARTER_ROOTS.filter((root) =>
      SCANNED.some((file) => file.startsWith(`${root}${path.sep}`)),
    )
    expect(scannedRoots.map((root) => path.relative(ROOT, root))).toEqual(
      ['scripts', 'src', 'tests', 'packages', '.github'].filter(
        (folder) => filesUnder(path.join(ROOT, folder), SOURCE_EXTENSIONS).length > 0,
      ),
    )
  })

  it('installs them in every script entry that loads main code reading them', () => {
    expect(platformServicesScan()(SCANNED, STARTED)).toEqual([])
  })

  it('flags a script a test imports, run by package.json, once its install is removed', () => {
    const script = path.join(SCRIPTS, 'prepare-session-embedding-model.ts')
    const withoutInstall = read(script).replace(
      /^import '\.\.\/src\/main\/install-node-platform-services'\n/mu,
      '',
    )
    expect(withoutInstall).not.toBe(read(script))

    expect(platformServicesScan({ [script]: withoutInstall })(SCANNED, STARTED)).toEqual([
      path.relative(ROOT, script),
    ])
  })

  it('flags a file started by path, and reads no import from a comment', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ow-platform-services-scan-'))
    const fixture = path.join(root, 'fixtures')
    fs.mkdirSync(fixture)
    try {
      const entry = path.join(fixture, 'echo-client.ts')
      const services = path.relative(fixture, PLATFORM_SERVICES).replace(/\.ts$/u, '')
      const install = path.relative(fixture, INSTALL).replace(/\.ts$/u, '')
      fs.writeFileSync(
        entry,
        `// import '${install}'\nimport { platformPath } from '${services}'\nplatformPath()\n`,
      )
      expect(platformServicesScan()([entry], new Set(['echo-client.ts']))).toEqual([
        path.relative(ROOT, entry),
      ])
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it('counts neither an install nor an import.meta.main check that a comment names', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ow-platform-services-scan-'))
    const fixture = path.join(root, 'fixtures')
    fs.mkdirSync(fixture)
    try {
      const services = path.relative(fixture, PLATFORM_SERVICES).replace(/\.ts$/u, '')
      const reads = `import { platformPath } from '${services}'\nplatformPath()\n`
      const started = path.join(fixture, 'started.ts')
      fs.writeFileSync(started, `// installPlatformServices(layer) is left to the caller\n${reads}`)
      const library = path.join(fixture, 'library.ts')
      fs.writeFileSync(library, `// Not run with import.meta.main; a caller imports it.\n${reads}`)

      expect(platformServicesScan()([started, library], new Set(['started.ts']))).toEqual([
        path.relative(ROOT, started),
      ])
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
})

function read(file: string) {
  return fs.readFileSync(file, 'utf8')
}
