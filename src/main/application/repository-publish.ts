import { matchBy } from '@openwaggle/ts-match'
import type { SourceControlProviderId } from '@shared/types/change-request'
import type {
  CreatedRepository,
  CreateRepositoryInput,
  RepositoryPublishHostOperation,
  RepositoryPublishExpected,
  RepositoryPublishFailureCode,
  RepositoryPublishHostOperationResult,
  RepositoryPublishPrepareResult,
  RepositoryPublishRequest,
  RepositoryPublishResult,
} from '@shared/types/repository-publish'
import * as Effect from 'effect/Effect'
import type { GitPinnedPushTarget } from '../services/git/push-service'
import { invalidateVcsStatus } from '../services/git/vcs-status-cache'
import { invalidateGitStatusCache } from '../services/git-status-cache'
import type { ChangeRequestPageBackend } from '../services/source-control/change-request-page-backend'
import { isDecidedProviderHost } from '../services/source-control/provider-token-check'
import { addPublishRemoteLocked, mapPublishFailureCode } from './repository-publish-git'
import { inspectPublish } from './repository-publish-inspect'
import { cloneUrlIsOnHost, resolvePublishPushTarget } from './repository-publish-remote'
import {
  buildPublishConfirmation,
  publishDrift,
  publishExpectation,
  type ValidatedPublishContext,
  validatePublishRequest,
} from './repository-publish-validation'

/*
 * Application orchestration for publishing a local Git repository to a connected host (#702 story
 * 68). Loaded lazily inside `pull-request-tools-module.js`. Desktop-only: there is no agent tool,
 * and every write requires an explicit `prepare` -> native confirmation -> `confirm` sequence.
 */

/**
 * Pushes to exactly `target.remote`. A target that is not pinned would lose to the branch's own
 * `pushRemote`, `remote.pushDefault` or upstream remote, which is another host's repository.
 */
export type PublishPushBranch = (
  projectPath: string,
  target: GitPinnedPushTarget,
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
    expected: publishExpectation(validated),
  }
  return prepared
}

type PartialFailure = Extract<RepositoryPublishResult, { readonly status: 'partial-failure' }>

function partialFailure(
  created: CreatedRepository,
  validated: ValidatedPublishContext,
  details: Pick<PartialFailure, 'remoteAdded' | 'stage' | 'message'> & {
    /** Only a URL that passed the host check: the result offers it as a command to run. */
    readonly cloneUrl?: string | null
  },
) {
  const { cloneUrl = created.cloneUrl, ...rest } = details
  const partial: RepositoryPublishResult = {
    status: 'partial-failure',
    repository: created.repository,
    webUrl: created.webUrl,
    cloneUrl,
    remoteName: validated.remoteName,
    branch: validated.branch,
    ...rest,
  }
  return partial
}

/** A create with no answer may still have made the repository: the person must look before retrying. */
function createFailureMessage(
  code: RepositoryPublishFailureCode,
  message: string,
  fullName: string,
) {
  return code === 'unknown'
    ? `${message} The host may have created ${fullName}; check it before trying again.`
    : message
}

/** Why the clone URL cannot be added as a remote, or null when it can. */
function unusableCloneUrl(created: CreatedRepository, host: string) {
  if (created.cloneUrl === null) {
    return `${host} created the repository but answered with a clone URL OpenWaggle cannot use. No remote was added.`
  }
  return cloneUrlIsOnHost(created.cloneUrl, host)
    ? null
    : `${host} answered with a clone URL that is not a plain https URL on this host, so OpenWaggle did not add it as a remote.`
}

async function pushToChosenRemote(
  deps: RepositoryPublishDeps,
  projectPath: string,
  validated: ValidatedPublishContext,
) {
  try {
    const resolved = await resolvePublishPushTarget(
      projectPath,
      validated.remoteName,
      validated.branch,
    )
    return resolved.ok
      ? await deps.pushBranch(projectPath, resolved.target)
      : { ok: false, message: resolved.message }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
}

function confirmPublish(
  request: RepositoryPublishRequest,
  expected: RepositoryPublishExpected,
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
    const drift = publishDrift(expected, validated)
    if (drift !== null) {
      const changed: RepositoryPublishResult = { status: 'failed', code: 'changed', message: drift }
      return changed
    }
    const createInput: CreateRepositoryInput = {
      owner: validated.owner.login,
      ownerKind: validated.owner.kind,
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
      const code = mapPublishFailureCode(createdOutcome.code, createdOutcome.message)
      const failure: RepositoryPublishResult = {
        status: 'failed',
        code,
        message: createFailureMessage(
          code,
          createdOutcome.message,
          `${validated.owner.login}/${validated.name}`,
        ),
      }
      return failure
    }
    const created = createdOutcome.value
    const unusable = unusableCloneUrl(created, validated.host)
    if (unusable !== null || created.cloneUrl === null) {
      return partialFailure(created, validated, {
        remoteAdded: false,
        stage: 'remote-add',
        cloneUrl: null,
        message: unusable ?? 'The host answered with no clone URL.',
      })
    }
    const cloneUrl = created.cloneUrl
    const remoteResult = yield* addPublishRemoteLocked(
      request.projectPath,
      validated.remoteName,
      cloneUrl,
    )
    if (!remoteResult.ok) {
      return partialFailure(created, validated, {
        remoteAdded: false,
        stage: 'remote-add',
        message: remoteResult.message,
      })
    }
    deps.invalidateCaches(request.projectPath)

    const pushResult = yield* Effect.promise(() =>
      pushToChosenRemote(deps, request.projectPath, validated),
    )
    deps.invalidateCaches(request.projectPath)
    if (!pushResult.ok) {
      return partialFailure(created, validated, {
        remoteAdded: true,
        stage: 'push',
        message: pushResult.message,
      })
    }
    const published: RepositoryPublishResult = {
      status: 'published',
      repository: created.repository,
      webUrl: created.webUrl,
      cloneUrl,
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
    .with('confirm', (confirm) =>
      confirmPublish(confirm.request, confirm.expected, backend, resolvedDeps),
    )
    .exhaustive()
}
