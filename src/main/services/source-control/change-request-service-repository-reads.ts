import type {
  ChangeRequestHostTarget,
  ChangeRequestListFilterName,
  ChangeRequestListFilters,
  ChangeRequestOutcome,
  ChangeRequestRepositoryTarget,
} from '@shared/types/change-request-driver'
import type { RepositoryOwner } from '@shared/types/repository-publish'
import type {
  ChangeRequestPage,
  ChangeRequestSummary,
  ChangeRequestViewer,
} from '@shared/types/change-request-hosted'
import type {
  ChangeRequestDriver,
  ChangeRequestForkParent,
  ChangeRequestHostListInput,
  ChangeRequestHostRepositoriesInput,
  ChangeRequestListInput,
  HostRepositorySummary,
} from '../../ports/change-request-driver'
import type { ForkChangeRequestHead } from '../../ports/source-control-provider'
import { CHANGE_REQUEST_LIST_LIMIT } from './change-request-list-limit'
import type { ChangeRequestReadOptions } from './change-request-service-cache'
import {
  type ChangeRequestServiceCore,
  changeRequestVersion,
  hostListScope,
  isPrepared,
  readThrough,
  repositoryListScope,
  repositoryScope,
  sectionKey,
} from './change-request-service-core'
import {
  type ChangeRequestCapabilityFlag,
  unsupportedFailure,
} from './change-request-service-registry'

/*
 * The service's reads of a repository or a whole host: the viewer, lists, the default branch and
 * fork lookups. Lists are dropped by a write to any request in them.
 */

interface RepositorySectionSpec<T> {
  readonly section: string
  readonly operation: string
  readonly flag: ChangeRequestCapabilityFlag | null
  readonly call: (
    driver: ChangeRequestDriver,
    target: ChangeRequestRepositoryTarget,
  ) => Promise<ChangeRequestOutcome<T>> | undefined
}

function repositorySection<T>(core: ChangeRequestServiceCore, spec: RepositorySectionSpec<T>) {
  const cache = core.sectionCache<T>()
  return (target: ChangeRequestRepositoryTarget, options: ChangeRequestReadOptions = {}) => {
    const prepared = core.prepareRepository(target, spec.operation, spec.flag)
    if (!isPrepared(prepared)) return Promise.resolve<ChangeRequestOutcome<T>>(prepared)
    const scope = repositoryScope(target.repository)
    return readThrough(cache, prepared, target, {
      key: sectionKey(scope, spec.section),
      scope,
      options,
      load: () =>
        core.invoke(prepared, target.repository.host, spec.operation, (driver) =>
          spec.call(driver, target),
        ),
      onChanged: () => undefined,
    })
  }
}

function listLimit(limit: number) {
  return Math.min(Math.max(1, Math.trunc(limit)), CHANGE_REQUEST_LIST_LIMIT)
}

const DEFAULT_HOST_REPOSITORIES_LIMIT = 100

function hostRepositories(core: ChangeRequestServiceCore) {
  const cache = core.sectionCache<readonly HostRepositorySummary[]>()
  const operation = 'list repositories'
  return (input: ChangeRequestHostRepositoriesInput, options: ChangeRequestReadOptions = {}) => {
    const { provider, host } = input.target
    const prepared = core.prepare(provider, host, operation, 'hostRepositoryList')
    if (!isPrepared(prepared)) {
      return Promise.resolve<ChangeRequestOutcome<readonly HostRepositorySummary[]>>(prepared)
    }
    const query = input.query?.trim() ?? ''
    const limit = listLimit(input.limit ?? DEFAULT_HOST_REPOSITORIES_LIMIT)
    const bounded: ChangeRequestHostRepositoriesInput = {
      target: input.target,
      ...(query.length === 0 ? {} : { query }),
      limit,
    }
    const scope = hostListScope(provider, host)
    return readThrough(cache, prepared, null, {
      key: sectionKey(scope, 'repositories', [query.toLowerCase(), limit]),
      scope,
      options,
      load: () =>
        core.invoke(prepared, host, operation, (driver) => driver.listRepositories?.(bounded)),
      onChanged: () => undefined,
    })
  }
}

