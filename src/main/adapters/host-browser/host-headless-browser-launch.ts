import * as Effect from 'effect/Effect'
import type { Browser } from 'playwright-core'
import { readEnvironmentVariables } from '../../env'
import { BrowserPreviewActionRefusedError } from '../../ports/browser-preview-automation-service'
import { hostBrowserEnvironment } from './host-browser-environment'
import { HOST_BROWSER_SETUP_COMMAND } from './host-browser-errors'

/** Set to `0` where Chrome's sandbox cannot run (some containers); documented (ADR 0091). */
export const HOST_BROWSER_SANDBOX_VARIABLE = 'OPENWAGGLE_HOST_BROWSER_SANDBOX'
const LAUNCH_TIMEOUT_MS = 30_000
const ROOT_USER_ID = 0
const NO_SANDBOX_SIGNATURE = /No usable sandbox|Running as root without --no-sandbox/iu
const MISSING_LIBRARY_SIGNATURE =
  /error while loading shared libraries|Host system is missing dependencies/iu

export interface HostBrowserProcess {
  readonly platform: NodeJS.Platform
  /** The process's user id; undefined where the system has none (Windows). */
  readonly userId: number | undefined
  /** The Host's live environment value of `OPENWAGGLE_HOST_BROWSER_SANDBOX`. */
  readonly sandboxSetting: string | undefined
}

export function currentHostBrowserProcess() {
  return {
    platform: process.platform,
    userId: typeof process.getuid === 'function' ? process.getuid() : undefined,
    sandboxSetting: readEnvironmentVariables([HOST_BROWSER_SANDBOX_VARIABLE])[
      HOST_BROWSER_SANDBOX_VARIABLE
    ],
  } satisfies HostBrowserProcess
}

export function hostBrowserSandboxDisabled(host: Pick<HostBrowserProcess, 'sandboxSetting'>) {
  return host.sandboxSetting === '0'
}

/**
 * Chrome will not start its sandbox as root (crbug.com/638180), which no host setup changes, so
 * the Host refuses to run its browser as root unless the sandbox is turned off on purpose.
 */
export class HostBrowserRootError extends BrowserPreviewActionRefusedError {
  constructor() {
    super(
      `The Session Host runs as root, and Chrome's sandbox cannot start as root, so the Host's headless browser does not run. Run OpenWaggle as a regular user. Where that is impossible, set ${HOST_BROWSER_SANDBOX_VARIABLE}=0 in the Session Host's environment and restart it; that turns Chrome's sandbox off.`,
    )
    this.name = 'HostBrowserRootError'
  }
}

export class HostBrowserLaunchError extends BrowserPreviewActionRefusedError {
  constructor(message: string) {
    super(message)
    this.name = 'HostBrowserLaunchError'
  }
}

/** The Host's reason a launch failed, from what Chrome printed. */
export function hostBrowserLaunchFailure(host: HostBrowserProcess, output: string) {
  if (NO_SANDBOX_SIGNATURE.test(output)) {
    if (host.userId === ROOT_USER_ID) return new HostBrowserRootError()
    return new HostBrowserLaunchError(
      `This host blocks the sandbox Chrome runs in (AppArmor on Ubuntu 23.10 and later does). Run \`${HOST_BROWSER_SETUP_COMMAND}\` on it once, then try again. Where the sandbox cannot run at all, set ${HOST_BROWSER_SANDBOX_VARIABLE}=0 in the Session Host's environment and restart it.`,
    )
  }
  if (host.platform === 'linux' && MISSING_LIBRARY_SIGNATURE.test(output)) {
    return new HostBrowserLaunchError(
      `This host is missing libraries or fonts the Session Host's headless browser needs. Run \`${HOST_BROWSER_SETUP_COMMAND}\` on it once, then try again.`,
    )
  }
  const firstLine = output.split('\n').find((line) => line.trim().length > 0) ?? 'no reason given'
  return new HostBrowserLaunchError(
    `The Session Host's headless browser did not start: ${firstLine.trim()}`,
  )
}

/**
 * Refuses a host the browser cannot start on whatever it downloads, before anything downloads:
 * root with Chrome's sandbox on.
 */
export function hostBrowserLaunchPrecondition(host: HostBrowserProcess) {
  return !hostBrowserSandboxDisabled(host) && host.userId === ROOT_USER_ID
    ? Effect.fail(new HostBrowserRootError())
    : Effect.void
}

/** The Host's headless browser: the downloaded shell, sandboxed unless turned off on purpose. */
export function launchHostHeadlessBrowser(input: {
  readonly executablePath: string
  readonly host: HostBrowserProcess
}) {
  const sandbox = !hostBrowserSandboxDisabled(input.host)
  return Effect.gen(function* () {
    yield* hostBrowserLaunchPrecondition(input.host)
    const { chromium } = yield* Effect.promise(() => import('playwright-core'))
    const browser: Browser = yield* Effect.tryPromise({
      try: () =>
        chromium.launch({
          executablePath: input.executablePath,
          headless: true,
          chromiumSandbox: sandbox,
          // The browser gets the safe base and the proxy, never the Host's own environment and keys.
          env: hostBrowserEnvironment(),
          handleSIGINT: false,
          handleSIGTERM: false,
          handleSIGHUP: false,
          timeout: LAUNCH_TIMEOUT_MS,
          args: ['--hide-scrollbars', '--mute-audio'],
        }),
      catch: (cause) =>
        hostBrowserLaunchFailure(
          input.host,
          cause instanceof Error ? cause.message : String(cause),
        ),
    })
    return browser
  })
}
