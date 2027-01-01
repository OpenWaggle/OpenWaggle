import {
  isValidPublishOwner,
  validateRepositoryPublishName,
} from '@shared/utils/repository-publish-name'
import {
  SOURCE_CONTROL_PROVIDER_NAMES,
  type SourceControlProviderId,
} from '@shared/types/change-request'
import {
  REPOSITORY_OWNER_KINDS_BY_PROVIDER,
  type RepositoryOwner,
  type RepositoryPublishExpected,
  type RepositoryPublishConfirmation,
  type RepositoryPublishFailureCode,
  type RepositoryPublishRequest,
} from '@shared/types/repository-publish'
import { isSourceControlHostName, sourceControlHostKey } from '@shared/types/source-control'
import type { ChangeRequestPageBackend } from '../services/source-control/change-request-page-backend'
import type { ChangeRequestService } from '../services/source-control/change-request-service'
import {
  choosePublishRemoteName,
  DEFAULT_PROVIDER_REMOTE,
  inspectLocalGitRepository,
  mapPublishFailureCode,
  publishHostKey,
} from './repository-publish-git'
import { isValidRemoteName, readBranchUpstreamLabel } from './repository-publish-remote'

export interface ValidatedPublishContext {
  readonly ok: true
  readonly service: ChangeRequestService
  readonly host: string
  /** The owner the host listed for the signed-in account, whose login is what gets created under. */
  readonly owner: RepositoryOwner
  readonly name: string
  readonly description: string | undefined
  readonly branch: string
  readonly remoteName: string
  /** The branch's upstream as `remote/branch` now, which a publish leaves alone, or null. */
  readonly upstream: string | null
}

export interface RefusedPublishContext {
  readonly ok: false
  readonly code: RepositoryPublishFailureCode
  readonly message: string
}

export type RequestValidation = ValidatedPublishContext | RefusedPublishContext

function refused(code: RepositoryPublishFailureCode, message: string) {
  const result: RefusedPublishContext = { ok: false, code, message }
  return result
}

export async function loadPublishService(backend: ChangeRequestPageBackend) {
  const outcome = await backend.service().use(async (service) => ({
    ok: true as const,
    value: service,
  }))
  return outcome.ok ? outcome.value : null
}

function validateRequestFields(request: RepositoryPublishRequest) {
  const host = sourceControlHostKey(request.host)
  if (!isSourceControlHostName(host)) return refused('invalid-input', 'Invalid host name.')
  if (!isValidPublishOwner(request.provider, request.owner)) {
    return refused('invalid-input', 'Invalid repository owner.')
  }
  const nameError = validateRepositoryPublishName(request.name)
  if (nameError !== null) return refused('invalid-input', nameError)
  if (!REPOSITORY_OWNER_KINDS_BY_PROVIDER[request.provider].includes(request.ownerKind)) {
    const providerName = SOURCE_CONTROL_PROVIDER_NAMES[request.provider]
    return refused('invalid-input', `${providerName} has no ${request.ownerKind} owners.`)
  }
  if (request.ownerKind === 'group' && request.namespaceId === undefined) {
    return refused(
      'invalid-input',
      'A GitLab group namespace ID is required to publish into a group.',
    )
  }
  const trimmedDescription = request.description?.trim()
  return {
    ok: true as const,
    host,
    name: request.name.trim(),
    description:
      trimmedDescription && trimmedDescription.length > 0 ? trimmedDescription : undefined,
  }
}

async function validateHostSupport(
  provider: SourceControlProviderId,
  host: string,
  backend: ChangeRequestPageBackend,
  isDecidedHost: (provider: SourceControlProviderId, host: string) => Promise<boolean>,
) {
  if (!(await isDecidedHost(provider, host))) {
    const providerName = SOURCE_CONTROL_PROVIDER_NAMES[provider]
    return refused(
      'host-not-configured',
      `OpenWaggle will not publish to ${host} because it is not configured as a ${providerName} host. Add ${host} in Settings > Connections > Source control first.`,
    )
  }
  const service = await loadPublishService(backend)
  if (service === null) {
    return refused('unknown', 'OpenWaggle could not load its source control support. Try again.')
  }
  if (service.capabilities(provider)?.createRepository !== true) {
    const providerName = SOURCE_CONTROL_PROVIDER_NAMES[provider]
    return refused(
      'unsupported',
      `${providerName} on ${host} does not support creating repositories from OpenWaggle.`,
    )
  }
  return { ok: true as const, service }
}

/**
 * The owner the host lists for the signed-in account that matches the request's login, kind and
 * namespace. What the window sent is never trusted: the repository is created under the listed
 * owner, and the confirmation names its login.
 */
