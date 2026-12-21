import path from 'node:path'
import { build, type Plugin, type UserConfig } from 'vite'
import { nodeBuiltinsPlugin } from './node-builtins'
import { MCP_PACKAGE_RUNNER_PROBE_FILE_NAME } from '../../src/main/adapters/mcp/runtime/mcp-package-runner-probe-job'
import { SESSION_EMBEDDING_FILE_NAME } from '../../src/main/adapters/session-embedding-job'
import { SESSION_EXPORT_COPY_INSTALL_FILE_NAME } from '../../src/main/adapters/session-export-copy-install-job'
import { SQLITE_WAL_CHECKPOINT_WORKER_FILE_NAME } from '../../src/main/adapters/sqlite-wal-checkpoint-job'
import { WORKTREE_SPACE_WORKER_FILE_NAME } from '../../src/main/adapters/worktree-space-worker-job'
import { AGENT_DEFINITION_CATALOG_READER_FILE_NAME } from '../../src/main/agents/agent-definition-catalog-reader-job'
import { AGENT_DEFINITION_MUTATION_FILE_NAME } from '../../src/main/agents/agent-definition-mutation-job'
import { CLI_SHIM_MUTATION_FILE_NAME } from '../../src/main/services/cli-shim-mutation-job'
import { PROFILE_CREDENTIAL_INSTALLER_FILE_NAME } from '../../src/main/session-host/profile-credential-installer-job'
import { PROFILE_CREDENTIAL_OWNED_FILE_NAME } from '../../src/main/session-host/profile-credential-owned-file-job'
import { ATTACHMENT_PARSER_WORKER_FILE_NAME } from '../../src/main/utils/attachment-parser-job'
import { HEIC_DECODE_WORKER_FILE_NAME } from '../../src/main/utils/heic-decode-job'
import { BROWSER_PREVIEW_ELEMENT_PICKER_SCRIPT_FILE_NAME } from '../../src/main/adapters/electron/browser-preview/browser-preview-isolated-world-script'
import { OCR_TESSERACT_WORKER_FILE_NAME } from '../../src/main/utils/ocr-tesseract-worker'
import { PINNED_DIRECTORY_CREATOR_FILE_NAME } from '../../src/main/utils/pinned-directory-creator-job'

/**
 * Code the main process runs outside its own thread, as a typed module the main build emits beside
 * the bundle and that is started or loaded by path, with its values as data: never source text. A
 * worker thread, a child script, or a script run unmodified in a browser preview page's Electron
 * isolated world.
 */
interface MainWorkerEntry {
  readonly entry: string
  readonly fileName: string
  /** Installed packages the entry loads at runtime rather than bundles (native code, WASM). */
  readonly external: readonly string[]
  /**
   * `worker-thread`: a `Worker` started with its job in `workerData`. `child-script`: a process the
   * shell's script runtime starts (ChildScriptRuntime, Electron as Node, reading from app.asar)
   * with its job as one JSON argument (src/main/child-script-job.ts). `user-node-script`: a script
   * a user's own Node runs, which cannot read inside app.asar, so the packaged app unpacks it.
   * `isolated-world`: a self-contained browser script (IIFE) the main bundle reads by path and runs
   * unmodified in a page's isolated world (`runBrowserPreviewIsolatedWorldScript`), never a process.
   */
  readonly kind: 'worker-thread' | 'child-script' | 'user-node-script' | 'isolated-world'
  /**
   * `main-directory`: the main bundle starts it at `path.join(__dirname, fileName)` (a
   * `user-node-script` at that path's unpacked copy). `other-worker`: another worker starts it, at
   * a path the main bundle derives and hands over.
   */
  readonly startedFrom: 'main-directory' | 'other-worker'
}

export const OCR_TESSERACT_WORKER_ENTRY: MainWorkerEntry = {
  entry: path.resolve('src/main/adapters/process-entries/ocr-tesseract-worker-entry.ts'),
  fileName: OCR_TESSERACT_WORKER_FILE_NAME,
  external: [],
  // tesseract.js starts it from the parser worker, as `ocrWorkerPath` beside the parser entry.
  kind: 'worker-thread',
  startedFrom: 'other-worker',
}

