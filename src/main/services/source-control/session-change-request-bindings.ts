import type { SessionId } from '@shared/types/brand'
import {
  SOURCE_CONTROL_PROVIDER_IDS,
  type SourceControlProviderInfo,
  type SourceControlRepositoryIdentity,
  type VcsChangeRequest,
} from '@shared/types/change-request'
import type { LinkedChangeRequest } from '@shared/types/linked-change-request'
import { sourceControlRepositoryKey } from '@shared/types/source-control'
import * as Effect from 'effect/Effect'
import { resolveRepositoryChangeRequestIdentity } from '../../adapters/source-control/repository-context'
import { mainLinkedChangeRequest } from '../../domain/source-control/linked-change-request-summary'
import { LinkedChangeRequestRepository } from '../../ports/linked-change-request-repository'
import { sourceControlSettingsAccess } from './source-control-runtime'

/*
 * The repositories the Change request inspector reads a Session's requests from: the working
 * tree's remote, the repository its fork requests go to, and what it takes from the Session's
 * Linked change requests (#702): a
 * request belongs to the Session when the Session links it (and the person did not unlink it), as
 * well as by the older rule (an Output it recorded, or its branch's request). A linked request in
 * a repository the working tree's remote does not name gets a binding of its own, so it opens too.
 */

/** One repository change requests may come from. */
export interface ChangeRequestRepositoryBinding {
  readonly repository: SourceControlRepositoryIdentity
  readonly info: SourceControlProviderInfo
}

export function bindRequest(bindings: readonly ChangeRequestRepositoryBinding[], url: string) {
  for (const binding of bindings) {
    const identity = resolveRepositoryChangeRequestIdentity(binding.repository, url)
    if (identity) return { binding, identity }
  }
  return null
}

/** The remote's repository plus the repository its fork requests were found in, if any. */
export async function repositoryBindings(resolved: ChangeRequestRepositoryBinding) {
  const origin: ChangeRequestRepositoryBinding = {
    repository: resolved.repository,
    info: resolved.info,
  }
  const settings = await sourceControlSettingsAccess().read()
  const targetKey =
    settings.sourceControlChangeRequestRepositories[sourceControlRepositoryKey(resolved.repository)]
  const [host, ...rest] = targetKey?.split('/') ?? []
  const name = rest.at(-1)
  const owner = rest.slice(0, -1).join('/')
  if (!host || !owner || !name) {
    const binding: readonly ChangeRequestRepositoryBinding[] = [origin]
    return binding
  }
  const repository = { provider: resolved.repository.provider, host, owner, repository: name }
  const binding: readonly ChangeRequestRepositoryBinding[] = [
    origin,
    { repository, info: { id: repository.provider, host } },
  ]
  return binding
}

/** The Session's links the person did not unlink, its main request first, then oldest first. */
export function sessionLinksMainFirst(sessionId: SessionId) {
  return Effect.gen(function* () {
    const repository = yield* LinkedChangeRequestRepository
    const links = yield* repository.listForSession(sessionId)
    const main = mainLinkedChangeRequest(links)
    if (main === null) return links
    const ordered: readonly LinkedChangeRequest[] = [
      main,
      ...links.filter((link) => link.key !== main.key),
    ]
    return ordered
  })
}

/** The repository of a link on a host OpenWaggle has a driver for, or null for a plain link. */
function linkBinding(link: LinkedChangeRequest) {
  const { identity } = link
  const provider = SOURCE_CONTROL_PROVIDER_IDS.find((id) => id === identity.provider)
  const { host, owner, repository } = identity
  if (provider === undefined || host === null || owner === null || repository === null) return null
  const binding: ChangeRequestRepositoryBinding = {
    repository: { provider, host, owner, repository },
    info: { id: provider, host },
  }
  return binding
}

/** The working tree's bindings, then one for each other repository the Session links into. */
export function withLinkBindings(
  bindings: readonly ChangeRequestRepositoryBinding[],
  links: readonly LinkedChangeRequest[],
) {
  const all = [...bindings]
  const keys = new Set(
    all.map(
      (binding) =>
        `${binding.repository.provider}:${sourceControlRepositoryKey(binding.repository)}`,
    ),
  )
  for (const link of links) {
    const binding = linkBinding(link)
    if (binding === null || bindRequest(all, link.identity.url)) continue
    const key = `${binding.repository.provider}:${sourceControlRepositoryKey(binding.repository)}`
    if (keys.has(key)) continue
    keys.add(key)
    all.push(binding)
  }
  const result: readonly ChangeRequestRepositoryBinding[] = all
  return result
}

/** A linked request as the inspector's picker lists it, from its last snapshot. */
function pickerEntry(link: LinkedChangeRequest, url: string) {
  const { snapshot } = link
  const entry: VcsChangeRequest = {
    title: snapshot?.title ?? `#${link.identity.number ?? ''}`,
    url,
    baseRef: snapshot?.baseRef ?? '',
    headRef: snapshot?.headRef ?? '',
    state: snapshot?.state ?? 'open',
  }
  return entry
}

/** The Session's linked requests the bindings can read, main first, at their canonical URLs. */
export function linkedPickerEntries(
  bindings: readonly ChangeRequestRepositoryBinding[],
  links: readonly LinkedChangeRequest[],
) {
  return links.flatMap((link) => {
    const bound = bindRequest(bindings, link.identity.url)
    return bound ? [pickerEntry(link, bound.identity.url)] : []
  })
}
