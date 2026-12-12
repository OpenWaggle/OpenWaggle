import type {
  GitCommitPayload,
  GitCommitResult,
  GitRunStackedActionFailure,
  GitRunStackedActionOptions,
  GitStackedActionPlan,
  GitStackedActionRunConfirmedResult,
} from '@shared/types/git'
import * as Effect from 'effect/Effect'
import { invalidateGitStatusCache } from '../services/git-status-cache'
import { commitFailure, commitGitReportingTreeChange } from '../services/git/commit'
import {
  GIT_COMMIT_CHILD_LIMIT_MS,
  GIT_COMMIT_WAIT_LIMIT_MS,
  GIT_STACKED_ACTION_WAIT_LIMIT_MS,
  type GitMutationStop,
  gitMutationStopMessage,
  installGitDrainProbe,
  runBoundedGitMutation,
} from '../services/git/git-mutation-bounds'
import { refusedGitMutation, withGitMutationLock } from '../services/git/mutation-lock'
import { planDefaultBranchAction } from '../services/git/stacked-action-default-branch-gate'
import { runConfirmedStackedGitAction } from '../services/git/stacked-action-run'
import { invalidateVcsStatus } from '../services/git/vcs-status-cache'
import {
  publishSessionHostEvent,
  tryGetSessionHostEventRuntime,
} from '../session-host/session-host-events'
import {
  recordSessionGitOutputsWhereOwned,
  recordStackedActionOutputsWhereOwned,
  verifySessionGitContext,
} from './host-ui-git-session'

/*
 * Git work a Session can own: a commit or stacked action named with a `sessionId` must run in that
 * Session's working tree, and records its commit and change request as Session Outputs. Both run
 * in the Session Host with the repository's mutation lock (ADR 0048, ADR 0079).
 */

// A Git child under the mutation lock is stopped soon after the Host starts draining or stopping.
installGitDrainProbe(() => tryGetSessionHostEventRuntime()?.liveness.isDraining() === true)

const NOT_OWNED_MESSAGE = 'The requested working tree does not belong to the originating session.'

const notOwnedStackedAction: GitRunStackedActionFailure = {
  ok: false,
  phase: 'commit',
  code: 'unknown',
  message: NOT_OWNED_MESSAGE,
}

/** A commit whose Git was stopped by its limit or by the stopping Host says which. */
function stoppedCommitResult(result: GitCommitResult, stopped: GitMutationStop | null) {
  if (stopped === null || result.ok) return result
  return { ...result, message: gitMutationStopMessage(stopped, GIT_COMMIT_CHILD_LIMIT_MS) }
}

export function commitGitOperation(projectPath: string, payload: GitCommitPayload) {
  return withGitMutationLock(
    projectPath,
    Effect.gen(function* () {
      const verification = payload.sessionId
        ? yield* verifySessionGitContext(payload.sessionId, projectPath)
        : null
      if (verification && !verification.owned) return commitFailure('unknown', NOT_OWNED_MESSAGE)
      const bounded = yield* Effect.promise(() =>
        runBoundedGitMutation(GIT_COMMIT_CHILD_LIMIT_MS, () =>
          commitGitReportingTreeChange(projectPath, payload),
        ),
      )
      const { reachedTree } = bounded.value
      const result = stoppedCommitResult(bounded.value.result, bounded.stopped)
      // A commit that failed after staging, or after a hook rewrote files, changed the tree too:
      // the next read sees it, and the answer says so for the windows.
      if (reachedTree) {
        invalidateGitStatusCache(projectPath)
        invalidateVcsStatus(projectPath)
      }
      if (!result.ok) return reachedTree ? { ...result, treeChanged: true as const } : result
      if (!payload.sessionId || !verification?.owned) return result
      if (result.commitHash === null) return result
      const recorded = yield* recordSessionGitOutputsWhereOwned(payload.sessionId, {
        occurrence: verification.occurrence,
        commit: { commitHash: result.commitHash, summary: result.summary },
      })
      return recorded.commitOutput ? { ...result, commitOutput: recorded.commitOutput } : result
    }),
    { refused: refusedGitMutation, waitLimitMs: GIT_COMMIT_WAIT_LIMIT_MS },
  ).pipe(Effect.uninterruptible)
}

/**
 * What a stacked action would do, before it runs: refused, or ready with the confirmation a client
 * asks first, if any (ADR 0012). Nothing is locked or changed.
 */
export function planStackedGitActionOperation(
  projectPath: string,
  options: GitRunStackedActionOptions,
) {
  return Effect.gen(function* () {
    if (options.sessionId) {
      const verification = yield* verifySessionGitContext(options.sessionId, projectPath)
      if (!verification.owned) {
        return { ok: false, result: notOwnedStackedAction } satisfies GitStackedActionPlan
      }
    }
    return yield* planDefaultBranchAction(projectPath, options)
  })
}

/**
 * Runs a stacked action the person confirmed. Progress goes to the desktop app that started
 * `operationId` as `git-operation-progress` events.
 */
export function runConfirmedStackedGitActionOperation(input: {
  readonly projectPath: string
  readonly options: GitRunStackedActionOptions
  readonly operationId: string
  readonly confirmedTargetIdentity: string | null
}) {
  const { projectPath, options, operationId } = input
  return withGitMutationLock(
    projectPath,
    Effect.gen(function* () {
      const verification = options.sessionId
        ? yield* verifySessionGitContext(options.sessionId, projectPath)
        : null
      if (verification && !verification.owned) {
        return {
          kind: 'ran',
          result: notOwnedStackedAction,
        } satisfies GitStackedActionRunConfirmedResult
      }
      const outcome = yield* runConfirmedStackedGitAction({
        projectPath,
        options,
        operationId,
        confirmedTargetIdentity: input.confirmedTargetIdentity,
        onProgress: (progress) => {
          publishSessionHostEvent({
            kind: 'git-operation-progress',
            operationId,
            workingPath: projectPath,
            progress,
          })
        },
      })
      if (outcome.kind !== 'ran' || !options.sessionId || !verification?.owned) return outcome
      const result = yield* recordStackedActionOutputsWhereOwned(
        outcome.result,
        options.sessionId,
        verification.occurrence,
      )
      return { kind: 'ran', result } satisfies GitStackedActionRunConfirmedResult
    }),
    {
      waitLimitMs: GIT_STACKED_ACTION_WAIT_LIMIT_MS,
      refused: (sentence) =>
        ({
          kind: 'ran',
          result: { ...notOwnedStackedAction, message: sentence },
        }) satisfies GitStackedActionRunConfirmedResult,
    },
  ).pipe(Effect.uninterruptible)
}
