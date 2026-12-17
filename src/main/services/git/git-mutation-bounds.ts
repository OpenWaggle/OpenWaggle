import { makeAsyncContext } from '../../adapters/platform/async-context'
import { TIME_UNIT } from '@shared/constants/time'

/*
 * A Git mutation runs to its end under the repository's mutation lock (ADR 0079), so a Git child
 * that never exits (a hook, a pinentry prompt or an LFS filter that waits) would hold every later
 * mutation of that repository, and a Session Host drain, forever. Two bounds stop it: each child
 * of a mutation is killed after a limit, and once the Host starts draining or is asked to stop,
 * a running child gets a short grace and is then killed. Killing `git commit` before its ref
 * update leaves the repository as it was.
 */

const MINUTE_MS = TIME_UNIT.ONE_MINUTE_MS
const SECOND_MS = TIME_UNIT.MILLISECONDS_PER_SECOND
const COMMIT_CHILD_LIMIT_MINUTES = 15

/** One child of a commit, or of a stacked action that commits: hooks can be slow. */
export const GIT_COMMIT_CHILD_LIMIT_MS = COMMIT_CHILD_LIMIT_MINUTES * MINUTE_MS
/** One child of any other local mutation: checkout, branch create, add, reset, clean. */
export const GIT_LOCAL_MUTATION_CHILD_LIMIT_MS = TIME_UNIT.FIVE_MINUTES_MS
/** One child of a read the Host answers for a client: status, diff, branch list, VCS status. */
export const GIT_READ_CHILD_LIMIT_MS = TIME_UNIT.TWO_MINUTES_MS
/** How long a running child may go on after the Host started draining or was asked to stop. */
export const GIT_DRAIN_GRACE_MS = TIME_UNIT.THIRTY_SECONDS_MS
/*
 * How long a mutation waits for one that another OpenWaggle process runs in the repository (the
 * lock file, `mutation-lock-file.ts`); then it is refused with a sentence that names that process.
 * A mutation of this process is waited for as long as it takes.
 *
 * The wait is the waiting mutation's own bound: as long as its own Git may run. One number for
 * all refused a commit here after the five minutes of a local mutation, while the commit it
 * waited for in the other process may run a hook for fifteen.
 */

/** Stage, revert, a branch change, a change-request checkout or merge, a worktree made or removed. */
export const GIT_LOCAL_MUTATION_WAIT_LIMIT_MS = GIT_LOCAL_MUTATION_CHILD_LIMIT_MS
/** A commit. */
export const GIT_COMMIT_WAIT_LIMIT_MS = GIT_COMMIT_CHILD_LIMIT_MS
/** A stacked action: its commit, and the branch, the push and the change request around it. */
export const GIT_STACKED_ACTION_WAIT_LIMIT_MS =
  GIT_COMMIT_CHILD_LIMIT_MS + GIT_LOCAL_MUTATION_CHILD_LIMIT_MS
/**
 * A Workspace handoff's apply or rollback: many Git children one after the other, for a Session
 * that can do nothing else until it is moved. It waits as long as a commit elsewhere may take.
 */
export const GIT_HANDOFF_WAIT_LIMIT_MS = GIT_COMMIT_CHILD_LIMIT_MS

/**
 * How often, and how far apart, a lock file that could not be removed at a mutation's release is
 * tried for afterwards: for a minute. While the file is there, another OpenWaggle process waits
 * for it as for a held lock.
 */
export const GIT_LEFT_LOCK_RETRIES = 12
export const GIT_LEFT_LOCK_RETRY_MS = TIME_UNIT.FIVE_SECONDS_MS

/** How often a running mutation looks whether the Host started draining. */
const DRAIN_PROBE_INTERVAL_MS = SECOND_MS

/** Why a mutation's Git children were stopped, if they were. */
export type GitMutationStop = 'host-stopping' | 'limit'

interface GitMutationScope {
  readonly childLimitMs: number
  readonly signal: AbortSignal
  stopped: GitMutationStop | null
}

const scopes = makeAsyncContext<GitMutationScope>()

/** Whether the Session Host is draining or stopping; the Host's Git dispatch installs it. */
let hostIsDraining: () => boolean = () => false

