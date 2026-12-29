import { isChatSession } from '@shared/domain/chat-session'
import type { WorktreeLaunchProgress } from '@shared/types/background-run'
import * as Effect from 'effect/Effect'
import { createLogger } from '../../../logger'
import type { AgentKernelRunInput } from '../../../ports/agent-kernel-service'
import type { BoundWorkspaceResource } from '../../../store/session-details'
import {
  fetchWorktreeBaseRef,
  isLocalBranch,
  localBranchIsBehindRemote,
  pullCurrentBranchFastForward,
  resolveTrackedBranch,
  resolveWorktreeBaseRemote,
} from '../../git/remote-sync'
import { runGit } from '../../git/run-git'

const logger = createLogger('session-branch-freshness')

/**
 * Branch freshness for a Session's first run, so the agent starts from the selected branch's
 * latest state without the user pulling first:
 *
 * - Worktree birth resolves its base ref according to `worktreeStartFromOrigin`:
 *   - `false`: skips the network completely and starts from the local ref immediately.
 *   - `true`: resolves the base ref's configured upstream remote (or primary remote for a local
 *     branch), fetches that branch into its remote-tracking ref, and bases on `<remote>/<branch>`,
 *     falling back to the local ref when offline or when no remote branch exists.
 *   - `undefined` (legacy in-memory callers): fetches a local branch's resolved remote and moves
 *     to `<remote>/<branch>` only when the local branch is behind or equal to it.
 * - Local-mode conversations pull the checkout's branch (`--ff-only`) once, on the first
 *   run; later runs never touch the tree mid-conversation.
 */

interface FreshWorktreeBaseOptions {
  readonly signal?: AbortSignal
  /** Called just before the network fetch, so the launch can say what it is waiting for. */
  readonly onFetch?: (base: string) => void
}

async function fetchResolvedRemoteBase(
  projectPath: string,
  base: string,
  options: FreshWorktreeBaseOptions,
) {
  const target = await resolveWorktreeBaseRemote(projectPath, base)
  if (!target) return null
  options.onFetch?.(`${target.remoteName}/${target.branchName}`)
  return fetchWorktreeBaseRef(projectPath, target, options.signal ? { signal: options.signal } : {})
}

export async function resolveFreshWorktreeBaseRef(
  workspace: Partial<Pick<BoundWorkspaceResource, 'worktreeBaseRef' | 'worktreeStartFromOrigin'>>,
  projectPath: string,
  options: FreshWorktreeBaseOptions = {},
) {
  const chosen = workspace.worktreeBaseRef?.trim()
  const base = chosen || (await resolveCurrentBranch(projectPath))
  if (!base) return null
  // Explicit local birth: skip the network completely so branching from a local ref is instant.
  if (workspace.worktreeStartFromOrigin === false) return base

  if (workspace.worktreeStartFromOrigin === true) {
    return (await fetchResolvedRemoteBase(projectPath, base, options)) ?? base
  }

  // Legacy unspecified callers: fetch a local branch and advance to its remote tip if behind/equal.
  if (!(await isLocalBranch(projectPath, base))) return base
  const fetchedRef = await fetchResolvedRemoteBase(projectPath, base, options)
  if (fetchedRef && (await localBranchIsBehindRemote(projectPath, base, fetchedRef))) {
    return fetchedRef
  }
  return base
}

async function resolveCurrentBranch(projectPath: string) {
  const branch = await runGit(projectPath, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
  if (branch.code === 0 && branch.stdout.trim()) return branch.stdout.trim()
  return null
}

/**
 * The first run of a local-mode conversation syncs the checkout's branch from its upstream.
 * Best-effort: a failed pull never blocks the turn.
 *
 * A branch with no upstream is skipped before any network work: `git pull` would only fail, after
 * waiting on the Git network lock. The pull is reported as a launch step, because it runs before Pi
 * starts and the first send would otherwise sit silent for as long as the remote takes.
 */
export function refreshFirstRunBranch(
  input: AgentKernelRunInput,
  executionPath: string,
  onProgress?: (progress: WorktreeLaunchProgress) => void,
) {
  if (
    input.session.workspaceKind === 'worktree' ||
    input.session.messages.length !== 0 ||
    // A Chat has no checkout; its folder may still sit inside a repository, such as a home folder
    // kept in Git, which a pull must never touch (ADR 0076).
    isChatSession(input.session)
  ) {
    return Effect.void
  }
  return Effect.tryPromise({
    /*
     * The pull runs beside other launch preparation, so a failed sibling interrupts this fiber. The
     * interruption signal must stop the pull too: an orphaned pull kept running after the launch had
     * failed, then reported its step done and revived a failed launch as a running one.
     */
    try: async (interruption) => {
      const signal = AbortSignal.any([interruption, input.signal])
      const tracked = await resolveTrackedBranch(executionPath)
      if (!tracked) return { ok: true, skipped: true, message: 'No upstream to pull from.' }
      if (signal.aborted) return { ok: false, skipped: true, message: 'Launch stopped.' }
      onProgress?.({
        stage: 'syncing-branch',
        environment: 'local',
        parallel: true,
        label: `Pulling latest changes for ${tracked.branch}`,
        details: [`Pulling ${tracked.upstream} into ${tracked.branch}`],
      })
      const pulled = await pullCurrentBranchFastForward(executionPath, { signal })
      if (!signal.aborted) {
        onProgress?.({
          stage: 'syncing-branch',
          environment: 'local',
          completesStep: true,
          details: [],
        })
      }
      return { ...pulled, skipped: false }
    },
    catch: (error: unknown) => (error instanceof Error ? error : new Error(String(error))),
  }).pipe(
    Effect.flatMap((result) =>
      Effect.sync(() => {
        if (result.skipped) return
        if (result.ok) {
          logger.info('Synced the Session branch with its upstream before the first run', {
            sessionId: input.session.id,
            executionPath,
          })
        } else {
          logger.warn('Could not sync the Session branch with its upstream before the first run', {
            sessionId: input.session.id,
            executionPath,
            message: result.message,
          })
        }
      }),
    ),
    Effect.catch((error) =>
      Effect.sync(() => {
        logger.warn('Branch sync before the first run failed', {
          sessionId: input.session.id,
          executionPath,
          error: error.message,
        })
      }),
    ),
  )
}
