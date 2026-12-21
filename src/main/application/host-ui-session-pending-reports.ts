import { SessionId } from '@shared/types/brand'
import type { SessionPendingReport } from '@shared/types/session-pending-report'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import { SessionReportRepository } from '../ports/session-report-repository'
import { SessionRepository } from '../ports/session-repository'
import { runManualReportWake } from './hive-parent-wake-request'
import { invalid, requireArgCount, validateSessionId } from './host-ui-session-operation-validation'

/**
 * The reports sent to a Session that no model request has read yet, oldest first, each with its
 * sender's title, for the composer's read-only list (ADR 0030). A delivered report leaves the
 * list. The transcript shows no row for it (a hidden custom entry).
 */
export function listSessionPendingReports(args: readonly unknown[]) {
  return Effect.gen(function* () {
    yield* requireArgCount(args, 1)
    const sessionId = yield* validateSessionId(args[0])
    // Optional in the type, as Follow-up edit holds are: the Session Host provides it with Session
    // Control persistence, and a runtime without it cannot list what it never stored.
    const reports = yield* Effect.serviceOption(SessionReportRepository)
    if (Option.isNone(reports)) {
      return yield* invalid('Reports are unavailable without Session Control persistence.')
    }
    const pending = yield* reports.value.listPending({ targetSessionId: String(sessionId) })
    if (pending.length === 0) return []
    const sourceIds = [...new Set(pending.map((report) => report.sourceSessionId))].map(SessionId)
    const sources = yield* (yield* SessionRepository).listByIds(sourceIds)
    const titleById = new Map(sources.map((source) => [String(source.id), source.title]))
    return pending.map(
      (report) =>
        ({
          reportId: report.reportId,
          sourceSessionId: SessionId(report.sourceSessionId),
          sourceSessionTitle: titleById.get(report.sourceSessionId) ?? null,
          content: report.content,
          createdAt: report.createdAt,
        }) satisfies SessionPendingReport,
    )
  })
}

/**
 * Wakes an idle Session at the desktop user's request so it reads its pending FYI reports without
 * the user sending a chat prompt (ADR 0059 amendment).
 */
export function wakeSessionForPendingReportsOperation(args: readonly unknown[]) {
  return Effect.gen(function* () {
    yield* requireArgCount(args, 1)
    const sessionId = yield* validateSessionId(args[0])
    return yield* runManualReportWake(String(sessionId))
  })
}
