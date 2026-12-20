/**
 * What a Node Host does with an uncaught exception or an unhandled rejection: it logs it and keeps
 * serving, whether Usage statistics are on or off (ADR 0090). That is the policy the Session Host
 * had as an Electron app. Electron's browser process installs an `uncaughtException` handler that
 * keeps the process running (it shows an error box only when no other handler is registered), and
 * Node's default `throw` mode turns an unhandled rejection into such an exception; with error
 * reporting on, `@sentry/electron` captured both and kept running too.
 *
 * Node exits on either by default, and `@sentry/node` installs handlers only once reporting starts,
 * so without this a setting would decide whether the Host survives a stray rejection. The policy
 * is installed before anything else runs; Sentry only captures (`node-sentry-error-reporter.ts`).
 */
export interface HostProcessFailureEvents {
  readonly onUncaughtException: (listener: (error: unknown) => void) => void
  readonly onUnhandledRejection: (listener: (reason: unknown) => void) => void
}

export function installHostProcessFailurePolicy(
  events: HostProcessFailureEvents,
  log: (message: string, cause: unknown) => void,
) {
  events.onUncaughtException((error) => log('Uncaught exception; the Host keeps running', error))
  events.onUnhandledRejection((reason) =>
    log('Unhandled promise rejection; the Host keeps running', reason),
  )
}
