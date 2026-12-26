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
} from '@shared/types/git'
import type { ChangeRequestAdoption } from '@shared/types/ipc-invoke-git'
import { resolveAutoFeatureBranchName } from '@shared/utils/git-stacked-action'
import * as Effect from 'effect/Effect'
import { networkGitOptions } from '../../adapters/git/run-git'
import { resolveRepositoryChangeRequestIdentity } from '../../adapters/source-control/repository-context'
import { invalidateGitStatusCache } from '../git-status-cache'
import {
  buildChangeRequestFallbackUrl,
  changeRequestReadiness,
  resolveSourceControlProvider,
  resolveSourceControlRepository,
} from '../source-control/change-request-provider'
import { changeRequestService } from '../source-control/change-request-service-runtime'
import { listGitBranches } from './branch-list'
import { planChangeRequestFetch } from './change-request-refs'
import {
  boundGitMutation,
  GIT_LOCAL_MUTATION_CHILD_LIMIT_MS,
  GIT_LOCAL_MUTATION_WAIT_LIMIT_MS,
} from './git-mutation-bounds'
import { refusedGitMutation, withGitMutationLock } from './mutation-lock'
import { runGit } from './shared'
import { invalidateVcsStatus } from './vcs-status-cache'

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

/** Longer than a ref advertisement, because this transfers objects. */
const CHANGE_REQUEST_FETCH_TIMEOUT_MS = 30_000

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

/**
 * Make a change request's head commit available locally without touching any working tree.
 *
 * A worktree-mode session only needs the commit as a base for its own tree. Running the provider's
 * checkout instead switched the user's opened checkout to the change-request branch as a side
 * effect - a real branch switch of a tree the session does not even use, which would also fail or
 * leave partial state on a dirty checkout.
 *
 * The reference here is the change request's URL, not its head branch name: the branch only exists
 * on `origin` for a same-repository change request, so a fork-based one either failed to fetch or
 * silently resolved to an unrelated `origin` branch of the same name. Returns the local ref the
 * caller should record as its base.
 */
async function fetchChangeRequestRef(
  repositoryPath: string,
  remoteName: string,
  changeRequestUrl: string,
) {
  const plan = planChangeRequestFetch(changeRequestUrl)
  if (plan === null) {
    return {
      ok: false,
      code: 'unknown',
      message: `Could not tell which change request "${changeRequestUrl}" refers to.`,
    } satisfies ChangeRequestCheckoutResult
  }

  const refspec = `+${plan.remoteRef}:${plan.localRef}`
  const result = await runGit(
    repositoryPath,
    ['fetch', remoteName, refspec],
    // A fetch reaches the network on an interactive path, so it is bounded and never prompts.
    networkGitOptions(CHANGE_REQUEST_FETCH_TIMEOUT_MS),
  )
  if (result.code !== 0) {
    return {
      ok: false,
      code: 'unknown',
      message: result.stderr.trim() || `Could not fetch ${plan.remoteRef}.`,
    } satisfies ChangeRequestCheckoutResult
  }
  // The base ref the session should use: a local ref that exists regardless of forks.
  return { ok: true, reference: plan.localRef } satisfies ChangeRequestCheckoutResult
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
      const browserUrl = yield* Effect.promise(() =>
        buildChangeRequestFallbackUrl(projectPath, plannedPayload, false),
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
      } satisfies ChangeRequestPreflightResult
    }
    const [readiness, browserUrl] = yield* Effect.promise(() =>
      Promise.all([
        changeRequestReadiness(sourceControl, projectPath),
        buildChangeRequestFallbackUrl(projectPath, plannedPayload, false, sourceControl),
      ]),
    )
    return {
      provider: sourceControl.info,
      readiness,
      browserUrl,
      plannedHeadRef,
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
    const sourceControl = yield* Effect.promise(() => resolveSourceControlProvider(projectPath))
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

/** Checks out a change request, or only fetches its head (`adoption`), under the mutation lock. */
export function checkoutChangeRequest(
  repositoryPath: string,
  reference: string,
  adoption: ChangeRequestAdoption,
) {
  return withGitMutationLock(
    repositoryPath,
    Effect.gen(function* () {
      const sourceControl = yield* Effect.promise(() =>
        resolveSourceControlProvider(repositoryPath),
      )
      if (!sourceControl) return NO_PROVIDER
      if (adoption === 'fetch') {
        const identity = resolveRepositoryChangeRequestIdentity(sourceControl.repository, reference)
        if (!identity) {
          return {
            ok: false,
            code: 'unknown',
            message: `The change request does not belong to this repository.`,
          } as const
        }
        return yield* Effect.promise(() =>
          boundGitMutation(GIT_LOCAL_MUTATION_CHILD_LIMIT_MS, () =>
            fetchChangeRequestRef(repositoryPath, sourceControl.remoteName, identity.url),
          ),
        )
      }
      // `gh pr checkout` and `glab mr checkout` run with the CLI runner's one-minute timeout.
      const checkout = yield* Effect.promise(() =>
        sourceControl.provider.checkoutChangeRequest(repositoryPath, reference),
      )
      // Like a branch checkout, it moved this tree's HEAD: every window watching it re-reads it.
      if (checkout.ok) {
        invalidateGitStatusCache(repositoryPath)
        invalidateVcsStatus(repositoryPath)
        return checkout
      }
      return checkoutFailure(sourceControl.repository.provider, sourceControl.info.host, checkout)
    }),
    { refused: refusedGitMutation, waitLimitMs: GIT_LOCAL_MUTATION_WAIT_LIMIT_MS },
  ).pipe(Effect.uninterruptible)
}
