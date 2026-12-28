const SESSION_MUTATION_CONCURRENCY = 8

/** Runs `operation` on every item, at most {@link SESSION_MUTATION_CONCURRENCY} at once. */
export async function settleWithConcurrency<T>(
  items: readonly T[],
  operation: (item: T) => Promise<unknown>,
) {
  const results: PromiseSettledResult<unknown>[] = []
  for (let offset = 0; offset < items.length; offset += SESSION_MUTATION_CONCURRENCY) {
    results.push(
      ...(await Promise.allSettled(
        items.slice(offset, offset + SESSION_MUTATION_CONCURRENCY).map(operation),
      )),
    )
  }
  return results
}

/** Why each operation that failed did, in order. */
export function rejections(results: readonly PromiseSettledResult<unknown>[]) {
  const reasons: unknown[] = []
  for (const result of results) {
    if (result.status === 'rejected') reasons.push(result.reason)
  }
  return reasons
}

/** {@link settleWithConcurrency}, failing once every item ran when any of them failed. */
export async function runWithConcurrency<T>(
  items: readonly T[],
  operation: (item: T) => Promise<unknown>,
) {
  const failures = rejections(await settleWithConcurrency(items, operation))
  if (failures.length > 0) {
    throw new Error(
      `${items.length - failures.length} of ${items.length} operations completed; ${failures.length} failed. Retry to finish the remaining work.`,
      { cause: failures[0] },
    )
  }
}