/** Keeps `runGit`'s module graph free of the Session Host's: the Host hands in its drain state. */
export function installGitDrainProbe(probe: () => boolean) {
  hostIsDraining = probe
}

/**
 * Whether the Host is draining or stopping, for a mutation that has not started its Git yet: one
 * that waits for another process's lock gives up then instead of holding the Host for its wait.
 */
export function isGitHostDraining() {
  return hostIsDraining()
}

/**
 * The bound a Git child started inside a mutation gets: the shorter of its own timeout and the
 * mutation's limit, and the signal that stops it when the Host drains. Undefined outside one.
 */
export function gitMutationChildBound(ownTimeoutMs: number | undefined) {
  const scope = scopes.get()
  if (!scope) return undefined
  return {
    timeoutMs:
      ownTimeoutMs === undefined ? scope.childLimitMs : Math.min(ownTimeoutMs, scope.childLimitMs),
    signal: scope.signal,
  }
}

/** Records that a child of the current mutation was killed by its limit or by the drain. */
export function noteGitMutationChildStopped(result: {
  readonly timedOut?: boolean
  readonly aborted?: boolean
}) {
  const scope = scopes.get()
  if (!scope || scope.stopped) return
  if (scope.signal.aborted && (result.aborted || result.timedOut)) {
    scope.stopped = 'host-stopping'
    return
  }
  if (result.timedOut) scope.stopped = 'limit'
}

/** What the person reads when a mutation's Git was stopped, for `limitMs`. */
export function gitMutationStopMessage(stop: GitMutationStop, limitMs: number) {
  if (stop === 'host-stopping') {
    return `The Session Host was stopping, so Git was stopped after ${String(GIT_DRAIN_GRACE_MS / SECOND_MS)} seconds. Git may have finished part of its work first, so check the working tree and the last commit before you try again.`
  }
  return `Git did not finish within ${String(limitMs / MINUTE_MS)} minutes, so it was stopped. A hook, a credential prompt or a filter may be waiting for input. Git may have finished part of its work first, so check the working tree and the last commit before you try again.`
}

/**
 * Runs `operation` with its Git children bounded by `childLimitMs` and stopped `GIT_DRAIN_GRACE_MS`
 * after the Host starts draining. Answers what it returned and why its Git was stopped, if it was.
 */
export async function runBoundedGitMutation<T>(
  childLimitMs: number,
  operation: () => Promise<T>,
  drain: { readonly isDraining: () => boolean; readonly graceMs: number } = {
    isDraining: () => hostIsDraining(),
    graceMs: GIT_DRAIN_GRACE_MS,
  },
) {
  const controller = new AbortController()
  const scope: GitMutationScope = { childLimitMs, signal: controller.signal, stopped: null }
  let grace: ReturnType<typeof setTimeout> | null = null
  const probe = setInterval(() => {
    if (grace !== null || !drain.isDraining()) return
    grace = setTimeout(() => controller.abort(), drain.graceMs)
    grace.unref()
  }, DRAIN_PROBE_INTERVAL_MS)
  probe.unref()
  try {
    const value = await scopes.run(scope, operation)
    return { value, stopped: scope.stopped }
  } finally {
    clearInterval(probe)
    if (grace !== null) clearTimeout(grace)
  }
}

/**
 * Runs a mutation that answers `{ ok, message }` under the bounds of `runBoundedGitMutation`. A
 * failure whose Git was stopped says why, so the person knows the limit or the stopping Host
 * caused it.
 */
export async function boundGitMutation<
  T extends { readonly ok: boolean; readonly message?: string },
>(childLimitMs: number, operation: () => Promise<T>) {
  const { value, stopped } = await runBoundedGitMutation(childLimitMs, operation)
  if (stopped === null || value.ok) return value
  return { ...value, message: gitMutationStopMessage(stopped, childLimitMs) }
}

/**
 * Runs a read with each Git child bounded by `GIT_READ_CHILD_LIMIT_MS` (a network read keeps its
 * own shorter timeout) and stopped a grace after the Host starts draining, which answers reads.
 */
export async function boundGitRead<T>(read: () => Promise<T>) {
  return (await runBoundedGitMutation(GIT_READ_CHILD_LIMIT_MS, read)).value
}
