import { matchBy } from '@openwaggle/ts-match'
import { normalizeCloneRepositoryIdentity } from '@shared/schemas/repository-clone'
import {
  SOURCE_CONTROL_PROVIDER_NAMES,
  type SourceControlRepositoryIdentity,
} from '@shared/types/change-request'
import type { ChangeRequestOutcome } from '@shared/types/change-request-driver'
import type {
  CloneHostRepositoryItem,
  InspectCloneUrlResult,
  ListActiveBackgroundClonesResult,
  ListCloneHostRepositoriesResult,
  ListCloneHostsResult,
  RepositoryCloneOperation,
  RepositoryCloneOperationResult,
} from '@shared/types/repository-clone'
import * as Effect from 'effect/Effect'
import { runGit } from '../adapters/git/run-git'
import { inspectCloneUrlDestination } from '../services/git/repository-clone-inspect'
import {
  fetchUrlsFromRemoteListing,
  isSameCloneUrlRemote,
  type ParsedCloneUrl,
  parseCloneUrl,
} from '../services/git/repository-clone-url'
import type { SettingsService } from '../services/settings-service'
import {
  type ChangeRequestPageBackend,
  type ChangeRequestPageHost,
  projectPathOf,
} from '../services/source-control/change-request-page-backend'
import { isDecidedProviderHost } from '../services/source-control/provider-token-check'
import { changeRequestProjectPaths } from '../session-host/change-request-page-sources'
import {
  cancelTrackedOrForegroundClone,
  liveBackgroundCloneTracker,
  resetLiveBackgroundCloneTrackerForTests,
  retryBackgroundClone,
  startBackgroundClone,
} from './repository-clone-background-start'
import { matchConnectedHost, providerRepositoryForUrl } from './repository-clone-url-match'

export { cancelTrackedOrForegroundClone, resetLiveBackgroundCloneTrackerForTests }

/*
 * Application orchestration for Story 67 (#702 PR 7a): connected-host repository listing,
 * strict URL inspection with multi-remote existing-project detection (#811), and dispatch of
 * background clone lifecycle operations.
 */

const REMOTE_SCAN_CONCURRENCY = 4

export type BackgroundCloneOperation = Extract<
  RepositoryCloneOperation,
  {
    readonly action:
      | 'list-hosts'
      | 'list-repositories'
      | 'inspect-url'
      | 'start-clone'
      | 'list-active'
      | 'retry'
      | 'dismiss'
  }
>

/**
 * Finds an existing OpenWaggle project matching `parsedUrl` across every configured remote (#811):
 * first through `ChangeRequestProjectCatalogue`, then by scanning Git remotes for plain-git hosts.
 */
async function findExistingProjectForUrl(
  parsedUrl: ParsedCloneUrl,
  matchedHost: ChangeRequestPageHost | null,
  backend: ChangeRequestPageBackend,
) {
  if (matchedHost !== null && parsedUrl.owner !== null) {
    const identity = normalizeCloneRepositoryIdentity({
      provider: matchedHost.provider,
      host: matchedHost.host,
      owner: parsedUrl.owner,
      repository: parsedUrl.repositoryName,
    })
    if (identity !== null) {
      const matched = await backend.projectOf(identity).catch(() => null)
      if (matched !== null) return matched
    }
  }
  const projectPaths = (await changeRequestProjectPaths()?.()) ?? []
  for (let start = 0; start < projectPaths.length; start += REMOTE_SCAN_CONCURRENCY) {
    const batch = projectPaths.slice(start, start + REMOTE_SCAN_CONCURRENCY)
    const results = await Promise.all(
      batch.map(async (projectPath) => {
        const remotes = await runGit(projectPath, ['remote', '-v']).catch(() => null)
        if (remotes?.code !== 0) return null
        const urls = fetchUrlsFromRemoteListing(remotes.stdout)
        return urls.some((remoteUrl) => isSameCloneUrlRemote(remoteUrl, parsedUrl))
          ? projectPath
          : null
      }),
    )
    const found = results.find((entry) => entry !== null)
    if (found !== undefined && found !== null) return found
  }
  return null
}

async function listConnectedHosts(backend: ChangeRequestPageBackend) {
  const connected = await backend.hosts()
  const listed = await backend.service().use(async (service) => {
    const value = connected.filter(
      (host) => service.capabilities(host.provider)?.hostRepositoryList === true,
    )
    const outcome: ChangeRequestOutcome<typeof value> = { ok: true, value }
    return outcome
  })
  const hosts = listed.ok ? listed.value : []
  const result: ListCloneHostsResult = { hosts }
  return result
}

