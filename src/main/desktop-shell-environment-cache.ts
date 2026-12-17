import { parseJsonUnknown, Schema, safeDecodeUnknown } from '@shared/schema'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import {
  LOGIN_SHELL_ENV_NAMES,
  type ShellEnvironmentPatch,
} from './desktop-shell-environment-probes'
import { createLogger } from './logger'
import { platformPath, runPlatformEffect } from './platform/platform-services'

const logger = createLogger('desktop-shell-environment')

const CACHE_VERSION = 1 as const
const CACHE_FILE_NAME = 'shell-environment.json'
/** Older than this, a cached login-shell environment is not used, only refreshed. */
export const SHELL_ENVIRONMENT_CACHE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000
const PRIVATE_FILE_MODE = 0o600

/** The profile's cache file, shared by its desktop window and its Session Host. */
export function shellEnvironmentCacheFile(userDataRoot: string) {
  return platformPath().join(userDataRoot, CACHE_FILE_NAME)
}

/** Whose login shell a cached environment came from. */
export interface ShellEnvironmentCacheKey {
  readonly platform: NodeJS.Platform
  readonly shell: string
  readonly home: string
}

/** What one login-shell probe found: its allowlisted variables, and launchd's PATH on macOS. */
export interface ResolvedShellEnvironment {
  readonly environment: ShellEnvironmentPatch
  readonly launchctlPath?: string
}

/** A cached result and when its probe ran (epoch ms). */
export interface CachedShellEnvironment extends ResolvedShellEnvironment {
  readonly resolvedAt: number
}

/** The cache's file work is asynchronous; none of it rejects, a failure is logged. */
export interface ShellEnvironmentCache {
  readonly read: (
    key: ShellEnvironmentCacheKey,
    now: number,
  ) => Promise<CachedShellEnvironment | null>
  readonly write: (
    key: ShellEnvironmentCacheKey,
    resolved: ResolvedShellEnvironment,
    now: number,
  ) => Promise<void>
  /**
   * Records that a refresh ran at `now` and found nothing, keeping the last good result, so a
   * Host waiting for that refresh (`refreshedElsewhere`) stops waiting and probes itself.
   */
  readonly markRefreshFailed: (key: ShellEnvironmentCacheKey, now: number) => Promise<void>
  /** When the last refresh for `key` found nothing (epoch ms); null if the last one succeeded. */
  readonly refreshFailedAt: (key: ShellEnvironmentCacheKey) => Promise<number | null>
}

const cacheFileSchema = Schema.Struct({
  version: Schema.Literal(CACHE_VERSION),
  platform: Schema.String,
  shell: Schema.String,
  home: Schema.String,
  resolvedAt: Schema.Number,
  environment: Schema.Record(Schema.String, Schema.String),
  launchctlPath: Schema.optionalKey(Schema.String),
  refreshFailedAt: Schema.optionalKey(Schema.Number),
})

type CacheFileEntry = typeof cacheFileSchema.Type

/** Only the probe's allowlisted names are ever read from or written to disk. */
function allowlisted(environment: Readonly<Record<string, string>>) {
  // Read on use: `env.ts` loads this module while the probes module may still be initializing.
  const names = new Set<string>(LOGIN_SHELL_ENV_NAMES)
  return Object.fromEntries(Object.entries(environment).filter(([name]) => names.has(name)))
}

function sameKey(
  entry: { readonly platform: string; readonly shell: string; readonly home: string },
  key: ShellEnvironmentCacheKey,
) {
  return entry.platform === key.platform && entry.shell === key.shell && entry.home === key.home
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function parseCacheFile(text: string) {
  try {
    return parseJsonUnknown(text)
  } catch (error) {
    logger.warn('The cached login-shell environment could not be read', {
      error: errorMessage(error),
    })
    return null
  }
}

function readCacheFile(file: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    return yield* fs.readFileString(file, 'utf8')
  }).pipe(
    Effect.map(parseCacheFile),
    Effect.catch((error) =>
      Effect.sync(() => {
        if (error.reason._tag !== 'NotFound') {
          logger.warn('The cached login-shell environment could not be read', {
            error: error.message,
          })
        }
        return null
      }),
    ),
  )
}

function writeCacheFile(file: string, entry: CacheFileEntry) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const temporary = `${file}.${globalThis.crypto.randomUUID()}.tmp`
    yield* fs.makeDirectory(path.dirname(file), { recursive: true }).pipe(
      Effect.andThen(
        fs.writeFileString(temporary, `${JSON.stringify(entry)}\n`, { mode: PRIVATE_FILE_MODE }),
      ),
      // The GUI and the Host both refresh it; a rename never leaves a half-written file.
      Effect.andThen(fs.rename(temporary, file)),
      Effect.tapError(() => Effect.ignore(fs.remove(temporary, { force: true }))),
    )
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() =>
        logger.warn('The login-shell environment could not be cached', { error: error.message }),
      ),
    ),
  )
}

function decodeCacheFile(file: string) {
  return readCacheFile(file).pipe(
    Effect.map((raw) => {
      if (raw === null) return null
      const decoded = safeDecodeUnknown(cacheFileSchema, raw)
      if (!decoded.success) {
        logger.warn('Ignoring a malformed cached login-shell environment', {
          issues: decoded.issues,
        })
        return null
      }
      return decoded.data
    }),
  )
}

export function fileShellEnvironmentCache(file: string) {
  return {
    read: async (key, now) => {
      const entry = await runPlatformEffect(decodeCacheFile(file))
      if (!entry) return null
      if (!sameKey(entry, key) || now - entry.resolvedAt > SHELL_ENVIRONMENT_CACHE_MAX_AGE_MS) {
        return null
      }
      const cached: CachedShellEnvironment = {
        environment: allowlisted(entry.environment),
        ...(entry.launchctlPath === undefined ? {} : { launchctlPath: entry.launchctlPath }),
        resolvedAt: entry.resolvedAt,
      }
      return cached
    },
    write: (key, resolved, now) =>
      runPlatformEffect(
        writeCacheFile(file, {
          version: CACHE_VERSION,
          ...key,
          resolvedAt: now,
          environment: allowlisted(resolved.environment),
          ...(resolved.launchctlPath === undefined
            ? {}
            : { launchctlPath: resolved.launchctlPath }),
        }),
      ),
    markRefreshFailed: async (key, now) => {
      const entry = await runPlatformEffect(decodeCacheFile(file))
      // Without a result for this key, an entry with no environment that `read` treats as
      // expired (`resolvedAt` 0) carries the mark.
      const kept =
        entry && sameKey(entry, key)
          ? entry
          : { version: CACHE_VERSION, ...key, resolvedAt: 0, environment: {} }
      await runPlatformEffect(writeCacheFile(file, { ...kept, refreshFailedAt: now }))
    },
    refreshFailedAt: async (key) => {
      const entry = await runPlatformEffect(decodeCacheFile(file))
      return entry && sameKey(entry, key) ? (entry.refreshFailedAt ?? null) : null
    },
  } satisfies ShellEnvironmentCache
}
