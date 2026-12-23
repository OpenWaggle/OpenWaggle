/** GitHub's secondary limits punish bursts of concurrent requests to one host. */
const DEFAULT_MAX_PER_HOST = 6

interface HostQueue {
  active: number
  readonly waiting: (() => void)[]
}

/**
 * At most `maxPerHost` requests in flight to each host; the rest wait in arrival order. A
 * waiter whose signal aborts leaves the queue and gets null instead of a release.
 */
export function createGithubHostSlots(maxPerHost = DEFAULT_MAX_PER_HOST) {
  const queues = new Map<string, HostQueue>()

  function release(host: string, queue: HostQueue) {
    const next = queue.waiting.shift()
    if (next !== undefined) {
      next()
      return
    }
    queue.active--
    if (queue.active === 0) queues.delete(host)
  }

  async function acquire(host: string, signal?: AbortSignal) {
    if (signal?.aborted === true) return null
    const queue = queues.get(host) ?? { active: 0, waiting: [] }
    queues.set(host, queue)
    if (queue.active < maxPerHost) {
      queue.active++
      return () => release(host, queue)
    }
    const admitted = await new Promise<boolean>((resolve) => {
      const admit = () => {
        signal?.removeEventListener('abort', leave)
        resolve(true)
      }
      const leave = () => {
        const index = queue.waiting.indexOf(admit)
        if (index >= 0) queue.waiting.splice(index, 1)
        resolve(false)
      }
      queue.waiting.push(admit)
      signal?.addEventListener('abort', leave, { once: true })
    })
    // An admitted waiter inherits the slot its predecessor released, so `active` is unchanged.
    return admitted ? () => release(host, queue) : null
  }

  return { acquire }
}

export type GithubHostSlots = ReturnType<typeof createGithubHostSlots>
