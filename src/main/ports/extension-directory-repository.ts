import { Context } from 'effect'
import type { Effect as EffectType } from 'effect/Effect'

/** The list as last fetched, with when it was fetched (epoch ms). */
export interface CachedExtensionDirectory {
  readonly text: string
  readonly fetchedAt: number
}

/**
 * Where Browse's extension list comes from (issue #671, ADR 0094): openwaggle.ai, the copy kept on
 * disk after the last fetch, and the copy the release ships. An automation run may name a file
 * that replaces all three. Each method returns the list's JSON text; the service checks it.
 */
export interface ExtensionDirectoryRepositoryShape {
  /** The published list's text, bounded in size and time. */
  readonly fetchPublished: () => EffectType<string, Error>
  readonly readCache: () => EffectType<CachedExtensionDirectory | null, Error>
  readonly writeCache: (cache: CachedExtensionDirectory) => EffectType<void, Error>
  /** The copy shipped with this release; null when this build has none. */
  readonly readSnapshot: () => EffectType<string | null, Error>
  /** The automation override's text; null when no override is set. */
  readonly readOverride: () => EffectType<string | null, Error>
}

export class ExtensionDirectoryRepository extends Context.Service<
  ExtensionDirectoryRepository,
  ExtensionDirectoryRepositoryShape
>()('@openwaggle/ExtensionDirectoryRepository') {}
