import { parseJsonUnknown } from '@shared/schema'
import { decodeSessionControlMutationRequest } from '@shared/schemas/session-control'
import { SessionId } from '@shared/types/brand'
import { SESSION_CONTROL_CONTRACT_VERSION } from '@shared/types/session-control'
import * as Effect from 'effect/Effect'
import type { ActionRunService } from '../ports/action-run-service'
import type { DesktopServiceBroker } from '../ports/desktop-service-broker'
import type { SessionHostRecoveryResult } from '../ports/session-host-recovery-repository'
import type { SessionOrganizationRequest } from '../ports/session-organization-repository'
import { SessionOrganizationRepository } from '../ports/session-organization-repository'
import {
  type PreparedWorkspaceHandoff,
  SessionWorkspaceHandoffPreparationError,
  SessionWorkspaceHandoffService,
} from '../ports/session-workspace-handoff-service'
import type { SessionWorkspaceResourceRepository } from '../ports/session-workspace-resource-repository'
import type { TerminalService } from '../ports/terminal-service'
import { SettingsService } from '../services/settings-service'
import { withSessionActionRelease } from './action-workspace-release'
import { withSessionDesktopRemoval } from './session-desktop-removal'
import { refuseRestoreWhileRemovalFenced } from './session-restore-fence'
import {
  deferArchiveUntilRunEnds,
  liveCallerRunOfSession,
  withdrawSelfArchives,
} from './session-self-archive'
import { recordUsageStatisticsObservation } from './usage-statistics-recording'

const HANDOFF_RECOVERY_RETRY_COUNT = 2
const HANDOFF_RECOVERY_RETRY_DELAY_MS = 25
/** A Git error quoted in a refusal can run long; the person reads the start of it. */
const HANDOFF_REFUSAL_MESSAGE_MAX_LENGTH = 2_000

/**
 * What a refused handoff tells the person: the message of what refused it. The handoff's Git
 * adapters write those as sentences (a submodule refusal names the submodule and what to do).
 */
function handoffRefusalMessage(error: SessionWorkspaceHandoffPreparationError) {
  const message = error.cause instanceof Error ? error.cause.message.trim() : ''
  if (message.length <= HANDOFF_REFUSAL_MESSAGE_MAX_LENGTH) return message || undefined
  return `${message.slice(0, HANDOFF_REFUSAL_MESSAGE_MAX_LENGTH - 1)}…`
}

function leftTargetUntouched(error: Error) {
  return error instanceof SessionWorkspaceHandoffPreparationError && error.targetUntouched === true
}

function classifyPreparationFailure(error: Error) {
  if (!(error instanceof SessionWorkspaceHandoffPreparationError)) {
    return { kind: 'failed', error } as const
  }
  const message = handoffRefusalMessage(error)
  return { kind: 'rejected', code: error.code, ...(message ? { message } : {}) } as const
}

/** A refused preparation, as the repository records it in the handoff's rejected outcome. */
function preparationRejection(refused: {
  readonly code: SessionWorkspaceHandoffPreparationError['code']
  readonly message?: string
}) {
  return {
    preparationRejectionCode: refused.code,
    ...(refused.message ? { preparationRejectionMessage: refused.message } : {}),
  }
}

