import { normalizeCloneRepositoryIdentity } from '@shared/schemas/repository-clone'
import {
  SOURCE_CONTROL_PROVIDER_NAMES,
  type SourceControlRepositoryIdentity,
} from '@shared/types/change-request'
import type {
  RepositoryCloneOperation,
  StartBackgroundCloneResult,
} from '@shared/types/repository-clone'
import * as Effect from 'effect/Effect'
import { realPathAsStored } from '../adapters/filesystem/real-path-as-stored'
import { createLogger } from '../logger'
import { runPlatformEffect } from '../platform/platform-services'
import {
  cancelRepositoryClone,
  forgetEarlyCloneCancellation,
  cloneRepository,
  httpsCloneUrl,
} from '../services/git/repository-clone'
import { canonicalClonePathKey } from '../services/git/repository-clone-directory'
import {
  inspectCloneDestination,
  inspectCloneUrlDestination,
} from '../services/git/repository-clone-inspect'
import { clonePlainUrl } from '../services/git/repository-clone-plain'
import {
  createRepositoryCloneTracker,
  type PreparedBackgroundClone,
  type RepositoryCloneTracker,
} from '../services/git/repository-clone-tracker'
import { parseCloneUrl } from '../services/git/repository-clone-url'
import { SettingsService, type SettingsServiceShape } from '../services/settings-service'
import type { ChangeRequestPageBackend } from '../services/source-control/change-request-page-backend'
import { isDecidedProviderHost } from '../services/source-control/provider-token-check'
import { publishSessionHostEvent } from '../session-host/session-host-events'
import { forgetProjectRemoteScans } from './repository-clone-existing-project'
import { matchConnectedHost, providerRepositoryForUrl } from './repository-clone-url-match'

/*
 * Live Host background clone tracker wiring and start/retry/dismiss preparation (#702 story 67).
 */

const logger = createLogger('repository-clone-background')

// Set by each start or retry and read by the tracker's registerProject: the Session Host runs one
// Settings service for its whole life, so the last one given is always the live one.
let activeSettingsService: SettingsServiceShape | null = null
let activeForgetProject: ((path: string) => void) | undefined

async function registerProjectInSettings(
  settings: SettingsServiceShape,
  projectPath: string,
  parentDirectory: string,
  forgetProject: ((path: string) => void) | undefined,
) {
  const canonicalPath = await runPlatformEffect(realPathAsStored(projectPath)).catch(
    () => projectPath,
  )
  return Effect.runPromise(
    Effect.gen(function* () {
      const current = yield* settings.get()
      const recentProjects = [
        canonicalPath,
        ...current.recentProjects.filter(
          (entry) => entry !== canonicalPath && entry !== projectPath,
        ),
      ]
      yield* settings.update({
        recentProjects,
        lastCloneParentDirectory: parentDirectory.trim(),
      })
      forgetProject?.(projectPath)
      forgetProject?.(canonicalPath)
      return canonicalPath
    }).pipe(
      Effect.uninterruptible,
      Effect.catch((cause) =>
        Effect.sync(() => {
          logger.warn('Cloned repository could not be added to Settings', {
            projectPath,
            error: String(cause),
          })
          return null
        }),
      ),
    ),
  )
}

export const liveBackgroundCloneTracker: RepositoryCloneTracker = createRepositoryCloneTracker({
  publishProgress: (progress) =>
    publishSessionHostEvent({ kind: 'repository-clone-progress', progress }),
  cancelClone: cancelRepositoryClone,
  forgetCancellation: forgetEarlyCloneCancellation,
  registerProject: async (projectPath, parentDirectory) => {
    if (activeSettingsService === null) return null
    const registered = await registerProjectInSettings(
      activeSettingsService,
      projectPath,
      parentDirectory,
      activeForgetProject,
    )
    forgetProjectRemoteScans()
    return registered
  },
  reinspectDestination: async (prepared) => {
    if (prepared.repository !== null) {
      return inspectCloneDestination({
        parentDirectory: prepared.parentDirectory,
        folderName: prepared.folderName,
        repository: prepared.repository,
      })
    }
    const parsedUrl = parseCloneUrl(prepared.remoteUrl)
    if (!parsedUrl.ok) return { status: 'invalid', fullPath: null, reason: parsedUrl.reason }
    return inspectCloneUrlDestination({
      parentDirectory: prepared.parentDirectory,
      folderName: prepared.folderName,
      parsedUrl,
      expectedRepository: null,
    })
  },
})

/**
 * Cancels a tracked background clone, or else the untracked foreground clone of that id (story 69's
 * "Work on this"), which only the Git layer knows.
 */
export function cancelTrackedOrForegroundClone(operationId: string) {
  return liveBackgroundCloneTracker.has(operationId)
    ? liveBackgroundCloneTracker.cancel(operationId)
    : cancelRepositoryClone(operationId)
}

export function resetLiveBackgroundCloneTrackerForTests() {
  liveBackgroundCloneTracker.resetForTests()
  activeSettingsService = null
  activeForgetProject = undefined
}

