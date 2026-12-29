import type { SessionId } from '@shared/types/brand'
import type {
  ChangeRequestDetailsResult,
  ChangeRequestPanelResult,
  SourceControlFailure,
} from '@shared/types/git'
import { toSourceControlFailure } from '@shared/types/change-request-driver'
import { vcsChangeRequestOf } from '@shared/types/change-request-hosted'
import * as Effect from 'effect/Effect'
import { runGit } from '../../adapters/git/run-git'
import {
  type RepositoryChangeRequestIdentity,
  resolveRepositoryChangeRequestIdentity,
} from '../../adapters/source-control/repository-context'
import type { LinkedChangeRequest } from '@shared/types/linked-change-request'
import { SessionResourceRepository } from '../../ports/session-resource-repository'
import { sessionFolderMissingSentence, verifySessionWorkingPath } from '../git/session-working-path'
import {
  resolveSourceControlRepository,
  resolveSourceControlRepositoryForUrl,
} from './change-request-provider'
import { changeRequestService } from './change-request-service-runtime'
import { findCurrentChangeRequest } from './fork-change-requests'
import {
  bindRequest,
  type ChangeRequestRepositoryBinding,
  linkedPickerEntries,
  sessionLinksMainFirst,
  withLinkBindings,
  repositoryBindings,
} from './session-change-request-bindings'
import { sourceControlSettingsAccess } from './source-control-runtime'
import { withAttention } from './working-tree-source-control'

const MAX_SESSION_CHANGE_REQUESTS = 50
/** The open requests the inspector lists, as many as the CLI listed before. */
const INSPECTOR_LIST_LIMIT = 50

export const SESSION_CHANGE_REQUEST_MISMATCH: SourceControlFailure = {
  ok: false,
  code: 'invalid-target',
  message: 'This change request does not belong to the opened Session.',
}

export const NO_SOURCE_CONTROL_PROVIDER: SourceControlFailure = {
  ok: false,
  code: 'unknown',
  message: 'No supported source control provider.',
}

function folderMissingFailure(message: string) {
  const failure: SourceControlFailure = { ok: false, code: 'unknown', message }
  return failure
}

/** The working tree's repository and remote, with its CLI adapter or null (TanStack Source). */
export type ResolvedChangeRequestProvider = NonNullable<
  Awaited<ReturnType<typeof resolveSourceControlRepository>>
>

export interface BoundRequest {
  readonly binding: ChangeRequestRepositoryBinding
  readonly identity: RepositoryChangeRequestIdentity
}

async function currentRef(workingPath: string) {
  const result = await runGit(workingPath, ['branch', '--show-current'])
  const ref = result.code === 0 ? result.stdout.trim() : ''
  return ref.length > 0 ? ref : null
}

/**
 * The request's detail through the change-request service, in the CLI-era result shape. Read
 * fresh: the inspector has always shown the host's answer of the moment (a push moves the head the
 * merge is pinned to), and a fresh read still refreshes what the service holds for other readers.
 */
export async function serviceDetails(
  bound: BoundRequest,
  workingPath: string,
  use: { readonly preparesWrite?: boolean } = {},
) {
  const outcome = await changeRequestService().detail(
    {
      repository: bound.binding.repository,
      number: Number(bound.identity.reference),
      workingPath,
      // A merge's confirmation reads with the credential the merge will use, and names its account.
      ...(use.preparesWrite === true ? { preparesWrite: true } : {}),
    },
    { fresh: true },
  )
  const result: ChangeRequestDetailsResult = outcome.ok
    ? { ok: true, changeRequest: outcome.value }
    : toSourceControlFailure(outcome)
  return { result, account: outcome.ok ? (outcome.account ?? null) : null }
}

