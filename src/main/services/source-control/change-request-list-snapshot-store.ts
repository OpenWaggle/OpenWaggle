import { parseJsonUnknown, safeDecodeUnknown } from '@shared/schema'
import type { SourceControlProviderId } from '@shared/types/change-request'
import type {
  ChangeRequestHostList,
  ChangeRequestListQuery,
  ChangeRequestPageList,
} from '@shared/types/change-request-page'
import { fileTextIfPresent, writeFileAtomically } from '../../adapters/platform-file-access'
import { createLogger } from '../../logger'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import {
  persistedSnapshotFileSchema,
  SNAPSHOT_FILE_VERSION,
  toHostList,
} from './change-request-list-snapshot-schema'
import type { ChangeRequestPageHost } from './change-request-page-backend'

/*
 * Host-side last-known list cache for the Pull requests page (issue #702). Keeps each connected
 * host's latest successful unfiltered first-page list in memory and persists it safely (mode 0600,
 * no tokens or secrets) in the Session Host's state directory so a cold relaunch can paint rows at
 * once while refreshing in the background. Also seeds `review-requested` from the Sidebar's figure
 * read and reuses a fresh, complete figure page without repeating the host search.
 */

const logger = createLogger('change-request-list-snapshot')

export const CHANGE_REQUEST_LIST_CACHE_FILE = 'change-request-list-cache.json'
const FILE_MODE = 0o600
const MAX_SNAPSHOT_ENTRIES = 32
const MAX_SNAPSHOT_BYTES = 512 * 1024
const MAX_SNAPSHOT_AGE_MS = 24 * 60 * 60 * 1000
const DEFAULT_FIGURE_REUSE_TTL_MS = 10_000

interface SnapshotEntry {
  readonly savedAt: number
  readonly part: ChangeRequestHostList
}

interface FigureSeedEntry {
  readonly savedAt: number
  readonly complete: boolean
  readonly part: ChangeRequestHostList
}

export interface ChangeRequestListSnapshotOptions {
  /** Directory holding `change-request-list-cache.json`, or null for in-memory only. */
  readonly directory: () => string | null
  /** Bumped on credential/config changes to discard cached entries from an older credential. */
  readonly credentialEpoch?: () => number
  readonly now?: () => number
  readonly figureReuseTtlMs?: number
}

/** True when a list query has no active user filters and reads the first page. */
export function isUnfilteredFirstPage(query: ChangeRequestListQuery) {
  if (query.page !== undefined) return false
  const { projectPaths, draft, labels, author, checks } = query.filters
  return (
    projectPaths === undefined &&
    draft === undefined &&
    labels === undefined &&
    author === undefined &&
    checks === undefined
  )
}

function entryKey(
  provider: SourceControlProviderId,
  host: string,
  view: ChangeRequestListQuery['view'],
  state: ChangeRequestListQuery['state'],
) {
  return `${provider}:${host.toLowerCase()}|${view}|${state}`
}

function figureKey(provider: SourceControlProviderId, host: string) {
  return `${provider}:${host.toLowerCase()}`
}

function pruneSnapshotEntries(entries: Map<string, SnapshotEntry>, at: number) {
  for (const [key, entry] of entries) {
    if (at - entry.savedAt > MAX_SNAPSHOT_AGE_MS) entries.delete(key)
  }
  while (entries.size > MAX_SNAPSHOT_ENTRIES) {
    const oldest = entries.keys().next()
    if (oldest.done) break
    entries.delete(oldest.value)
  }
}

function serializeSnapshotEntries(entries: ReadonlyMap<string, SnapshotEntry>) {
  const payload = [...entries.entries()].map(([key, entry]) => ({
    key,
    savedAt: entry.savedAt,
    part: entry.part,
  }))
  const text = JSON.stringify({ version: SNAPSHOT_FILE_VERSION, entries: payload })
  return text.length > MAX_SNAPSHOT_BYTES ? null : `${text}\n`
}

async function readDiskEntries(file: string, at: number) {
  try {
    const text = await runPlatformEffect(fileTextIfPresent(file))
    if (text === undefined || text.trim().length === 0) return []
    const decoded = safeDecodeUnknown(persistedSnapshotFileSchema, parseJsonUnknown(text))
    if (!decoded.success) {
      logger.warn('Ignoring unreadable Pull requests list snapshot', {
        issues: decoded.issues.join('; '),
      })
      return []
    }
    return decoded.data.entries
      .filter((item) => at - item.savedAt <= MAX_SNAPSHOT_AGE_MS)
      .map((item) => [item.key, { savedAt: item.savedAt, part: toHostList(item.part) }] as const)
  } catch (error: unknown) {
    logger.warn('Could not load Pull requests list snapshot', { cause: String(error) })
    return []
  }
}

