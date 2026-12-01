import path from 'node:path'
import { build, type Plugin, type UserConfig } from 'vite'
import { OCR_TESSERACT_WORKER_FILE_NAME } from '../../src/main/utils/ocr-tesseract-worker'

/** A worker thread the main bundle starts from its own file beside the bundle. */
interface MainWorkerEntry {
  readonly entry: string
  readonly fileName: string
}

export const OCR_TESSERACT_WORKER_ENTRY: MainWorkerEntry = {
  entry: path.resolve('src/main/utils/ocr-tesseract-worker-entry.ts'),
  fileName: OCR_TESSERACT_WORKER_FILE_NAME,
}

export const MAIN_WORKER_ENTRIES: readonly MainWorkerEntry[] = [OCR_TESSERACT_WORKER_ENTRY]

interface MainWorkerBuildOptions {
  readonly define?: NonNullable<UserConfig['define']>
  readonly alias?: NonNullable<NonNullable<UserConfig['resolve']>['alias']>
}

/**
 * Bundles one worker entry into `outDir`: a CommonJS file a Node `Worker` starts by path. Its own
 * code and source dependencies are bundled; what it `require`s at runtime by name, such as an
 * installed package's files, resolves from the file's location like any other require.
 */
export async function buildMainWorkerEntry(
  worker: MainWorkerEntry,
  outDir: string,
  options: MainWorkerBuildOptions = {},
) {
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
      for (const worker of workers) await buildMainWorkerEntry(worker, outDir, { define, alias })
    },
  } satisfies Plugin
}
