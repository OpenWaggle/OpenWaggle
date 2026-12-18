/** Whether a lowercased error message contains any of the lowercased patterns. */
export function containsAny(message: string, patterns: readonly string[]) {
  return patterns.some((pattern) => message.includes(pattern))
}

/**
 * An HTTP status as a standalone token. A bare substring match classified
 * `connect ECONNREFUSED 127.0.0.1:5000` as a provider 500, and matched ports, ids, and counts
 * generally. A status must not be part of a longer number.
 */
export function containsStatus(message: string, statuses: readonly string[]) {
  return statuses.some((status) => new RegExp(`(?<![\\d.])${status}(?!\\d)`).test(message))
}
