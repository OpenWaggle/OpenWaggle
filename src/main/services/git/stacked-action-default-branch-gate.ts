import { createHash } from 'node:crypto'
import type { GitRunStackedActionOptions, GitStackedActionPlan } from '@shared/types/git'
import type { LocalVcsStatus } from '@shared/types/vcs'
import {
  type DefaultBranchConfirmableAction,
  defaultBranchActionLabel,
  requiresDefaultBranchConfirmation,
  resolveDefaultBranchActionDialogCopy,
  sanitizeFeatureBranchName,
  targetsDefaultRef,
} from '@shared/utils/git-stacked-action'
import * as Effect from 'effect/Effect'
import { resolveLocalDefaultRef } from './default-ref'
import { resolvePrimaryRemoteResult } from './primary-remote'
import type { GitPinnedPushTarget } from './push-service'
import { type GitPushRefReadResult, readPushRef } from './upstream-ref'
import {
  resolveSafeLocalPushDestination,
  type SafeLocalPushDestination,
} from './vcs-local-push-destination'
import { getLocalVcsStatus } from './vcs-status-service'

function shouldConfirmDefaultBranchAction(
  status: LocalVcsStatus,
  options: GitRunStackedActionOptions,
): options is GitRunStackedActionOptions & { readonly action: DefaultBranchConfirmableAction } {
  return requiresDefaultBranchConfirmation(options.action, targetsDefaultRef(status))
}

function readsPushDestination(action: GitRunStackedActionOptions['action']) {
  return (
    action === 'push' ||
    action === 'create_pr' ||
    action === 'commit_push' ||
    action === 'commit_push_pr'
  )
}

export function resolvePlannedFeatureRef(options: GitRunStackedActionOptions) {
  const requested = options.featureBranchName?.trim()
  if (!options.createFeatureBranch || !requested) return null
  return options.exactFeatureBranchName ? requested : sanitizeFeatureBranchName(requested)
}

/**
 * The target identity a plan answers and the run checks again, as a SHA-256 of its parts: the
 * parts hold the fetch and push URLs as written, which can carry a token, and the plan leaves the
 * Session Host (ADR 0079).
 */
function targetIdentityDigest(parts: readonly unknown[]) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}

type GitTargetIdentityResult =
  | {
      readonly ok: true
      readonly identity: string
      readonly pushTargetRef: string | null
      readonly pushTargetIsDefaultRef: boolean
      readonly pinnedPushTarget: GitPinnedPushTarget | null
    }
  | { readonly ok: false; readonly message: string; readonly recoverable?: boolean }

function identityFailure(message: string, recoverable?: boolean) {
  const result: GitTargetIdentityResult =
    recoverable === undefined ? { ok: false, message } : { ok: false, message, recoverable }
  return result
}

async function gitTargetIdentity(
  projectPath: string,
  status: LocalVcsStatus,
  readsPushDestination: boolean,
  branchName = status.refName,
) {
  if (!readsPushDestination) {
    return {
      ok: true,
      identity: targetIdentityDigest(['branch-only', branchName]),
      pushTargetRef: branchName,
      pushTargetIsDefaultRef: false,
      pinnedPushTarget: null,
    } satisfies GitTargetIdentityResult
  }
  if (branchName === null) {
    return identityFailure('Create or check out a branch before publishing a detached HEAD.', false)
  }
  const primaryRemoteResult = await resolvePrimaryRemoteResult(projectPath)
  if (!primaryRemoteResult.ok) {
    return identityFailure(primaryRemoteResult.message)
  }
  const primaryRemote = primaryRemoteResult.remote
  const primaryRemoteName = primaryRemote?.name ?? 'origin'
  const pushRefResult = await resolveEffectivePushRef(projectPath, branchName, primaryRemoteName)
  if (!pushRefResult.ok) {
    const result: GitTargetIdentityResult = pushRefResult
    return result
  }
  if (primaryRemote === null && pushRefResult.usedFallbackRemote) {
    return identityFailure('Add a Git remote before publishing this branch.', false)
  }
  const pushRefName = pushRefResult.upstream
    ? `${pushRefResult.upstream.remote}/${pushRefResult.upstream.branch}`
    : null
  const remote = pushRefResult.upstream?.remote ?? null
  const primaryDefaultRef = await resolvePrimaryDefaultRef(
    projectPath,
    status,
    primaryRemoteName,
    remote,
  )
  const pushDestination = remote
    ? await resolveSafeLocalPushDestination(projectPath, remote, primaryRemote, primaryDefaultRef)
    : ({ ok: true, defaultRef: null, fetchUrl: '', pushUrls: [] } as const)
  const result: GitTargetIdentityResult = pushDestination.ok
    ? buildPushTargetIdentity(branchName, pushRefResult, pushRefName, remote, pushDestination)
    : pushDestination
  return result
}

async function resolveEffectivePushRef(
  projectPath: string,
  branchName: string | null,
  primaryRemoteName: string,
) {
  const configured = await readPushRef(projectPath, branchName)
  return configured.ok && !configured.upstream
    ? readPushRef(projectPath, branchName, primaryRemoteName)
    : configured
}

async function resolvePrimaryDefaultRef(
  projectPath: string,
  status: LocalVcsStatus,
  primaryRemoteName: string,
  pushRemoteName: string | null,
) {
  return primaryRemoteName === pushRemoteName
    ? (status.defaultRef ?? null)
    : resolveLocalDefaultRef(projectPath, primaryRemoteName)
}