export const ATTACHMENT_PARSER_WORKER_ENTRY: MainWorkerEntry = {
  entry: path.resolve('src/main/adapters/process-entries/attachment-parser-worker-entry.ts'),
  fileName: ATTACHMENT_PARSER_WORKER_FILE_NAME,
  // The parsers load on first use from the installed packages (scripts/packaged-runtime-packages.ts).
  external: ['jszip', 'mammoth', 'sharp', 'tesseract.js', 'unpdf'],
  kind: 'worker-thread',
  startedFrom: 'main-directory',
}

export const SQLITE_WAL_CHECKPOINT_WORKER_ENTRY: MainWorkerEntry = {
  entry: path.resolve('src/main/adapters/process-entries/sqlite-wal-checkpoint-worker-entry.ts'),
  fileName: SQLITE_WAL_CHECKPOINT_WORKER_FILE_NAME,
  // Loaded by the path the Host resolved, so both connections share one SQLite library. Listed so a
  // static import stays a require, which check:main-bundle refuses, instead of being bundled.
  external: ['better-sqlite3'],
  kind: 'worker-thread',
  startedFrom: 'main-directory',
}

export const HEIC_DECODE_WORKER_ENTRY: MainWorkerEntry = {
  entry: path.resolve('src/main/adapters/process-entries/heic-decode-worker-entry.ts'),
  fileName: HEIC_DECODE_WORKER_FILE_NAME,
  // Loaded by the paths the caller resolved: libheif stays a separate, replaceable file (ADR 0068).
  // Listed so a static import stays a require, which check:main-bundle refuses, instead of being
  // bundled.
  external: ['heic-decode', 'libheif-js'],
  kind: 'worker-thread',
  startedFrom: 'main-directory',
}

export const WORKTREE_SPACE_WORKER_ENTRY: MainWorkerEntry = {
  entry: path.resolve('src/main/adapters/process-entries/worktree-space-worker-entry.ts'),
  fileName: WORKTREE_SPACE_WORKER_FILE_NAME,
  external: [],
  kind: 'worker-thread',
  startedFrom: 'main-directory',
}

/**
 * A script the shell's script runtime starts by path at `path.join(__dirname, fileName)`. Every
 * entry's source sits in src/main/adapters/process-entries/ beside the module that joins its path
 * (process-entry-paths.ts), named after the file it is emitted to, so a test runtime finds it from
 * that path (src/main/test-support/child-script-sources.ts).
 */
function childScriptEntry(entry: string, fileName: string) {
  return {
    entry: path.resolve(entry),
    fileName,
    external: [],
    kind: 'child-script',
    startedFrom: 'main-directory',
  } satisfies MainWorkerEntry
}

/** The Session Host's embedding process; it loads transformers.js from the path in its job. */
export const SESSION_EMBEDDING_ENTRY = childScriptEntry(
  'src/main/adapters/process-entries/session-embedding-entry.ts',
  SESSION_EMBEDDING_FILE_NAME,
)

/**
 * The bound helpers: each checks its working directory is the one its parent pinned before it
 * touches anything (exit 73 otherwise).
 */
