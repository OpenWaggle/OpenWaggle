import type {
  SourceControlFailure,
  SourceControlProviderInfo,
  SourceControlRepositoryIdentity,
} from '@shared/types/change-request'
import {
  type SourceControlAttention,
  type SourceControlHostState,
  type SourceControlProviderSource,
  sourceControlCliForProvider,
  sourceControlRepositoryKey,
} from '@shared/types/source-control'
import { getSourceControlProvider } from '../../adapters/source-control'
import { repositoryWebPath } from '@shared/utils/change-request-url'
import type { SourceControlProvider } from '../../ports/source-control-provider'
import { createLiveSourceControlResolutionDeps } from './live-resolution-deps'
import { projectSettingsKey } from './project-root'
import { parseRemoteLocation } from './remote-location'
import { readEnvironmentVariables } from '../../env'
import { resolvesProviderCredentials } from './provider-credential-cli'
import {
  inapplicableProviderTokenVariables,
  PROVIDER_CREDENTIAL_ENVIRONMENT_VARIABLES,
} from './provider-credential-environment'
import { ignoredSourceControlTokenVariables } from './source-control-environment'
import {
  resolveSourceControlRemote,
  resolveSourceControlRemotes,
  type SourceControlRemote,
  type SourceControlRemoteResolution,
  type SourceControlRemoteResolutionDeps,
} from './source-control-remote-resolution'
import {
  resolutionPreferences,
  type SourceControlSettingsAccess,
} from './source-control-settings-access'

/** A working tree's resolved repository with a provider bound to its remembered account. */
export interface WorkingTreeSourceControl {
  readonly remote: SourceControlRemote
  readonly repository: SourceControlRepositoryIdentity
  readonly hostState: SourceControlHostState
  readonly info: SourceControlProviderInfo
  /**
   * The provider's CLI adapter; null for one without (TanStack Source), whose requests the
   * change-request service's driver reads all the same (ADR 0109).
   */
  readonly provider: SourceControlProvider | null
  /** Web address of the repository, e.g. `https://git.acme.io/group/app`. */
  readonly webUrl: string
}

export interface WorkingTreeSourceControlResult {
  readonly resolution: SourceControlRemoteResolution
  readonly sourceControl: WorkingTreeSourceControl | null
}

export interface OpenSourceControlOptions {
  readonly probeRemote?: boolean
  /** Project root whose declarations apply; derived from the working tree when omitted. */
  readonly projectPath?: string | null
  readonly deps?: SourceControlRemoteResolutionDeps
}

export function repositoryWebUrlFor(repository: SourceControlRepositoryIdentity) {
  return `https://${repository.host}${repositoryWebPath(repository)}`
}

/** Remembers `login` as the repository's Provider account, unless it already is (ADR 0048). */
export async function rememberRepositoryAccount(
  access: SourceControlSettingsAccess,
  repository: SourceControlRepositoryIdentity,
  login: string,
) {
  const key = sourceControlRepositoryKey(repository)
  const current = (await access.read()).sourceControlRepositoryAccounts
  if (current[key] === login) return
  await access.patch({ sourceControlRepositoryAccounts: { [key]: login } })
}

/** A provider for one repository that runs its writes as the Provider account remembered for it. */
async function rememberingProviderForRepository(
  repository: SourceControlRepositoryIdentity,
  access: SourceControlSettingsAccess,
) {
  const settings = await access.read()
  const preferred = settings.sourceControlRepositoryAccounts[sourceControlRepositoryKey(repository)]
  return getSourceControlProvider(repository.provider, repository, {
    accountPreference: { preferredLogin: preferred ?? null },
  })
}

/**
 * Resolve the Source control host and repository behind a working tree and bind a provider CLI
 * adapter to it, when the provider has one (ADR 0048). Every caller goes through this one path so the Session Summary, the
 * Change request inspector, and the agent tool give the same answer.
 */
export async function openWorkingTreeSourceControl(
  workingPath: string,
  access: SourceControlSettingsAccess,
  options: OpenSourceControlOptions = {},
) {
  const deps = options.deps ?? createLiveSourceControlResolutionDeps(resolutionPreferences(access))
  const resolution = await resolveSourceControlRemote(
    {
      workingPath,
      projectPath:
        options.projectPath === undefined
          ? await projectSettingsKey(workingPath)
          : options.projectPath,
      probeRemote: options.probeRemote ?? false,
    },
    deps,
  )
  if (resolution.kind !== 'resolved') {
    const result: WorkingTreeSourceControlResult = { resolution, sourceControl: null }
    return result
  }
  const provider = await rememberingProviderForRepository(resolution.repository, access)
  const result: WorkingTreeSourceControlResult = {
    resolution,
    sourceControl: {
      remote: resolution.remote,
      repository: resolution.repository,
      hostState: resolution.hostState,
      info: { id: resolution.repository.provider, host: resolution.repository.host },
      provider,
      webUrl: repositoryWebUrlFor(resolution.repository),
    },
  }
  return result
}