function executeExistingWorkspaceHandoff(input: {
  readonly callerId: string
  readonly request: SessionOrganizationRequest & {
    readonly command: Extract<SessionOrganizationRequest['command'], { operation: 'handoff' }>
  }
  readonly preparedHandoff: Extract<PreparedWorkspaceHandoff, { transfer: 'deferred-existing' }>
}) {
  return Effect.gen(function* () {
    const repository = yield* SessionOrganizationRepository
    const handoff = yield* SessionWorkspaceHandoffService
    const admitted = yield* repository.admitExistingHandoff(input).pipe(Effect.result)
    if (admitted._tag === 'Failure') {
      yield* handoff.complete(input.preparedHandoff, false)
      return yield* Effect.fail(admitted.failure)
    }
    const admission = admitted.success
    if (admission.status === 'completed') {
      yield* handoff.complete(input.preparedHandoff, false)
      return admission.response
    }

    const applied = yield* handoff.apply(input.preparedHandoff).pipe(Effect.result)
    if (applied._tag === 'Failure') {
      // An apply that refused before its first write left the target as it was. Rolling that
      // back changes nothing, and waits again for a repository another process is changing.
      const targetRestored =
        leftTargetUntouched(applied.failure) ||
        (yield* handoff.rollback(input.preparedHandoff).pipe(Effect.result))._tag === 'Success'
      const refused = classifyPreparationFailure(applied.failure)
      const response = yield* repository.abortExistingHandoff({
        ...input,
        handoff: admission.handoff,
        targetRestored,
        ...(refused.kind === 'rejected' ? { rejectionCode: refused.code } : {}),
        ...(refused.kind === 'rejected' && refused.message
          ? { rejectionMessage: refused.message }
          : {}),
      })
      if (targetRestored) yield* handoff.complete(input.preparedHandoff, false)
      return response
    }

    const completed = yield* repository
      .completeExistingHandoff({ ...input, handoff: admission.handoff })
      .pipe(Effect.result)
    if (completed._tag === 'Success') {
      yield* handoff.complete(input.preparedHandoff, true)
      yield* repository.completeHandoffCleanup(input)
      return completed.success
    }

    const rollback = yield* handoff.rollback(input.preparedHandoff).pipe(Effect.result)
    const aborted = yield* repository
      .abortExistingHandoff({
        ...input,
        handoff: admission.handoff,
        targetRestored: rollback._tag === 'Success',
      })
      .pipe(Effect.result)
    if (aborted._tag === 'Failure') return yield* Effect.fail(completed.failure)
    if (rollback._tag === 'Success') yield* handoff.complete(input.preparedHandoff, false)
    return aborted.success
  })
}

export function organizeSession(input: {
  readonly callerId: string
  readonly request: SessionOrganizationRequest
}) {
  return Effect.gen(function* () {
    const repository = yield* SessionOrganizationRepository
    if (input.request.command.operation === 'archive') {
      const admission = yield* repository.prepareArchive({
        ...input,
        request: { ...input.request, command: input.request.command },
      })
      if (admission.status === 'completed') return admission.response
      const sessionId = SessionId(input.request.command.sessionId)
      const archive = withSessionDesktopRemoval(sessionId, repository.execute(input))
      const callerRunId = liveCallerRunOfSession(input.callerId, sessionId)
      return yield* callerRunId === undefined
        ? archive
        : deferArchiveUntilRunEnds({
            sessionId,
            runId: callerRunId,
            request: input.request,
            archive,
          })
    }
    return yield* input.request.command.operation === 'handoff'
      ? withSessionActionRelease(
          SessionId(input.request.command.sessionId),
          organizeSessionWithoutArchive(input),
          'after',
        ).pipe(
          Effect.tap((response) =>
            !response.replayed && response.outcome.effect === 'session-handed-off'
              ? recordUsageStatisticsObservation({ kind: 'feature', flag: 'fork_or_handoff' })
              : Effect.void,
          ),
        )
      : input.request.command.operation === 'unarchive'
        ? refuseRestoreWhileRemovalFenced(SessionId(input.request.command.sessionId)).pipe(
            Effect.andThen(organizeSessionWithoutArchive(input)),
            Effect.tap((response) =>
              Effect.sync(() => {
                if (!response.replayed && response.outcome.effect === 'session-unarchived') {
                  withdrawSelfArchives(SessionId(input.request.command.sessionId))
                }
              }),
            ),
          )
        : organizeSessionWithoutArchive(input)
  })
}

function resolveHandoffDefaultStartFromOrigin(
  workspace: Extract<SessionOrganizationRequest['command'], { operation: 'handoff' }>['workspace'],
) {
  if (workspace.mode !== 'new-worktree' || workspace.startFromOrigin !== undefined) {
    return Effect.succeed<boolean | undefined>(undefined)
  }
  return Effect.serviceOption(SettingsService).pipe(
    Effect.flatMap((settingsService) =>
      settingsService._tag === 'Some'
        ? settingsService.value.get().pipe(
            Effect.map((settings) => settings.newWorktreesStartFromOrigin),
            Effect.orElseSucceed(() => undefined),
          )
        : Effect.succeed<boolean | undefined>(undefined),
    ),
  )
}

