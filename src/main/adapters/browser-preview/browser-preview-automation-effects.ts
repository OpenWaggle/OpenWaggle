import { Effect } from 'effect'
import { BrowserPreviewActionRefusedError } from '../../../ports/browser-preview-automation-service'
import type { SettingsServiceShape } from '../../../services/settings-service'

export type BrowserPreviewAutomationAccessGuard = <A>(
  operation: Effect.Effect<A, Error>,
) => Effect.Effect<A, Error>

function toError(cause: unknown) {
  return cause instanceof Error ? cause : new Error(String(cause))
}

export function browserPreviewAutomationPromiseEffect<A>(run: (signal: AbortSignal) => Promise<A>) {
  return Effect.tryPromise({ try: run, catch: toError })
}

export function browserPreviewAutomationSyncEffect<A>(run: () => A) {
  return Effect.try({ try: run, catch: toError })
}

/** Checks that run before an operation acts: any failure is a refusal, the desktop unchanged. */
export function browserPreviewAutomationPrecondition<A>(run: () => A) {
  return Effect.try({
    try: run,
    catch: (cause) =>
      cause instanceof BrowserPreviewActionRefusedError
        ? cause
        : new BrowserPreviewActionRefusedError(toError(cause).message),
  })
}

export function createBrowserPreviewAutomationAccessGuard(settings: SettingsServiceShape) {
  return function withAgentAccess<A>(operation: Effect.Effect<A, Error>) {
    return settings.get().pipe(
      Effect.catchCause(() =>
        Effect.fail(
          new BrowserPreviewActionRefusedError('Agent browser access could not be verified.'),
        ),
      ),
      Effect.flatMap((snapshot) =>
        snapshot.enableAgentBrowserAccess
          ? operation
          : Effect.fail(new BrowserPreviewActionRefusedError('Agent browser access is disabled.')),
      ),
    )
  }
}

export function browserPreviewAutomationDefaults(settings: SettingsServiceShape) {
  return settings.get().pipe(
    Effect.map((snapshot) => ({
      profileId: snapshot.browserDefaultProfileId,
      autoShow: snapshot.browserAutoShowFloatingPreview,
    })),
    Effect.catchCause(() =>
      Effect.fail(
        new BrowserPreviewActionRefusedError('Browser preview preferences could not be verified.'),
      ),
    ),
  )
}
