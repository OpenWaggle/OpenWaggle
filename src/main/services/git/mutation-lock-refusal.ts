/*
 * The sentences a person reads when a Git mutation stops trying for the repository's lock between
 * OpenWaggle processes (`mutation-lock-file.ts`). The mutation did not start by then, so nothing
 * was changed.
 *
 * A child script of the tests imports this file too, so it imports nothing of the app's.
 */

const MINUTE_MS = 60_000
const SECOND_MS = 1000

function duration(ms: number) {
  const inMinutes = ms >= MINUTE_MS
  const count = Math.round(ms / (inMinutes ? MINUTE_MS : SECOND_MS))
  return `${String(count)} ${inMinutes ? 'minute' : 'second'}${count === 1 ? '' : 's'}`
}

/**
 * What stopped the mutation. `held`: another running process has the lock, and `holder` is its
 * number (null when its file cannot be read). `not-made`: the lock file could not be made.
 * `own-not-removed`: a lock file this process left at an earlier release is still there and
 * could not be taken away, so no one holds the lock and no other process is waited for.
 */
export type GitMutationLockStop =
  | { readonly kind: 'held'; readonly holder: number | null }
  | { readonly kind: 'not-made' | 'own-not-removed'; readonly reason: string }

/** The sentence of a mutation that stops trying for the lock file `lock` of `gitDir`. */
export function gitMutationLockRefusal(input: {
  readonly stop: GitMutationLockStop
  readonly gitDir: string
  readonly lock: string
  readonly hostIsStopping: boolean
  readonly waitLimitMs: number
}) {
  const { stop, gitDir, lock, hostIsStopping, waitLimitMs } = input
  if (stop.kind === 'held') {
    const holder = String(stop.holder ?? 'unknown')
    if (hostIsStopping) {
      return `The Session Host was stopping, so this did not go on waiting for another OpenWaggle process (number ${holder}) that is changing the Git repository at ${gitDir}. Nothing was changed. Try again.`
    }
    return `Another OpenWaggle process (number ${holder}) is changing the Git repository at ${gitDir} and did not finish within ${duration(waitLimitMs)}. Try again when it has finished. If no other OpenWaggle is running, delete ${lock} and try again.`
  }
  const isOwn = stop.kind === 'own-not-removed'
  const tried = hostIsStopping
    ? `The Session Host was stopping, so this did not go on trying to ${isOwn ? 'remove' : 'make'} it.`
    : `It was tried for ${duration(waitLimitMs)}.`
  if (isOwn) {
    return `The lock file ${lock} is this OpenWaggle process's own, left by an earlier change of the Git repository at ${gitDir}, and could not be removed: ${stop.reason}. ${tried} Nothing was changed. Try again. If this goes on, delete that file.`
  }
  return `The lock that keeps other OpenWaggle processes out of the Git repository at ${gitDir} could not be made: ${stop.reason}. ${tried} Nothing was changed. Try again.`
}

/**
 * The sentence of a mutation in a linked worktree whose `file`, which names its Git directory,
 * could not be read: `at-once` for a reason that does not pass, else when the tries ended.
 */
export function unreadGitPointerRefusal(input: {
  readonly file: string
  readonly reason: string
  readonly stopped: 'at-once' | 'host-stopping' | 'at-limit'
  readonly waitLimitMs: number
}) {
  const { file, reason, stopped, waitLimitMs } = input
  const after = {
    'at-once': '',
    'host-stopping':
      ' The Session Host was stopping, so this did not go on trying to read it. Try again.',
    'at-limit': ` It was tried for ${duration(waitLimitMs)}. Try again.`,
  }[stopped]
  return `${file} says where this checkout's Git repository is, and could not be read: ${reason}. Nothing was changed.${after}`
}