export function verifiedDetails(bound: BoundRequest, result: ChangeRequestDetailsResult) {
  if (!result.ok) return withAttention(result, bound.binding.info)
  const identity = resolveRepositoryChangeRequestIdentity(
    bound.binding.repository,
    result.changeRequest.url,
  )
  if (!identity || identity.url !== bound.identity.url) return SESSION_CHANGE_REQUEST_MISMATCH
  return {
    ok: true,
    changeRequest: { ...result.changeRequest, url: identity.url },
  } satisfies ChangeRequestDetailsResult
}

function addBranchOwnedChangeRequests(
  context: SessionRequestContext,
  workingPath: string,
  branch: string,
  requestedUrl: string,
  urls: Set<string>,
) {
  return Effect.gen(function* () {
    const { resolved, primary, bindings } = context
    let account: string | null = null
    // On a cold fork (before `sourceControlChangeRequestRepositories` is recorded), `resolved`
    // matched `upstream` while the fork's head lookup must ask `primary` (`origin`). Forks and
    // parents share a provider and host, so never probe a cross-host `primary`.
    const sameHostPrimary =
      primary !== null &&
      resolved !== primary &&
      primary.repository.provider === resolved.repository.provider &&
      primary.repository.host.toLowerCase() === resolved.repository.host.toLowerCase()
    const candidates = sameHostPrimary ? [resolved, primary] : [resolved]
    for (const candidate of candidates) {
      const current = yield* Effect.promise(() =>
        findCurrentChangeRequest(
          {
            remote: { name: candidate.remoteName, url: candidate.remoteUrl },
            repository: candidate.repository,
            hostState: { host: candidate.info.host, provider: candidate.info.id, source: null },
            info: candidate.info,
            provider: candidate.provider,
            webUrl: candidate.webUrl,
          },
          workingPath,
          branch,
          sourceControlSettingsAccess(),
        ),
      )
      if (current.result.ok) {
        const bound = bindRequest(bindings, current.result.changeRequest.url)
        if (bound) urls.add(bound.identity.url)
        account ??= current.account
        if (urls.has(requestedUrl)) break
      }
    }
    return account
  })
}

/**
 * Canonical URLs of the change requests a Session may inspect: links, Outputs, plus the current
 * branch's request in the remote's repository or its fork parent. Anything else is refused.
 */
export function sessionOwnedChangeRequestUrls(
  sessionId: SessionId,
  workingPath: string,
  context: SessionRequestContext,
  requestedUrl: string,
) {
  return Effect.gen(function* () {
    const { bindings, links } = context
    const repository = yield* SessionResourceRepository
    const page = yield* repository.listPage(sessionId, {
      view: 'change-requests',
      limit: MAX_SESSION_CHANGE_REQUESTS,
    })
    const urls = new Set(
      page.resources.flatMap((resource) => {
        if (resource.kind !== 'change-request' || !resource.isOutput || !resource.locator) return []
        const bound = bindRequest(bindings, resource.locator)
        return bound ? [bound.identity.url] : []
      }),
    )
    for (const link of links) {
      const bound = bindRequest(bindings, link.identity.url)
      if (bound) urls.add(bound.identity.url)
    }
    const requestedResource = yield* repository.findByLocator(
      sessionId,
      'change-request',
      requestedUrl,
    )
    if (requestedResource?.isOutput) {
      const bound = bindRequest(bindings, requestedResource.locator ?? '')
      if (bound) urls.add(bound.identity.url)
    }
    const branch = yield* Effect.promise(() => currentRef(workingPath))
    const account = branch
      ? yield* addBranchOwnedChangeRequests(context, workingPath, branch, requestedUrl, urls)
      : null
    return { branch, urls, account }
  })
}

interface SessionRequestContext {
  readonly resolved: ResolvedChangeRequestProvider
  readonly primary: ResolvedChangeRequestProvider | null
  readonly bindings: readonly ChangeRequestRepositoryBinding[]
  readonly bound: BoundRequest
  /** The Session's links, its main request first. */
  readonly links: readonly LinkedChangeRequest[]
}

/**
 * Verify the Session owns the working path, then bind the request URL to its repositories: the
 * working tree's, and those of the requests the Session links.
 */
