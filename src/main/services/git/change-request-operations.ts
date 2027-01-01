import { toSourceControlFailure } from '@shared/types/change-request-driver'
import { type ChangeRequestSummary, vcsChangeRequestOf } from '@shared/types/change-request-hosted'
import type {
  ChangeRequestCheckoutResult,
  ChangeRequestListResult,
  ChangeRequestPreflightPayload,
  ChangeRequestPreflightResult,
  ListedChangeRequest,
  SourceControlFailure,
  SourceControlProviderId,
  SourceControlRepositoryIdentity,
} from '@shared/types/git'
import type { ChangeRequestAdoption } from '@shared/types/ipc-invoke-git'
import { resolveAutoFeatureBranchName } from '@shared/utils/git-stacked-action'
import * as Effect from 'effect/Effect'
import { resolveRepositoryChangeRequestIdentity } from '../../adapters/source-control/repository-context'
import { invalidateGitStatusCache } from '../git-status-cache'
import {
  buildChangeRequestFallbackUrl,
  changeRequestReadiness,
  resolveSourceControlRepository,
  resolveSourceControlRepositoryForUrl,
} from '../source-control/change-request-provider'
import { GITHUB_CHANGE_REQUESTS_UNAVAILABLE } from '../../adapters/source-control/github-change-requests/github-change-requests-module'
import { loadPullRequestTools } from '../../adapters/pi/pull-request-tools/pull-request-tools-extension'
import { changeRequestService } from '../source-control/change-request-service-runtime'
import { gitSignInFor } from '../source-control/git-host-sign-in'
import { listGitBranches } from './branch-list'
import {
  conventionFields,
  discoverLocalChangeRequestConventions,
} from './change-request-preflight-conventions'
import {
  boundGitMutation,
  GIT_LOCAL_MUTATION_CHILD_LIMIT_MS,
  GIT_LOCAL_MUTATION_WAIT_LIMIT_MS,
} from './git-mutation-bounds'
import { refusedGitMutation, withGitMutationLock } from './mutation-lock'
import { invalidateVcsStatus } from './vcs-status-cache'

const GIT_TOOLS_UNAVAILABLE = {
  ok: false,
  code: 'unknown',
  message: GITHUB_CHANGE_REQUESTS_UNAVAILABLE,
} as const

const NO_PROVIDER = {
  ok: false,
  code: 'unknown',
  message: 'No supported source control provider.',
} as const

/**
 * A checkout's failure. GitHub's checkout is the one operation still run by `gh`, so a token saved
 * in Settings or a token variable does not count for it: a sign-in failure says so.
 */
export function checkoutFailure(
  provider: SourceControlProviderId,
  host: string,
  failure: SourceControlFailure,
) {
  if (provider !== 'github' || failure.code !== 'not-authenticated') return failure
  const explained: SourceControlFailure = {
    ...failure,
    message: `Checking out a pull request's branch needs the gh sign-in for ${host}; a token saved in Settings or a token variable is not used for it. ${failure.message}`,
  }
  return explained
}

async function planChangeRequestHead(projectPath: string, payload: ChangeRequestPreflightPayload) {
  if (!payload.createFeatureBranch) return payload.headRef
  const branchList = await listGitBranches(projectPath)
  const preferred = resolveAutoFeatureBranchName([], payload.headRef)
  // A later provider step may fail after the stacked action has already created and checked out
  // this exact branch. Treat that current ref as prepared work: suffixing it here would make a
  // retry branch again from the base and strand the commit that was already pushed.
  if (branchList.currentBranch === preferred) return preferred
  const existing = branchList.branches.map((branch) => branch.localName)
  return resolveAutoFeatureBranchName(existing, payload.headRef)
}

