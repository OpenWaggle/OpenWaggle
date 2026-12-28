/**
 * Whether a Session Host is stale (ADR 0110): it still runs, but a process it starts now cannot
 * look up its user, because the macOS login it started in has ended. Both the Host and the asking
 * client run `/usr/bin/id -un` in a new process; this module only judges the two answers.
 */

/**
 * What one user lookup found: the user's name (`ok`), the numeric user ID that `id -un` prints
 * when the lookup fails (`failed`), or nothing that could be read: an error, a timeout, or a
 * platform that is not checked (`unknown`).
 */
export const USER_LOOKUP_RESULTS = ['ok', 'failed', 'unknown'] as const
export type UserLookupResult = (typeof USER_LOOKUP_RESULTS)[number]

/**
 * - `stale`: the Host's lookup fails while the client's works.
 * - `not-stale`: both lookups work.
 * - `own-login-ended`: the client's own lookup fails, so it runs in a shell of an ended login, and
 *   a Host it started would be stale from its first second.
 * - `unknown`: one of the answers could not be read, so nothing is shown.
 */
export type StaleSessionHostVerdict = 'stale' | 'not-stale' | 'own-login-ended' | 'unknown'

/** Judges the Host's lookup against the client's own (ADR 0110). */
export function judgeStaleSessionHost(input: {
  readonly host: UserLookupResult
  readonly own: UserLookupResult
}) {
  const verdict: StaleSessionHostVerdict =
    input.own === 'failed'
      ? 'own-login-ended'
      : input.own === 'unknown' || input.host === 'unknown'
        ? 'unknown'
        : input.host === 'failed'
          ? 'stale'
          : 'not-stale'
  return verdict
}

/**
 * What `id -un` printed, read against the process's numeric user ID: the ID itself means the
 * lookup failed, a name means it worked, and anything else (nothing, several lines) is unknown.
 */
export function userLookupFromOutput(output: string, userId: number) {
  const printed = output.trim()
  const result: UserLookupResult =
    printed === String(userId)
      ? 'failed'
      : printed.length > 0 && !/\s/u.test(printed)
        ? 'ok'
        : 'unknown'
  return result
}

/** What a terminal of an ended login is told before any command that needs a working Host. */
export const OWN_LOGIN_ENDED_MESSAGE =
  'This terminal belongs to a macOS login that has ended, so the Session Host cannot be checked, started or restarted from it. Open a new terminal and run the command again.'
