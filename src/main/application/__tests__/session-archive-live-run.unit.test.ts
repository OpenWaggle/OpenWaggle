import { RunId, SessionId } from '@shared/types/brand'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { withRunAttachmentCleanup } from '../../adapters/session-control-run-executor'
import {
  SessionOrganizationRepository,
  type SessionOrganizationRepositoryShape,
} from '../../ports/session-organization-repository'
import { SessionControlAttachmentService } from '../../ports/session-control-attachment-service'
import { SessionWorkspaceResourceRepository } from '../../ports/session-workspace-resource-repository'
import {
  activeWaggleRuns,
  reserveActiveSessionRun,
  reserveWaggleSessionWriter,
} from '../active-session-runs'
import { dispatchAdmittedSessionControlCommand } from '../local-session-command-dispatcher'
import { unreferencedAttachmentCleanupForRun } from '../session-attachment-cleanup'
import {
  controlPayload,
  localUser,
  settingsLayer,
} from './local-session-command-dispatcher.test-support'
import { unusedDispatcherCommandDependencies } from './local-session-command-dispatcher-dependencies.test-support'
import { makePromotionReplacementLayer } from './session-control-promotion-replacement.test-support'

const RUN = RunId('run-live')

function untilAborted(signal: AbortSignal) {
  return Effect.callback<void>((resume) => {
    if (signal.aborted) return resume(Effect.void)
    signal.addEventListener('abort', () => resume(Effect.void), { once: true })
  })
}

/** A classic Run as its executor owns it: it releases its attachments, then settles. */
function classicRun(sessionId: SessionId, cleanup: () => void) {
  const run = reserveActiveSessionRun(sessionId, RUN)
  const settled = Effect.runPromise(
    withRunAttachmentCleanup({
      effect: untilAborted(run.controller.signal),
      attachments: { release: () => Effect.sync(cleanup) },
      attachmentIds: ['attachment-live-run'],
      sessionId,
      runId: RUN,
      ownerCallerId: localUser.callerId,
    }).pipe(Effect.ensuring(Effect.sync(run.release))),
  )
  return { settled, release: run.release }
}

/** An explicit Waggle as its command owns it: cleanup runs under the transition, then it settles. */
function waggleRun(sessionId: SessionId, cleanup: () => void) {
  const controller = new AbortController()
  const run = reserveWaggleSessionWriter(sessionId, controller, RUN)
  const release = () => {
    run.release()
    activeWaggleRuns.deleteIfCurrent(sessionId, controller)
  }
  const attachmentCleanup = unreferencedAttachmentCleanupForRun({ sessionId, runId: RUN })
  const settled = Effect.runPromise(
    untilAborted(controller.signal).pipe(
      Effect.ensuring(attachmentCleanup.asRunSettles.pipe(Effect.orDie)),
      Effect.ensuring(Effect.sync(release)),
      Effect.ensuring(attachmentCleanup.afterRunSettled.pipe(Effect.orDie)),
      Effect.provideService(
        SessionControlAttachmentService,
        fromPartial({ cleanupUnreferenced: () => Effect.sync(cleanup) }),
      ),
    ),
  )
  return { settled, release }
}

describe('archiving a Session with a live Run', () => {
  afterEach(() => vi.useRealTimers())

  it.each([
    ['classic', classicRun],
    ['explicit Waggle', waggleRun],
  ] as const)(
    'stops a %s Run whose teardown needs the transition the archive holds',
    async (kind, start) => {
      vi.useFakeTimers()
      const sessionId = SessionId(`session-archive-${kind}`)
      const cleanup = vi.fn()
      const run = start(sessionId, cleanup)
      const execute = vi.fn((input: Parameters<SessionOrganizationRepositoryShape['execute']>[0]) =>
        Effect.succeed({
          contractVersion: input.request.contractVersion,
          requestId: input.request.requestId,
          idempotencyKey: input.request.idempotencyKey,
          replayed: false,
          outcome: {
            operation: 'archive' as const,
            effect: 'session-archived' as const,
            sessionId,
            stateRevision: 2,
          },
        }),
      )
      const layer = Layer.mergeAll(
        settingsLayer,
        unusedDispatcherCommandDependencies(),
        makePromotionReplacementLayer({
          sessionId,
          revision: 1,
          run: { state: 'active', runId: RUN },
          followUpQueue: { state: 'running', revision: 0, items: [] },
        }).layer,
        Layer.succeed(
          SessionWorkspaceResourceRepository,
          fromPartial({ getBound: () => Effect.succeed(null) }),
        ),
        Layer.succeed(
          SessionOrganizationRepository,
          fromPartial({
            prepareArchive: () => Effect.succeed({ status: 'ready' as const }),
            execute,
          }),
        ),
      )
      const archive = Effect.runPromiseExit(
        dispatchAdmittedSessionControlCommand({
          caller: localUser,
          payload: controlPayload({ operation: 'archive', sessionId }),
        }).pipe(Effect.provide(layer)),
      )
      try {
        await vi.advanceTimersByTimeAsync(1_000)
        expect(cleanup).toHaveBeenCalledOnce()
        expect(execute).toHaveBeenCalledOnce()
        await expect(archive).resolves.toMatchObject({ _tag: 'Success' })
      } finally {
        // Break a deadlock so a failing assertion leaves no parked fiber behind.
        run.release()
        await vi.advanceTimersByTimeAsync(31_000)
        await archive
        await run.settled
      }
    },
  )
})