function buildPushTargetIdentity(
  branchName: string | null,
  pushRefResult: Extract<GitPushRefReadResult, { readonly ok: true }>,
  pushRefName: string | null,
  remote: string | null,
  pushDestination: Extract<SafeLocalPushDestination, { readonly ok: true }>,
) {
  const pushTargetRef = pushRefResult.upstream?.branch ?? branchName
  const pushTargetIsDefaultRef =
    pushTargetRef !== null &&
    (pushDestination.defaultRef === null || pushTargetRef === pushDestination.defaultRef)
  const pinnedPushTarget: GitPinnedPushTarget | null =
    branchName && remote && pushRefResult.upstream
      ? {
          sourceBranch: branchName,
          remote,
          branch: pushRefResult.upstream.branch,
          pushUrls: pushDestination.pushUrls,
          replacesUpstream: pushRefResult.replacesUpstream,
        }
      : null
  return {
    ok: true as const,
    identity: targetIdentityDigest([
      branchName,
      pushTargetRef,
      pushTargetIsDefaultRef,
      pushDestination.defaultRef,
      pushRefName,
      remote,
      pushDestination.fetchUrl,
      pushDestination.pushUrls,
      pushRefResult.replacesUpstream,
    ]),
    pushTargetRef,
    pushTargetIsDefaultRef,
    pinnedPushTarget,
  }
}

/**
 * The default-branch gate from ADR 0012, as a plan the Session Host answers before anything runs.
 * The Host cannot ask a question itself, so it returns the confirmation a client shows, if any,
 * with the target identity the run then checks again under the mutation lock.
 */
export function planDefaultBranchAction(projectPath: string, options: GitRunStackedActionOptions) {
  return Effect.gen(function* () {
    const readsPush = readsPushDestination(options.action)
    const local = yield* Effect.promise(() =>
      getLocalVcsStatus(projectPath, { resolvePushDestination: false }),
    )
    if (!local.ok) {
      return {
        ok: true,
        targetIdentity: null,
        confirmation: {
          title: 'Continue without checking the current ref?',
          description: `The current ref could not be read (${local.message}), so it is not known whether this action targets the default ref. Continue anyway?`,
          continueLabel: 'Continue',
        },
      } satisfies GitStackedActionPlan
    }
    // Captured before any confirmation UI. A branch, upstream, remote, or push-URL change while
    // the user is reviewing the dialog must invalidate the decision just like a later change.
    const plannedFeatureRef = resolvePlannedFeatureRef(options)
    const actionRef = plannedFeatureRef ?? local.status.refName
    const targetIdentityResult = yield* Effect.promise(() =>
      gitTargetIdentity(projectPath, local.status, readsPush, actionRef),
    )
    if (!targetIdentityResult.ok) {
      if (targetIdentityResult.recoverable === false) {
        return {
          ok: false,
          result: {
            ok: false,
            phase: 'push',
            code: 'push-failed',
            message: targetIdentityResult.message,
          },
        } satisfies GitStackedActionPlan
      }
      return {
        ok: true,
        targetIdentity: null,
        confirmation: {
          title: 'Continue without verifying the Git destination?',
          description: `${targetIdentityResult.message} It is not known whether this action targets the default ref. Continue anyway?`,
          continueLabel: 'Continue',
        },
      } satisfies GitStackedActionPlan
    }
    const targetIdentity = targetIdentityResult.identity
    const effectiveStatus: LocalVcsStatus = {
      ...local.status,
      ...(plannedFeatureRef ? { refName: plannedFeatureRef, isDefaultRef: false } : {}),
      ...(readsPush
        ? {
            pushTargetRef: targetIdentityResult.pushTargetRef,
            pushTargetIsDefaultRef: targetIdentityResult.pushTargetIsDefaultRef,
          }
        : {}),
    }
    if (!shouldConfirmDefaultBranchAction(effectiveStatus, options)) {
      return { ok: true, targetIdentity, confirmation: null } satisfies GitStackedActionPlan
    }
    return {
      ok: true,
      targetIdentity,
      confirmation: resolveDefaultBranchActionDialogCopy({
        action: options.action,
        branchName: defaultBranchActionLabel(effectiveStatus),
        includesCommit: options.action.startsWith('commit'),
        provider: local.status.sourceControlProvider?.id ?? null,
      }),
    } satisfies GitStackedActionPlan
  })
}

export function revalidateGitTarget(
  projectPath: string,
  expectedIdentity: string | null,
  action: GitRunStackedActionOptions['action'],
  plannedFeatureRef: string | null = null,
) {
  if (expectedIdentity === null) {
    return Effect.succeed({ matches: true as const, pinnedPushTarget: null })
  }
  const readsPush = readsPushDestination(action)
  return Effect.promise(() =>
    getLocalVcsStatus(projectPath, { resolvePushDestination: false }),
  ).pipe(
    Effect.flatMap((current) =>
      current.ok
        ? Effect.promise(() =>
            gitTargetIdentity(
              projectPath,
              current.status,
              readsPush,
              plannedFeatureRef ?? current.status.refName,
            ),
          ).pipe(
            Effect.map((result) =>
              result.ok && result.identity === expectedIdentity
                ? { matches: true as const, pinnedPushTarget: result.pinnedPushTarget }
                : { matches: false as const, pinnedPushTarget: null },
            ),
          )
        : Effect.succeed({ matches: false as const, pinnedPushTarget: null }),
    ),
  )
}