export function createChangeRequestListSnapshotStore(options: ChangeRequestListSnapshotOptions) {
  const now = options.now ?? Date.now
  const epoch = options.credentialEpoch ?? (() => 0)
  const figureReuseTtlMs = options.figureReuseTtlMs ?? DEFAULT_FIGURE_REUSE_TTL_MS
  const entries = new Map<string, SnapshotEntry>()
  const figureSeeds = new Map<string, FigureSeedEntry>()
  let loadedFromDisk = false
  let loadedEpoch = epoch()
  let writeTail: Promise<void> = Promise.resolve()

  function filePath() {
    const dir = options.directory()
    return dir === null ? null : platformPath().join(dir, CHANGE_REQUEST_LIST_CACHE_FILE)
  }

  function enqueueWrite() {
    const target = filePath()
    if (target === null) return
    const text = serializeSnapshotEntries(entries)
    if (text === null) return
    writeTail = writeTail
      .then(() =>
        runPlatformEffect(writeFileAtomically(target, text, { mode: FILE_MODE, durable: false })),
      )
      .catch((error: unknown) => {
        logger.warn('Could not persist Pull requests list snapshot', { cause: String(error) })
      })
  }

  function syncEpoch() {
    const current = epoch()
    if (current === loadedEpoch) return
    loadedEpoch = current
    entries.clear()
    figureSeeds.clear()
    loadedFromDisk = true
    enqueueWrite()
  }

  async function ensureLoaded() {
    syncEpoch()
    if (loadedFromDisk) return
    loadedFromDisk = true
    const target = filePath()
    if (target === null) return
    const at = now()
    for (const [key, entry] of await readDiskEntries(target, at)) {
      if (!entries.has(key)) entries.set(key, entry)
    }
    pruneSnapshotEntries(entries, at)
  }

  function putEntry(key: string, at: number, part: ChangeRequestHostList) {
    entries.delete(key)
    entries.set(key, { savedAt: at, part })
    pruneSnapshotEntries(entries, at)
    enqueueWrite()
  }

  return {
    rememberHostList: (
      view: ChangeRequestListQuery['view'],
      state: ChangeRequestListQuery['state'],
      part: ChangeRequestHostList,
    ) => {
      syncEpoch()
      if (!part.outcome.ok) return
      putEntry(entryKey(part.provider, part.host, view, state), now(), part)
    },
    rememberFigure: (part: ChangeRequestHostList, complete: boolean) => {
      syncEpoch()
      if (!part.outcome.ok) return
      const at = now()
      figureSeeds.set(figureKey(part.provider, part.host), { savedAt: at, complete, part })
      const key = entryKey(part.provider, part.host, 'review-requested', 'open')
      const existing = entries.get(key)
      if (existing === undefined || existing.savedAt < at) putEntry(key, at, part)
    },
    freshFigureHostList: (host: ChangeRequestPageHost) => {
      syncEpoch()
      const seed = figureSeeds.get(figureKey(host.provider, host.host))
      if (seed === undefined || !seed.complete || now() - seed.savedAt >= figureReuseTtlMs) {
        return null
      }
      return seed.part
    },
    forgetFigureHost: (host: ChangeRequestPageHost) => {
      figureSeeds.delete(figureKey(host.provider, host.host))
    },
    readCached: async (query: ChangeRequestListQuery, hosts: readonly ChangeRequestPageHost[]) => {
      await ensureLoaded()
      if (!isUnfilteredFirstPage(query) || hosts.length === 0) {
        const empty: ChangeRequestPageList = { hosts: [] }
        return empty
      }
      pruneSnapshotEntries(entries, now())
      const parts: ChangeRequestHostList[] = []
      let oldest = Number.POSITIVE_INFINITY
      for (const host of hosts) {
        const entry = entries.get(entryKey(host.provider, host.host, query.view, query.state))
        if (entry === undefined) continue
        parts.push(entry.part)
        if (entry.savedAt < oldest) oldest = entry.savedAt
      }
      const result: ChangeRequestPageList =
        parts.length === 0 ? { hosts: [] } : { hosts: parts, cachedAt: oldest }
      return result
    },
    flush: () => writeTail,
  }
}

export type ChangeRequestListSnapshotStore = ReturnType<typeof createChangeRequestListSnapshotStore>