export const BOUND_CHILD_SCRIPT_ENTRIES = {
  pinnedDirectoryCreator: childScriptEntry(
    'src/main/adapters/process-entries/pinned-directory-creator-entry.ts',
    PINNED_DIRECTORY_CREATOR_FILE_NAME,
  ),
  agentDefinitionCatalogReader: childScriptEntry(
    'src/main/adapters/process-entries/agent-definition-catalog-reader-entry.ts',
    AGENT_DEFINITION_CATALOG_READER_FILE_NAME,
  ),
  agentDefinitionMutation: childScriptEntry(
    'src/main/adapters/process-entries/agent-definition-mutation-entry.ts',
    AGENT_DEFINITION_MUTATION_FILE_NAME,
  ),
  cliShimMutation: childScriptEntry(
    'src/main/adapters/process-entries/cli-shim-mutation-entry.ts',
    CLI_SHIM_MUTATION_FILE_NAME,
  ),
  profileCredentialInstaller: childScriptEntry(
    'src/main/adapters/process-entries/profile-credential-installer-entry.ts',
    PROFILE_CREDENTIAL_INSTALLER_FILE_NAME,
  ),
  profileCredentialOwnedFile: childScriptEntry(
    'src/main/adapters/process-entries/profile-credential-owned-file-entry.ts',
    PROFILE_CREDENTIAL_OWNED_FILE_NAME,
  ),
  sessionExportCopyInstall: childScriptEntry(
    'src/main/adapters/process-entries/session-export-copy-install-entry.ts',
    SESSION_EXPORT_COPY_INSTALL_FILE_NAME,
  ),
} as const satisfies Record<string, MainWorkerEntry>

/**
 * The MCP package-runner probe, which a runner runs with the user's own Node: electron-builder
 * unpacks it (electron-builder.ts) and the Host starts the unpacked copy.
 */
export const MCP_PACKAGE_RUNNER_PROBE_ENTRY: MainWorkerEntry = {
  entry: path.resolve('src/main/adapters/process-entries/mcp-package-runner-probe-entry.ts'),
  fileName: MCP_PACKAGE_RUNNER_PROBE_FILE_NAME,
  external: [],
  kind: 'user-node-script',
  startedFrom: 'main-directory',
}

export const BROWSER_PREVIEW_ELEMENT_PICKER_SCRIPT_ENTRY: MainWorkerEntry = {
  entry: path.resolve(
    'src/main/adapters/electron/browser-preview/element-picker/browser-preview-element-picker-entry.ts',
  ),
  fileName: BROWSER_PREVIEW_ELEMENT_PICKER_SCRIPT_FILE_NAME,
  external: [],
  kind: 'isolated-world',
  startedFrom: 'main-directory',
}

export const MAIN_WORKER_ENTRIES: readonly MainWorkerEntry[] = [
  OCR_TESSERACT_WORKER_ENTRY,
  ATTACHMENT_PARSER_WORKER_ENTRY,
  SQLITE_WAL_CHECKPOINT_WORKER_ENTRY,
  HEIC_DECODE_WORKER_ENTRY,
  WORKTREE_SPACE_WORKER_ENTRY,
  BROWSER_PREVIEW_ELEMENT_PICKER_SCRIPT_ENTRY,
  SESSION_EMBEDDING_ENTRY,
  ...Object.values(BOUND_CHILD_SCRIPT_ENTRIES),
  MCP_PACKAGE_RUNNER_PROBE_ENTRY,
]

/** The entries a process other than Electron reads, which the packaged app keeps out of app.asar. */
export const UNPACKED_MAIN_ENTRY_FILES = MAIN_WORKER_ENTRIES.filter(
  (worker) => worker.kind === 'user-node-script',
).map((worker) => `out/main/${worker.fileName}`)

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
 * Bundles one entry into `outDir`: a CommonJS file a Node `Worker` or a script runtime starts by
 * path. Its own
 * code and source dependencies are bundled; what it `require`s at runtime by name, such as an
 * installed package's files, resolves from the file's location like any other require. An
 * isolated-world script is bundled for the browser instead (`buildIsolatedWorldScript`).
 */
export async function buildMainWorkerEntry(
  worker: MainWorkerEntry,
  outDir: string,
  options: MainWorkerBuildOptions = {},
) {
  if (worker.kind === 'isolated-world') {
    await buildIsolatedWorldScript(worker, outDir, options)
    return
  }
  await build({
    configFile: false,
    logLevel: 'warn',
    define: options.define ?? {},
    resolve: { alias: options.alias ?? [] },
    ssr: { noExternal: true, target: 'node' },
    plugins: [nodeBuiltinsPlugin()],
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
 * Emits the main process's own worker and child script entries (`MAIN_WORKER_ENTRIES`) beside the
 * main bundle after every main build, as typed modules rather than source strings. They share the main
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
