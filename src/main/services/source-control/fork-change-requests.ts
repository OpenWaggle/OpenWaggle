import type {
  ChangeRequestResult,
  SourceControlRepositoryIdentity,
} from '@shared/types/change-request'
import type {
  SourceControlAttention,
  SourceControlHostState,
  SourceControlProviderInfo,
  VcsChangeRequest,
} from '@shared/types/git'
import {
  sourceControlRepositoryKey,
  sourceControlRepositoryReference,
} from '@shared/types/source-control'
import { runGit } from '../../adapters/git/run-git'
import type { ForkParentLookup, SourceControlProvider } from '../../ports/source-control-provider'
import type { SourceControlSettingsAccess } from './source-control-settings-access'
import {
  providerForRepository,
  resolveLiveRemoteUrlRepository,
  type WorkingTreeSourceControl,
} from './working-tree-source-control'

/** Most repositories whose fork parent is remembered in memory. */
const FORK_PARENT_CACHE_LIMIT = 500

function parseRepositoryKey(key: string, provider: SourceControlRepositoryIdentity['provider']) {
  const [host, ...rest] = key.split('/')
  const repository = rest.at(-1)
  const owner = rest.slice(0, -1).join('/')
  return host && owner && repository ? { provider, host, owner, repository } : null
}

/** Answered fork-parent lookups; failed lookups are not kept, so they are asked again. */
const forkParentLookups = new Map<string, SourceControlRepositoryIdentity | null>()

export function clearForkParentLookupsForTests() {
  forkParentLookups.clear()
}

async function forkParent(key: string, lookup: () => Promise<ForkParentLookup>) {
  if (forkParentLookups.has(key)) return forkParentLookups.get(key) ?? null
  const answer = await lookup()
  if (!answer.ok) return null
  if (forkParentLookups.size >= FORK_PARENT_CACHE_LIMIT) {
    const oldest = forkParentLookups.keys().next().value
    if (oldest !== undefined) forkParentLookups.delete(oldest)
  }
  forkParentLookups.set(key, answer.parent)
  return answer.parent
}

/** Resolves a working tree's `upstream` remote, if any, to its repository. */
export type UpstreamRepositoryResolver = (
  workingPath: string,
) => Promise<SourceControlRepositoryIdentity | null>

/** The `upstream` remote through the shared resolver, so SSH aliases resolve like `origin`. */
export function liveUpstreamRepository(access: SourceControlSettingsAccess) {
  return (async (workingPath) => {
    const result = await runGit(workingPath, ['remote', 'get-url', 'upstream'])
    const url = result.code === 0 ? result.stdout.trim() : ''
    if (!url) return null
    return (await resolveLiveRemoteUrlRepository(workingPath, url, access))?.repository ?? null
  }) satisfies UpstreamRepositoryResolver
}

async function forkTargets(
  sourceControl: WorkingTreeSourceControl,
  workingPath: string,
  access: SourceControlSettingsAccess,
  resolveUpstream: UpstreamRepositoryResolver,
) {
  const origin = sourceControl.repository
  const key = sourceControlRepositoryKey(origin)
  const settings = await access.read()
  const remembered = settings.sourceControlChangeRequestRepositories[key]
  const targets: SourceControlRepositoryIdentity[] = []
  const rememberedTarget = remembered ? parseRepositoryKey(remembered, origin.provider) : null
  if (rememberedTarget) targets.push(rememberedTarget)
  const parent = await forkParent(key, () => sourceControl.provider.forkParent(workingPath))
  if (parent) targets.push(parent)
  const upstream = await resolveUpstream(workingPath)
  if (upstream && upstream.host === origin.host && upstream.provider === origin.provider) {
    targets.push(upstream)
  }
  const unique = new Map(
    targets
      .filter((target) => sourceControlRepositoryKey(target) !== key)
      .map((target) => [sourceControlRepositoryKey(target), target]),
  )
  return [...unique.values()]
}

export interface CurrentChangeRequest {
  readonly result: ChangeRequestResult
  /** The provider bound to the repository that holds the change request. */
  readonly provider: SourceControlProvider
  readonly repository: SourceControlRepositoryIdentity
  /**
   * The remote had no request and a repository it was forked from could not be asked (a timeout,
   * a rate limit): "no request" is then not an answer, and a request found before may still be open.
   */
  readonly forkLookupFailed: boolean
}

/**
 * The change request for the current branch: in the remote's own repository, otherwise in the
 * repository it was forked from or an `upstream` remote, matched by the fork's head.
 */
