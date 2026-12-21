import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import {
  type PendingSessionReport,
  SessionReportRepository,
  type SessionReportRepositoryShape,
} from '../../ports/session-report-repository'
import { SessionRepository, type SessionRepositoryShape } from '../../ports/session-repository'
import { installManualReportWakeHandler } from '../hive-parent-wake-request'
import {
  listSessionPendingReports,
  wakeSessionForPendingReportsOperation,
} from '../host-ui-session-pending-reports'

const TARGET = 'session-worker'

function report(id: string, sourceSessionId: string, createdAt: number) {
  const pending: PendingSessionReport = {
    reportId: id,
    correlationId: `correlation-${id}`,
    sourceSessionId,
    sourceRunId: `run-${sourceSessionId}`,
    authoredBy: `session-agent:${sourceSessionId}:run-${sourceSessionId}`,
    content: `report ${id}`,
    requestReply: false,
    createdAt,
  }
  return pending
}

function summary(id: string, title: string) {
  return fromPartial<SessionSummary>({ id: SessionId(id), title })
}

function read(
  args: readonly unknown[],
  pending: readonly PendingSessionReport[],
  sources: readonly SessionSummary[],
) {
  const listPending = vi.fn(() => Effect.succeed(pending))
  const listByIds = vi.fn(() => Effect.succeed(sources))
  const effect = listSessionPendingReports(args).pipe(
    Effect.provideService(
      SessionReportRepository,
      fromPartial<SessionReportRepositoryShape>({ listPending }),
    ),
    Effect.provideService(SessionRepository, fromPartial<SessionRepositoryShape>({ listByIds })),
  )
  return { result: Effect.runPromise(effect), listPending, listByIds }
}

describe('reading the reports a Session has not read yet', () => {
  it('lists them oldest first with each sender’s title, reading each sender once', async () => {
    const { result, listPending, listByIds } = read(
      [TARGET],
      [
        report('a', 'session-queen', 10),
        report('b', 'session-peer', 20),
        report('c', 'session-queen', 30),
      ],
      [summary('session-queen', 'Release Queen'), summary('session-peer', 'Docs peer')],
    )

    await expect(result).resolves.toEqual([
      {
        reportId: 'a',
        sourceSessionId: 'session-queen',
        sourceSessionTitle: 'Release Queen',
        content: 'report a',
        createdAt: 10,
      },
      {
        reportId: 'b',
        sourceSessionId: 'session-peer',
        sourceSessionTitle: 'Docs peer',
        content: 'report b',
        createdAt: 20,
      },
      {
        reportId: 'c',
        sourceSessionId: 'session-queen',
        sourceSessionTitle: 'Release Queen',
        content: 'report c',
        createdAt: 30,
      },
    ])
    expect(listPending).toHaveBeenCalledWith({ targetSessionId: TARGET })
    expect(listByIds).toHaveBeenCalledWith(['session-queen', 'session-peer'])
  })

  it('names no title for a sender the catalog no longer holds', async () => {
    const { result } = read([TARGET], [report('a', 'session-deleted', 10)], [])

    await expect(result).resolves.toEqual([
      expect.objectContaining({ reportId: 'a', sourceSessionTitle: null }),
    ])
  })

  it('reads no sender when nothing is pending', async () => {
    const { result, listByIds } = read([TARGET], [], [])

    await expect(result).resolves.toEqual([])
    expect(listByIds).not.toHaveBeenCalled()
  })

  it.each([[[]], [[TARGET, 'extra']], [[42]], [['']]])('refuses the arguments %j', async (args) => {
    const { result, listPending } = read(args, [], [])

    await expect(result).rejects.toThrow()
    expect(listPending).not.toHaveBeenCalled()
  })

  it('says reports are unavailable in a runtime without Session Control persistence', async () => {
    const effect = listSessionPendingReports([TARGET]).pipe(
      Effect.provideService(SessionRepository, fromPartial<SessionRepositoryShape>({})),
    )

    await expect(Effect.runPromise(effect)).rejects.toThrow(/unavailable/)
  })

  it('delegates sessions:wake-for-pending-reports to the installed wake handler and refuses when absent', async () => {
    await expect(
      Effect.runPromise(wakeSessionForPendingReportsOperation([TARGET])),
    ).resolves.toMatchObject({ status: 'refused', code: 'host_unavailable' })

    const wake = vi.fn(() => Effect.succeed({ status: 'started' as const, runId: 'run-wake-1' }))
    const release = installManualReportWakeHandler(wake)
    try {
      await expect(
        Effect.runPromise(wakeSessionForPendingReportsOperation([TARGET])),
      ).resolves.toEqual({ status: 'started', runId: 'run-wake-1' })
      expect(wake).toHaveBeenCalledWith(TARGET)
    } finally {
      release()
    }
  })
})
