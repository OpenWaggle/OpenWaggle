import path from 'node:path'
import { build, type Plugin, type UserConfig } from 'vite'
import { SQLITE_WAL_CHECKPOINT_WORKER_FILE_NAME } from '../../src/main/adapters/sqlite-wal-checkpoint-job'
import { ATTACHMENT_PARSER_WORKER_FILE_NAME } from '../../src/main/utils/attachment-parser-job'
import { HEIC_DECODE_WORKER_FILE_NAME } from '../../src/main/utils/heic-decode-job'
import { BROWSER_PREVIEW_ELEMENT_PICKER_SCRIPT_FILE_NAME } from '../../src/main/adapters/electron/browser-preview/browser-preview-isolated-world-script'
import { OCR_TESSERACT_WORKER_FILE_NAME } from '../../src/main/utils/ocr-tesseract-worker'

/**
 * Code the main bundle starts from its own file beside the bundle: a worker thread, or a script
 * it runs unmodified in a browser preview page's Electron isolated world.
 */
interface MainWorkerEntry {
  readonly entry: string
  readonly fileName: string
  /** Installed packages the worker loads at runtime rather than bundles (native code, WASM). */
  readonly external: readonly string[]
  /**
   * `main-directory`: the main bundle starts it at `path.join(__dirname, fileName)`. `other-worker`:
   * another worker starts it, at a path the main bundle derives and hands over.
   */
  readonly startedFrom: 'main-directory' | 'other-worker'
  /**
   * `worker-thread`: a CommonJS file a Node `Worker` starts. `isolated-world`: a self-contained
   * browser script (IIFE) the main bundle reads by path and runs in a page's isolated world
   * (`runBrowserPreviewIsolatedWorldScript`), never a worker.
   */
  readonly runsIn: 'worker-thread' | 'isolated-world'
}

export const OCR_TESSERACT_WORKER_ENTRY: MainWorkerEntry = {
  entry: path.resolve('src/main/utils/ocr-tesseract-worker-entry.ts'),
  fileName: OCR_TESSERACT_WORKER_FILE_NAME,
  external: [],
  // tesseract.js starts it from the parser worker, as `ocrWorkerPath` beside the parser entry.
  startedFrom: 'other-worker',
  runsIn: 'worker-thread',
}

export const ATTACHMENT_PARSER_WORKER_ENTRY: MainWorkerEntry = {
  entry: path.resolve('src/main/utils/attachment-parser-worker-entry.ts'),
  fileName: ATTACHMENT_PARSER_WORKER_FILE_NAME,
  // The parsers load on first use from the installed packages (scripts/packaged-runtime-packages.ts).
  external: ['jszip', 'mammoth', 'sharp', 'tesseract.js', 'unpdf'],
  startedFrom: 'main-directory',
  runsIn: 'worker-thread',
}

export const SQLITE_WAL_CHECKPOINT_WORKER_ENTRY: MainWorkerEntry = {
  entry: path.resolve('src/main/adapters/sqlite-wal-checkpoint-worker-entry.ts'),
  fileName: SQLITE_WAL_CHECKPOINT_WORKER_FILE_NAME,
  // Loaded by the path the Host resolved, so both connections share one SQLite library. Listed so a
  // static import stays a require, which check:main-bundle refuses, instead of being bundled.
  external: ['better-sqlite3'],
  startedFrom: 'main-directory',
  runsIn: 'worker-thread',
}

export const HEIC_DECODE_WORKER_ENTRY: MainWorkerEntry = {
  entry: path.resolve('src/main/utils/heic-decode-worker-entry.ts'),
  fileName: HEIC_DECODE_WORKER_FILE_NAME,
  // Loaded by the paths the caller resolved: libheif stays a separate, replaceable file (ADR 0068).
  // Listed so a static import stays a require, which check:main-bundle refuses, instead of being
  // bundled.
  external: ['heic-decode', 'libheif-js'],
  startedFrom: 'main-directory',
  runsIn: 'worker-thread',
}

