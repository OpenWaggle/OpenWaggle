import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import { createLogger } from '../../logger'
import { createLiveSourceControlResolutionDeps } from './live-resolution-deps'
import { projectSettingsKey } from './project-root'
import type { ProviderCredentialRequest, ProviderCredentialResult } from './provider-credential'
import {
  type ProviderCredentialEnvironment,
  providerCredentialShellEnvironment,
  providerShellVariableName,
  type ProviderShellVariable,
} from './provider-credential-environment'
import { resolveProviderCredential } from './provider-credential-host'
import { resolveSourceControlRemote } from './source-control-remote-resolution'
import { sourceControlSettingsAccess } from './source-control-runtime'
import { resolutionPreferences } from './source-control-settings-access'

const logger = createLogger('source-control-run-shell')

/** What the Run's shell credential reads outside the process. */
export interface RunShellCredentialDeps {
  /** The repository behind a working path, or null for a folder with no recognised remote. */
  readonly repository: (workingPath: string) => Promise<SourceControlRepositoryIdentity | null>
  /** The Provider credential resolver of ADR 0098; it never rejects. */
  readonly resolveCredential: (
    request: ProviderCredentialRequest,
  ) => Promise<ProviderCredentialResult>
}

/**
 * The provider token variables one shell command of a Run gets, given the environment the command
 * would start with. Never rejects: a credential it cannot resolve gives none.
 */
export type RunShellCredential = (
  shellEnvironment: ProviderCredentialEnvironment,
) => Promise<readonly ProviderShellVariable[]>

const NONE: readonly ProviderShellVariable[] = []

/**
 * The Session Host's repository lookup and credential resolver. The lookup is the Session
 * Summary's, offline: it never probes the remote.
 */
export const LIVE_RUN_SHELL_CREDENTIAL_DEPS: RunShellCredentialDeps = {
  repository: async (workingPath) => {
    const access = sourceControlSettingsAccess()
    const resolution = await resolveSourceControlRemote(
      { workingPath, projectPath: await projectSettingsKey(workingPath), probeRemote: false },
      createLiveSourceControlResolutionDeps(resolutionPreferences(access)),
    )
    return resolution.kind === 'resolved' ? resolution.repository : null
  },
  resolveCredential: resolveProviderCredential,
}

/**
 * A Run's shell commands act as the Provider account OpenWaggle uses for the Session's repository
 * (ADR 0098: the agent acts as the same account). The repository is read once per Run, on its
 * first command; the credential is resolved for every command through the resolver's own cache,
 * so a token replaced in Settings mid-Run reaches the next command. It is resolved as a write, so
 * only the account remembered for the repository is used (ADR 0048). A Chat's shell gets nothing.
 */
export function createRunShellCredential(
  run: { readonly workingPath: string; readonly chat: boolean },
  deps: RunShellCredentialDeps = LIVE_RUN_SHELL_CREDENTIAL_DEPS,
) {
  if (run.chat) {
    const none: RunShellCredential = async () => NONE
    return none
  }
  let repository: Promise<SourceControlRepositoryIdentity | null> | null = null

  function runRepository() {
    repository ??= deps.repository(run.workingPath).catch((error: unknown) => {
      // Asked again on the next command: the failure may not last.
      repository = null
      logger.warn("Could not read the Run's repository for its shell credential", {
        error: error instanceof Error ? error.name : 'unknown',
      })
      return null
    })
    return repository
  }

  const credentialFor: RunShellCredential = async (shellEnvironment) => {
    const target = await runRepository()
    if (target === null) return NONE
    // Decided before resolving, so a command that gets nothing never waits for the provider CLI.
    if (providerShellVariableName(target.provider, target.host, shellEnvironment) === null) {
      return NONE
    }
    const result = await deps.resolveCredential({
      provider: target.provider,
      host: target.host,
      operation: 'write',
      repository: `${target.owner}/${target.repository}`,
    })
    return result.ok
      ? providerCredentialShellEnvironment(result.credential, shellEnvironment)
      : NONE
  }
  return credentialFor
}
