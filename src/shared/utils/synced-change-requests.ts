import type { ChangeRequestSummary } from '@shared/types/change-request-hosted'
import type { ChangeRequestPageRow } from '@shared/types/change-request-page'

/*
 * A request synced between GitHub and TanStack Source (ADR 0109): TanStack Source keeps a copy
 * of a GitHub repository's pull requests under the same owner, name and number. The Host's
 * Sidebar figure and the Pull requests page's list both count such a request once, by this one
 * rule. Each copy keeps its own host's checks, reviews and comments; nothing here says that
 * comments sync between the hosts.
 */

type SyncedCopy = Pick<ChangeRequestSummary, 'repository' | 'number' | 'headCommit'>

/** The providers whose hosts hold synced copies of one request, named once for every check. */
const SYNCED = { github: 'github', source: 'tanstack-source' } as const

const SYNCED_PROVIDERS: ReadonlySet<string> = new Set(Object.values(SYNCED))

/**
 * What two copies of one synced request share: the repository's path and the number, with the
 * names' case folded, since GitHub and TanStack Source both compare names case-insensitively
 * (`foldsNameCase` in `change-request-url.ts`). The number is assumed equal on both hosts:
 * Source's `githubNumber` is not read. Null for a host that holds no synced copies (GitLab).
 *
 * The key names no host, so two GitHub hosts, or two Source hosts, with the same path, number and
 * head compete for one copy, and the first row wins (`syncedPairs`).
 */
export function syncedRequestKey(row: Pick<ChangeRequestSummary, 'repository' | 'number'>) {
  const { provider, owner, repository } = row.repository
  if (!SYNCED_PROVIDERS.has(provider)) return null
  const path = `${owner}/${repository}`
  return `${path.toLowerCase()}#${String(row.number)}`
}

/** One head commit as both hosts may write it: a commit id's case says nothing. */
function sameHead(left: string | null, right: string | null) {
  return left !== null && right !== null && left.toLowerCase() === right.toLowerCase()
}

/**
 * Two rows are one request when one is on a GitHub host and the other on a TanStack Source host,
 * with the same repository path, number and head commit. Different heads (one host has not
 * synced the last push yet) leave two requests, and so does a head either host did not give.
 */
export function areSyncedCopies(github: SyncedCopy, source: SyncedCopy) {
  return (
    github.repository.provider === SYNCED.github &&
    source.repository.provider === SYNCED.source &&
    sameHead(github.headCommit, source.headCommit) &&
    syncedRequestKey(github) === syncedRequestKey(source)
  )
}

/** Each GitHub row with the TanStack Source row that is its copy; a row is in one pair at most. */
export function syncedPairs<T extends SyncedCopy>(rows: readonly T[]) {
  const sources = new Map<string, T[]>()
  for (const row of rows) {
    const key = syncedRequestKey(row)
    if (key === null || row.repository.provider !== SYNCED.source) continue
    sources.set(key, [...(sources.get(key) ?? []), row])
  }
  const pairs: { readonly github: T; readonly source: T }[] = []
  for (const github of rows) {
    const key = syncedRequestKey(github)
    const candidates = key === null ? undefined : sources.get(key)
    const index = candidates?.findIndex((source) => areSyncedCopies(github, source)) ?? -1
    const source = candidates?.[index]
    if (candidates === undefined || source === undefined) continue
    candidates.splice(index, 1)
    pairs.push({ github, source })
  }
  return pairs
}

function matchesOrigin(row: Pick<ChangeRequestPageRow, 'projectPath' | 'projectMatchedByOrigin'>) {
  return row.projectPath !== null && row.projectMatchedByOrigin !== false
}

/**
 * The copy a synced request's row opens: the one whose project's `origin` remote names it; when
 * neither matches by `origin`, the copy that matched a project via another remote; and the GitHub
 * copy when neither or both match at the same tier.
 */
export function openedCopy<
  T extends Pick<ChangeRequestPageRow, 'projectPath' | 'projectMatchedByOrigin'>,
>(pair: { readonly github: T; readonly source: T }) {
  const sourceOrigin = matchesOrigin(pair.source)
  const githubOrigin = matchesOrigin(pair.github)
  if (sourceOrigin !== githubOrigin) {
    return sourceOrigin
      ? { opened: pair.source, other: pair.github }
      : { opened: pair.github, other: pair.source }
  }
  return pair.source.projectPath !== null && pair.github.projectPath === null
    ? { opened: pair.source, other: pair.github }
    : { opened: pair.github, other: pair.source }
}