export function sessionRequestContext(
  sessionId: SessionId,
  workingPath: string,
  requestUrl: string,
) {
  return Effect.gen(function* () {
    if (!(yield* verifySessionWorkingPath(sessionId, workingPath))) {
      // A worktree removed outside OpenWaggle is still the Session's; say that it is gone.
      const missing = yield* sessionFolderMissingSentence(sessionId, workingPath)
      return missing === null ? SESSION_CHANGE_REQUEST_MISMATCH : folderMissingFailure(missing)
    }
    const primary = yield* Effect.promise(() => resolveSourceControlRepository(workingPath))
    const primaryBindings = primary ? yield* Effect.promise(() => repositoryBindings(primary)) : []
    const resolved =
      primary !== null && bindRequest(primaryBindings, requestUrl) !== null
        ? primary
        : ((yield* Effect.promise(() =>
            resolveSourceControlRepositoryForUrl(workingPath, requestUrl),
          )) ?? primary)
    if (!resolved) return NO_SOURCE_CONTROL_PROVIDER
    const links = yield* sessionLinksMainFirst(sessionId)
    const resolvedBindings =
      resolved === primary
        ? primaryBindings
        : yield* Effect.promise(() => repositoryBindings(resolved))
    const bindings = withLinkBindings(resolvedBindings, links)
    const bound = bindRequest(bindings, requestUrl)
    if (!bound) return SESSION_CHANGE_REQUEST_MISMATCH
    return { resolved, primary, bindings, bound, links } satisfies SessionRequestContext
  })
}

export function isFailure(
  value: SessionRequestContext | SourceControlFailure,
): value is SourceControlFailure {
  return 'ok' in value && !value.ok
}

/** The Change request inspector's snapshot, run by the Session Host (ADR 0048). */
export function loadSessionChangeRequestPanel(
  sessionId: SessionId,
  workingPath: string,
  requestUrl: string,
) {
  return Effect.gen(function* () {
    const context = yield* sessionRequestContext(sessionId, workingPath, requestUrl)
    if (isFailure(context)) return context
    const { bindings, bound } = context
    const ownership = yield* sessionOwnedChangeRequestUrls(
      sessionId,
      workingPath,
      context,
      bound.identity.url,
    )
    if (!ownership.urls.has(bound.identity.url)) return SESSION_CHANGE_REQUEST_MISMATCH
    const [list, read] = yield* Effect.promise(() =>
      Promise.all([
        changeRequestService().list({
          target: { repository: bound.binding.repository, workingPath },
          state: 'open',
          limit: INSPECTOR_LIST_LIMIT,
        }),
        serviceDetails(bound, workingPath),
      ]),
    )
    if (!list.ok) return withAttention(toSourceControlFailure(list), bound.binding.info)
    const details = verifiedDetails(bound, read.result)
    if (!details.ok) return details
    const listedRequests = list.value.items.map(vcsChangeRequestOf).flatMap((changeRequest) => {
      const listed = bindRequest([bound.binding], changeRequest.url)
      return listed && ownership.urls.has(listed.identity.url)
        ? [{ ...changeRequest, url: listed.identity.url }]
        : []
    })
    const selected = details.changeRequest
    // The picker lists the Session's links, main first, then its other open requests.
    const linked = linkedPickerEntries(bindings, context.links).map((request) =>
      request.url === selected.url ? selected : request,
    )
    const others = [selected, ...listedRequests].filter(
      (request) => !linked.some((entry) => entry.url === request.url),
    )
    return {
      ok: true,
      snapshot: {
        provider: bound.binding.info,
        currentRef: ownership.branch,
        changeRequests: [
          ...linked,
          ...new Map(others.map((request) => [request.url, request])).values(),
        ],
        selected: details.changeRequest,
        account: list.account ?? read.account ?? ownership.account,
      },
    } satisfies ChangeRequestPanelResult
  })
}
