import type { SourceControlProviderId } from '@shared/types/change-request'
import type {
  ChangeRequestHostList,
  ChangeRequestListQuery,
} from '@shared/types/change-request-page'
import { utf8ByteLength } from '@shared/utils/utf8-byte-length'
import { SNAPSHOT_FILE_VERSION } from './change-request-list-snapshot-schema'

/*
 * Pure entry, LRU pruning, UTF-8 byte serialization and merge helpers for the Host's Pull requests
 * list snapshot store (#702).
 */

export const MAX_SNAPSHOT_ENTRIES = 32
export const MAX_SNAPSHOT_BYTES = 512 * 1024
export const MAX_SNAPSHOT_AGE_MS = 24 * 60 * 60 * 1000

export interface SnapshotEntry {
  readonly savedAt: number
  readonly part: ChangeRequestHostList
}

/** True when a list query has no active user filters and reads the default first page. */
export function isUnfilteredFirstPage(query: ChangeRequestListQuery) {
  if (query.page !== undefined || query.limit !== undefined) return false
  const { hosts, projectPaths, draft, labels, author, checks } = query.filters
  return (
    hosts === undefined &&
    projectPaths === undefined &&
    draft === undefined &&
    labels === undefined &&
    author === undefined &&
    checks === undefined
  )
}

export function entryKey(
  provider: SourceControlProviderId,
  host: string,
  view: ChangeRequestListQuery['view'],
  state: ChangeRequestListQuery['state'],
) {
  return `${provider}:${host.toLowerCase()}|${view}|${state}`
}

export function figureKey(provider: SourceControlProviderId, host: string) {
  return `${provider}:${host.toLowerCase()}`
}

export function pruneSnapshotEntries(entries: Map<string, SnapshotEntry>, at: number) {
  for (const [key, entry] of entries) {
    if (at - entry.savedAt > MAX_SNAPSHOT_AGE_MS) entries.delete(key)
  }
  while (entries.size > MAX_SNAPSHOT_ENTRIES) {
    const oldest = entries.keys().next()
    if (oldest.done) break
    entries.delete(oldest.value)
  }
}

function encodeSnapshotEntries(entries: ReadonlyMap<string, SnapshotEntry>) {
  const payload = [...entries.entries()].map(([key, entry]) => ({
    key,
    savedAt: entry.savedAt,
    part: entry.part,
  }))
  return `${JSON.stringify({ version: SNAPSHOT_FILE_VERSION, entries: payload })}\n`
}

export function serializeSnapshotEntries(entries: Map<string, SnapshotEntry>, maxBytes: number) {
  let text = encodeSnapshotEntries(entries)
  while (utf8ByteLength(text) > maxBytes && entries.size > 1) {
    const oldest = entries.keys().next()
    if (oldest.done) break
    entries.delete(oldest.value)
    text = encodeSnapshotEntries(entries)
  }
  return utf8ByteLength(text) <= maxBytes ? text : null
}

/** True when a TanStack Source part has any open or draft row missing its synced head commit. */
export function hasMissingSourceHead(part: ChangeRequestHostList, githubConnected: boolean) {
  if (!githubConnected || part.provider !== 'tanstack-source' || !part.outcome.ok) return false
  return part.outcome.value.items.some(
    (item) => (item.state === 'open' || item.state === 'draft') && item.headCommit === null,
  )
}

/**
 * Merges persisted disk entries with newer in-memory entries, keeping older disk entries ahead of
 * newer in-memory entries in Map insertion (LRU) order so a cold-start write never truncates disk.
 */
export function mergeDiskEntries(
  entries: Map<string, SnapshotEntry>,
  diskEntries: readonly (readonly [string, SnapshotEntry])[],
  at: number,
) {
  if (diskEntries.length === 0) return
  const merged = new Map<string, SnapshotEntry>()
  for (const [key, entry] of diskEntries) {
    const current = entries.get(key)
    if (current === undefined || current.savedAt < entry.savedAt) merged.set(key, entry)
  }
  for (const [key, entry] of entries) {
    const disk = merged.get(key)
    if (disk === undefined || entry.savedAt >= disk.savedAt) {
      merged.delete(key)
      merged.set(key, entry)
    }
  }
  entries.clear()
  for (const [key, entry] of merged) entries.set(key, entry)
  pruneSnapshotEntries(entries, at)
}
