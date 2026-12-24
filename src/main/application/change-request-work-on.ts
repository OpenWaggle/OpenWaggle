import { SessionId } from '@shared/types/brand'
import type { ChangeRequestOutcome } from '@shared/types/change-request-driver'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import { SESSION_LIFECYCLE_CONTRACT_VERSION } from '@shared/types/session-lifecycle'
import * as Effect from 'effect/Effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { GITHUB_CHANGE_REQUESTS_UNAVAILABLE } from '../adapters/source-control/github-change-requests/github-change-requests-module'
import { createLogger } from '../logger'
import type { LinkedChangeRequestRepository } from '../ports/linked-change-request-repository'
import { nameWorktreeBranch } from '../adapters/sqlite-workspace-worktree-branch'
import { readChangeRequestFromWindow } from '../services/source-control/change-request-page-api'
import type { ChangeRequestPageBackend } from '../services/source-control/change-request-page-backend'
import { resolveSourceControlProvider } from '../services/source-control/change-request-provider'
import {
  type LinkedRequest,
  type NewChangeRequestSession,
  workOnChangeRequestWith,
} from './change-request-work-on-flow'
import { runHostEffect } from './host-effect-runner'
import { linkChangeRequest } from './linked-change-requests'
import { dispatchNestedLocalSessionCommand } from './local-session-nested-command'

const logger = createLogger('change-request-work-on')

function unreadable(message: string) {
  const outcome: ChangeRequestOutcome<ChangeRequestPageDetail> = {
    ok: false,
    code: 'unknown',
    message,
  }
  return outcome
}

/** The request's detail through the Pull requests page's read (change-request-page-sections.ts). */
function readDetail(url: string, backend: ChangeRequestPageBackend) {
  return Effect.promise(async () => {
    try {
      const answer = await readChangeRequestFromWindow({ url }, 'detail', backend)
      if (!answer.ok) return unreadable(answer.invalid)
      return answer.value.section === 'detail'
        ? answer.value.outcome
        : unreadable('OpenWaggle could not read this request. Try again.')
    } catch (cause) {
      logger.warn('Could not read a change request to work on it', {
        url,
        error: cause instanceof Error ? cause.message : String(cause),
      })
      return unreadable(GITHUB_CHANGE_REQUESTS_UNAVAILABLE)
    }
  })
}

function remoteName(projectPath: string) {
  return Effect.promise(
    async () => (await resolveSourceControlProvider(projectPath))?.remoteName ?? null,
  )
}

/**
 * A desktop Session in a new managed worktree (as `sessions:create` makes one), whose pending
 * worktree is then named after the request's branch: its first Run checks that branch out.
 */
function createSessionOnHost(input: NewChangeRequestSession) {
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
            workspace: { mode: 'new-worktree', baseRef: input.baseRef },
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
function createSession(input: NewChangeRequestSession) {
  const created: Effect.Effect<SessionId, unknown> = Effect.promise((signal) =>
    runHostEffect(createSessionOnHost(input), { signal }),
  ).pipe(Effect.flatMap((exit) => exit))
  return Effect.gen(function* () {
    const sessionId = yield* created
    // Named before the Session's first Run, which births the worktree on that branch.
    const named = yield* nameWorktreeBranch(yield* SqlClient.SqlClient, {
      sessionId,
      branch: input.branch,
    })
    if (!named) {
      return yield* Effect.fail(new Error("The new Session's worktree was not pending."))
    }
    return sessionId
  })
}

function link(sessionId: SessionId, { url, ...snapshot }: LinkedRequest) {
  return linkChangeRequest(sessionId, { url }, 'person', snapshot).pipe(
    Effect.tap((result) =>
      result.status === 'refused'
        ? Effect.sync(() =>
            logger.warn('Could not link the request to its new Session', {
              url,
              reason: result.reason,
            }),
          )
        : Effect.void,
    ),
    Effect.asVoid,
  )
}

/**
 * "Work on this" (issue #702 story 44): a new Session whose managed worktree is on the request's
 * branch, with the request linked to it, or the refusal that says what to do.
 */
export function workOnChangeRequest(url: string, backend: ChangeRequestPageBackend) {
  return workOnChangeRequestWith<unknown, SqlClient.SqlClient | LinkedChangeRequestRepository>(
    url,
    {
      readDetail: (detailUrl) => readDetail(detailUrl, backend),
      remoteName,
      createSession,
      link,
    },
  )
}