async function listHostRepositories(
  operation: Extract<BackgroundCloneOperation, { readonly action: 'list-repositories' }>,
  backend: ChangeRequestPageBackend,
) {
  const host = operation.host.trim().toLowerCase()
  const decided = await isDecidedProviderHost(backend.access(), operation.provider, host).catch(
    () => false,
  )
  if (!decided) {
    const providerName = SOURCE_CONTROL_PROVIDER_NAMES[operation.provider]
    const failure: ListCloneHostRepositoriesResult = {
      ok: false,
      code: 'unsupported',
      message: `${host} is not configured as a ${providerName} host. Configure it in Settings > Connections > Source control.`,
    }
    return failure
  }
  const [outcome, projects] = await Promise.all([
    backend.service().use((service) =>
      service.listRepositories({
        target: { provider: operation.provider, host },
        ...(operation.query === undefined ? {} : { query: operation.query }),
        ...(operation.limit === undefined ? {} : { limit: operation.limit }),
      }),
    ),
    backend.projects().catch(() => []),
  ])
  if (!outcome.ok) {
    const failure: ListCloneHostRepositoriesResult = {
      ok: false,
      code: outcome.code,
      message: outcome.message,
    }
    return failure
  }
  const repositories: readonly CloneHostRepositoryItem[] = outcome.value.map((item) => {
    const identity: SourceControlRepositoryIdentity = {
      provider: operation.provider,
      host,
      owner: item.owner,
      repository: item.repository,
    }
    return {
      provider: operation.provider,
      host,
      owner: item.owner,
      repository: item.repository,
      fullName: item.fullName,
      description: item.description,
      isPrivate: item.isPrivate,
      defaultBranch: item.defaultBranch,
      updatedAt: item.updatedAt,
      cloneUrl: item.cloneUrl,
      existingProjectPath: projectPathOf(projects, identity),
    }
  })
  const success: ListCloneHostRepositoriesResult = { ok: true, repositories }
  return success
}

async function inspectUrl(
  operation: Extract<BackgroundCloneOperation, { readonly action: 'inspect-url' }>,
  backend: ChangeRequestPageBackend,
) {
  const parsedUrl = parseCloneUrl(operation.url)
  if (!parsedUrl.ok) {
    const invalid: InspectCloneUrlResult = { ok: false, reason: parsedUrl.reason }
    return invalid
  }
  const hosts = await backend.hosts().catch(() => [])
  const matchedHost = matchConnectedHost(hosts, parsedUrl)
  const providerRepo = providerRepositoryForUrl(parsedUrl, matchedHost)
  const existingProjectPath = await findExistingProjectForUrl(parsedUrl, matchedHost, backend)
  const destination =
    operation.parentDirectory !== undefined && operation.folderName !== undefined
      ? await inspectCloneUrlDestination({
          parentDirectory: operation.parentDirectory,
          folderName: operation.folderName,
          parsedUrl,
          expectedRepository: providerRepo,
        })
      : undefined
  const result: InspectCloneUrlResult = {
    ok: true,
    normalizedUrl: parsedUrl.normalizedUrl,
    transport: parsedUrl.transport,
    host: parsedUrl.webAuthority,
    owner: parsedUrl.owner,
    repositoryName: parsedUrl.repositoryName,
    displayName: parsedUrl.displayName,
    repository: providerRepo,
    existingProjectPath,
    ...(destination === undefined ? {} : { destination }),
  }
  return result
}

/** Dispatches Story 67 repository listing, URL inspection, and background clone tracker operations. */
export function runBackgroundRepositoryCloneOperation(
  operation: BackgroundCloneOperation,
  backend: ChangeRequestPageBackend,
) {
  return matchBy(operation, 'action')
    .returnType<Effect.Effect<RepositoryCloneOperationResult, unknown, SettingsService>>()
    .with('list-hosts', () => Effect.promise(() => listConnectedHosts(backend)))
    .with('list-repositories', (listing) =>
      Effect.promise(() => listHostRepositories(listing, backend)),
    )
    .with('inspect-url', (inspecting) => Effect.promise(() => inspectUrl(inspecting, backend)))
    .with('start-clone', (start) => startBackgroundClone(start, backend))
    .with('list-active', () =>
      Effect.sync(() => {
        const result: ListActiveBackgroundClonesResult = {
          clones: liveBackgroundCloneTracker.listActive(),
        }
        return result
      }),
    )
    .with('retry', (retry) => retryBackgroundClone(retry.cloneId, backend))
    .with('dismiss', (dismiss) =>
      Effect.sync(() => ({ dismissed: liveBackgroundCloneTracker.dismiss(dismiss.cloneId) })),
    )
    .exhaustive()
}