/** Plans the head branch of a change request and reads the provider's readiness. */
export function preflightChangeRequest(
  projectPath: string,
  payload: ChangeRequestPreflightPayload,
) {
  return Effect.gen(function* () {
    const plannedHeadRef = yield* Effect.promise(() => planChangeRequestHead(projectPath, payload))
    const plannedPayload = { ...payload, headRef: plannedHeadRef }
    const sourceControl = yield* Effect.promise(() => resolveSourceControlRepository(projectPath))
    if (!sourceControl) {
      const [browserUrl, discovered] = yield* Effect.promise(() =>
        Promise.all([
          buildChangeRequestFallbackUrl(projectPath, plannedPayload, false),
          discoverLocalChangeRequestConventions(projectPath, null),
        ]),
      )
      return {
        provider: null,
        readiness: {
          ok: false,
          code: 'unknown',
          message: 'No supported source control provider.',
        },
        browserUrl,
        plannedHeadRef,
        ...conventionFields(discovered),
      } satisfies ChangeRequestPreflightResult
    }
    const [readiness, browserUrl, discovered] = yield* Effect.promise(() =>
      Promise.all([
        changeRequestReadiness(sourceControl, projectPath),
        buildChangeRequestFallbackUrl(projectPath, plannedPayload, false, sourceControl),
        discoverLocalChangeRequestConventions(projectPath, sourceControl.info.id),
      ]),
    )
    return {
      provider: sourceControl.info,
      readiness,
      browserUrl,
      plannedHeadRef,
      ...conventionFields(discovered),
    } satisfies ChangeRequestPreflightResult
  })
}

/** The open requests the list asks for, as many as the CLI listed before. */
const CHANGE_REQUEST_LIST_LIMIT = 50

/** One request of a repository's list, with its author for the Composer's `#` list. */
export function listedChangeRequestOf(summary: ChangeRequestSummary) {
  const listed: ListedChangeRequest = { ...vcsChangeRequestOf(summary), author: summary.author }
  return listed
}

/** The repository's open change requests, through the change-request service. */
export function listChangeRequests(projectPath: string) {
  return Effect.gen(function* () {
    const sourceControl = yield* Effect.promise(() => resolveSourceControlRepository(projectPath))
    if (!sourceControl) return NO_PROVIDER
    const outcome = yield* Effect.promise(() =>
      changeRequestService().list({
        target: { repository: sourceControl.repository, workingPath: projectPath },
        state: 'open',
        limit: CHANGE_REQUEST_LIST_LIMIT,
      }),
    )
    const result: ChangeRequestListResult = outcome.ok
      ? { ok: true, changeRequests: outcome.value.items.map(listedChangeRequestOf) }
      : toSourceControlFailure(outcome)
    return result
  })
}

/**
 * The request a Session's checkout names, by its address or its head branch, for a provider
 * whose checkout Git does: the service reads it, so its number and head are the host's.
 */
async function requestToCheckOut(
  repository: SourceControlRepositoryIdentity,
  repositoryPath: string,
  reference: string,
) {
  const identity = resolveRepositoryChangeRequestIdentity(repository, reference)
  const target = { repository, workingPath: repositoryPath }
  return identity === null
    ? changeRequestService().findForBranch(target, reference)
    : changeRequestService().summary({ ...target, number: Number(identity.reference) })
}

const HTTP_URL_PREFIX = /^https?:\/\//iu

/**
 * Resolves the remote that owns `reference`: checks the primary remote first, and when `reference`
 * is a change-request URL pointing at another configured remote (for example `github` when
 * `origin` is TanStack Source), matches that remote instead.
 */
async function resolveRepositoryForReference(repositoryPath: string, reference: string) {
  const primary = await resolveSourceControlRepository(repositoryPath)
  if (primary && resolveRepositoryChangeRequestIdentity(primary.repository, reference)) {
    return primary
  }
  if (HTTP_URL_PREFIX.test(reference.trim())) {
    const matched = await resolveSourceControlRepositoryForUrl(repositoryPath, reference)
    if (matched) return matched
  }
  return primary
}

/** A checkout's or an adoption's use of the repository's lock. */
const LOCK_USE = { refused: refusedGitMutation, waitLimitMs: GIT_LOCAL_MUTATION_WAIT_LIMIT_MS }

/**
 * Fetches a change request's head for a worktree Session's base, under the mutation lock. The host
 * is read before the lock is taken: its reads can take a minute, which would hold every Git
 * mutation of the repository and could not be interrupted.
 */