function repositoryList(core: ChangeRequestServiceCore) {
  const cache = core.sectionCache<ChangeRequestPage>()
  const operation = 'list change requests'
  return (input: ChangeRequestListInput, options: ChangeRequestReadOptions = {}) => {
    const { repository } = input.target
    const prepared = core.prepareRepository(input.target, operation, null)
    if (!isPrepared(prepared)) {
      return Promise.resolve<ChangeRequestOutcome<ChangeRequestPage>>(prepared)
    }
    if (!prepared.capabilities.listStates.includes(input.state)) {
      return Promise.resolve<ChangeRequestOutcome<ChangeRequestPage>>(
        unsupportedFailure(repository.host, `list ${input.state} change requests`),
      )
    }
    const bounded: ChangeRequestListInput = { ...input, limit: listLimit(input.limit) }
    const scope = repositoryListScope(repository)
    return readThrough(cache, prepared, input.target, {
      key: sectionKey(scope, 'list', [bounded.state, bounded.limit, bounded.cursor ?? null]),
      scope,
      options,
      load: () =>
        core.invoke(prepared, repository.host, operation, (driver) => driver.list(bounded)),
      onChanged: () => undefined,
    })
  }
}

/** The filters a driver applies itself, or null for none; the caller applies the rest. */
function supportedFilters(
  filters: ChangeRequestListFilters | undefined,
  supported: readonly ChangeRequestListFilterName[],
) {
  if (filters === undefined) return null
  const kept: { -readonly [K in keyof ChangeRequestListFilters]: ChangeRequestListFilters[K] } = {}
  if (supported.includes('repositories') && filters.repositories !== undefined) {
    kept.repositories = filters.repositories
  }
  if (supported.includes('draft') && filters.draft !== undefined) kept.draft = filters.draft
  if (supported.includes('labels') && filters.labels !== undefined) kept.labels = filters.labels
  if (supported.includes('author') && filters.author !== undefined) kept.author = filters.author
  if (supported.includes('checks') && filters.checks !== undefined) kept.checks = filters.checks
  return Object.keys(kept).length === 0 ? null : kept
}

function hostList(core: ChangeRequestServiceCore) {
  const cache = core.sectionCache<ChangeRequestPage>()
  const operation = 'list change requests across the host'
  return (input: ChangeRequestHostListInput, options: ChangeRequestReadOptions = {}) => {
    const { provider, host } = input.target
    const prepared = core.prepare(provider, host, operation, 'hostWideList')
    if (!isPrepared(prepared)) {
      return Promise.resolve<ChangeRequestOutcome<ChangeRequestPage>>(prepared)
    }
    if (!prepared.capabilities.listStates.includes(input.state)) {
      return Promise.resolve<ChangeRequestOutcome<ChangeRequestPage>>(
        unsupportedFailure(host, `list ${input.state} change requests`),
      )
    }
    const filters = supportedFilters(input.filters, prepared.capabilities.hostListFilters)
    const bounded: ChangeRequestHostListInput = {
      target: input.target,
      involvement: input.involvement,
      state: input.state,
      limit: listLimit(input.limit),
      ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
      ...(filters === null ? {} : { filters }),
    }
    const scope = hostListScope(provider, host)
    const parameters = [
      bounded.involvement,
      bounded.state,
      bounded.limit,
      bounded.cursor ?? null,
      filters === null ? null : JSON.stringify(filters),
    ]
    return readThrough(cache, prepared, null, {
      key: sectionKey(scope, 'involving-viewer', parameters),
      scope,
      options,
      load: () =>
        core.invoke(prepared, host, operation, (driver) => driver.listInvolvingViewer?.(bounded)),
      onChanged: () => undefined,
    })
  }
}

