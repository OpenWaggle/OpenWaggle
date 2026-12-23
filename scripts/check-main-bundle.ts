/**
 * The main build's shape: no top-level require of a lazy external, every worker entry and lazy
 * module emitted beside the chunks, a hidden source map for every file, no character that makes V8
 * keep a file two bytes a character, and a startup that loads only the externals it may. Its sizes (the boot shim, what each process loads) are budgets in
 * performance/perf-budgets.json, which the `perf-budgets` step checks; this prints them for
 * reference and fails on none.
 */
import { readFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import {
  lazyModuleStartupFailures,
  MAIN_LAZY_MODULE_FILES,
  mainLazyModuleFailures,
  sharedModuleCopyFailures,
} from './main-bundle-lazy-modules'
import { MAIN_WORKER_FILES, mainWorkerEntryFailures } from './main-bundle-worker-entries'
import { MAIN_PROCESSES, parseMainChunkManifest, processStartupChunks } from './main-bundle-graph'
import { disallowedTopLevelRequires } from './main-bundle-requires'
import {
  probeServerCliEvaluation,
  SERVER_CLI_SOURCES,
  serverCliEvaluationFailures,
} from './main-bundle-server-cli-probe'
import { wideCharacterFailures } from './main-bundle-source-width'
import { probeStartupExternals, startupExternalFailures } from './main-bundle-startup-externals'
import { MAIN_CHUNK_MANIFEST_PATH } from './vite/main-chunk-manifest'

const MAIN_OUT_DIRECTORY = path.resolve('out/main')
const MAIN_BOOT_FILE = 'boot.js'

async function fileBytes(file: string) {
  return (await fs.stat(path.join(MAIN_OUT_DIRECTORY, file))).size
}

/**
 * The boot shim and every main chunk have their hidden source map (electron.vite.config.ts): the bundle is minified, so
 * a field stack trace is `index.js:1:<column>` and only the map turns it back into source lines.
 */
async function missingSourceMaps(files: readonly string[]) {
  const missing: string[] = []
  for (const file of files) {
    const map = path.join(MAIN_OUT_DIRECTORY, `${file}.map`)
    const exists = await fs.stat(map).then(
      () => true,
      () => false,
    )
    if (!exists) {
      missing.push(`out/main/${file}.map is missing; the main build must emit hidden source maps.`)
    }
  }
  return missing
}

async function topLevelRequireFailures(files: readonly string[]) {
  const failures: string[] = []
  for (const file of files) {
    const source = await fs.readFile(path.join(MAIN_OUT_DIRECTORY, file), 'utf8')
    const disallowed = disallowedTopLevelRequires(source)
    if (disallowed.length > 0) {
      failures.push(
        `out/main/${file} requires ${disallowed.join(', ')} at its top level; import them where they are used, ` +
          'or route them through scripts/vite/lazy-external-requires.ts.',
      )
    }
  }
  return failures
}

async function main() {
  const manifest = parseMainChunkManifest(
    JSON.parse(await fs.readFile(path.join(MAIN_OUT_DIRECTORY, MAIN_CHUNK_MANIFEST_PATH), 'utf8')),
  )
  const chunkFiles = manifest.map((entry) => entry.file)
  const emittedFiles = new Set(await fs.readdir(MAIN_OUT_DIRECTORY))
  const failures = mainWorkerEntryFailures({
    emitted: emittedFiles,
    chunks: chunkFiles,
    read: (file) => readFileSync(path.join(MAIN_OUT_DIRECTORY, file), 'utf8'),
  })
  const lazyModuleBuild = {
    emitted: emittedFiles,
    chunks: manifest,
    read: (file: string) => readFileSync(path.join(MAIN_OUT_DIRECTORY, file), 'utf8'),
  }
  failures.push(
    ...mainLazyModuleFailures(lazyModuleBuild),
    ...sharedModuleCopyFailures(lazyModuleBuild),
  )
  const presentWorkerFiles = [...MAIN_WORKER_FILES, ...MAIN_LAZY_MODULE_FILES].filter((file) =>
    emittedFiles.has(file),
  )
  // What a process keeps loaded for its whole life: the main chunks and the lazy modules.
  for (const file of [
    ...chunkFiles,
    ...MAIN_LAZY_MODULE_FILES.filter((f) => emittedFiles.has(f)),
  ]) {
    failures.push(
      ...wideCharacterFailures(file, readFileSync(path.join(MAIN_OUT_DIRECTORY, file), 'utf8')),
    )
  }
  failures.push(...(await topLevelRequireFailures([MAIN_BOOT_FILE, ...chunkFiles])))
  failures.push(
    ...(await missingSourceMaps([MAIN_BOOT_FILE, ...chunkFiles, ...presentWorkerFiles])),
  )
  const bootBytes = await fileBytes(MAIN_BOOT_FILE)
  const lines = [
    `${MAIN_BOOT_FILE}: ${String(bootBytes)} bytes`,
    `${String(manifest.length)} main chunks`,
  ]
  for (const file of MAIN_LAZY_MODULE_FILES.filter((name) => emittedFiles.has(name))) {
    lines.push(`${file}: ${String(await fileBytes(file))} bytes, loaded on first use`)
  }
  // Where a require sits is not when it runs: run the bundle's startup and see what it loads.
  const entry = manifest.find((chunk) => chunk.isEntry)
  if (entry) {
    const probed = probeStartupExternals(path.join(MAIN_OUT_DIRECTORY, entry.file))
    failures.push(...startupExternalFailures(probed), ...lazyModuleStartupFailures(probed))
    lines.push(
      ...probed.map(
        (result) =>
          `startup of ${result.argv.join(' ')}: loads ${[...result.loaded, ...result.files].join(', ') || 'nothing external'}`,
      ),
    )
  }
  // The server CLI commands are inlined, and only their import() keeps a start from running them.
  const serverCli = probeServerCliEvaluation(MAIN_OUT_DIRECTORY)
  failures.push(...serverCliEvaluationFailures(serverCli.runs))
  lines.push(
    ...(serverCli.skipped === null ? [] : [serverCli.skipped]),
    ...serverCli.runs.map(
      (run) =>
        `${run.label}: evaluates ${String(run.evaluated.length)} source modules, ` +
        `${String(run.evaluated.filter((source) => source.startsWith(SERVER_CLI_SOURCES)).length)} of the server CLI`,
    ),
  )
  for (const startup of MAIN_PROCESSES) {
    const chunks = processStartupChunks(manifest, startup.startupModules)
    const sizes = await Promise.all(chunks.map(fileBytes))
    const bytes = sizes.reduce((total, size) => total + size, 0)
    lines.push(
      `${startup.label}: ${String(bytes)} bytes in ${String(chunks.length)} chunks at startup (${startup.metric})`,
    )
  }
  process.stdout.write(`${lines.join('\n')}\n`)
  if (failures.length > 0) throw new Error(failures.join('\n'))
}

void main().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