export const BROWSER_PREVIEW_ELEMENT_PICKER_SCRIPT_ENTRY: MainWorkerEntry = {
  entry: path.resolve(
    'src/main/adapters/electron/browser-preview/element-picker/browser-preview-element-picker-entry.ts',
  ),
  fileName: BROWSER_PREVIEW_ELEMENT_PICKER_SCRIPT_FILE_NAME,
  external: [],
  startedFrom: 'main-directory',
  runsIn: 'isolated-world',
}

export const MAIN_WORKER_ENTRIES: readonly MainWorkerEntry[] = [
  OCR_TESSERACT_WORKER_ENTRY,
  ATTACHMENT_PARSER_WORKER_ENTRY,
  SQLITE_WAL_CHECKPOINT_WORKER_ENTRY,
  HEIC_DECODE_WORKER_ENTRY,
  BROWSER_PREVIEW_ELEMENT_PICKER_SCRIPT_ENTRY,
]

interface MainWorkerBuildOptions {
  readonly define?: NonNullable<UserConfig['define']>
  readonly alias?: NonNullable<NonNullable<UserConfig['resolve']>['alias']>
}

/**
 * Bundles an isolated-world script into `outDir`: one self-contained IIFE, everything it imports
 * bundled, for a browser page. Minified without renaming top-level names away: it runs as a
 * script, so its names stay inside the IIFE.
 */
async function buildIsolatedWorldScript(
  script: MainWorkerEntry,
  outDir: string,
  options: MainWorkerBuildOptions,
) {
  await build({
    configFile: false,
    logLevel: 'warn',
    define: options.define ?? {},
    resolve: { alias: options.alias ?? [] },
    build: {
      outDir,
      emptyOutDir: false,
      copyPublicDir: false,
      minify: true,
      sourcemap: 'hidden',
      rolldownOptions: {
        input: script.entry,
        output: {
          format: 'iife',
          entryFileNames: script.fileName,
          codeSplitting: false,
        },
      },
    },
  })
}

/**
 * Bundles one worker entry into `outDir`: a CommonJS file a Node `Worker` starts by path. Its own
 * code and source dependencies are bundled; what it `require`s at runtime by name, such as an
 * installed package's files, resolves from the file's location like any other require. An
 * isolated-world script is bundled for the browser instead (`buildIsolatedWorldScript`).
 */
export async function buildMainWorkerEntry(
  worker: MainWorkerEntry,
  outDir: string,
  options: MainWorkerBuildOptions = {},
) {
  if (worker.runsIn === 'isolated-world') {
    await buildIsolatedWorldScript(worker, outDir, options)
    return
  }
  await build({
    configFile: false,
    logLevel: 'warn',
    define: options.define ?? {},
    resolve: { alias: options.alias ?? [] },
    ssr: { noExternal: true, target: 'node' },
    build: {
      ssr: worker.entry,
      outDir,
      emptyOutDir: false,
      copyPublicDir: false,
      minify: true,
      sourcemap: 'hidden',
      rolldownOptions: {
        external: [...worker.external],
        output: {
          format: 'cjs',
          entryFileNames: worker.fileName,
          codeSplitting: false,
          keepNames: true,
        },
      },
    },
  })
}

/**
 * Emits the main process's own worker entries (`MAIN_WORKER_ENTRIES`) beside the main bundle after
 * every main build, as typed modules rather than worker source strings. They share the main
 * build's `define` and `@shared` alias. Builds that do not emit the app's `index.js` get none.
 */
export function mainWorkerEntriesPlugin(workers: readonly MainWorkerEntry[] = MAIN_WORKER_ENTRIES) {
  let outDir = ''
  let define: NonNullable<UserConfig['define']> = {}
  let alias: NonNullable<NonNullable<UserConfig['resolve']>['alias']> = []
  return {
    name: 'openwaggle:main-worker-entries',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir)
      define = config.define ?? {}
      alias = config.resolve.alias
    },
    async writeBundle(_options, bundle) {
      if (!('index.js' in bundle)) return
      // Independent builds into one directory: run together, so a dev rebuild waits for the slowest.
      // Every build settles before a failure is reported, so none is still writing after it.
      const builds = await Promise.allSettled(
        workers.map((worker) => buildMainWorkerEntry(worker, outDir, { define, alias })),
      )
      const failed = builds.find((build) => build.status === 'rejected')
      if (failed !== undefined) throw failed.reason
    },
  } satisfies Plugin
}
