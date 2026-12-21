/**
 * fast-glob's place in a built app. OpenWaggle globs only when it builds a project's file index for
 * file mentions and search, or lists the packages of a JavaScript workspace for project tasks, both
 * on demand. fast-glob with the directory walkers and stream helpers only it brings is 54 modules.
 * The main build keeps them out of the main bundle, which the desktop app, the Session Host and
 * every CLI command read and compile at startup, and emits them to this file beside it
 * (scripts/vite/file-format-lazy-modules.ts). It is required on the first glob (fast-glob.ts).
 *
 * micromatch, which project task discovery also calls, stays in the main bundle and is handed
 * over, so the process holds one copy.
 *
 * The build scripts import this module, so it imports nothing.
 */
export const FAST_GLOB_MODULE_FILE_NAME = 'fast-glob-module.js'

/** Packages the main bundle hands the file instead of bundling them twice. */
export const FAST_GLOB_PEER_PACKAGES = ['micromatch'] as const

export type FastGlobPeerPackage = (typeof FAST_GLOB_PEER_PACKAGES)[number]

/** Each peer package's module, as the main bundle imported it. */
export type FastGlobPeers = Readonly<Record<FastGlobPeerPackage, object>>
