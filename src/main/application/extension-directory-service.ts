import {
  type ExtensionDirectory,
  EXTENSIONS_DIRECTORY_FORMAT_VERSION,
} from '@shared/extensions-directory/contract'
import { parseExtensionDirectory } from '@shared/extensions-directory/validation'
import type { ExtensionDirectoryView } from '@shared/types/extension-directory'
import * as Clock from 'effect/Clock'
import * as Effect from 'effect/Effect'
import { createLogger } from '../logger'
import { ExtensionDirectoryRepository } from '../ports/extension-directory-repository'

const logger = createLogger('extension-directory')

/** A list fetched within the last hour is shown without fetching again, unless asked to. */
export const EXTENSION_DIRECTORY_FRESH_MS = 60 * 60 * 1000

const EMPTY_DIRECTORY: ExtensionDirectory = {
  formatVersion: EXTENSIONS_DIRECTORY_FORMAT_VERSION,
  generatedAt: '1970-01-01T00:00:00Z',
  entries: [],
}

function checked(text: string, what: string) {
  const parsed = parseExtensionDirectory(text)
  if (parsed.ok) return parsed.value
  logger.warn('Extension list is not valid', { what, field: parsed.field, reason: parsed.reason })
  return null
}

/**
 * Whether a copy fetched at `fetchedAt` is recent enough to show without fetching. A time after
 * now (a clock set back, or a copy written by another machine) is never fresh, or it would stop
 * every fetch until the clock caught up.
 */
function isFresh(fetchedAt: number, now: number) {
  return fetchedAt <= now && now - fetchedAt < EXTENSION_DIRECTORY_FRESH_MS
}

function failureMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function view(input: ExtensionDirectoryView) {
  return input
}

/** A copy that could not be read counts as no copy: the next source is tried, and it is logged. */
function orNothing<A>(effect: Effect.Effect<A | null, Error>, what: string) {
  return effect.pipe(
    Effect.catch((error: Error) => {
      logger.warn('Extension list copy could not be read', { what, error: error.message })
      return Effect.succeed(null)
    }),
  )
}

function fetchFresh(now: number) {
  return Effect.gen(function* () {
    const repository = yield* ExtensionDirectoryRepository
    const text = yield* repository.fetchPublished()
    const directory = checked(text, 'published')
    if (directory === null) {
      return yield* Effect.fail(
        new Error('openwaggle.ai sent an extension list OpenWaggle cannot read.'),
      )
    }
    yield* repository.writeCache({ text, fetchedAt: now }).pipe(
      Effect.catch((error: Error) => {
        logger.warn('Extension list could not be kept on disk', { error: error.message })
        return Effect.void
      }),
    )
    return directory
  })
}

/**
 * When the list is fetched from openwaggle.ai: `when-stale` once the kept copy is an hour old,
 * `always` for **Check for new extensions**, `never` for the read Browse makes when it is shown,
 * which only counts the `extensions_browsed` flag and must not reach the network.
 */
export type ExtensionDirectoryFetchMode = 'when-stale' | 'always' | 'never'

interface KeptCopy {
  readonly directory: ExtensionDirectory
  readonly fetchedAt: number
}

function readKeptCopy() {
  return Effect.gen(function* () {
    const repository = yield* ExtensionDirectoryRepository
    const cached = yield* orNothing(repository.readCache(), 'cache')
    const directory = cached === null ? null : checked(cached.text, 'cache')
    if (cached === null || directory === null) return null
    const kept: KeptCopy = { directory, fetchedAt: cached.fetchedAt }
    return kept
  })
}

/** What the Host already has: the kept copy whatever its age, else the shipped copy, else none. */
function keptOrShipped(kept: KeptCopy | null, refreshError: string | null) {
  return Effect.gen(function* () {
    if (kept !== null) {
      return view({
        directory: kept.directory,
        origin: 'cache',
        fetchedAt: kept.fetchedAt,
        refreshError,
      })
    }
    const repository = yield* ExtensionDirectoryRepository
    const snapshotText = yield* orNothing(repository.readSnapshot(), 'snapshot')
    const snapshot = snapshotText === null ? null : checked(snapshotText, 'snapshot')
    return view({
      directory: snapshot ?? EMPTY_DIRECTORY,
      origin: 'snapshot',
      fetchedAt: null,
      refreshError,
    })
  })
}

/**
 * The list Browse shows (issue #671, ADR 0095). An automation override wins. Otherwise a copy
 * fetched within the hour is shown as it is, unless `fetch` is `always`; a new one is fetched
 * from openwaggle.ai and kept on disk. When that fails, the kept copy is shown, else the copy
 * this release shipped, else an empty list, each with the reason the fetch failed. With `fetch`
 * `never` the same fallbacks answer at once, with no fetch and no reason.
 */
export function readExtensionDirectory(input: { readonly fetch: ExtensionDirectoryFetchMode }) {
  return Effect.gen(function* () {
    const repository = yield* ExtensionDirectoryRepository
    const override = yield* repository.readOverride()
    if (override !== null) {
      const directory = checked(override, 'override')
      if (directory === null) {
        return yield* Effect.fail(new Error('The automation extension list is not valid.'))
      }
      return view({ directory, origin: 'override', fetchedAt: null, refreshError: null })
    }

    const kept = yield* readKeptCopy()
    if (input.fetch === 'never') return yield* keptOrShipped(kept, null)
    const now = yield* Clock.currentTimeMillis
    if (input.fetch === 'when-stale' && kept !== null && isFresh(kept.fetchedAt, now)) {
      return yield* keptOrShipped(kept, null)
    }

    const fresh = yield* Effect.result(fetchFresh(now))
    if (fresh._tag === 'Success') {
      return view({
        directory: fresh.success,
        origin: 'published',
        fetchedAt: now,
        refreshError: null,
      })
    }
    const refreshError = failureMessage(fresh.failure)
    logger.warn('Extension list could not be fetched', { error: refreshError })
    return yield* keptOrShipped(kept, refreshError)
  })
}
