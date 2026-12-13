import type { LocalVcsStatus, RemoteVcsStatus } from '@shared/types/git'

const EMPTY_REMOTE: RemoteVcsStatus = {
  hasUpstream: false,
  aheadCount: 0,
  behindCount: 0,
  aheadOfDefaultCount: null,
  changeRequest: null,
  changeRequestAttention: null,
  changeRequestAccount: null,
}

/**
 * Local status plus the remote half. Remote refs are the lowest-precedence way to decide a
 * provider, so the remote probe's provider and host only fill in what the offline answer left
 * null. A stale remote half kept through a failed revalidation never overrides a newer local
 * decision such as the user's own choice.
 */
export function combineVcsStatus(local: LocalVcsStatus, remote: RemoteVcsStatus | null) {
  const { sourceControlProvider, sourceControlHost, ...remoteFields } = remote ?? EMPTY_REMOTE
  return {
    ...local,
    ...remoteFields,
    sourceControlProvider: local.sourceControlProvider ?? sourceControlProvider ?? null,
    sourceControlHost:
      local.sourceControlHost?.provider == null && sourceControlHost
        ? sourceControlHost
        : local.sourceControlHost,
  }
}
