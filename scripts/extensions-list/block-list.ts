/**
 * The block list, `.github/extensions-blocklist.json`: extensions the list leaves out, each by
 * its manifest id, its npm package or its repository, with the reason it was blocked. A block
 * by npm package or repository removes only that source, so an extension published in both
 * places is blocked everywhere by its id.
 */
import { isMatching, P } from '@diegogbrisa/ts-match'
import type { ListedCandidate } from './entry'
import { parseJson } from './job'
import { repositoryAddress, sameRepository } from './repository'

/** Where the block list lives, relative to the repository root. */
export const BLOCK_LIST_PATH = '.github/extensions-blocklist.json'

export type BlockedExtension =
  | { readonly id: string; readonly reason: string }
  | { readonly npm: string; readonly reason: string }
  | { readonly repository: string; readonly reason: string }

const REASON = P.when(
  (value: unknown): value is string => typeof value === 'string' && value.trim() !== '',
)
const isBlockedEntry = isMatching(
  P.union(
    P.exact({ id: P.string, reason: REASON }),
    P.exact({ npm: P.string, reason: REASON }),
    P.exact({ repository: P.string, reason: REASON }),
  ),
)
const isBlockList = isMatching(P.exact({ blocked: P.array(P.when(isBlockedEntry)) }))

/**
 * The block list in `text`. An unreadable list fails the run, so a mistake in it never
 * publishes an extension it was meant to remove.
 */
export function parseBlockList(text: string) {
  const parsed = parseJson(text)
  if (!isBlockList(parsed)) {
    throw new Error(
      `${BLOCK_LIST_PATH} must be {"blocked": [...]}, each entry one of id, npm or repository with a reason.`,
    )
  }
  for (const blocked of parsed.blocked) {
    if ('repository' in blocked && repositoryAddress(blocked.repository) === undefined) {
      throw new Error(`${BLOCK_LIST_PATH} names a repository it cannot read: ${blocked.repository}`)
    }
  }
  const blockList: readonly BlockedExtension[] = parsed.blocked
  return blockList
}

function blocks(blocked: BlockedExtension, candidate: ListedCandidate) {
  const { entry } = candidate
  if ('id' in blocked) return blocked.id === entry.id
  if ('npm' in blocked) {
    return entry.source.kind === 'npm' && entry.source.packageName === blocked.npm
  }
  const root = repositoryAddress(blocked.repository)?.root
  return root !== undefined && sameRepository(root, candidate.repositoryRoot)
}

/** Whether any block list entry removes the candidate. */
export function isBlocked(candidate: ListedCandidate, blockList: readonly BlockedExtension[]) {
  return blockList.some((each) => blocks(each, candidate))
}

/** Where a candidate installs from, for log lines. */
export function describeSource(candidate: ListedCandidate) {
  const { source } = candidate.entry
  return source.kind === 'npm' ? `npm package ${source.packageName}` : `git ${source.url}`
}

/** The candidates no block list entry removes; each removed one is logged with its reason. */
export function applyBlockList(
  candidates: readonly ListedCandidate[],
  blockList: readonly BlockedExtension[],
  log: (line: string) => void,
) {
  return candidates.filter((candidate) => {
    const blocked = blockList.find((each) => blocks(each, candidate))
    if (blocked === undefined) return true
    log(`Blocked ${candidate.entry.id} (${describeSource(candidate)}): ${blocked.reason}`)
    return false
  })
}
