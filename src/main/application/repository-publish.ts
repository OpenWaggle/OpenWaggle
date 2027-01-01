import { matchBy } from '@openwaggle/ts-match'
import type { SourceControlProviderId } from '@shared/types/change-request'
import type {
  CreateRepositoryInput,
  RepositoryPublishHostOperation,
  RepositoryPublishHostOperationResult,
  RepositoryPublishPrepareResult,
  RepositoryPublishRequest,
  RepositoryPublishResult,
} from '@shared/types/repository-publish'
import * as Effect from 'effect/Effect'
import { invalidateVcsStatus } from '../services/git/vcs-status-cache'
import { invalidateGitStatusCache } from '../services/git-status-cache'
import type { ChangeRequestPageBackend } from '../services/source-control/change-request-page-backend'
import { isDecidedProviderHost } from '../services/source-control/provider-token-check'
import { addPublishRemoteLocked, mapPublishFailureCode } from './repository-publish-git'
import { inspectPublish } from './repository-publish-inspect'
import { buildPublishConfirmation, validatePublishRequest } from './repository-publish-validation'

/*
 * Application orchestration for publishing a local Git repository to a connected host (#702 story
 * 68). Loaded lazily inside `pull-request-tools-module.js`. Desktop-only: there is no agent tool,
 * and every write requires an explicit `prepare` -> native confirmation -> `confirm` sequence.
 */

export type PublishPushBranch = (
  projectPath: string,
  remoteName: string,
) => Promise<{ readonly ok: boolean; readonly message: string }>

/** Dependencies overridable in integration tests while defaulting to real Git and Host services. */
export interface RepositoryPublishDeps {
  readonly isDecidedHost: (provider: SourceControlProviderId, host: string) => Promise<boolean>
  readonly pushBranch: PublishPushBranch
  readonly invalidateCaches: (projectPath: string) => void
}

function defaultDeps(backend: ChangeRequestPageBackend, pushBranch?: PublishPushBranch) {
  const deps: RepositoryPublishDeps = {
    isDecidedHost: (provider, host) =>
      isDecidedProviderHost(backend.access(), provider, host).catch(() => false),
    pushBranch:
      pushBranch ??
      (async () => ({
        ok: false,
        message: 'Git push support was not configured for this publish operation.',
      })),
    invalidateCaches: (projectPath) => {
      invalidateGitStatusCache(projectPath)
      invalidateVcsStatus(projectPath)
      backend.forgetProject?.(projectPath)
    },
  }
  return deps
}

async function preparePublish(
  request: RepositoryPublishRequest,
  backend: ChangeRequestPageBackend,
  deps: RepositoryPublishDeps,
) {
  const validated = await validatePublishRequest(request, backend, deps.isDecidedHost)
  if (!validated.ok) {
    const refusal: RepositoryPublishPrepareResult = {
      status: 'refused',
      code: validated.code,
      message: validated.message,
    }
    return refusal
  }
  const prepared: RepositoryPublishPrepareResult = {
    status: 'confirm',
    confirmation: buildPublishConfirmation(request, validated),
    remoteName: validated.remoteName,
    branch: validated.branch,
  }
  return prepared
}

function confirmPublish(
  request: RepositoryPublishRequest,
  backend: ChangeRequestPageBackend,
  deps: RepositoryPublishDeps,
) {
  return Effect.gen(function* () {
    const validated = yield* Effect.promise(() =>
      validatePublishRequest(request, backend, deps.isDecidedHost),
    )
    if (!validated.ok) {
      const failure: RepositoryPublishResult = {
        status: 'failed',
        code: validated.code,
        message: validated.message,
      }
      return failure
    }
    const createInput: CreateRepositoryInput = {
      owner: request.owner,
      ownerKind: request.ownerKind,
      ...(request.namespaceId === undefined ? {} : { namespaceId: request.namespaceId }),
      name: validated.name,
      visibility: request.visibility,
      ...(validated.description === undefined ? {} : { description: validated.description }),
    }
    const createdOutcome = yield* Effect.promise(() =>
      validated.service.createRepository(
        { provider: request.provider, host: validated.host },
        createInput,
      ),
    )
    if (!createdOutcome.ok) {
      const failure: RepositoryPublishResult = {
        status: 'failed',
        code: mapPublishFailureCode(createdOutcome.code, createdOutcome.message),
        message: createdOutcome.message,
      }
      return failure
    }
    const created = createdOutcome.value
    const remoteResult = yield* addPublishRemoteLocked(
      request.projectPath,
      validated.remoteName,
      created.cloneUrl,
    )
    if (!remoteResult.ok) {
      const partial: RepositoryPublishResult = {
        status: 'partial-failure',
        repository: created.repository,
        webUrl: created.webUrl,
        cloneUrl: created.cloneUrl,
        remoteAdded: false,
        remoteName: validated.remoteName,
        branch: validated.branch,
        stage: 'remote-add',
        message: remoteResult.message,
      }
      return partial
    }
    deps.invalidateCaches(request.projectPath)

    const pushResult = yield* Effect.promise(() =>
      deps.pushBranch(request.projectPath, validated.remoteName).catch((error: unknown) => ({
        ok: false,
        message: error instanceof Error ? error.message : String(error),
      })),
    )
    deps.invalidateCaches(request.projectPath)
    if (!pushResult.ok) {
      const partial: RepositoryPublishResult = {
        status: 'partial-failure',
        repository: created.repository,
        webUrl: created.webUrl,
        cloneUrl: created.cloneUrl,
        remoteAdded: true,
        remoteName: validated.remoteName,
        branch: validated.branch,
        stage: 'push',
        message: pushResult.message,
      }
      return partial
    }
    const published: RepositoryPublishResult = {
      status: 'published',
      repository: created.repository,
      webUrl: created.webUrl,
      cloneUrl: created.cloneUrl,
      remoteName: validated.remoteName,
      branch: validated.branch,
      visibility: created.visibility,
    }
    return published
  })
}

/** Dispatches one `source-control:repository-publish` operation in the Session Host. */
export function runRepositoryPublishOperation(
  operation: RepositoryPublishHostOperation,
  backend: ChangeRequestPageBackend,
  deps?: RepositoryPublishDeps,
  pushBranch?: PublishPushBranch,
) {
  const resolvedDeps = deps ?? defaultDeps(backend, pushBranch)
  return matchBy(operation, 'action')
    .returnType<Effect.Effect<RepositoryPublishHostOperationResult>>()
    .with('inspect', (inspect) =>
      Effect.promise(() =>
        inspectPublish(inspect.projectPath, inspect.includeOwners ?? true, backend),
      ),
    )
    .with('prepare', (prepare) =>
      Effect.promise(() => preparePublish(prepare.request, backend, resolvedDeps)),
    )
    .with('confirm', (confirm) => confirmPublish(confirm.request, backend, resolvedDeps))
    .exhaustive()
}
