import type { ErrorReporter, ErrorReporterStartInput } from '../ports/error-reporter'
import { hasFunctions, hostShellSlot } from './host-shell-slot'

/**
 * The Sentry SDK a process reports errors through (ADR 0045, ADR 0084), loaded when reporting
 * starts: the desktop app binds the Electron SDK's adapter, a Node Host the Node SDK's
 * (`adapters/node-host/node-sentry-error-reporter.ts`).
 */
export interface HostErrorReporterSdkShape {
  readonly start: (input: ErrorReporterStartInput) => Promise<ErrorReporter>
}

const slot = hostShellSlot('error reporter SDK', hasFunctions<HostErrorReporterSdkShape>('start'))

export const bindHostErrorReporterSdk = slot.bind

export const errorReporterSdk: HostErrorReporterSdkShape = {
  start: (input) => slot.current().start(input),
}
