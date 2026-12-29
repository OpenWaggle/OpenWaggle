import { parseJsonUnknown, safeDecodeUnknown } from '@shared/schema'
import type {
  ChangeRequestHostList,
  ChangeRequestListQuery,
  ChangeRequestPageList,
} from '@shared/types/change-request-page'
import {
  fileTextIfPresent,
  removeFileIfPresent,
  writeFileAtomically,
} from '../../adapters/platform-file-access'
import { createLogger } from '../../logger'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import { CHANGE_REQUEST_LIST_CACHE_FILE } from '../../session-host/change-request-page-sources'
import {
  entryKey,
  figureKey,
  hasMissingSourceHead,
  isUnfilteredFirstPage,
  MAX_SNAPSHOT_AGE_MS,
  MAX_SNAPSHOT_BYTES,
  mergeDiskEntries,
  pruneSnapshotEntries,
  serializeSnapshotEntries,
  type SnapshotEntry,
} from './change-request-list-snapshot-entries'
import { persistedSnapshotFileSchema, toHostList } from './change-request-list-snapshot-schema'
import type { ChangeRequestPageHost } from './change-request-page-backend'

export { CHANGE_REQUEST_LIST_CACHE_FILE, isUnfilteredFirstPage }

/*
 * Host-side last-known list cache for the Pull requests page (issue #702). Keeps each connected
 * host's latest successful unfiltered first-page list in memory and persists it safely (mode 0600,
 * no tokens or secrets) in the Session Host's state directory so a cold relaunch can paint rows at
 * once while refreshing in the background. Also seeds `review-requested` from the Sidebar's figure
 * read and reuses a fresh, complete figure page without repeating the host search.
 */

const logger = createLogger('change-request-list-snapshot')

const FILE_MODE = 0o600
const DEFAULT_FIGURE_REUSE_TTL_MS = 10_000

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
  readonly maxBytes?: number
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

interface SnapshotPersistenceInput {
  readonly directory: () => string | null
  readonly epoch: () => number
  readonly now: () => number
  readonly maxBytes: number
  readonly entries: Map<string, SnapshotEntry>
  readonly figureSeeds: Map<string, FigureSeedEntry>
}

function createSnapshotPersistence(input: SnapshotPersistenceInput) {
  const { directory, epoch, now, maxBytes, entries, figureSeeds } = input
  let loadedFromDisk = false
  let loadPromise: Promise<void> | null = null
  let loadedEpoch = 0
  let writeTail: Promise<void> = Promise.resolve()

  function filePath() {
    const dir = directory()
    return dir === null ? null : platformPath().join(dir, CHANGE_REQUEST_LIST_CACHE_FILE)
  }

  function enqueueRemoval(expectedEpoch: number) {
    const target = filePath()
    if (target === null) return
    writeTail = writeTail
      .then(async () => {
        if (epoch() !== expectedEpoch || loadedEpoch !== expectedEpoch) return
        await runPlatformEffect(removeFileIfPresent(target))
      })
      .catch((error: unknown) => {
        logger.warn('Could not remove Pull requests list snapshot', { cause: String(error) })
      })
  }

  function syncEpoch() {
    const current = epoch()
    if (current === loadedEpoch) return
    loadedEpoch = current
    entries.clear()
    figureSeeds.clear()
    loadedFromDisk = true
    loadPromise = null
    enqueueRemoval(current)
  }

  function ensureLoaded() {
    syncEpoch()
    if (loadedFromDisk) return Promise.resolve()
    if (loadPromise !== null) return loadPromise
    const startEpoch = loadedEpoch
    const target = filePath()
    if (target === null) {
      loadedFromDisk = true
      return Promise.resolve()
    }
    const at = now()
    const pending = readDiskEntries(target, at).then((diskEntries) => {
      if (epoch() !== startEpoch || loadedEpoch !== startEpoch) {
        syncEpoch()
        return
      }
      loadedFromDisk = true
      mergeDiskEntries(entries, diskEntries, at)
    })
    const tracked = pending.finally(() => {
      if (loadPromise === tracked) loadPromise = null
    })
    loadPromise = tracked
    return tracked
  }

  function enqueueWrite() {
    const target = filePath()
    if (target === null) return
    const writeEpoch = loadedEpoch
    writeTail = writeTail
      .then(async () => {
        if (epoch() !== writeEpoch || loadedEpoch !== writeEpoch) return
        await ensureLoaded()
        if (epoch() !== writeEpoch || loadedEpoch !== writeEpoch) return
        pruneSnapshotEntries(entries, now())
        const text = serializeSnapshotEntries(entries, maxBytes)
        if (text === null) return
        await runPlatformEffect(
          writeFileAtomically(target, text, { mode: FILE_MODE, durable: false }),
        )
      })
      .catch((error: unknown) => {
        logger.warn('Could not persist Pull requests list snapshot', { cause: String(error) })
      })
  }

  return {
    syncEpoch,
    ensureLoaded,
    canSeedEmpty: () => loadedFromDisk || filePath() === null,
    putEntry: (key: string, at: number, part: ChangeRequestHostList) => {
      entries.delete(key)
      entries.set(key, { savedAt: at, part })
      pruneSnapshotEntries(entries, at)
      enqueueWrite()
    },
    flush: () => writeTail,
  }
}

