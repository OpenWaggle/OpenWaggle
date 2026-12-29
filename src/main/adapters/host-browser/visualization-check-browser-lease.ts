import * as Effect from 'effect/Effect'
import type { Browser } from 'playwright-core'
import type { HostBrowserInstallBegin } from './host-browser-install-begin'
import type { HostBrowserExecutable } from './host-browser-install'

/**
 * What the Visualization check gets of the Host's headless browser (ADR 0111): the running browser,
 * or why there is none now. It never waits for the download, so a check answers with its static
 * rules instead of holding the agent's turn.
 */
export type VisualizationCheckBrowserLease =
  | { readonly state: 'ready'; readonly browser: Browser }
  | { readonly state: 'installing'; readonly progress: string }
  | { readonly state: 'unavailable'; readonly reason: string }

interface VisualizationBrowserSource {
  /** The browser the pool already runs, if it is connected. */
  readonly running: () => Browser | null
  /** Fails when this host cannot run the browser at all. */
  readonly canLaunch: Effect.Effect<void, Error>
  /** The installed browser, or the download started without waiting for it. */
  readonly begin: Effect.Effect<HostBrowserInstallBegin>
  readonly launch: (executablePath: string) => Effect.Effect<Browser, Error>
  /** Keeps the pool's idle timer from closing a browser a check is about to use. */
  readonly touch: () => void
}

function unavailable(cause: Error) {
  return { state: 'unavailable', reason: cause.message } satisfies VisualizationCheckBrowserLease
}

function launchFrom(source: VisualizationBrowserSource, executable: HostBrowserExecutable) {
  return source.launch(executable.executablePath).pipe(
    Effect.map((browser) => ({ state: 'ready', browser }) satisfies VisualizationCheckBrowserLease),
    Effect.catch((cause) => Effect.succeed(unavailable(cause))),
  )
}

/**
 * The running browser for a Visualization check, or the reason there is none yet. It starts the
 * download when the browser is not installed and answers at once: nothing here waits for it.
 */
export function acquireVisualizationBrowser(source: VisualizationBrowserSource) {
  return Effect.gen(function* () {
    const running = source.running()
    if (running?.isConnected()) {
      source.touch()
      return { state: 'ready', browser: running } satisfies VisualizationCheckBrowserLease
    }
    const refused = yield* source.canLaunch.pipe(
      Effect.map(() => null),
      Effect.catch((cause) => Effect.succeed(unavailable(cause))),
    )
    if (refused !== null) return refused
    const began = yield* source.begin
    if (began.kind === 'installing') {
      return {
        state: 'installing',
        progress: began.progress,
      } satisfies VisualizationCheckBrowserLease
    }
    if (began.kind === 'failed') {
      return { state: 'unavailable', reason: began.reason } satisfies VisualizationCheckBrowserLease
    }
    const launched = yield* launchFrom(source, began.executable)
    if (launched.state === 'ready') source.touch()
    return launched
  })
}
