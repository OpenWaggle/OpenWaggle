/**
 * The TanStack Source driver's place in a built app (ADR 0109): its REST client and driver
 * (`../tanstack-source-driver/`), in a file of their own beside the main bundle
 * (scripts/vite/tanstack-source-lazy-module.ts). The first call of a TanStack Source request, or
 * the first TanStack Source token checked in Settings, requires it (tanstack-source-module.ts).
 *
 * The build scripts import this module, so it imports nothing.
 */
export const TANSTACK_SOURCE_MODULE_FILE_NAME = 'tanstack-source-module.js'

/**
 * The main bundle's source modules the driver imports, by their path from the checkout. The
 * emitted file holds none of them: the main bundle hands its own over when it loads the file.
 */
export const TANSTACK_SOURCE_PEER_SOURCES = [
  'src/main/adapters/platform/hashing.ts',
  'src/main/logger.ts',
  'src/main/services/source-control/provider-credential-text.ts',
  'src/shared/schema.ts',
  'src/shared/types/change-request.ts',
  'src/shared/types/change-request-driver.ts',
  'src/shared/types/change-request-hosted.ts',
  'src/shared/utils/git-patch-paths.ts',
  'src/shared/utils/redact.ts',
  'src/shared/utils/turn-diff-parse.ts',
] as const

/** The packages the driver imports, all of which the main bundle holds. */
export const TANSTACK_SOURCE_PEER_PACKAGES = ['@openwaggle/ts-match', 'effect/Result'] as const

export type TanstackSourcePeer =
  | (typeof TANSTACK_SOURCE_PEER_SOURCES)[number]
  | (typeof TANSTACK_SOURCE_PEER_PACKAGES)[number]

/** Each peer's module, as the main bundle imported it. */
export type TanstackSourcePeers = Readonly<Record<TanstackSourcePeer, object>>
