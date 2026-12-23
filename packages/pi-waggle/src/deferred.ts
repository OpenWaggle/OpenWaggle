export function createDeferred() {
  let resolveDeferred: (() => void) | undefined
  let rejectDeferred: ((error: unknown) => void) | undefined
  const promise = new Promise<void>((resolve, reject) => {
    resolveDeferred = resolve
    rejectDeferred = reject
  })

  if (!resolveDeferred || !rejectDeferred) {
    throw new Error('Failed to create Pi Waggle completion promise')
  }

  return { promise, resolve: resolveDeferred, reject: rejectDeferred }
}