type PreparedOrFailure = PreparedBackgroundClone | StartBackgroundCloneResult

async function prepareHostClone(
  cloneId: string,
  repository: SourceControlRepositoryIdentity,
  parentDirectory: string,
  folderName: string,
  backend: ChangeRequestPageBackend,
) {
  const normalized = normalizeCloneRepositoryIdentity(repository)
  if (normalized === null) {
    const failed: PreparedOrFailure = {
      ok: false,
      code: 'invalid-destination',
      message: 'Invalid repository host, owner, or name.',
    }
    return failed
  }
  const decided = await isDecidedProviderHost(
    backend.access(),
    normalized.provider,
    normalized.host,
  ).catch(() => false)
  if (!decided) {
    const providerName = SOURCE_CONTROL_PROVIDER_NAMES[normalized.provider]
    const failed: PreparedOrFailure = {
      ok: false,
      code: 'no-access',
      message: `OpenWaggle will not clone from ${normalized.host} because it is not configured as a ${providerName} host.`,
    }
    return failed
  }
  const inspect = await inspectCloneDestination({
    parentDirectory,
    folderName,
    repository: normalized,
  })
  if (inspect.status === 'invalid') {
    const failed: PreparedOrFailure = {
      ok: false,
      code: 'invalid-destination',
      message: inspect.reason,
    }
    return failed
  }
  const destinationKey = await canonicalClonePathKey(inspect.fullPath)
  const prepared: PreparedOrFailure = {
    cloneId,
    displayName: `${normalized.owner}/${normalized.repository}`,
    remoteUrl: httpsCloneUrl(normalized),
    destinationPath: inspect.fullPath,
    destinationKey,
    parentDirectory,
    folderName,
    repository: normalized,
    inspect,
    execute: (operationId, onProgress) =>
      cloneRepository(
        { operationId, parentDirectory, folderName, repository: normalized },
        onProgress,
      ),
  }
  return prepared
}

async function prepareUrlClone(
  cloneId: string,
  rawUrl: string,
  parentDirectory: string,
  folderName: string,
  backend: ChangeRequestPageBackend,
) {
  const parsedUrl = parseCloneUrl(rawUrl)
  if (!parsedUrl.ok) {
    const failed: PreparedOrFailure = {
      ok: false,
      code: 'invalid-destination',
      message: parsedUrl.reason,
    }
    return failed
  }
  const hosts = await backend.hosts().catch(() => [])
  const matchedHost = matchConnectedHost(hosts, parsedUrl)
  const providerRepo = providerRepositoryForUrl(parsedUrl, matchedHost)
  if (providerRepo !== null) {
    return prepareHostClone(cloneId, providerRepo, parentDirectory, folderName, backend)
  }
  const inspect = await inspectCloneUrlDestination({
    parentDirectory,
    folderName,
    parsedUrl,
    expectedRepository: null,
  })
  if (inspect.status === 'invalid') {
    const failed: PreparedOrFailure = {
      ok: false,
      code: 'invalid-destination',
      message: inspect.reason,
    }
    return failed
  }
  const destinationKey = await canonicalClonePathKey(inspect.fullPath)
  const prepared: PreparedOrFailure = {
    cloneId,
    displayName: parsedUrl.displayName,
    remoteUrl: parsedUrl.normalizedUrl,
    destinationPath: inspect.fullPath,
    destinationKey,
    parentDirectory,
    folderName,
    repository: null,
    inspect,
    execute: (operationId, onProgress) =>
      clonePlainUrl(
        { operationId, url: parsedUrl.normalizedUrl, parentDirectory, folderName },
        onProgress,
      ),
  }
  return prepared
}

export function startBackgroundClone(
  operation: Extract<RepositoryCloneOperation, { readonly action: 'start-clone' }>,
  backend: ChangeRequestPageBackend,
) {
  return Effect.gen(function* () {
    const settings = yield* SettingsService
    activeSettingsService = settings
    activeForgetProject = backend.forgetProject
    const cloneId = operation.cloneId ?? globalThis.crypto.randomUUID()
    const prepared = yield* Effect.promise(() =>
      operation.target.kind === 'host'
        ? prepareHostClone(
            cloneId,
            operation.target.repository,
            operation.parentDirectory,
            operation.folderName,
            backend,
          )
        : prepareUrlClone(
            cloneId,
            operation.target.url,
            operation.parentDirectory,
            operation.folderName,
            backend,
          ),
    )
    if ('ok' in prepared) return prepared
    return yield* Effect.promise(() => liveBackgroundCloneTracker.start(prepared))
  })
}

export function retryBackgroundClone(cloneId: string, backend: ChangeRequestPageBackend) {
  return Effect.gen(function* () {
    const settings = yield* SettingsService
    activeSettingsService = settings
    activeForgetProject = backend.forgetProject
    return yield* Effect.promise(() => liveBackgroundCloneTracker.retry(cloneId))
  })
}