export async function findCurrentChangeRequest(
  sourceControl: WorkingTreeSourceControl,
  workingPath: string,
  branch: string,
  access: SourceControlSettingsAccess,
  resolveUpstream: UpstreamRepositoryResolver = liveUpstreamRepository(access),
  createProvider: typeof providerForRepository = providerForRepository,
) {
  const own = await sourceControl.provider.resolveChangeRequestForRef(workingPath, branch)
  const fallback = {
    result: own,
    provider: sourceControl.provider,
    repository: sourceControl.repository,
    forkLookupFailed: false,
  }
  if (own.ok || own.code !== 'no-change-request') return fallback
  const origin = sourceControl.repository
  const settings = await access.read()
  let forkLookupFailed = false
  for (const target of await forkTargets(sourceControl, workingPath, access, resolveUpstream)) {
    const targetKey = sourceControlRepositoryKey(target)
    const provider = createProvider(
      target,
      access,
      settings.sourceControlRepositoryAccounts[targetKey] ?? null,
    )
    if (!provider) continue
    const result = await provider.findChangeRequestForForkHead(workingPath, {
      ref: branch,
      owner: origin.owner,
      repository: `${origin.owner}/${origin.repository}`,
    })
    if (!result.ok) {
      forkLookupFailed ||= result.code === 'unknown'
      continue
    }
    const originKey = sourceControlRepositoryKey(origin)
    const reference = sourceControlRepositoryReference(target)
    if (settings.sourceControlChangeRequestRepositories[originKey] !== reference) {
      await access.patch({ sourceControlChangeRequestRepositories: { [originKey]: reference } })
    }
    const request: CurrentChangeRequest = {
      result,
      provider,
      repository: target,
      forkLookupFailed: false,
    }
    return request
  }
  return { ...fallback, forkLookupFailed }
}

/** The open change request part of the VCS remote status. */
export interface OpenChangeRequestState {
  readonly changeRequest: VcsChangeRequest | null
  readonly changeRequestAttention: SourceControlAttention | null
  readonly changeRequestAccount: string | null
  readonly sourceControlProvider?: SourceControlProviderInfo
  readonly sourceControlHost?: SourceControlHostState
}

export const NO_OPEN_CHANGE_REQUEST: OpenChangeRequestState = {
  changeRequest: null,
  changeRequestAttention: null,
  changeRequestAccount: null,
}

type ProbedHost = Pick<OpenChangeRequestState, 'sourceControlProvider' | 'sourceControlHost'>

/**
 * What a lookup said. `answered` and `found` are sure; the other two failed for a passing reason:
 * `failed` asked nothing for sure (a timeout, a rate limit, a dropped connection), and
 * `fork-failed` heard "no request" from the remote's own repository but could not ask the
 * repository it was forked from or its `upstream` remote.
 */
export type ChangeRequestLookup =
  | { readonly kind: 'answered'; readonly state: OpenChangeRequestState }
  | {
      readonly kind: 'found'
      readonly state: OpenChangeRequestState
      /** The primary remote's repository. */
      readonly origin: SourceControlRepositoryIdentity
      /** The repository the request lives in: the origin, its fork parent or `upstream`. */
      readonly holder: SourceControlRepositoryIdentity
    }
  | {
      readonly kind: 'failed'
      readonly state: OpenChangeRequestState
      readonly probed: ProbedHost
      /** The primary remote's repository, when it was resolved before the lookup failed. */
      readonly origin: SourceControlRepositoryIdentity | null
    }
  | {
      readonly kind: 'fork-failed'
      readonly state: OpenChangeRequestState
      readonly probed: ProbedHost
      readonly origin: SourceControlRepositoryIdentity
    }

/** Classifies a finished lookup of the current branch's change request. */
export function changeRequestLookupFor(
  origin: SourceControlRepositoryIdentity,
  current: CurrentChangeRequest,
  attention: SourceControlAttention | null,
  probed: ProbedHost,
) {
  if (current.result.ok) {
    const lookup: ChangeRequestLookup = {
      kind: 'found',
      state: {
        changeRequest: current.result.changeRequest,
        changeRequestAttention: null,
        changeRequestAccount: current.provider.account(),
        ...probed,
      },
      origin,
      holder: current.repository,
    }
    return lookup
  }
  const state: OpenChangeRequestState = {
    ...NO_OPEN_CHANGE_REQUEST,
    changeRequestAttention: attention,
    ...probed,
  }
  /*
   * A fix the user must make, "no request", and a request outside the approved repository are
   * answers. An unexplained failure, or "no request" from a remote whose fork parent could not be
   * asked, failed in passing.
   */
  const code = current.result.code
  if (attention === null && code === 'unknown') {
    const lookup: ChangeRequestLookup = { kind: 'failed', state, probed, origin }
    return lookup
  }
  if (attention === null && code === 'no-change-request' && current.forkLookupFailed) {
    const lookup: ChangeRequestLookup = { kind: 'fork-failed', state, probed, origin }
    return lookup
  }
  const lookup: ChangeRequestLookup = { kind: 'answered', state }
  return lookup
}