function organizeSessionWithoutArchive(input: {
  readonly callerId: string
  readonly request: SessionOrganizationRequest
}) {
  return Effect.gen(function* () {
    const repository = yield* SessionOrganizationRepository
    if (input.request.command.operation !== 'handoff') return yield* repository.execute(input)
    const handoff = yield* SessionWorkspaceHandoffService
    const preparation = yield* handoff
      .prepare({
        callerId: input.callerId,
        request: { ...input.request, command: input.request.command },
      })
      .pipe(Effect.result)
    const failure =
      preparation._tag === 'Failure' ? classifyPreparationFailure(preparation.failure) : undefined
    if (failure?.kind === 'failed') {
      return yield* Effect.fail(failure.error)
    }
    const preparedHandoff = preparation._tag === 'Success' ? preparation.success : undefined
    if (preparedHandoff?.transfer === 'deferred-existing') {
      return yield* executeExistingWorkspaceHandoff({
        ...input,
        request: { ...input.request, command: input.request.command },
        preparedHandoff,
      })
    }
    const defaultStartFromOrigin = yield* resolveHandoffDefaultStartFromOrigin(
      input.request.command.workspace,
    )
    const response = yield* repository.execute({
      ...input,
      ...(preparedHandoff ? { preparedHandoff } : {}),
      ...(failure?.kind === 'rejected' ? preparationRejection(failure) : {}),
      ...(defaultStartFromOrigin !== undefined ? { defaultStartFromOrigin } : {}),
    })
    if (preparedHandoff) {
      yield* handoff.complete(preparedHandoff, response.outcome.effect === 'session-handed-off')
      if (
        preparedHandoff.transfer === 'release-existing-refs' &&
        response.outcome.effect === 'session-handed-off'
      ) {
        yield* repository.completeHandoffCleanup({
          callerId: input.callerId,
          request: { ...input.request, command: input.request.command },
        })
      }
    }
    return response
  })
}

export function recoverPendingSessionHandoffs(
  pendingHandoffs: SessionHostRecoveryResult['pendingHandoffs'],
) {
  return Effect.forEach(pendingHandoffs, (pending) =>
    recoverPendingHandoff(pending, HANDOFF_RECOVERY_RETRY_COUNT).pipe(Effect.result),
  )
}

function recoverPendingHandoff(
  pending: SessionHostRecoveryResult['pendingHandoffs'][number],
  retriesRemaining: number,
): Effect.Effect<
  unknown,
  unknown,
  | SessionOrganizationRepository
  | SessionWorkspaceHandoffService
  | TerminalService
  | ActionRunService
  | SessionWorkspaceResourceRepository
  | DesktopServiceBroker
> {
  const recovery = Effect.gen(function* () {
    const request = yield* Effect.try({
      try: () =>
        decodeSessionControlMutationRequest({
          contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
          requestId: `host-recovery:${pending.operationId}`,
          idempotencyKey: pending.idempotencyKey,
          command: parseJsonUnknown(pending.requestJson),
        }),
      catch: (cause) =>
        new Error(`Pending handoff ${pending.operationId} has an invalid durable request.`, {
          cause,
        }),
    })
    if (request.command.operation !== 'handoff') {
      return yield* Effect.fail(
        new Error(`Pending handoff ${pending.operationId} does not contain a handoff command.`),
      )
    }
    return yield* organizeSession({
      callerId: pending.callerId,
      request: { ...request, command: request.command },
    })
  })
  return recovery.pipe(
    Effect.catch((error) =>
      retriesRemaining <= 0
        ? Effect.fail(error)
        : Effect.sleep(HANDOFF_RECOVERY_RETRY_DELAY_MS).pipe(
            Effect.andThen(recoverPendingHandoff(pending, retriesRemaining - 1)),
          ),
    ),
  )
}
