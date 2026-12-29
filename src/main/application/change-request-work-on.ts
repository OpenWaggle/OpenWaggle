import { SessionId } from '@shared/types/brand'
import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { ChangeRequestOutcome } from '@shared/types/change-request-driver'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import { SESSION_LIFECYCLE_CONTRACT_VERSION } from '@shared/types/session-lifecycle'
import {
  linkedChangeRequestIdentityOf,
  linkedChangeRequestKey,
} from '@shared/utils/change-request-url'
import * as Effect from 'effect/Effect'
import { GITHUB_CHANGE_REQUESTS_UNAVAILABLE } from '../adapters/source-control/github-change-requests/github-change-requests-module'
import { createLogger } from '../logger'
import { ChangeRequestSessionWorkspaces } from '../ports/change-request-session-workspaces'
import type { LinkedChangeRequestRepository } from '../ports/linked-change-request-repository'
import type { GitSignIn } from '../services/git/git-host-credential'
import { readChangeRequestFromWindow } from '../services/source-control/change-request-page-api'
import {
  type ChangeRequestPageBackend,
  matchProjectRepository,
} from '../services/source-control/change-request-page-backend'
import { gitSignInFor } from '../services/source-control/change-request-provider'
import { createLiveSourceControlResolutionDeps } from '../services/source-control/live-resolution-deps'
import { resolveSourceControlRemotes } from '../services/source-control/source-control-remote-resolution'
import { sourceControlSettingsAccess } from '../services/source-control/source-control-runtime'
import {
  resolutionPreferences,
  settingsGitHubHostTest,
} from '../services/source-control/source-control-settings-access'
import { publishChangeRequestSessionUpdated } from '../session-host/change-request-page-sources'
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

function remoteName(projectPath: string, repository: SourceControlRepositoryIdentity) {
  return Effect.promise(async () => {
    const remotes = await resolveSourceControlRemotes(
      { workingPath: projectPath, projectPath },
      createLiveSourceControlResolutionDeps(resolutionPreferences(sourceControlSettingsAccess())),
    )
    const entries = remotes.map((entry) => ({
      projectPath,
      repository: entry.repository,
      remoteName: entry.remote.name,
    }))
    return matchProjectRepository(entries, repository)?.remoteName ?? null
  })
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
            workspace: { mode: 'new-worktree', baseRef: input.baseRef, startFromOrigin: false },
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
  return created
}

/** Named before the Session's first Run, which births the worktree on that branch. */
function nameBranch(sessionId: SessionId, branch: string) {
  return Effect.gen(function* () {
    const workspaces = yield* ChangeRequestSessionWorkspaces
    const named = yield* workspaces.nameWorktreeBranch({ sessionId, branch })
    if (named) publishChangeRequestSessionUpdated(sessionId)
    return named
  }).pipe(
    Effect.tapError((cause) =>
      Effect.sync(() =>
        logger.warn("Could not name a new Session's worktree branch", { error: String(cause) }),
      ),
    ),
  )
}

/**
 * Not a Session Host idempotency key: the Host replays a key's outcome for good, so a Session
 * archived or deleted since would be answered forever, a retitled request would be refused as a
 * reused key, and a second call while the first runs fails as pending. The Sessions already
 * started are looked up instead, and the flow runs one call per request at a time.
 */
function startedSession(input: {
  readonly url: string
  readonly projectPath: string
  readonly branches: readonly string[]
  readonly linkedBranches: readonly string[]
}) {
  return Effect.gen(function* () {
    const settings = yield* Effect.promise(() => sourceControlSettingsAccess().read())
    const identity = linkedChangeRequestIdentityOf(
      { url: input.url },
      settingsGitHubHostTest(settings),
    )
    const workspaces = yield* ChangeRequestSessionWorkspaces
    return yield* workspaces.startedWorktreeSession({
      requestKey: identity === null ? null : linkedChangeRequestKey(identity),
      projectPath: input.projectPath,
      branches: input.branches,
      linkedBranches: input.linkedBranches,
    })
  })
}

function link(sessionId: SessionId, { url, ...snapshot }: LinkedRequest) {
  return linkChangeRequest(sessionId, { url }, 'person', snapshot).pipe(
    Effect.map((result) => {
      if (result.status !== 'refused') return true
      logger.warn('Could not link the request to its new Session', { url, reason: result.reason })
      return false
    }),
  )
}

export interface WorkOnChangeRequestOptions {
  /** Overrides Git sign-in resolution (used when continuing directly from a token-authenticated clone). */
  readonly gitSignIn?: (repository: SourceControlRepositoryIdentity) => Effect.Effect<GitSignIn>
}

/**
 * "Work on this" (issue #702 story 44): a new Session whose managed worktree is on the request's
 * branch, with the request linked to it, or the refusal that says what to do.
 */
export function workOnChangeRequest(
  url: string,
  backend: ChangeRequestPageBackend,
  options: WorkOnChangeRequestOptions = {},
) {
  return workOnChangeRequestWith<
    unknown,
    ChangeRequestSessionWorkspaces | LinkedChangeRequestRepository
  >(url, {
    readDetail: (detailUrl) => readDetail(detailUrl, backend),
    remoteName,
    gitSignIn:
      options.gitSignIn ?? ((repository) => Effect.promise(() => gitSignInFor(repository))),
    startedSession,
    createSession,
    nameWorktreeBranch: nameBranch,
    link,
  })
}
