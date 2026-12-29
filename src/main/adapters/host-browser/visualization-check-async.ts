export function sleep(ms: number, signal?: AbortSignal) {
  if (signal?.aborted) return Promise.resolve()
  return new Promise<void>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** The promise's value, or null when it did not settle in time, aborted, or failed. */
export async function within<T>(ms: number, work: Promise<T>, signal?: AbortSignal) {
  if (signal?.aborted) {
    void work.catch(() => undefined)
    return null
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  let onAbort: (() => void) | undefined
  const timeout = new Promise<null>((resolve) => {
    onAbort = () => resolve(null)
    timer = setTimeout(() => resolve(null), ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
  try {
    return await Promise.race([work.catch(() => null), timeout])
  } finally {
    clearTimeout(timer)
    if (onAbort !== undefined) signal?.removeEventListener('abort', onAbort)
  }
}
