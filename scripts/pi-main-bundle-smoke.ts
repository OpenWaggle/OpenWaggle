/**
 * Builds a small entry with OpenWaggle's real Electron main build configuration and runs it under
 * Node and under Electron as Node. Pi 1.0 loads the codemode sandbox worker, the QuickJS wasm,
 * and the MCP runtime through paths that only break once Pi is bundled into one main chunk, so
 * reading the bundle is not enough: this runs a codemode script and loads the MCP extension
 * against a real stdio server inside the bundle, runs a web search through the fork in the file
 * the main build emits beside the bundle, streams an answer from a local server through Pi's
 * OpenAI and Google APIs, each SDK in another such file, loads an extension written in
 * TypeScript from a file through jiti, which the main build emits beside the bundle too, and has
 * Pi highlight one of its 21 startup languages through highlight.js in one more such file, still
 * knowing only those 21, then load the full language set and highlight a language outside them.
 * It also loads `@openwaggle/pi-waggle` from the same bundle: the source
 * module its declared Pi extension entry is built from, and the desktop Waggle loop.
 * Last, it sends a request through the MCP secure fetch to a server on loopback, through undici in
 * one more such file, which the web search fork is handed too, and shows that Node's fetch kept its
 * own dispatcher, also in a process that loads undici before anything used fetch; parses MCP messages
 * and serves the OpenWaggle MCP server through the MCP SDKs, each in a file of its own; and
 * streams answers through Pi's Anthropic and Amazon Bedrock APIs, whose SDKs are two more; and
 * sends a request through a Host proxy set in the bundle, whose code is one more file.
 *
 * Usage: bun run pi-main-bundle:smoke
 */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, rename, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { promisify } from 'node:util'
import { build } from 'electron-vite'
import { PI_PROVIDER_APIS_MODULE_FILE_NAME } from '../src/main/adapters/pi/provider-apis/pi-provider-apis-module-file'
import { nodeRuntime } from './support/node-runtime'
import { PI_PROVIDER_APIS_MISSING_SMOKE_ENV } from './support/pi-main-bundle-provider-apis-missing-smoke'
import {
  PI_MAIN_BUNDLE_SMOKE_EXTENSION,
  PI_MAIN_BUNDLE_SMOKE_MCP_SERVER,
  PI_MAIN_BUNDLE_SMOKE_TERMINAL_UI_EXTENSION,
  PI_MAIN_BUNDLE_SMOKE_UNDICI_FIRST,
} from './support/pi-main-bundle-smoke-files'
import { PI_MAIN_BUNDLE_SMOKE_LAZY_MODULE_OPTIONS } from './support/pi-main-bundle-smoke.electron-vite.config'
import { buildMainLazyModules, MAIN_LAZY_MODULES } from './vite/main-lazy-modules'
import { buildMainWorkerEntry } from './vite/main-worker-entries'
import { PI_WORKER_BUNDLES } from './vite/pi-worker-bundles'

const execFileAsync = promisify(execFile)

const SMOKE_OUT_DIR = path.resolve('out/pi-main-bundle-smoke')
const SMOKE_CONFIG = path.resolve('scripts/support/pi-main-bundle-smoke.electron-vite.config.ts')
/** electron-vite names a `lib.entry` bundle after its entry file. */
const SMOKE_BUNDLE_FILE_NAME = 'pi-main-bundle-smoke-entry.js'
const SMOKE_TIMEOUT_MS = 120_000
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024

/** The `electron` package resolves to the Electron binary path when required from Node. */
function electronBinary() {
  const binary: unknown = createRequire(import.meta.url)('electron')
  if (typeof binary !== 'string') throw new Error('Electron is not installed.')
  return binary
}

/**
 * The smoke bundle, and beside it the main bundle's lazy modules, built as the main build builds
 * them (it emits them only with the app's own `index.js`), the stdio MCP server its session starts
 * by path and the extension file it loads.
 */
