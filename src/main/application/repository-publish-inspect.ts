import {
  SOURCE_CONTROL_PROVIDER_NAMES,
  type SourceControlProviderId,
} from '@shared/types/change-request'
import type {
  RepositoryPublishHostOption,
  RepositoryPublishInspectResult,
} from '@shared/types/repository-publish'
import { suggestRepositoryName } from '@shared/utils/repository-publish-name'
import { platformPath } from '../platform/platform-services'
import type { ChangeRequestPageBackend } from '../services/source-control/change-request-page-backend'
import type { ChangeRequestService } from '../services/source-control/change-request-service'
import {
  choosePublishRemoteName,
  inspectLocalGitRepository,
  publishHostKey,
} from './repository-publish-git'
import { loadPublishService } from './repository-publish-validation'

/* Read-only inspection for publishing a local repository: local Git state, eligible hosts, owners. */

async function resolveHostOptions(
  service: ChangeRequestService,
  candidates: readonly {
    readonly provider: SourceControlProviderId
    readonly host: string
    readonly remoteName: string
  }[],
  includeOwners: boolean,
) {
  const options: readonly RepositoryPublishHostOption[] = await Promise.all(
    candidates.map(async (candidate) => {
      const base = {
        provider: candidate.provider,
        providerLabel: SOURCE_CONTROL_PROVIDER_NAMES[candidate.provider],
        host: candidate.host,
        remoteName: candidate.remoteName,
      }
      if (!includeOwners) return { ...base, owners: [] }
      const ownersOutcome = await service.listRepositoryOwners({
        provider: candidate.provider,
        host: candidate.host,
      })
      return ownersOutcome.ok
        ? { ...base, owners: ownersOutcome.value }
        : { ...base, owners: [], ownersError: ownersOutcome.message }
    }),
  )
  return options
}

function unavailable(
  projectPath: string,
  reason: Extract<RepositoryPublishInspectResult, { readonly status: 'unavailable' }>['reason'],
  message: string,
) {
  const result: RepositoryPublishInspectResult = {
    status: 'unavailable',
    reason,
    message,
    projectPath,
  }
  return result
}

export async function inspectPublish(
  projectPath: string,
  includeOwners: boolean,
  backend: ChangeRequestPageBackend,
) {
  const local = await inspectLocalGitRepository(projectPath, backend)
  if (!local.ok) return unavailable(projectPath, local.reason, local.message)
  const connected = await backend.hosts()
  if (connected.length === 0) {
    return unavailable(
      projectPath,
      'no-connected-hosts',
      'Connect a GitHub, GitLab, or TanStack Source account in Settings > Connections > Source control to publish this repository.',
    )
  }
  const service = await loadPublishService(backend)
  if (service === null) {
    return unavailable(
      projectPath,
      'no-connected-hosts',
      'OpenWaggle could not load its source control support.',
    )
  }
  const creatable = connected.filter(
    (entry) => service.capabilities(entry.provider)?.createRepository === true,
  )
  if (creatable.length === 0) {
    return unavailable(
      projectPath,
      'no-connected-hosts',
      'None of your connected source control hosts support creating repositories from OpenWaggle.',
    )
  }
  const withoutRemote = creatable.filter(
    (entry) => !local.existingHostKeys.has(publishHostKey(entry.provider, entry.host)),
  )
  if (withoutRemote.length === 0) {
    return unavailable(
      projectPath,
      'all-hosts-have-remotes',
      'This repository already has a remote for every connected host.',
    )
  }
  const candidates = withoutRemote.flatMap((entry) => {
    const remoteName = choosePublishRemoteName(
      local.existingRemoteNames,
      entry.provider,
      entry.host,
    )
    return remoteName === null ? [] : [{ ...entry, remoteName }]
  })
  if (candidates.length === 0) {
    return unavailable(
      projectPath,
      'all-hosts-have-remotes',
      'Every candidate remote name is already configured in this repository.',
    )
  }
  const hosts = await resolveHostOptions(service, candidates, includeOwners)
  const ready: RepositoryPublishInspectResult = {
    status: 'ready',
    projectPath,
    branch: local.branch,
    suggestedName: suggestRepositoryName(platformPath().basename(projectPath)),
    hosts,
  }
  return ready
}
