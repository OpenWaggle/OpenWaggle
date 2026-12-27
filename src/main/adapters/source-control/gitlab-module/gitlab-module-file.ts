/**
 * The GitLab driver's place in a built app (ADR 0109): its `glab api` client and driver
 * (`../gitlab-driver/`), in a file of their own beside the main bundle
 * (scripts/vite/gitlab-lazy-module.ts). The first call of a GitLab merge request requires it
 * (gitlab-module.ts).
 *
 * The build scripts import this module, so it imports nothing.
 */
export const GITLAB_MODULE_FILE_NAME = 'gitlab-module.js'

/**
 * The main bundle's source modules the driver imports, by their path from the checkout. The
 * emitted file holds none of them: the main bundle hands its own over when it loads the file.
 */
export const GITLAB_PEER_SOURCES = [
  'src/main/logger.ts',
  'src/shared/schema.ts',
  'src/shared/types/change-request-driver.ts',
  'src/shared/types/change-request-hosted.ts',
  'src/shared/utils/redact.ts',
] as const

/** The packages the driver imports, all of which the main bundle holds. */
export const GITLAB_PEER_PACKAGES = ['@openwaggle/ts-match'] as const

export type GitlabPeer =
  | (typeof GITLAB_PEER_SOURCES)[number]
  | (typeof GITLAB_PEER_PACKAGES)[number]

/** Each peer's module, as the main bundle imported it. */
export type GitlabPeers = Readonly<Record<GitlabPeer, object>>