/**
 * The request of one of the repository's branches. Kept with the repository's lists, so creating
 * or changing any of its requests drops it. Only a request that exists is kept: a branch with no
 * request answers a failure, which is never cached, so each status read of it asks the host once,
 * as `gh pr view` did.
 */
function branchLookup(core: ChangeRequestServiceCore) {
  const cache = core.sectionCache<ChangeRequestSummary>(changeRequestVersion)
  const operation = "look up a branch's change request"
  return (
    target: ChangeRequestRepositoryTarget,
    ref: string,
    options: ChangeRequestReadOptions = {},
  ) => {
    const prepared = core.prepareRepository(target, operation, 'branchLookup')
    if (!isPrepared(prepared)) {
      return Promise.resolve<ChangeRequestOutcome<ChangeRequestSummary>>(prepared)
    }
    const scope = repositoryListScope(target.repository)
    return readThrough(cache, prepared, target, {
      key: sectionKey(scope, 'branch', [ref]),
      scope,
      options,
      load: async () => {
        const outcome = await core.invoke(prepared, target.repository.host, operation, (driver) =>
          driver.findForBranch?.(target, ref),
        )
        if (outcome.ok) core.reportRead({ kind: 'summary', value: outcome.value })
        return outcome
      },
      onChanged: () => undefined,
    })
  }
}

export function createChangeRequestRepositoryReads(core: ChangeRequestServiceCore) {
  return {
    viewer: repositorySection<ChangeRequestViewer>(core, {
      section: 'viewer',
      operation: 'read the signed-in account',
      flag: null,
      call: (driver, target) => driver.viewer(target),
    }),
    list: repositoryList(core),
    /** `hostWideList`: the requests that involve the viewer on a whole host. */
    listInvolvingViewer: hostList(core),
    /** Repositories accessible to the signed-in account on one host. */
    listRepositories: hostRepositories(core),
    defaultBranch: repositorySection<string>(core, {
      section: 'default-branch',
      operation: 'read the default branch',
      flag: 'defaultBranch',
      call: (driver, target) => driver.defaultBranch?.(target),
    }),
    /** `branchLookup`: the request of a branch of this repository, open or the latest. */
    findForBranch: branchLookup(core),
    forkParent: repositorySection<ChangeRequestForkParent>(core, {
      section: 'fork-parent',
      operation: 'look up the repository a fork came from',
      flag: 'forkLookups',
      call: (driver, target) => driver.forkParent?.(target),
    }),
    /** Not cached: it backs creation, which must see a request opened a moment ago. */
    findForForkHead: (target: ChangeRequestRepositoryTarget, head: ForkChangeRequestHead) => {
      const operation = 'look up change requests from a fork'
      const prepared = core.prepareRepository(target, operation, 'forkLookups')
      if (!isPrepared(prepared)) {
        return Promise.resolve<ChangeRequestOutcome<ChangeRequestSummary>>(prepared)
      }
      return core
        .invoke(prepared, target.repository.host, operation, (driver) =>
          driver.findForForkHead?.(target, head),
        )
        .then((outcome) => {
          if (outcome.ok) core.reportRead({ kind: 'summary', value: outcome.value })
          return outcome
        })
    },
    /** `createRepository`: accounts and organizations/groups where the viewer can create a repository. */
    listRepositoryOwners: (target: ChangeRequestHostTarget) => {
      const operation = 'list accounts for creating a repository'
      const prepared = core.prepare(target.provider, target.host, operation, 'createRepository')
      if (!isPrepared(prepared)) {
        return Promise.resolve<ChangeRequestOutcome<readonly RepositoryOwner[]>>(prepared)
      }
      return core.invoke(prepared, target.host, operation, (driver) =>
        driver.listRepositoryOwners?.(target),
      )
    },
  }
}
