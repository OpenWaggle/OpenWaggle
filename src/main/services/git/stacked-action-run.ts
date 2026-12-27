import { SOURCE_CONTROL_PROVIDER_NAMES } from '@shared/types/change-request'
import type {
  GitRunStackedActionOptions,
  GitStackedActionRunConfirmedResult,
} from '@shared/types/git'
import type { GitActionProgressEvent } from '@shared/types/vcs'
import { sourceControlCliForProvider } from '@shared/types/source-control'
import { resolveLiveRemoteUrlRepository } from '../source-control/working-tree-source-control'
import {
  buildChangeRequestFallbackUrl,
  changeRequestReadiness,
  createChangeRequest,
  resolveSourceControlRepository,
} from '../source-control/change-request-provider'
import { gitPushSignIn } from '../source-control/git-host-sign-in'
import { sourceControlSettingsAccess } from '../source-control/source-control-runtime'
import { invalidateGitStatusCache } from '../git-status-cache'
import { listGitBranchNames } from './branch-list'
import { createGitBranch } from './branch-mutations'
import { commitGit } from './commit'
import { resolveDefaultRef } from './default-ref'
import { resolvePrimaryRemote, resolvePrimaryRemoteUrl } from './primary-remote'
import {
  type GitPinnedPushTarget,
  type GitPushDestination,
  pullCurrentBranch,
  pushCurrentBranch,
} from './push-service'
import { resolveRepositoryRoot } from './repository-root'
import { runGit } from './shared'
import { boundGitMutation, GIT_COMMIT_CHILD_LIMIT_MS } from './git-mutation-bounds'
import { resolvePlannedFeatureRef, revalidateGitTarget } from './stacked-action-default-branch-gate'
import { runStackedGitAction, type StackedActionDeps } from './stacked-action-service'
import { GIT_RAW_PATHS } from './status-constants'
import { invalidateVcsStatus } from './vcs-status-cache'
import * as Effect from 'effect/Effect'

/** A stacked action the Session Host runs, which a client may cancel by its operation id. */
interface ActiveGitOperation {
  cancelled: boolean
}

/**
 * Cancellations that arrived before their run started, by operation id. A client sends the run and
 * the cancel on separate connections, so the cancel can win the race; the run then starts
 * cancelled. Bounded, oldest first out, since a cancel for a run that never comes stays here.
 */
const EARLY_CANCELLATION_LIMIT = 64

const activeGitOperations = new Map<string, ActiveGitOperation>()
const earlyCancellations = new Set<string>()

function beginGitOperation(operationId: string) {
  const token: ActiveGitOperation = { cancelled: earlyCancellations.delete(operationId) }
  activeGitOperations.set(operationId, token)
  return token
}

function endGitOperation(operationId: string, token: ActiveGitOperation) {
  if (activeGitOperations.get(operationId) === token) activeGitOperations.delete(operationId)
}

/**
 * Cancels the stacked action `operationId`. True when it was running; a cancel for a run that has
 * not started yet is remembered, so that run starts cancelled.
 */
export function cancelStackedGitOperation(operationId: string) {
  const token = activeGitOperations.get(operationId)
  if (token) {
    token.cancelled = true
    return true
  }
  earlyCancellations.add(operationId)
  if (earlyCancellations.size > EARLY_CANCELLATION_LIMIT) {
    const oldest = earlyCancellations.values().next()
    if (!oldest.done) earlyCancellations.delete(oldest.value)
  }
  return false
}

