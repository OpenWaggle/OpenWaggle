import type { ChangeRequestTarget } from '@shared/types/change-request-driver'

/*
 * The node ids of the pull requests a driver has read. A GraphQL write names its pull request by
 * node id, which never changes for a pull request, so a write after a read of the same request
 * (the page's detail selects `id`) needs no read of its own to find it: one request, not two.
 */

/** The most ids one driver keeps; the id used longest ago goes first. */
const MAX_NODE_IDS = 256

function keyOf(host: string, target: ChangeRequestTarget) {
  const { owner, repository } = target.repository
  return `${host}/${owner}/${repository}#${String(target.number)}`.toLowerCase()
}

export function createPullRequestNodeIds() {
  const ids = new Map<string, string>()
  return {
    get: (host: string, target: ChangeRequestTarget) => {
      const key = keyOf(host, target)
      const id = ids.get(key)
      if (id === undefined) return null
      // A Map keeps insertion order: moving the id to the end makes it the newest.
      ids.delete(key)
      ids.set(key, id)
      return id
    },
    remember: (host: string, target: ChangeRequestTarget, id: string) => {
      const key = keyOf(host, target)
      ids.delete(key)
      ids.set(key, id)
      if (ids.size > MAX_NODE_IDS) {
        const oldest = ids.keys().next().value
        if (oldest !== undefined) ids.delete(oldest)
      }
    },
    forget: (host: string, target: ChangeRequestTarget) => {
      ids.delete(keyOf(host, target))
    },
  }
}

export type PullRequestNodeIds = ReturnType<typeof createPullRequestNodeIds>
