/**
 * The pull request tools' place in a built app (issue #702, PR 2). Checking a call's arguments,
 * resolving the request it names, asking the user, shaping the result and the calls into the
 * change-request service load on the first call of a `pull_request_*` tool. The main build keeps
 * them out of the main bundle, which every process reads and compiles at startup, and emits them
 * to this file beside it (scripts/vite/pull-request-tools-lazy-module.ts); the main bundle holds
 * only the tools' names, descriptions and schemas (pull-request-tools-parameters.ts). The
 * `source_control` tool's status and configure actions load here too, on its first call, and so do
 * the rules of the pull request writes' approvals with this machine's file of them
 * (pull-request-tool-grants.ts), when the Host first needs them. The Pull requests page's channels
 * past their routing load here as well (change-request-page-channels.ts): its reads and writes,
 * its review drafts, Work on this and the Sessions linked to its rows.
 *
 * The build scripts import this module, so it imports nothing.
 */

/**
 * The main bundle's source modules the tools import, by their path from the checkout. The emitted
 * file holds none of them: the main bundle hands its own over when it loads the file
 * (`check:main-bundle` fails the file if it holds any module a main chunk holds).
 */
export const PULL_REQUEST_TOOLS_PEER_SOURCES = [
  'src/main/adapters/filesystem/real-path-as-stored.ts',
  'src/main/adapters/git/run-git.ts',
  'src/main/adapters/git/worktree-failures.ts',
  'src/main/adapters/git/worktree-git.ts',
  'src/main/adapters/pi/agent-kernel/openwaggle-authorize-channel.ts',
  'src/main/adapters/pi/issue-tools/issue-tools-parameters.ts',
  'src/main/adapters/pi/pull-request-tools/pull-request-tools-parameters.ts',
  'src/main/adapters/pi/source-control-tool-redaction.ts',
  'src/main/adapters/platform-file-access.ts',
  'src/main/adapters/platform/hashing.ts',
  'src/main/adapters/source-control/github-change-requests/github-change-requests-module.ts',
  'src/main/adapters/sqlite-change-request-watch-rows.ts',
  'src/main/adapters/sqlite-row-schema.ts',
  'src/main/application/host-effect-runner.ts',
  'src/main/application/host-ui-operation-validation.ts',
  'src/main/application/host-ui-session-operation-validation.ts',
  'src/main/application/linked-change-requests.ts',
  'src/main/application/linked-issues.ts',
  'src/main/application/local-session-nested-command.ts',
  'src/main/logger.ts',
  'src/main/platform/platform-file-errors.ts',
  'src/main/platform/platform-services.ts',
  'src/main/services/git/change-request-refs.ts',
  'src/main/services/git/git-host-credential.ts',
  'src/main/services/git/git-mutation-bounds.ts',
  'src/main/services/git/mutation-lock.ts',
  'src/main/services/git/primary-remote.ts',
  'src/main/services/git/repository-root.ts',
  'src/main/services/git/vcs-status-cache.ts',
  'src/main/services/git-status-cache.ts',
  'src/main/services/settings-service.ts',
  'src/main/services/source-control/change-request-provider.ts',
  'src/main/services/source-control/issue-tracker-service-runtime.ts',
  'src/main/services/source-control/live-resolution-deps.ts',
  'src/main/services/source-control/provider-credential-host.ts',
  'src/main/services/source-control/provider-token-check.ts',
  'src/main/services/source-control/remote-location.ts',
  'src/main/services/source-control/session-change-request-merge.ts',
  'src/main/services/source-control/source-control-hosts-list.ts',
  'src/main/services/source-control/source-control-remote-resolution.ts',
  'src/main/services/source-control/source-control-runtime.ts',
  'src/main/services/source-control/source-control-settings-access.ts',
  'src/main/session-host/change-request-page-sources.ts',
  'src/main/session-host/session-host-events.ts',
  'src/shared/schema.ts',
  'src/shared/schemas/linked-change-request.ts',
  'src/shared/schemas/linked-issue.ts',
  'src/shared/schemas/source-control.ts',
  'src/shared/schemas/validation.ts',
  'src/shared/session-title.ts',
  'src/shared/types/agent-authorization-grants.ts',
  'src/shared/types/brand.ts',
  'src/shared/types/change-request.ts',
  'src/shared/types/change-request-write.ts',
  'src/shared/types/session-lifecycle.ts',
  'src/shared/types/source-control.ts',
  'src/shared/utils/change-request-url.ts',
  'src/shared/utils/issue-url.ts',
  'src/shared/utils/source-control-presentation.ts',
  'src/shared/utils/utf8-byte-length.ts',
  'src/shared/utils/worktree.ts',
] as const

/** The packages the tools import, all of which the main bundle holds. */
export const PULL_REQUEST_TOOLS_PEER_PACKAGES = [
  '@openwaggle/ts-match',
  'effect/Clock',
  'effect/Context',
  'effect/Effect',
  'effect/FileSystem',
  'effect/Layer',
  'effect/Redacted',
  'effect/sql/SqlClient',
  'typebox/value',
] as const

export type PullRequestToolsPeer =
  | (typeof PULL_REQUEST_TOOLS_PEER_SOURCES)[number]
  | (typeof PULL_REQUEST_TOOLS_PEER_PACKAGES)[number]

/** Each peer's module, as the main bundle imported it. */
export type PullRequestToolsPeers = Readonly<Record<PullRequestToolsPeer, object>>
