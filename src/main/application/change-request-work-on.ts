import { SessionId } from '@shared/types/brand'
import type { ChangeRequestOutcome } from '@shared/types/change-request-driver'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import { SESSION_LIFECYCLE_CONTRACT_VERSION } from '@shared/types/session-lifecycle'
import * as Effect from 'effect/Effect'
import { loadPullRequestTools } from '../adapters/pi/pull-request-tools/pull-request-tools-extension'
import { GITHUB_CHANGE_REQUESTS_UNAVAILABLE } from '../adapters/source-control/github-change-requests/github-change-requests-module'
import { createLogger } from '../logger'
import { SessionWorkspaceResourceRepository } from '../ports/session-workspace-resource-repository'
import { resolveSourceControlProvider } from '../services/source-control/change-request-provider'
import { LIVE_CHANGE_REQUEST_PAGE_BACKEND } from './change-request-page-live-backend'
import {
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
function readDetail(url: string) {
  return Effect.promise(async () => {
    try {
      const answer = await (
        await loadPullRequestTools()
      ).readChangeRequestFromWindow({ url }, 'detail', LIVE_CHANGE_REQUEST_PAGE_BACKEND)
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
    const sessionId = SessionId(result.response.outcome.sessionId)
    const named = yield* (yield* SessionWorkspaceResourceRepository).nameWorktreeBranch({
      sessionId,
      branch: input.branch,
    })
    if (!named) {
      return yield* Effect.fail(new Error("The new Session's worktree was not pending."))
    }
    return sessionId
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
  return created
}

function link(sessionId: SessionId, url: string) {
  return linkChangeRequest(sessionId, { url }, 'person').pipe(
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
export function workOnChangeRequest(url: string) {
  return workOnChangeRequestWith(url, { readDetail, remoteName, createSession, link })
}
