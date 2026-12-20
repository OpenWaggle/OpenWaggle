/** Whether a lowercased error message contains any of the lowercased patterns. */
export function containsAny(message: string, patterns: readonly string[]) {
  return patterns.some((pattern) => message.includes(pattern))
}

/**
 * An HTTP status as a standalone token. A bare substring match classified
 * `connect ECONNREFUSED 127.0.0.1:5000` as a provider 500, and matched ports, ids, and counts
 * generally. A status must not be part of a longer number or of an id such as `req_01Xk429aBc`
 * or `7f429e1`, so a letter or digit on either side disqualifies it, as in Pi's own patterns.
 */
export function containsStatus(message: string, statuses: readonly string[]) {
  return statuses.some((status) =>
    new RegExp(`(?<![a-z\\d.])${status}(?![a-z\\d])`, 'i').test(message),
  )
}