async function resolvePublishOwner(
  request: RepositoryPublishRequest,
  host: string,
  service: ChangeRequestService,
) {
  const listed = await service.listRepositoryOwners({ provider: request.provider, host })
  if (!listed.ok) return refused(mapPublishFailureCode(listed.code, listed.message), listed.message)
  const owner = listed.value.find(
    (entry) =>
      entry.kind === request.ownerKind &&
      entry.login.toLowerCase() === request.owner.toLowerCase() &&
      entry.namespaceId === request.namespaceId,
  )
  if (owner === undefined) {
    return refused(
      'invalid-input',
      `${request.owner} is not an account or group you can create repositories under on ${host}.`,
    )
  }
  return { ok: true as const, owner }
}

export async function validatePublishRequest(
  request: RepositoryPublishRequest,
  backend: ChangeRequestPageBackend,
  isDecidedHost: (provider: SourceControlProviderId, host: string) => Promise<boolean>,
) {
  const fields = validateRequestFields(request)
  if (!fields.ok) return fields
  const hostCheck = await validateHostSupport(request.provider, fields.host, backend, isDecidedHost)
  if (!hostCheck.ok) return hostCheck
  const resolved = await resolvePublishOwner(request, fields.host, hostCheck.service)
  if (!resolved.ok) return resolved
  const local = await inspectLocalGitRepository(request.projectPath, backend)
  if (!local.ok) return refused(local.reason, local.message)
  if (local.existingHostKeys.has(publishHostKey(request.provider, fields.host))) {
    return refused('remote-exists', `This repository already has a remote on ${fields.host}.`)
  }
  const remoteName = choosePublishRemoteName(
    local.existingRemoteNames,
    request.provider,
    fields.host,
  )
  if (remoteName === null) {
    const fallbackName = DEFAULT_PROVIDER_REMOTE[request.provider]
    return refused(
      'remote-exists',
      `Could not choose a remote name for ${fields.host}: "${fallbackName}" is already configured in this repository.`,
    )
  }
  if (!(await isValidRemoteName(request.projectPath, remoteName))) {
    return refused('invalid-input', `Git does not accept "${remoteName}" as a remote name.`)
  }
  const valid: RequestValidation = {
    ok: true,
    service: hostCheck.service,
    host: fields.host,
    owner: resolved.owner,
    name: fields.name,
    description: fields.description,
    branch: local.branch,
    remoteName,
    upstream: await readBranchUpstreamLabel(request.projectPath, local.branch),
  }
  return valid
}

/** What the confirmation shows, which `confirm` must still be about. */
export function publishExpectation(context: ValidatedPublishContext) {
  const expected: RepositoryPublishExpected = {
    remoteName: context.remoteName,
    branch: context.branch,
    owner: context.owner.login,
    upstream: context.upstream,
  }
  return expected
}

/** A plain sentence when the repository or account no longer matches the confirmation, else null. */
export function publishDrift(
  expected: RepositoryPublishExpected,
  context: ValidatedPublishContext,
) {
  const now = publishExpectation(context)
  const changed =
    now.remoteName !== expected.remoteName ||
    now.branch !== expected.branch ||
    now.owner !== expected.owner ||
    now.upstream !== expected.upstream
  return changed
    ? 'This repository changed after you confirmed (its branch, remotes or upstream, or the account). Nothing was created. Publish again to review it.'
    : null
}

export function buildPublishConfirmation(
  request: RepositoryPublishRequest,
  context: ValidatedPublishContext,
) {
  const providerName = SOURCE_CONTROL_PROVIDER_NAMES[request.provider]
  const fullName = `${context.owner.login}/${context.name}`
  const visibilityLine =
    request.visibility === 'public'
      ? `Visibility: Public. Anyone on ${context.host} will be able to view and clone this repository.`
      : 'Visibility: Private'
  const confirmation: RepositoryPublishConfirmation = {
    title: `Publish repository to ${providerName}`,
    message: `Create ${request.visibility} repository ${fullName} on ${context.host} and push ${context.branch}?`,
    detail: [
      `Host: ${providerName} (${context.host})`,
      `Owner: ${context.owner.login} (${context.owner.kind === 'personal' ? 'your account' : context.owner.kind})`,
      `Repository: ${fullName}`,
      visibilityLine,
      `Remote to add: ${context.remoteName}`,
      `Branch to push: ${context.branch}`,
      context.upstream === null
        ? `Upstream: ${context.remoteName}/${context.branch} (the branch has none yet)`
        : `Upstream: stays ${context.upstream}`,
    ].join('\n'),
    confirmLabel: 'Publish repository',
  }
  return confirmation
}
