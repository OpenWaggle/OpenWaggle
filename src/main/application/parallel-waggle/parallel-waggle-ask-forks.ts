/**
 * The forks and the first send of Ask other models (v1.1): each new Attempt is forked just before
 * the message, one after the other since each reads the source's tree, and then the message goes
 * to every one of them on its own model.
 */
import type { SessionId } from '@shared/types/brand'
import type { AskOtherModelsCommand } from '@shared/types/parallel-waggle'
import * as Effect from 'effect/Effect'
import { createLogger } from '../../logger'
import type { ParallelWaggleAskSource } from '../../domain/parallel-waggle/parallel-waggle-ask-source'
import type {
  ParallelWaggleGroupRecord,
  ParallelWaggleMemberRecord,
} from '../../ports/parallel-waggle-group-repository'
import type { ParallelWaggleContext } from './parallel-waggle-context'

const logger = createLogger('parallel-waggle')

/** How many new Attempts are sent the message at once; the forks themselves are made one by one. */
const SEND_CONCURRENCY = 4

/** Archives forks a command made before it gave up, so no half-made group leaves Sessions behind. */
export function archiveForks(ctx: ParallelWaggleContext, sessionIds: readonly SessionId[]) {
  return Effect.forEach(
    sessionIds,
    (sessionId) =>
      ctx.sessions
        .archive(sessionId)
        .pipe(
          Effect.catch((error) =>
            Effect.sync(() => logger.warn('Could not archive a fork', { error: error.message })),
          ),
        ),
    { discard: true },
  )
}

/** A planned Attempt and the Session forked for it. */
export interface ForkedAttempt {
  readonly member: ParallelWaggleMemberRecord
  readonly sessionId: SessionId
}

export function forkAttempts(
  ctx: ParallelWaggleContext,
  input: {
    readonly command: AskOtherModelsCommand
    readonly source: ParallelWaggleAskSource
    readonly message: { readonly nodeId: string }
    readonly baseCommit: string | null
    readonly members: readonly ParallelWaggleMemberRecord[]
    readonly authorizationCeiling: ParallelWaggleGroupRecord['authorizationCeiling']
  },
) {
  return Effect.gen(function* () {
    const forked: ForkedAttempt[] = []
    for (const member of input.members) {
      const outcome = yield* Effect.result(
        ctx.sessions.forkBefore({
          idempotencyKey: `${input.command.idempotencyKey}:fork:${String(member.index)}`,
          sourceSessionId: input.source.sessionId,
          nodeId: input.message.nodeId,
          baseCommit: input.baseCommit,
          projectPath: input.source.projectPath,
          authorizationCeiling: input.authorizationCeiling,
        }),
      )
      const failure =
        outcome._tag === 'Failure'
          ? `The Session could not be forked: ${outcome.failure.message}`
          : outcome.success.status === 'refused'
            ? outcome.success.message
            : null
      if (failure !== null) {
        yield* archiveForks(
          ctx,
          forked.map((entry) => entry.sessionId),
        )
        return { refused: failure } as const
      }
      if (outcome._tag === 'Success' && outcome.success.status === 'forked') {
        forked.push({ member, sessionId: outcome.success.sessionId })
      }
    }
    return { forked } as const
  })
}

function sendMessage(
  ctx: ParallelWaggleContext,
  group: ParallelWaggleGroupRecord,
  attempt: ForkedAttempt,
) {
  const { member, sessionId } = attempt
  return ctx.sessions
    .restart({
      sessionId,
      prompt: group.promptText,
      attachmentIds: [],
      model: member.model,
      thinkingLevel: member.thinkingLevel,
      authorizationCeiling: group.authorizationCeiling,
    })
    .pipe(
      Effect.map((outcome) => (outcome.status === 'started' ? null : outcome.message)),
      Effect.catch((error) => Effect.succeed(error.message)),
    )
}

/** Sends the message to each new Attempt; one the Host would not start leaves the group. */
export function startAttempts(
  ctx: ParallelWaggleContext,
  group: ParallelWaggleGroupRecord,
  attempts: readonly ForkedAttempt[],
) {
  return Effect.gen(function* () {
    const results = yield* Effect.forEach(
      attempts,
      (attempt) =>
        sendMessage(ctx, group, attempt).pipe(
          Effect.map((message) => ({ member: attempt.member, message })),
        ),
      { concurrency: SEND_CONCURRENCY },
    )
    const failed = results.filter((entry) => entry.message !== null)
    for (const { member, message } of failed) {
      logger.warn('An Attempt could not be sent the message', { memberId: member.id, message })
      yield* ctx.repository.setMemberState(member.id, 'failed')
    }
    yield* ctx.repository.setMembership(
      failed.map((entry) => entry.member.id),
      'detached',
    )
    // A fork that never got the message is an empty copy of the source: it leaves no Session or
    // worktree behind, as a fork that failed before the group was written.
    const failedIds = new Set(failed.map((entry) => entry.member.id))
    yield* archiveForks(
      ctx,
      attempts
        .filter((attempt) => failedIds.has(attempt.member.id))
        .map((attempt) => attempt.sessionId),
    )
    return failed.length === 0 ? null : (failed[0]?.message ?? null)
  })
}

/**
 * The forks of a group a crash left unsent: an Attempt that holds a message to send (the ask's
 * forks do, the joined Session does not), whose Session has not run since it was forked. A replay
 * of the command sends it, so the replay returns the group the first try meant to make.
 */
export function resendUnsent(ctx: ParallelWaggleContext, group: ParallelWaggleGroupRecord) {
  return Effect.gen(function* () {
    const members = yield* ctx.repository.listMembers(group.id)
    const unsent: ForkedAttempt[] = []
    for (const member of members) {
      if (
        member.role !== 'attempt' ||
        member.membership !== 'active' ||
        member.sessionId === null ||
        member.launchPrompt === null
      ) {
        continue
      }
      const facts = yield* ctx.sessions
        .facts(member.sessionId)
        .pipe(Effect.catch(() => Effect.succeed(null)))
      if (facts !== null && !facts.archived && facts.run === 'none' && facts.activeRunId === null) {
        unsent.push({ member, sessionId: member.sessionId })
      }
    }
    if (unsent.length > 0) yield* startAttempts(ctx, group, unsent)
  })
}