/**
 * Resolve every configured remote of a working tree offline (`origin` first when present) and bind
 * each matching remote's provider CLI adapter when `match` selects it.
 */
export async function openWorkingTreeSourceControlForRemote(
  workingPath: string,
  access: SourceControlSettingsAccess,
  match: (repository: SourceControlRepositoryIdentity) => boolean,
  options: Omit<OpenSourceControlOptions, 'probeRemote'> = {},
) {
  const deps = options.deps ?? createLiveSourceControlResolutionDeps(resolutionPreferences(access))
  const projectPath =
    options.projectPath === undefined ? await projectSettingsKey(workingPath) : options.projectPath
  const resolved = await resolveSourceControlRemotes({ workingPath, projectPath }, deps)
  const matched = resolved.find((entry) => match(entry.repository))
  if (!matched) return null
  const provider = await rememberingProviderForRepository(matched.repository, access)
  const sourceControl: WorkingTreeSourceControl = {
    remote: matched.remote,
    repository: matched.repository,
    hostState: matched.hostState,
    info: { id: matched.repository.provider, host: matched.repository.host },
    provider,
    webUrl: repositoryWebUrlFor(matched.repository),
  }
  return sourceControl
}

/** A remote URL's repository, plus the server address it names, for push-target checks. */
export interface RemoteUrlRepository {
  readonly repository: SourceControlRepositoryIdentity
  readonly authority: string
  /** How the host's provider was decided. */
  readonly source: SourceControlProviderSource | null
}

/**
 * Resolve any remote URL of a working tree (for example a push destination) through the same
 * provider decision as its primary remote, without probing the network.
 */
export async function resolveRemoteUrlRepository(
  workingPath: string,
  remoteUrl: string,
  deps: SourceControlRemoteResolutionDeps,
  projectPath: string | null,
) {
  const location = parseRemoteLocation(remoteUrl)
  if (!location) return null
  const resolution = await resolveSourceControlRemote(
    { workingPath, projectPath, probeRemote: false },
    { ...deps, readPrimaryRemote: async () => ({ name: 'origin', url: remoteUrl }) },
  )
  if (resolution.kind !== 'resolved') return null
  const resolved: RemoteUrlRepository = {
    repository: resolution.repository,
    authority: location.authority,
    source: resolution.hostState.source,
  }
  return resolved
}

/** {@link resolveRemoteUrlRepository} with the live resolver and settings. */
export async function resolveLiveRemoteUrlRepository(
  workingPath: string,
  remoteUrl: string,
  access: SourceControlSettingsAccess,
) {
  return resolveRemoteUrlRepository(
    workingPath,
    remoteUrl,
    createLiveSourceControlResolutionDeps(resolutionPreferences(access)),
    await projectSettingsKey(workingPath),
  )
}

/** The fix for a CLI failure, when it has one the user can act on. */
export function attentionForFailure(
  failure: SourceControlFailure,
  info: SourceControlProviderInfo,
) {
  if (failure.attention) return failure.attention
  const cli = sourceControlCliForProvider(info.id)
  if (failure.code === 'cli-missing') {
    return {
      kind: 'cli-missing',
      provider: info.id,
      host: info.host,
      cli,
    } satisfies SourceControlAttention
  }
  if (failure.code === 'not-authenticated') {
    // A provider whose credentials OpenWaggle resolves uses the Host's token variables that apply
    // to the host (ADR 0098); only the others are ignored. Any other provider ignores them all.
    const ignoredTokenVariables = resolvesProviderCredentials(info.id)
      ? inapplicableProviderTokenVariables(
          info.id,
          info.host,
          readEnvironmentVariables(PROVIDER_CREDENTIAL_ENVIRONMENT_VARIABLES),
        )
      : ignoredSourceControlTokenVariables(info.id)
    return {
      kind: 'not-signed-in',
      provider: info.id,
      host: info.host,
      cli,
      environmentTokenIgnored: ignoredTokenVariables.length > 0,
      ignoredTokenVariables,
    } satisfies SourceControlAttention
  }
  return null
}

export function withAttention(failure: SourceControlFailure, info: SourceControlProviderInfo) {
  const attention = attentionForFailure(failure, info)
  return attention ? { ...failure, attention } : failure
}