export function createStackedActionDeps() {
  const deps: StackedActionDeps = {
    hasWorkingTreeChanges: async (projectPath) => {
      const result = await runGit(projectPath, [...GIT_RAW_PATHS, 'status', '--porcelain=v1', '-z'])
      if (result.code !== 0) {
        // Ignoring the exit code made an unreadable repository indistinguishable from a clean
        // one, so the commit phase was skipped and the action reported success regardless.
        return { ok: false, message: result.stderr.trim() || 'Could not read the working tree.' }
      }
      return { ok: true, hasChanges: result.stdout.trim().length > 0 }
    },
    listBranchNames: listGitBranchNames,
    createBranch: async (projectPath, name, baseRef) => {
      const result = await createGitBranch(projectPath, {
        name,
        ...(baseRef === undefined ? {} : { startPoint: baseRef }),
        checkout: true,
      })
      return { ok: result.ok, message: result.message }
    },
    commit: async (projectPath, message, paths, includeUnstaged) => {
      // Never let an empty visible selection fall back to repository-wide `git add --all`.
      const selected = paths?.filter((entry) => entry.length > 0) ?? []
      if (selected.length === 0) {
        return {
          ok: false,
          code: 'nothing-to-commit',
          message: 'Select the files to commit: nothing was staged for this action.',
        }
      }
      // Porcelain paths are repository-relative, so stage and commit from the root.
      const repositoryRoot = (await resolveRepositoryRoot(projectPath)) ?? projectPath
      // `commitGit` owns deleted-path and staged-rename handling.
      return commitGit(repositoryRoot, {
        message,
        amend: false,
        paths: [...selected],
        ...(includeUnstaged === undefined ? {} : { includeUnstaged }),
      })
    },
    push: (projectPath) => pushCurrentBranch(projectPath, undefined, undefined, gitPushSignIn),
    pull: (projectPath) => pullCurrentBranch(projectPath),
    // Through the change-request service, so the agent's and the person's reads see it at once.
    openChangeRequest: async (projectPath, payload) => {
      const repository =
        payload.targetRepository ?? (await resolveSourceControlRepository(projectPath))?.repository
      if (!repository) {
        return { ok: false, code: 'unknown', message: 'No supported source control provider.' }
      }
      return createChangeRequest(repository, projectPath, payload)
    },
    preflightChangeRequest: async (projectPath) => {
      const sourceControl = await resolveSourceControlRepository(projectPath)
      if (!sourceControl) {
        return { ok: false, code: 'unknown', message: 'No supported source control provider.' }
      }
      const readiness = await changeRequestReadiness(sourceControl, projectPath)
      if (!readiness.ok || readiness.status.authenticated) return readiness
      const cli = sourceControlCliForProvider(sourceControl.info.id)
      const label = SOURCE_CONTROL_PROVIDER_NAMES[sourceControl.info.id]
      return {
        ok: false,
        code: 'not-authenticated',
        message: `${label} CLI is not authenticated for ${sourceControl.info.host}. Run \`${cli} auth login --hostname ${sourceControl.info.host}\`.`,
      }
    },
    // Every production invocation replaces this with the destination approved by the safety
    // gate. Keeping the dependency explicit makes preflight mandatory and unit-testable.
    resolveApprovedPushDestination: async () => null,
    resolveCurrentRef: async (projectPath) => {
      const result = await runGit(projectPath, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
      return result.code === 0 ? result.stdout.trim() || null : null
    },
    resolveDefaultBaseRef: async (projectPath) => {
      const primaryRemote = await resolvePrimaryRemote(projectPath)
      return resolveDefaultRef(projectPath, primaryRemote?.name ?? 'origin')
    },
    resolvePrimaryRemoteUrl,
    resolveRemoteRepository: (path, url) =>
      resolveLiveRemoteUrlRepository(path, url, sourceControlSettingsAccess()),
    buildChangeRequestFallbackUrl,
  }
  return deps
}

export function approvedPushDestination(target: GitPinnedPushTarget | null) {
  if (!target) return null
  const destination: GitPushDestination | null = {
    remote: target.remote,
    branch: target.branch,
    remoteUrl: target.pushUrls.length === 1 ? (target.pushUrls[0] ?? null) : null,
    multiplePushUrls: target.pushUrls.length > 1,
  }
  return destination
}

const cancelledResult = {
  ok: false,
  phase: 'commit',
  code: 'cancelled',
  message: 'Action cancelled.',
} as const

/**
 * Runs a stacked action the person confirmed, once its branch and push destination still match
 * `confirmedTargetIdentity` (ADR 0012). The caller holds the repository's mutation lock.
 * `operationId` keys cancellation and progress.
 */
export function runConfirmedStackedGitAction(input: {
  readonly projectPath: string
  readonly options: GitRunStackedActionOptions
  readonly confirmedTargetIdentity: string | null
  readonly operationId: string
  readonly onProgress: (progress: GitActionProgressEvent) => void
}) {
  const { projectPath, options, operationId } = input
  return Effect.gen(function* () {
    const operation = beginGitOperation(operationId)
    return yield* Effect.gen(function* () {
      if (operation.cancelled) {
        return { kind: 'ran', result: cancelledResult } satisfies GitStackedActionRunConfirmedResult
      }
      const targetRevalidation = yield* revalidateGitTarget(
        projectPath,
        input.confirmedTargetIdentity,
        options.action,
        resolvePlannedFeatureRef(options),
      )
      if (!targetRevalidation.matches) {
        return { kind: 'target-changed' } satisfies GitStackedActionRunConfirmedResult
      }
      const pinnedPushTarget = targetRevalidation.pinnedPushTarget
      const actionDeps: StackedActionDeps = {
        ...createStackedActionDeps(),
        resolveApprovedPushDestination: async () => approvedPushDestination(pinnedPushTarget),
        ...(pinnedPushTarget
          ? {
              push: (path: string) =>
                pushCurrentBranch(path, undefined, pinnedPushTarget, gitPushSignIn),
            }
          : {}),
      }
      // Commit hooks can be slow; a push keeps its own shorter network timeout.
      const result = yield* Effect.promise(() =>
        boundGitMutation(GIT_COMMIT_CHILD_LIMIT_MS, () =>
          runStackedGitAction(
            actionDeps,
            projectPath,
            options,
            input.onProgress,
            () => operation.cancelled,
          ),
        ),
      )
      // Stacked actions commit and push, so the working tree's status changed too.
      invalidateGitStatusCache(projectPath)
      invalidateVcsStatus(projectPath)
      return { kind: 'ran', result } satisfies GitStackedActionRunConfirmedResult
    }).pipe(Effect.ensuring(Effect.sync(() => endGitOperation(operationId, operation))))
  })
}
