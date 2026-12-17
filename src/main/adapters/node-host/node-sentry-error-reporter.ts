/**
 * Sentry adapter for the Session Host on Node (ADR 0090), the Node SDK's counterpart of
 * `adapters/electron/error-reporting/sentry-main-error-reporter.ts` with the same rules (ADR
 * 0045). It reports errors only: default integrations are off, so breadcrumbs, sessions, tracing,
 * local variables, source lines, console, HTTP and child-process capture stay off. Every report
 * is posted through `tunnel` under the placeholder DSN, scrubbed, and only while Usage statistics
 * are on: `beforeSend` drops it otherwise, and the transport drops anything that still reaches it.
 */
import {
  captureException,
  dedupeIntegration,
  eventFiltersIntegration,
  flush,
  init,
  linkedErrorsIntegration,
  makeNodeTransport,
  type NodeOptions,
  onUncaughtExceptionIntegration,
  onUnhandledRejectionIntegration,
} from '@sentry/node'
import {
  ERROR_REPORTING_PLACEHOLDER_DSN,
  ERROR_REPORTING_TUNNEL_URL,
  errorReportingDataCollection,
} from '@shared/error-reporting/error-report-constants'
import { retainErrorEventsOnly } from '@shared/error-reporting/error-report-envelope'
import { describeError } from '../../error-description'
import { createLogger } from '../../logger'
import type {
  ErrorReporter,
  ErrorReporterStartInput,
  ErrorReportOrigin,
} from '../../ports/error-reporter'
import {
  flushWithin,
  PROCESS_TAG,
  reportedOriginHint,
  sentryReportGate,
} from '../error-reporting/sentry-report-gate'

const logger = createLogger('node-sentry-error-reporter')

type NodeTransportOptions = Parameters<typeof makeNodeTransport>[0]
type NodeTransport = ReturnType<typeof makeNodeTransport>

/** Node's transport, sending only the error events the gate scrubbed, and only while enabled. */
function gatedNodeTransport(isEnabled: () => boolean, wasScrubbed: (event: unknown) => boolean) {
  return (options: NodeTransportOptions) => {
    const transport = makeNodeTransport(options)
    return {
      send: (envelope) =>
        isEnabled() && retainErrorEventsOnly(envelope, wasScrubbed)
          ? transport.send(envelope)
          : Promise.resolve({}),
      flush: (timeout) => transport.flush(timeout),
    } satisfies NodeTransport
  }
}

/** Sentry's fatal handling ends the process; the Host's failure policy keeps it running. */
function keepRunning() {}

/** The complete Sentry options for a Node Host. */
export function createNodeSentryOptions(input: ErrorReporterStartInput) {
  const gate = sentryReportGate(input)
  const options: NodeOptions = {
    dsn: ERROR_REPORTING_PLACEHOLDER_DSN,
    tunnel: ERROR_REPORTING_TUNNEL_URL,
    release: input.release,
    environment: input.environment,
    dataCollection: errorReportingDataCollection(),
    sendClientReports: false,
    maxBreadcrumbs: 0,
    attachStacktrace: false,
    includeLocalVariables: false,
    enableOpenTelemetrySetup: false,
    enableRuntimeChannelInjection: false,
    defaultIntegrations: false,
    integrations: [
      eventFiltersIntegration(),
      linkedErrorsIntegration(),
      dedupeIntegration(),
      // Sentry only captures: host-process-failure-policy.ts logs a failure and keeps the Host
      // running, so neither handler exits or logs the failure again.
      onUncaughtExceptionIntegration({ onFatalError: keepRunning }),
      onUnhandledRejectionIntegration({ mode: 'none' }),
    ],
    initialScope: {
      tags: { [PROCESS_TAG]: input.process },
      contexts: {
        os: { name: input.operatingSystem.name, version: input.operatingSystem.version },
        device: { arch: input.arch },
      },
    },
    transport: gatedNodeTransport(input.isEnabled, gate.wasScrubbed),
    beforeBreadcrumb: () => null,
    beforeSend: gate.beforeSend,
  }
  return options
}

/** Initializes Sentry in this Node Host and returns the error reporting port. */
export function startNodeSentryErrorReporter(input: ErrorReporterStartInput) {
  init(createNodeSentryOptions(input))
  return {
    captureException: (error: unknown, origin?: ErrorReportOrigin) => {
      try {
        captureException(error, reportedOriginHint(origin))
      } catch (captureError) {
        logger.warn('Could not record an error report', describeError(captureError))
      }
    },
    flush: async (timeoutMs) => {
      try {
        await flushWithin(flush, timeoutMs)
      } catch (flushError) {
        logger.warn('Pending error reports were not sent', describeError(flushError))
      }
    },
  } satisfies ErrorReporter
}
