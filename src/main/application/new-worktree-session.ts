import { SessionId } from '@shared/types/brand'
import { SESSION_LIFECYCLE_CONTRACT_VERSION } from '@shared/types/session-lifecycle'
import * as Effect from 'effect/Effect'
import { runHostEffect } from './host-effect-runner'
import { dispatchNestedLocalSessionCommand } from './local-session-nested-command'

/*
 * The new Session "Work on this" starts, for a pull request and for an issue alike: a desktop
 * Session in a new managed worktree, made the way `sessions:create` makes one.
 */

export interface NewWorktreeSession {
  readonly projectPath: string
  /** The reference and title the Sidebar row shows, so it is findable at once. */
  readonly title: string
  /**
   * What the worktree is born from. Left out, the project's own policy decides
   * (`newWorktreesStartFromOrigin`), as for any new Session in that project.
   */
  readonly baseRef?: string
}

function createSessionOnHost(input: NewWorktreeSession) {
  return Effect.gen(function* () {
    const result = yield* dispatchNestedLocalSessionCommand({
      caller: { callerId: 'gui:local-user', workingDirectory: input.projectPath },
      payload: {
        contract: 'session-lifecycle-v2',
        request: {
          contractVersion: SESSION_LIFECYCLE_CONTRACT_VERSION,
          requestId: globalThis.crypto.randomUUID(),
          idempotencyKey: globalThis.crypto.randomUUID(),
          command: {
            operation: 'create',
            projectPath: input.projectPath,
            title: input.title,
            workspace: {
              mode: 'new-worktree',
              ...(input.baseRef === undefined
                ? {}
                : { baseRef: input.baseRef, startFromOrigin: false }),
            },
          },
        },
      },
    })
    if (
      result.contract !== 'session-lifecycle-v2' ||
      result.response.outcome.effect !== 'created-root'
    ) {
      return yield* Effect.fail(new Error('The Session Host did not create the Session.'))
    }
    return SessionId(result.response.outcome.sessionId)
  })
}

/**
 * Runs on the Host's runtime: the Session is created through the dispatcher that dispatches Work on
 * this, so its type cannot be inferred from here.
 */
export function createNewWorktreeSession(input: NewWorktreeSession) {
  const created: Effect.Effect<SessionId, unknown> = Effect.promise((signal) =>
    runHostEffect(createSessionOnHost(input), { signal }),
  ).pipe(Effect.flatMap((exit) => exit))
  return created
}
