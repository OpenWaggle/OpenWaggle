/**
 * Which external packages the built main bundle loads while it starts, measured by running it.
 *
 * `topLevelRequires` (main-bundle-requires.ts) only checks where a `require()` sits in the file:
 * every function body counts as deferred. But Rolldown's lazy stand-ins are `__commonJSMin`
 * wrappers invoked from `__esmMin` initializers, and nearly every initializer still runs at startup
 * (MEMORY "What every process pays"), so a package imported by a module whose init runs at startup
 * loads at startup although its `require()` sits in a function. This probe evaluates the bundle in
 * Node with every external replaced by a stub that records it, for the argument vectors of the
 * processes that start most often, and reports what was required before the bundle returned.
 * Async work after startup (a Run, an opened window) is not counted; it loads on use by design.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { nodeRuntime } from './support/node-runtime'
import { Schema } from '@shared/schema'
import { scriptEnv } from './support/env'
import { unknownField } from './support/object-fields'

/** External packages the main bundle may load while it starts. Node built-ins always may. */
export const ALLOWED_STARTUP_EXTERNALS: readonly string[] = ['electron']

/**
 * The processes probed: a CLI answer, `openwaggle run`, `host start` and the Session Host itself.
 * The desktop app's own start needs a real Electron; its bundle initialization is the same.
 */
export const STARTUP_PROBE_ARGUMENTS: readonly (readonly string[])[] = [
  ['--version'],
  ['run', 'probe'],
  ['host', 'start'],
  ['session-host-internal'],
]

/** Electron's main-process exports, so `__toESM(require('electron'))` gets every name. */
const ELECTRON_EXPORTS = [
  'BaseWindow',
  'BrowserView',
  'BrowserWindow',
  'ImageView',
  'IpcMainServiceWorker',
  'Menu',
  'MenuItem',
  'MessageChannelMain',
  'Notification',
  'ShareMenu',
  'TouchBar',
  'Tray',
  'View',
  'WebContentsView',
  'WebSocket',
  'app',
  'autoUpdater',
  'contentTracing',
  'desktopCapturer',
  'dialog',
  'globalShortcut',
  'inAppPurchase',
  'ipcMain',
  'nativeTheme',
  'net',
  'netLog',
  'powerMonitor',
  'powerSaveBlocker',
  'protocol',
  'pushNotifications',
  'safeStorage',
  'screen',
  'session',
  'systemPreferences',
  'utilityProcess',
  'webContents',
  'webFrameMain',
  'clipboard',
  'crashReporter',
  'nativeImage',
  'shell',
]

/** Started once per argument vector: `node PROBE_PATH <bundle> <exports JSON> <options JSON> ...argv`. */
const PROBE_PATH = path.join(import.meta.dirname, 'main-bundle-startup-probe.mts')

export interface StartupProbeResult {
  readonly argv: readonly string[]
  /** External packages, in the order the bundle first required them. */
  readonly loaded: readonly string[]
  /** Files beside the bundle it required by path, by name: a lazy module loads on first use. */
  readonly files: readonly string[]
  /** Whatever the bundle threw while it started under the stubs, if anything. */
  readonly error: string | null
}

const PROBE_TIMEOUT_MS = 60_000
const PROBE_MAX_BUFFER_BYTES = 1024 * 1024

/** The probe's last line: the modules and files the bundle loaded, and its load error if any. */
const startupProbeOutputSchema = Schema.Struct({
  loaded: Schema.Array(Schema.Unknown),
  files: Schema.Array(Schema.Unknown),
  error: unknownField,
})

const strings = (values: readonly unknown[]) =>
  values.filter((entry): entry is string => typeof entry === 'string')

export interface StartupProbeOptions {
  /** Variables added to the probe's environment, such as `NODE_V8_COVERAGE`. */
  readonly environment?: Readonly<Record<string, string>>
  /** Wait one macrotask after the load, so the work it queued runs and its errors count. */
  readonly settle?: boolean
  /** Hand the bundle its arguments as a packaged app's binary gets them, with no script path. */
  readonly packagedArguments?: boolean
}

/** Evaluates `bundlePath` once per argument vector, in a throwaway HOME, and reports its loads. */
export function probeStartupExternals(
  bundlePath: string,
  argumentVectors: readonly (readonly string[])[] = STARTUP_PROBE_ARGUMENTS,
  options: StartupProbeOptions = {},
) {
  const probeOptions = JSON.stringify({
    settle: options.settle === true,
    packagedArguments: options.packagedArguments === true,
  })
  const home = mkdtempSync(path.join(tmpdir(), 'main-bundle-startup-'))
  try {
    return argumentVectors.map((argv) => {
      const output = execFileSync(
        nodeRuntime().execPath,
        [
          PROBE_PATH,
          path.resolve(bundlePath),
          JSON.stringify(ELECTRON_EXPORTS),
          probeOptions,
          ...argv,
        ],
        {
          encoding: 'utf8',
          env: {
            ...options.environment,
            PATH: scriptEnv().PATH ?? '',
            HOME: home,
            USERPROFILE: home,
            TMPDIR: home,
          },
          timeout: PROBE_TIMEOUT_MS,
          maxBuffer: PROBE_MAX_BUFFER_BYTES,
        },
      )
      const line = output.trim().split('\n').at(-1) ?? ''
      const parsed: unknown = JSON.parse(line)
      if (!Schema.is(startupProbeOutputSchema)(parsed)) {
        throw new Error(`The startup probe printed ${line}.`)
      }
      const result: StartupProbeResult = {
        argv,
        loaded: strings(parsed.loaded),
        files: strings(parsed.files),
        error: typeof parsed.error === 'string' ? parsed.error : null,
      }
      return result
    })
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

/**
 * Failures for `check:main-bundle`: a package outside the allowlist loaded at startup, or a start
 * that threw, since a start cut short could hide later loads.
 */
export function startupExternalFailures(
  results: readonly StartupProbeResult[],
  allowed: readonly string[] = ALLOWED_STARTUP_EXTERNALS,
) {
  return results.flatMap((result) => {
    const command = `\`${['openwaggle', ...result.argv].join(' ')}\``
    const unexpected = result.loaded.filter((name) => !allowed.includes(name))
    return [
      ...(unexpected.length > 0
        ? [
            `${command} loads ${unexpected.join(', ')} while the main bundle starts; import them where they are used ` +
              '(a module whose initializer runs at startup loads its imports then).',
          ]
        : []),
      ...(result.error
        ? [`${command} threw while the main bundle started under the probe: ${result.error}`]
        : []),
    ]
  })
}
