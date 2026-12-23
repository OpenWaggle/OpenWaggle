/**
 * ParallelWaggleSessions on the Session Host (ADR 0100). A member is an ordinary root Session, so
 * everything goes through the paths the desktop app and `hive launch` use: the lifecycle `launch`,
 * Session Control, Session queries, and the Hive-aware archive. Nothing here is a second way to
 * make or read a Session.
 */
import { SessionId } from '@shared/types/brand'
import { SESSION_CONTROL_CONTRACT_VERSION } from '@shared/types/session-control'
import { SESSION_LIFECYCLE_CONTRACT_VERSION } from '@shared/types/session-lifecycle'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as SqlClient from 'effect/sql/SqlClient'
import { type HostRunnerServices, runHostEffect } from '../application/host-effect-runner'
import { archiveSessionWithHive } from '../application/host-ui-hive-removal-operations'
import { dispatchNestedLocalSessionCommand } from '../application/local-session-nested-command'
import {
  ParallelWaggleSessions,
  type ParallelWaggleLaunchInput,
  type ParallelWaggleLaunchOutcome,
  type ParallelWaggleRestartInput,
  type ParallelWaggleRestartOutcome,
  type ParallelWaggleSessionsShape,
} from '../ports/parallel-waggle-sessions'
import { SessionControlAttachmentService } from '../ports/session-control-attachment-service'
import {
  attachmentBytes,
  copyUnboundAttachments,
  RETAINED_ATTACHMENT_OWNER,
} from './parallel-waggle-attachment-copies'
import {
  readMemberCostUsd,
  readMemberFacts,
  readMemberLastReply,
} from './parallel-waggle-sessions-read'
import { sessionSetupState, settleSessionSetup } from './parallel-waggle-setup-host'

const DESKTOP_CALLER = 'gui:local-user'

function failure(cause: unknown) {
  return cause instanceof Error ? cause : new Error(String(cause))
}

function launchRequest(input: ParallelWaggleLaunchInput) {
  const specialization = { modelId: input.model, thinkingLevel: input.thinkingLevel }
  const common = {
    operation: 'launch',
    ...(input.title === undefined ? {} : { title: input.title }),
    specialization,
    objective: input.prompt,
    attachmentIds: [...input.attachmentIds],
  } as const
  if (input.projectPath === null) return { ...common, chat: {} } as const
  const workspace =
    input.workspace.kind === 'worktree'
      ? ({ mode: 'new-worktree', baseRef: input.workspace.baseCommit } as const)
      : ({ mode: 'local' } as const)
  return { ...common, projectPath: input.projectPath, workspace } as const
}

function launch(input: ParallelWaggleLaunchInput) {
  return Effect.gen(function* () {
    const result = yield* dispatchNestedLocalSessionCommand({
      caller: { callerId: DESKTOP_CALLER, workingDirectory: input.projectPath ?? process.cwd() },
      payload: {
        contract: 'session-lifecycle-v2',
        request: {
          contractVersion: SESSION_LIFECYCLE_CONTRACT_VERSION,
          requestId: globalThis.crypto.randomUUID(),
          idempotencyKey: input.idempotencyKey,
          command: launchRequest(input),
        },
      },
    })
    if (result.contract !== 'session-lifecycle-v2') {
      return yield* Effect.fail(new Error('The Host answered a launch wrongly.'))
    }
    const { outcome } = result.response
    if (outcome.effect === 'launched-root') {
      return {
        status: 'launched',
        sessionId: SessionId(outcome.sessionId),
        runId: outcome.runId,
      } as const satisfies ParallelWaggleLaunchOutcome
    }
    if (outcome.effect === 'rejected') {
      // A refusal the person cannot fix by waiting is final; a retryable one is tried again.
      if (outcome.retryable) {
        return yield* Effect.fail(
          new Error(`The Host could not launch a Session: ${outcome.code}.`),
        )
      }
      return {
        status: 'refused',
        message: `The Host refused to start a Session (${outcome.code}).`,
      } as const satisfies ParallelWaggleLaunchOutcome
    }
    return yield* Effect.fail(new Error('The Host answered a launch with another effect.'))
  })
}

