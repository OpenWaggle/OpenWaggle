import type {
  ChangeRequestResult,
  OpenChangeRequestPayload,
  SourceControlAuthResult,
  SourceControlProviderInfo,
  SourceControlRepositoryIdentity,
} from '@shared/types/git'
import { toSourceControlFailure } from '@shared/types/change-request-driver'
import { vcsChangeRequestOf } from '@shared/types/change-request-hosted'
import { buildHostedChangeRequestUrl } from '@shared/utils/change-request-browser-url'
import { resolveRepositoryChangeRequestIdentity } from '../../adapters/source-control/repository-context'
import type { SourceControlProvider } from '../../ports/source-control-provider'
import { changeRequestService } from './change-request-service-runtime'

// Work on this, in the pull request tools' module, reaches it through this peer (ADR 0098).
export { gitSignInFor } from './git-host-sign-in'
import { resolvesProviderCredentials } from './provider-credential'
import { sourceControlSettingsAccess } from './source-control-runtime'
import type { SourceControlSettingsAccess } from './source-control-settings-access'
import {
  type OpenSourceControlOptions,
  openWorkingTreeSourceControl,
  openWorkingTreeSourceControlForRemote,
  repositoryWebUrlFor,
} from './working-tree-source-control'

export async function buildChangeRequestFallbackUrl(
  projectPath: string,
  payload: OpenChangeRequestPayload,
  headRefAvailableRemotely: boolean,
  resolved?: { readonly repository: SourceControlRepositoryIdentity },
) {
  if (payload.targetRepository) {
    return buildHostedChangeRequestUrl(
      payload.targetRepository.provider,
      repositoryWebUrlFor(payload.targetRepository),
      payload,
      headRefAvailableRemotely,
    )
  }
  const repository =
    resolved?.repository ?? (await resolveSourceControlProvider(projectPath))?.repository
  if (!repository) return null
  return buildHostedChangeRequestUrl(
    repository.provider,
    repositoryWebUrlFor(repository),
    payload,
    headRefAvailableRemotely,
  )
}

/**
 * The provider for a working tree's primary remote, decided by the shared source-control resolver
 * (ADR 0048): the user's host choices, approved project declarations, CLI sign-ins, git hints,
 * and, when `probeRemote` is set, the remote's change-request refs.
 */
export async function resolveSourceControlProvider(
  projectPath: string,
  options: { readonly probeRemote?: boolean } = {},
) {
  const opened = await openWorkingTreeSourceControl(projectPath, sourceControlSettingsAccess(), {
    probeRemote: options.probeRemote ?? false,
  })
  const sourceControl = opened.sourceControl
  if (!sourceControl?.provider) return null
  return {
    provider: sourceControl.provider,
    info: sourceControl.info,
    repository: sourceControl.repository,
    remoteName: sourceControl.remote.name,
    remoteUrl: sourceControl.remote.url,
    webUrl: sourceControl.webUrl,
  }
}

/**
 * The repository and remote behind a working tree's primary remote, decided as
 * {@link resolveSourceControlProvider} decides them, whether or not the provider has a CLI
 * adapter: TanStack Source has none (its driver serves it, ADR 0109), so the provider read answers
 * null for it. `provider` is the CLI adapter when there is one.
 */
export async function resolveSourceControlRepository(
  projectPath: string,
  access: SourceControlSettingsAccess = sourceControlSettingsAccess(),
  options: OpenSourceControlOptions = {},
) {
  const { resolution, sourceControl } = await openWorkingTreeSourceControl(projectPath, access, {
    probeRemote: false,
    ...options,
  })
  if (resolution.kind !== 'resolved') return null
  const { repository, remote } = resolution
  return {
    repository,
    info: { id: repository.provider, host: repository.host },
    remoteName: remote.name,
    remoteUrl: remote.url,
    webUrl: repositoryWebUrlFor(repository),
    provider: sourceControl?.provider ?? null,
  }
}

/**
 * The repository and remote of `projectPath` that owns the change request `url`, checking all
 * configured remotes (`origin` first when present). Returns null when no remote matches.
 */
export async function resolveSourceControlRepositoryForUrl(
  projectPath: string,
  url: string,
  access: SourceControlSettingsAccess = sourceControlSettingsAccess(),
  options: Omit<OpenSourceControlOptions, 'probeRemote'> = {},
) {
  const sourceControl = await openWorkingTreeSourceControlForRemote(
    projectPath,
    access,
    (repository) => resolveRepositoryChangeRequestIdentity(repository, url) !== null,
    options,
  )
  if (!sourceControl) return null
  return {
    repository: sourceControl.repository,
    info: sourceControl.info,
    remoteName: sourceControl.remote.name,
    remoteUrl: sourceControl.remote.url,
    webUrl: sourceControl.webUrl,
    provider: sourceControl.provider,
  }
}

/**
 * Whether a change request can be created now, before a stacked action commits and pushes. A
 * provider OpenWaggle resolves Provider credentials for asks its driver who it signs in as, with
 * the credential the create will use, so a token saved in Settings or the Host's environment
 * counts and an account the create would refuse fails here; any other asks its CLI as before.
 */
export async function changeRequestReadiness(
  sourceControl: {
    /** The CLI adapter; null for a provider that has none (TanStack Source). */
    readonly provider: SourceControlProvider | null
    readonly info: SourceControlProviderInfo
    readonly repository: SourceControlRepositoryIdentity
  },
  projectPath: string,
) {
  if (!resolvesProviderCredentials(sourceControl.repository.provider)) {
    // The create goes through the lazily loaded service: a module that cannot load fails here,
    // before anything is committed or pushed.
    const loaded = await changeRequestService().ready()
    if (!loaded.ok) return toSourceControlFailure(loaded)
    if (sourceControl.provider === null) {
      const unsupported: SourceControlAuthResult = {
        ok: false,
        code: 'unknown',
        message: 'OpenWaggle cannot sign in to this source control provider.',
      }
      return unsupported
    }
    return sourceControl.provider.authStatus(projectPath)
  }
  // Asked with the credential the create will use, so a refusal comes before the push.
  const outcome = await changeRequestService().viewer({
    repository: sourceControl.repository,
    workingPath: projectPath,
    preparesWrite: true,
  })
  const readiness: SourceControlAuthResult = outcome.ok
    ? {
        ok: true,
        status: {
          authenticated: true,
          account: outcome.value.login,
          host: sourceControl.info.host,
        },
      }
    : toSourceControlFailure(outcome)
  return readiness
}

/** Creates a change request through the change-request service, in the CLI-era result shape. */
export async function createChangeRequest(
  repository: SourceControlRepositoryIdentity,
  projectPath: string,
  payload: OpenChangeRequestPayload,
) {
  const outcome = await changeRequestService().create(
    { repository, workingPath: projectPath },
    payload,
  )
  const result: ChangeRequestResult = outcome.ok
    ? { ok: true, changeRequest: vcsChangeRequestOf(outcome.value) }
    : toSourceControlFailure(outcome)
  return result
}