export function createChangeRequestListSnapshotStore(options: ChangeRequestListSnapshotOptions) {
  const now = options.now ?? Date.now
  const epoch = options.credentialEpoch ?? (() => 0)
  const figureReuseTtlMs = options.figureReuseTtlMs ?? DEFAULT_FIGURE_REUSE_TTL_MS
  const entries = new Map<string, SnapshotEntry>()
  const figureSeeds = new Map<string, FigureSeedEntry>()
  const persistence = createSnapshotPersistence({
    directory: options.directory,
    epoch,
    now,
    maxBytes: options.maxBytes ?? MAX_SNAPSHOT_BYTES,
    entries,
    figureSeeds,
  })

  return {
    currentEpoch: () => epoch(),
    invalidate: () => {
      persistence.syncEpoch()
    },
    rememberHostList: (
      view: ChangeRequestListQuery['view'],
      state: ChangeRequestListQuery['state'],
      part: ChangeRequestHostList,
      expectedEpoch?: number,
    ) => {
      persistence.syncEpoch()
      if (expectedEpoch !== undefined && epoch() !== expectedEpoch) return
      if (!part.outcome.ok) return
      persistence.putEntry(entryKey(part.provider, part.host, view, state), now(), part)
    },
    rememberFigure: (
      part: ChangeRequestHostList,
      complete: boolean,
      figureOptions?: { readonly githubConnected?: boolean; readonly expectedEpoch?: number },
    ) => {
      persistence.syncEpoch()
      if (figureOptions?.expectedEpoch !== undefined && epoch() !== figureOptions.expectedEpoch) {
        return
      }
      if (!part.outcome.ok) return
      const at = now()
      figureSeeds.set(figureKey(part.provider, part.host), { savedAt: at, complete, part })
      const key = entryKey(part.provider, part.host, 'review-requested', 'open')
      const existing = entries.get(key)
      const githubConnected = figureOptions?.githubConnected === true
      const canSeedEmpty =
        existing === undefined &&
        ((complete && !hasMissingSourceHead(part, githubConnected)) || persistence.canSeedEmpty())
      const canOverwrite =
        canSeedEmpty ||
        (existing !== undefined &&
          complete &&
          existing.savedAt < at &&
          !hasMissingSourceHead(part, githubConnected))
      if (canOverwrite) persistence.putEntry(key, at, part)
    },
    freshFigureHostList: (host: ChangeRequestPageHost) => {
      persistence.syncEpoch()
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
      await persistence.ensureLoaded()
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
    flush: persistence.flush,
  }
}

export type ChangeRequestListSnapshotStore = ReturnType<typeof createChangeRequestListSnapshotStore>
