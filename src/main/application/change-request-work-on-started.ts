import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import type { SessionId } from '@shared/types/brand'
import type { WorkOnChangeRequestResult } from '@shared/types/change-request-work-on'
import * as Effect from 'effect/Effect'
import { upstreamOf } from '../services/git/change-request-work-on-branch'
import type { WorkOnChangeRequestDependencies } from './change-request-work-on-flow'

/*
 * Work on this once a Session exists for the request (issue #702 story 44): the answer that names
 * it with what is wrong with it, and the Session an earlier call started, found again.
 */

type Started = Extract<WorkOnChangeRequestResult, { status: 'started' }>

/** What is wrong with a Session that exists, said once with the answer that names it. */
export function startedWith(started: Started, problems: readonly (string | null)[]) {
  const said = problems.filter((problem) => problem !== null)
  const result: WorkOnChangeRequestResult =
    said.length === 0 ? started : { ...started, warning: said.join(' ') }
  return result
}

export const NOT_LINKED =
  'The request could not be linked to it, so link it from the Session to watch it there.'

export function keptUpstreamWarning(
  branch: string,
  upstream: string,
  detail: ChangeRequestPageDetail['detail'],
) {
  const noun = detail.repository.provider === 'gitlab' ? 'merge request' : 'pull request'
  return `Your branch ${branch} already tracks ${upstream}, so OpenWaggle left it as it was: a push goes there, not to the ${noun}.`
}

/**
 * Whether a push from the Session's branch goes to the request, read from Git again on a retry:
 * the request's own branch tracking the request's remote branch. One that kept its own upstream
 * says so, as the first call did.
 */
function pushTarget(
  page: ChangeRequestPageDetail & { readonly projectPath: string },
  remoteName: string,
  branch: string,
) {
  const { detail, projectPath } = page
  return Effect.gen(function* () {
    if (branch !== detail.headRef || detail.crossRepository === true) {
      return { pushesToRequest: false, warning: null }
    }
    const upstream = yield* Effect.promise(() => upstreamOf(projectPath, branch))
    const requestUpstream = `${remoteName}/${detail.headRef}`
    return {
      pushesToRequest: upstream === requestUpstream,
      warning:
        upstream === null || upstream === requestUpstream
          ? null
          : keptUpstreamWarning(branch, upstream, detail),
    }
  })
}

export function linkTo<E, R>(
  sessionId: SessionId,
  detail: ChangeRequestPageDetail['detail'],
  dependencies: WorkOnChangeRequestDependencies<E, R>,
) {
  return dependencies
    .link(sessionId, {
      url: detail.url,
      title: detail.title,
      headRef: detail.headRef,
      baseRef: detail.baseRef,
    })
    .pipe(Effect.catch(() => Effect.succeed(false)))
}

/**
 * The branches a Session Work on this started for the request can be on. A fork's request is
 * never on the bare head name, so a Session there is someone else's. When the host does not say
 * whether the head is a fork's, the bare name counts only for a Session that links the request:
 * Git decided which name the first call made, and an unlinked Session on that name may be
 * unrelated work.
 */
function startedBranches(detail: ChangeRequestPageDetail['detail']) {
  const prefix = detail.repository.provider === 'gitlab' ? 'mr' : 'pr'
  const forkBranch = `${prefix}-${String(detail.number)}-${detail.headRef}`
  const none: readonly string[] = []
  if (detail.crossRepository === true) return { branches: [forkBranch], linkedBranches: none }
  if (detail.crossRepository === false) {
    return { branches: [detail.headRef, forkBranch], linkedBranches: none }
  }
  return { branches: [forkBranch], linkedBranches: [detail.headRef] }
}

/**
 * The Session Work on this already started for the request, linked again; `resume` when its
 * pending worktree is still on its born name (a naming that failed, or a Session the person
 * linked and never ran), so the caller names it; null when there is none.
 */
export function alreadyStarted<E, R>(
  page: ChangeRequestPageDetail & { readonly projectPath: string },
  remoteName: string,
  dependencies: WorkOnChangeRequestDependencies<E, R>,
) {
  const { detail, projectPath } = page
  return Effect.gen(function* () {
    const found = yield* dependencies.startedSession({
      url: detail.url,
      projectPath,
      ...startedBranches(detail),
    })
    if (found === null) return null
    if (found.unnamed) return { resume: found.sessionId }
    const linked = yield* linkTo(found.sessionId, detail, dependencies)
    const push = yield* pushTarget(page, remoteName, found.branch)
    return startedWith(
      {
        status: 'started',
        sessionId: found.sessionId,
        projectPath,
        branch: found.branch,
        pushesToRequest: push.pushesToRequest,
      },
      [push.warning, linked ? null : NOT_LINKED],
    )
  })
}