async function buildSmokeBundle() {
  await build({ configFile: SMOKE_CONFIG })
  await buildMainLazyModules(
    MAIN_LAZY_MODULES,
    SMOKE_OUT_DIR,
    PI_MAIN_BUNDLE_SMOKE_LAZY_MODULE_OPTIONS,
  )
  await buildMainWorkerEntry(
    {
      entry: path.resolve(PI_MAIN_BUNDLE_SMOKE_MCP_SERVER.entry),
      fileName: PI_MAIN_BUNDLE_SMOKE_MCP_SERVER.fileName,
      external: [],
      // Pi starts it as a stdio server process, by path.
      kind: 'child-script',
      startedFrom: 'main-directory',
    },
    SMOKE_OUT_DIR,
  )
  for (const extension of [
    PI_MAIN_BUNDLE_SMOKE_EXTENSION,
    PI_MAIN_BUNDLE_SMOKE_TERMINAL_UI_EXTENSION,
  ]) {
    await copyFile(path.resolve(extension.source), path.join(SMOKE_OUT_DIR, extension.fileName))
  }
  await buildMainWorkerEntry(
    {
      entry: path.resolve(PI_MAIN_BUNDLE_SMOKE_UNDICI_FIRST.entry),
      fileName: PI_MAIN_BUNDLE_SMOKE_UNDICI_FIRST.fileName,
      external: [],
      // Run by path, as a process of its own.
      kind: 'child-script',
      startedFrom: 'main-directory',
    },
    SMOKE_OUT_DIR,
    PI_MAIN_BUNDLE_SMOKE_LAZY_MODULE_OPTIONS,
  )
}

async function runSmoke(
  label: string,
  command: string,
  env: NodeJS.ProcessEnv,
  fileName: string = SMOKE_BUNDLE_FILE_NAME,
) {
  const { stdout } = await execFileAsync(command, [path.join(SMOKE_OUT_DIR, fileName)], {
    env,
    timeout: SMOKE_TIMEOUT_MS,
    maxBuffer: MAX_OUTPUT_BYTES,
  })
  const line = stdout.trim().split('\n').at(-1) ?? ''
  const result: unknown = JSON.parse(line)
  console.log(`${label}: ${line}`)
  return result
}

async function main() {
  await buildSmokeBundle()
  for (const { fileName } of PI_WORKER_BUNDLES) {
    if (!existsSync(path.join(SMOKE_OUT_DIR, fileName))) {
      throw new Error(`The main build did not emit ${fileName}.`)
    }
  }
  try {
    await runSmoke('node', nodeRuntime().execPath, {
      ...process.env,
      ELECTRON_RUN_AS_NODE: undefined,
    })
    await runSmoke('electron-as-node', electronBinary(), {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
    })
    // A process of its own in each: the smoke above has used fetch by the time it loads undici.
    await runSmoke(
      'node, undici before fetch',
      nodeRuntime().execPath,
      { ...process.env, ELECTRON_RUN_AS_NODE: undefined },
      PI_MAIN_BUNDLE_SMOKE_UNDICI_FIRST.fileName,
    )
    await runSmoke(
      'electron-as-node, undici before fetch',
      electronBinary(),
      { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      PI_MAIN_BUNDLE_SMOKE_UNDICI_FIRST.fileName,
    )
    // Last: the bundle without its Pi provider APIs module, which nothing after this needs.
    const providerApis = path.join(SMOKE_OUT_DIR, PI_PROVIDER_APIS_MODULE_FILE_NAME)
    await rename(providerApis, `${providerApis}.removed`)
    await runSmoke('node, provider APIs module missing', nodeRuntime().execPath, {
      ...process.env,
      ELECTRON_RUN_AS_NODE: undefined,
      [PI_PROVIDER_APIS_MISSING_SMOKE_ENV]: '1',
    })
    await runSmoke('electron-as-node, provider APIs module missing', electronBinary(), {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      [PI_PROVIDER_APIS_MISSING_SMOKE_ENV]: '1',
    })
    console.log(
      'Pi main bundle smoke passed: codemode worker, QuickJS wasm, Photon image read, MCP extension load, the web access module, a streamed answer through the OpenAI SDK module (openai-completions, azure-openai-responses), through the Google GenAI SDK module (google-generative-ai) and through the Anthropic SDK module (anthropic-messages, with an API error), Amazon Bedrock requests through the AWS SDK module (bedrock-converse-stream), a TypeScript extension file through the jiti module, an extension that renders components of the Pi terminal UI through the Pi interactive module, highlight.js languages through the highlight languages module, every OAuth flow, the pi-waggle extension and desktop loop, an MCP request through the undici module, whose undici the web access module is handed and whose load did not replace the dispatcher of the global fetch, and the MCP SDKs from the MCP client and server SDK modules: messages parsed through the legacy transport adapter, a request answered by a legacy SSE server and one by a legacy WebSocket server, and initialize and tools/list served by the OpenWaggle MCP server, and a request with the global fetch through a Host proxy from the network proxy module; without the Pi provider APIs module, two requests fail with its missing-file error.',
    )
  } finally {
    await rm(SMOKE_OUT_DIR, { recursive: true, force: true })
  }
}

main().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
