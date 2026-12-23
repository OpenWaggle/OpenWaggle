/**
 * The change-request service's place in a built app (ADR 0098). The service with its cache, the
 * GitHub API client and the driver over it (`github-api/`, `github-driver/`), the CLI driver and
 * the gh and glab adapters under it are about 70 modules no process needs at startup. The main
 * build keeps them out of the main bundle, which the desktop app, the Session Host and every CLI
 * command read and compile at startup, and emits them to this file beside it
 * (scripts/vite/github-change-requests-lazy-module.ts). The first change-request call, the first
 * call of a CLI provider's method (../index.ts), or the first token checked in Settings requires
 * it (github-change-requests-module.ts).
 *
 * The build scripts import this module, so it imports nothing.
 */
export const GITHUB_CHANGE_REQUESTS_MODULE_FILE_NAME = 'github-change-requests-module.js'

/**
 * The main bundle's source modules the driver imports, by their path from the checkout. The
 * emitted file holds none of them: the main bundle hands its own over when it loads the file
 * (`check:main-bundle` fails the file if it holds any module a main chunk holds).
 */
export const GITHUB_CHANGE_REQUESTS_PEER_SOURCES = [
  'src/main/adapters/platform/hashing.ts',
  'src/main/adapters/source-control/cli-runner.ts',
  'src/main/adapters/source-control/repository-context.ts',
  'src/main/logger.ts',
  'src/main/services/source-control/cli-host-config.ts',
  'src/main/services/source-control/provider-credential-text.ts',
  'src/main/services/source-control/source-control-environment.ts',
  'src/shared/schema.ts',
  'src/shared/schemas/validation.ts',
  'src/shared/types/change-request.ts',
  'src/shared/types/change-request-driver.ts',
  'src/shared/types/change-request-hosted.ts',
  'src/shared/types/source-control.ts',
  'src/shared/utils/object-shape.ts',
  'src/shared/utils/redact.ts',
] as const

/** The packages the driver imports, all of which the main bundle holds. */
export const GITHUB_CHANGE_REQUESTS_PEER_PACKAGES = [
  '@diegogbrisa/ts-match',
  'effect/Result',
] as const

export type GithubChangeRequestsPeer =
  | (typeof GITHUB_CHANGE_REQUESTS_PEER_SOURCES)[number]
  | (typeof GITHUB_CHANGE_REQUESTS_PEER_PACKAGES)[number]

/** Each peer's module, as the main bundle imported it. */
export type GithubChangeRequestsPeers = Readonly<Record<GithubChangeRequestsPeer, object>>
