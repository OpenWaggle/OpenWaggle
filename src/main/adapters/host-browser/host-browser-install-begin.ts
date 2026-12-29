import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import { progressText } from './host-browser-errors'
import type {
  PlaywrightBrowserPlan,
  PlaywrightDownloadProgress,
} from './playwright-browser-installer'

/** The downloaded browser: where it is and what it is called. */
interface HostBrowserExecutable {
  readonly executablePath: string
  readonly title: string
}

/** What a caller that cannot wait learns of the browser download at once. */
export type HostBrowserInstallBegin =
  | { readonly kind: 'ready'; readonly executable: HostBrowserExecutable }
  | { readonly kind: 'installing'; readonly progress: string }
  /** The download or its plan failed; the next `begin` starts again. */
  | { readonly kind: 'failed'; readonly reason: string }

type BeginInstallState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'installing'; readonly progress: PlaywrightDownloadProgress | null }
  | { readonly kind: 'installed'; readonly executable: HostBrowserExecutable }

interface BeginSources {
  readonly installed: Effect.Effect<Option.Option<HostBrowserExecutable>>
  readonly readPlan: Effect.Effect<PlaywrightBrowserPlan, Error>
  readonly startDownload: (browser: PlaywrightBrowserPlan) => Effect.Effect<void>
  readonly state: () => BeginInstallState
  /** Why the last download failed, until a caller that does not wait has been told. */
  readonly failure: { reason: string | null }
}

/**
 * The browser, or the download started without waiting for it. A failed download is reported to
 * the first caller after it, and the next caller starts it again.
 */
export function beginHostBrowserInstall(sources: BeginSources) {
  return Effect.gen(function* () {
    const ready = yield* sources.installed
    if (Option.isSome(ready)) return { kind: 'ready', executable: ready.value } as const
    if (sources.state().kind === 'idle' && sources.failure.reason !== null) {
      const reason = sources.failure.reason
      sources.failure.reason = null
      return { kind: 'failed', reason } as const
    }
    if (sources.state().kind === 'idle') {
      const planned = yield* sources.readPlan.pipe(
        Effect.map((value) => ({ plan: value, reason: null })),
        Effect.catch((error) => Effect.succeed({ plan: null, reason: error.message })),
      )
      if (planned.plan === null) return { kind: 'failed', reason: planned.reason } as const
      yield* sources.startDownload(planned.plan)
    }
    const current = sources.state()
    if (current.kind === 'installed') {
      return { kind: 'ready', executable: current.executable } as const
    }
    if (current.kind === 'installing') {
      return { kind: 'installing', progress: progressText(current.progress) } as const
    }
    return { kind: 'failed', reason: 'the download did not start.' } as const
  }) satisfies Effect.Effect<HostBrowserInstallBegin>
}
