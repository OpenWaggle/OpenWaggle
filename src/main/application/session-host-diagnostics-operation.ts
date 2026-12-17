/**
 * The Session Host's half of a feedback report (ADR 0079): its own versions and the recent lines
 * of its own log, so a report describes the Host that did the work wherever it runs.
 */
import { Schema } from '@shared/schema'
import type { SessionHostDiagnostics } from '@shared/types/feedback'
import * as Effect from 'effect/Effect'
import { getLogFilePath } from '../logger'
import { collectDiagnostics, readLogTail, redactForReport } from '../utils/feedback-report-sources'
import { withArgumentRefusal } from './host-ui-argument-schemas'
import { decodeSessionOperationArgument } from './host-ui-session-operation-validation'
import { platformPath } from '../platform/platform-services'

/** More lines than any report asks for; a feedback report sends 100. */
const MAX_LOG_LINE_COUNT = 1_000

const lineCountSchema = withArgumentRefusal(
  Schema.Int.pipe(
    Schema.check(Schema.makeFilter((count) => count >= 0 && count <= MAX_LOG_LINE_COUNT)),
  ),
  `Log line count must be a whole number from 0 to ${String(MAX_LOG_LINE_COUNT)}.`,
)

/** Versions always; log lines only when `rawLineCount` asks for some. */
export function getSessionHostDiagnosticsOperation(rawLineCount: unknown) {
  const path = platformPath()
  return Effect.gen(function* () {
    const lineCount = yield* decodeSessionOperationArgument(lineCountSchema, rawLineCount)
    const logPath = getLogFilePath()
    const recentLogs =
      logPath && lineCount > 0
        ? redactForReport(yield* Effect.promise(() => readLogTail(logPath, lineCount)))
        : ''
    const diagnostics: SessionHostDiagnostics = {
      ...collectDiagnostics(),
      logName: logPath ? path.basename(logPath) : '',
      recentLogs,
    }
    return diagnostics
  })
}