function adoptChangeRequestHead(repositoryPath: string, reference: string) {
  return Effect.gen(function* () {
    const sourceControl = yield* Effect.promise(() =>
      resolveRepositoryForReference(repositoryPath, reference),
    )
    if (!sourceControl) return NO_PROVIDER
    const { repository, remoteName, provider } = sourceControl
    const identity = resolveRepositoryChangeRequestIdentity(repository, reference)
    if (!identity) {
      return {
        ok: false,
        code: 'unknown',
        message: `The change request does not belong to this repository.`,
      } as const
    }
    const signIn = yield* Effect.promise(() => gitSignInFor(repository))
    // TanStack Source names the head's branch and commit: its own repositories serve no numbered
    // ref. The host is read here, before the lock.
    const read =
      provider === null
        ? yield* Effect.promise(() => requestToCheckOut(repository, repositoryPath, reference))
        : null
    if (read !== null && !read.ok) {
      const message = `Could not read the pull request: ${read.message}`
      return { ok: false, code: 'unknown', message } as const
    }
    const commit = read?.value.headCommit ?? null
    const head = read === null || commit === null ? null : { branch: read.value.headRef, commit }
    const fetch = Effect.promise(() =>
      boundGitMutation(GIT_LOCAL_MUTATION_CHILD_LIMIT_MS, async () => {
        const tools = await loadPullRequestTools().catch(() => null)
        if (tools === null) return GIT_TOOLS_UNAVAILABLE
        return tools.fetchChangeRequestRef(repositoryPath, remoteName, identity.url, signIn, head)
      }),
    )
    return yield* withGitMutationLock(repositoryPath, fetch, LOCK_USE).pipe(Effect.uninterruptible)
  })
}

/**
 * A checkout of a provider with no CLI (TanStack Source), by Git. Its steps load with Work on
 * this's in the pull request tools' module; one that cannot load answers why.
 */
async function checkoutWithGit(
  repository: SourceControlRepositoryIdentity,
  repositoryPath: string,
  remoteName: string,
  reference: string,
) {
  const request = await requestToCheckOut(repository, repositoryPath, reference)
  if (!request.ok) return toSourceControlFailure(request)
  const tools = await loadPullRequestTools().catch(() => null)
  if (tools === null) return GIT_TOOLS_UNAVAILABLE
  return tools.checkoutChangeRequestWithGit({
    repositoryPath,
    remoteName,
    request: request.value,
    signIn: await gitSignInFor(repository),
  })
}

/**
 * Checks out a change request, or only fetches its head (`adoption`), under the mutation lock.
 * GitHub and GitLab check out with `gh` and `glab`; TanStack Source, which has no CLI adapter,
 * with Git (`checkoutChangeRequestWithGit`).
 */
export function checkoutChangeRequest(
  repositoryPath: string,
  reference: string,
  adoption: ChangeRequestAdoption,
) {
  if (adoption === 'fetch') {
    const adopted: Effect.Effect<ChangeRequestCheckoutResult> = adoptChangeRequestHead(
      repositoryPath,
      reference,
    )
    return adopted
  }
  const checkedOut: Effect.Effect<ChangeRequestCheckoutResult> = withGitMutationLock(
    repositoryPath,
    Effect.gen(function* () {
      const sourceControl = yield* Effect.promise(() =>
        resolveRepositoryForReference(repositoryPath, reference),
      )
      if (!sourceControl) return NO_PROVIDER
      const { repository, remoteName, provider } = sourceControl
      // `gh pr checkout` and `glab mr checkout` run with the CLI runner's one-minute timeout.
      const checkout = yield* Effect.promise(() =>
        provider === null
          ? boundGitMutation(GIT_LOCAL_MUTATION_CHILD_LIMIT_MS, () =>
              checkoutWithGit(repository, repositoryPath, remoteName, reference),
            )
          : provider.checkoutChangeRequest(repositoryPath, reference),
      )
      // Like a branch checkout, it moved this tree's HEAD: every window watching it re-reads it.
      if (checkout.ok) {
        invalidateGitStatusCache(repositoryPath)
        invalidateVcsStatus(repositoryPath)
        return checkout
      }
      return checkoutFailure(repository.provider, sourceControl.info.host, checkout)
    }),
    LOCK_USE,
  ).pipe(Effect.uninterruptible)
  return checkedOut
}
