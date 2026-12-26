/**
 * Sentry adapter for the Electron main process: the GUI main process and the Session Host
 * (ADR 0045). Vendor imports stay in this directory.
 *
 * Only errors are reported. Breadcrumbs, release-health sessions, tracing, profiling, screenshots,
 * local variables, source lines, console and network capture, child-process instrumentation and
 * native crash dump upload are all off, because `defaultIntegrations` is off and only the
 * integrations below are installed. Every report is posted to the OpenWaggle endpoint through
 * `tunnel`, under a placeholder DSN the endpoint replaces. Nothing is sent while Usage statistics
 * are off: `beforeSend` drops the report, and the transport drops anything that still reaches it.
 */

import {
  captureException,
  captureMessage,
  dedupeIntegration,
  type ElectronMainOptions,
  electronContextIntegration,
  eventFiltersIntegration,
  flush,
  IPCMode,
  init,
  linkedErrorsIntegration,
  normalizePathsIntegration,
  onUncaughtExceptionIntegration,
  onUnhandledRejectionIntegration,
} from '@sentry/electron/main'
import {
  ERROR_REPORTING_PLACEHOLDER_DSN,
  ERROR_REPORTING_TUNNEL_URL,
  errorReportingDataCollection,
} from '@shared/error-reporting/error-report-constants'
import {
  EXITED_PROCESS_TAG,
  PROCESS_EXIT_CODE_TAG,
  PROCESS_EXIT_TAG,
  REPORTED_PROCESS_EXITS,
} from '@shared/error-reporting/error-report-process-exit'
import { app, ipcMain } from 'electron'
import { describeError } from '../../../error-description'
import { createLogger } from '../../../logger'
import type {
  ErrorReporter,
  ErrorReporterStartInput,
  ErrorReportOrigin,
} from '../../../ports/error-reporter'
import {
  flushWithin,
  PROCESS_TAG,
  reportedOriginHint,
  sentryReportGate,
} from '../../error-reporting/sentry-report-gate'
import { createGatedElectronTransport } from './sentry-gated-transport'

const logger = createLogger('sentry-main-error-reporter')

/**
 * The SDK's IPC channel on which a renderer sets this process's scope: its default namespace,
 * `sentry-ipc`, and the `scope` channel. Only the SDK's scope-to-main integration uses it, which
 * the renderer leaves out with the other default integrations.
 */
const RENDERER_SCOPE_CHANNEL = 'sentry-ipc.scope'
const FATAL_PROCESS_EXITS: ReadonlySet<string> = new Set([
  'crashed',
  'oom',
  'launch-failed',
  'integrity-failure',
])

type SentryIntegration = Extract<
  NonNullable<ElectronMainOptions['integrations']>,
  readonly unknown[]
>[number]

export type SentryMainErrorReporterInput = ErrorReporterStartInput

function reportProcessExit(exitedProcess: string, reason: string, exitCode: number) {
  if (!REPORTED_PROCESS_EXITS.has(reason)) return
  const tags = {
    [EXITED_PROCESS_TAG]: exitedProcess,
    [PROCESS_EXIT_TAG]: reason,
    // The only fact that tells the causes of a crash apart, since no native dump is uploaded.
    [PROCESS_EXIT_CODE_TAG]: String(exitCode),
  }
  // Scrubbing drops this message like any other; the endpoint writes it again from the tags.
  captureMessage(`'${exitedProcess}' process exited with '${reason}'`, {
    level: FATAL_PROCESS_EXITS.has(reason) ? 'fatal' : 'warning',
    tags,
    // Without the exit code, so one kind of exit stays one issue with its codes listed as a tag.
    fingerprint: ['process-exit', exitedProcess, reason],
  })
}

/**
 * Reports an Electron child or renderer process that ended abnormally, by its process type, exit
 * reason and exit code only. It replaces the SDK's child-process integration, which also
 * instruments every Node.js child process and worker thread of the app and reports errors the app
 * handles.
 */
export function processExitIntegration() {
  return {
    name: 'OpenWaggleProcessExit',
    setupOnce() {
      app.on('child-process-gone', (_event, { type, reason, exitCode }) =>
        reportProcessExit(type, reason, exitCode),
      )
      app.on('render-process-gone', (_event, _contents, { reason, exitCode }) =>
        reportProcessExit('renderer', reason, exitCode),
      )
    },
  } satisfies SentryIntegration
}

/** The complete Sentry options for a main process. */
export function createSentryMainOptions(input: SentryMainErrorReporterInput) {
  // The events `beforeSend` scrubbed; the transport sends no other event.
  const gate = sentryReportGate(input)
  const options: ElectronMainOptions = {
    dsn: ERROR_REPORTING_PLACEHOLDER_DSN,
    tunnel: ERROR_REPORTING_TUNNEL_URL,
    release: input.release,
    environment: input.environment,
    // Replaces the deprecated `sendDefaultPii: false`, and also turns off IP inference.
    dataCollection: errorReportingDataCollection(),
    sendClientReports: false,
    maxBreadcrumbs: 0,
    attachStacktrace: false,
    attachScreenshot: false,
    enableRendererProfiling: false,
    includeLocalVariables: false,
    // Tracing is off, so Sentry's OpenTelemetry tracer, propagator and context manager stay out
    // (SDK 11 defaults to this too; it no longer has the `enableLogs` switch and only sends logs
    // through its logging APIs and integrations, which this list leaves out).
    enableOpenTelemetrySetup: false,
    // SDK 11 hooks module loading so its channel-based integrations can instrument libraries;
    // none of them is in the list below, so the hooks would only cost startup time.
    enableRuntimeChannelInjection: false,
    // Renderers reach the main process over the preload's IPC bridge, never a custom protocol.
    ipcMode: IPCMode.Classic,
    defaultIntegrations: false,
    integrations: [
      eventFiltersIntegration(),
      linkedErrorsIntegration(),
      dedupeIntegration(),
      onUncaughtExceptionIntegration(),
      onUnhandledRejectionIntegration({ mode: 'warn' }),
      processExitIntegration(),
      electronContextIntegration(),
      // Runs last so the app path in every frame is already normalized to `app:///`.
      normalizePathsIntegration(),
    ],
    initialScope: {
      tags: { [PROCESS_TAG]: input.process },
      contexts: {
        os: { name: input.operatingSystem.name, version: input.operatingSystem.version },
        device: { arch: input.arch },
      },
    },
    transport: createGatedElectronTransport(input.isEnabled, gate.wasScrubbed),
    beforeBreadcrumb: () => null,
    beforeSend: gate.beforeSend,
  }
  return options
}

/** Initializes Sentry in this main process and returns the error reporting port. */
export function startSentryMainErrorReporter(input: SentryMainErrorReporterInput) {
  init(createSentryMainOptions(input))
  // A page script could otherwise set tags, extras, the user or attachments on every report.
  ipcMain.removeAllListeners(RENDERER_SCOPE_CHANNEL)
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