function restart(input: ParallelWaggleRestartInput) {
  return Effect.gen(function* () {
    // Before the first Run, the Session's setup may hold an answer a sibling's setup was given.
    yield* settleSessionSetup(input.sessionId)
    const result = yield* dispatchNestedLocalSessionCommand({
      caller: { callerId: DESKTOP_CALLER, workingDirectory: process.cwd() },
      payload: {
        contract: 'session-control-v2',
        request: {
          contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
          requestId: globalThis.crypto.randomUUID(),
          idempotencyKey: globalThis.crypto.randomUUID(),
          command: {
            operation: 'message',
            sessionId: input.sessionId,
            input: { text: input.prompt, attachmentIds: [...input.attachmentIds] },
          },
        },
      },
    })
    if (result.contract !== 'session-control-v2' || !('effect' in result.response.outcome)) {
      return yield* Effect.fail(new Error('The Host answered a message wrongly.'))
    }
    const { outcome } = result.response
    if (outcome.effect === 'started-run') return { status: 'started' } as const
    return {
      status: 'refused',
      message:
        outcome.effect === 'rejected'
          ? (outcome.message ?? `The Host refused to start the Run (${outcome.code}).`)
          : 'The Host kept the prompt as a Follow-up instead of starting a Run.',
    } as const satisfies ParallelWaggleRestartOutcome
  })
}

function interrupt(input: { readonly sessionId: SessionId; readonly runId: string }) {
  return dispatchNestedLocalSessionCommand({
    caller: { callerId: DESKTOP_CALLER, workingDirectory: process.cwd() },
    payload: {
      contract: 'session-control-v2',
      request: {
        contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
        requestId: globalThis.crypto.randomUUID(),
        idempotencyKey: globalThis.crypto.randomUUID(),
        command: { operation: 'interrupt', sessionId: input.sessionId, expectedRunId: input.runId },
      },
    },
  }).pipe(Effect.asVoid)
}

export function makeHostParallelWaggleSessions(sql: SqlClient.SqlClient) {
  // The Exit comes back whole: a failure stays a failure, a defect a defect, and aborting the
  // caller interrupts the Host's effect.
  const viaHost = <A>(effect: Effect.Effect<A, unknown, HostRunnerServices>) =>
    Effect.promise((signal) => runHostEffect(effect, { signal })).pipe(
      Effect.flatMap((exit) => exit),
      Effect.mapError(failure),
    )
  const shape: ParallelWaggleSessionsShape = {
    launch: (input) => viaHost(launch(input)),
    facts: (sessionId) => viaHost(readMemberFacts(sessionId)),
    setupState: (sessionId) => viaHost(sessionSetupState(sessionId)),
    restart: (input) => viaHost(restart(input)),
    lastReply: (input) => viaHost(readMemberLastReply(input)),
    costUsd: (input) => viaHost(readMemberCostUsd(input)),
    interrupt: (input) => viaHost(interrupt(input)),
    archive: (sessionId) => viaHost(archiveSessionWithHive(sessionId)),
    copyAttachments: (input) => {
      const ownerCallerId = input.from === 'caller' ? DESKTOP_CALLER : RETAINED_ATTACHMENT_OWNER
      return Effect.gen(function* () {
        const bytes = yield* attachmentBytes(sql, input.attachmentIds, ownerCallerId)
        // The copies are unbound until their Session sends them, so they count against the quota.
        if (input.to === 'caller') {
          yield* viaHost(
            Effect.flatMap(SessionControlAttachmentService, (attachments) =>
              attachments.assertCapacity({
                ownerCallerId: DESKTOP_CALLER,
                additionalBytes: bytes * input.copies,
              }),
            ),
          )
        }
        return yield* copyUnboundAttachments(sql, {
          ...input,
          ownerCallerId: DESKTOP_CALLER,
          retainedOwner: RETAINED_ATTACHMENT_OWNER,
        })
      }).pipe(Effect.mapError(failure))
    },
    discardAttachments: (input) =>
      viaHost(
        Effect.flatMap(SessionControlAttachmentService, (attachments) =>
          attachments.discardUnbound({
            attachmentIds: input.attachmentIds,
            ownerCallerId: input.owner === 'caller' ? DESKTOP_CALLER : RETAINED_ATTACHMENT_OWNER,
          }),
        ),
      ),
  }
  return shape
}

export const HostParallelWaggleSessionsLive: Layer.Layer<
  ParallelWaggleSessions,
  never,
  SqlClient.SqlClient
> = Layer.effect(
  ParallelWaggleSessions,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    return ParallelWaggleSessions.of(makeHostParallelWaggleSessions(sql))
  }),
)
