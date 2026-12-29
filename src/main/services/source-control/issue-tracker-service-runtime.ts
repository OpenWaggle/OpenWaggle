import type { IssueFailure, IssueOutcome } from '@shared/types/issue-tracker'
import {
  GITHUB_CHANGE_REQUESTS_UNAVAILABLE,
  type GithubChangeRequestsApi,
  loadGithubChangeRequests,
} from '../../adapters/source-control/github-change-requests/github-change-requests-module'
import { createLogger } from '../../logger'
import type { IssueTrackerDriver } from '../../ports/issue-tracker-driver'
import { lazyModule } from '../../utils/lazy-module'
import {
  loadGitlabIssueDriver,
  loadTanstackSourceIssueDriver,
  STANDALONE_CHANGE_REQUESTS,
  standaloneRefusal,
} from './change-request-provider-runtime'
import { liveGithubIssueDriver } from './change-request-service-runtime'
import { reportIssueNotice } from './found-issue-listener'
import {
  listIssueTrackerDrivers,
  onIssueTrackerDriverRegistryChange,
} from './issue-tracker-registry'
import type {
  IssueServiceChangeListener,
  IssueServiceReadListener,
  IssueTrackerService,
  IssueTrackerServiceOptions,
} from './issue-tracker-service'

export interface LazyIssueTrackerService {
  readonly use: <T>(
    run: (service: IssueTrackerService) => Promise<IssueOutcome<T>>,
  ) => Promise<IssueOutcome<T>>
  readonly invalidateAll: () => void
  readonly onRead: (listener: IssueServiceReadListener) => () => void
  readonly onAnyChange: (listener: IssueServiceChangeListener) => () => void
}

function unavailable() {
  const failure: IssueFailure = {
    ok: false,
    code: 'unknown',
    message: GITHUB_CHANGE_REQUESTS_UNAVAILABLE,
  }
  return failure
}

function fanOut<T>(listeners: ReadonlySet<(value: T) => void>, value: T) {
  for (const listener of [...listeners]) {
    try {
      listener(value)
    } catch {
      // Isolate listeners.
    }
  }
}

function lazyIssueTrackerService(build: () => Promise<IssueTrackerService>) {
  let current: IssueTrackerService | null = null
  const readListeners = new Set<IssueServiceReadListener>()
  const changeListeners = new Set<IssueServiceChangeListener>()
  let releaseRegistry: (() => void) | null = null

  const instance = lazyModule(async () => {
    const service = await build()
    service.onRead((read) => fanOut(readListeners, read))
    service.onAnyChange((change) => fanOut(changeListeners, change))
    releaseRegistry?.()
    releaseRegistry = onIssueTrackerDriverRegistryChange((event) => {
      if (event.kind === 'register') service.registerDriver(event.driver)
      else service.unregisterDriver(event.id)
    })
    current = service
    return service
  })

  async function forward<T>(run: (service: IssueTrackerService) => Promise<IssueOutcome<T>>) {
    let service: IssueTrackerService
    try {
      service = await instance()
    } catch (error) {
      createLogger('issue-tracker-service').warn('Could not load the issue-tracker service', {
        error: error instanceof Error ? error.message : String(error),
      })
      return unavailable()
    }
    return run(service)
  }

  const lazy: LazyIssueTrackerService = {
    use: forward,
    invalidateAll: () => current?.invalidateAll(),
    onRead: (listener) => {
      readListeners.add(listener)
      return () => {
        readListeners.delete(listener)
      }
    },
    onAnyChange: (listener) => {
      changeListeners.add(listener)
      return () => {
        changeListeners.delete(listener)
      }
    },
  }
  return lazy
}

async function liveIssueDrivers(api: GithubChangeRequestsApi) {
  const github = await liveGithubIssueDriver()
  const builtIn: readonly IssueTrackerDriver[] = [
    github,
    api.lazyTanstackSourceIssueDriver(loadTanstackSourceIssueDriver),
    api.lazyGitlabIssueDriver(loadGitlabIssueDriver),
  ]
  const external = listIssueTrackerDrivers()
  return [...builtIn, ...external]
}

function followed(service: LazyIssueTrackerService) {
  service.onRead((read) => reportIssueNotice({ kind: 'read', read }))
  service.onAnyChange((change) => {
    if (change.reason === 'read-changed') return
    reportIssueNotice({ kind: 'changed', change })
  })
  return service
}

function serviceFrom(
  options: (api: GithubChangeRequestsApi) => Promise<IssueTrackerServiceOptions>,
) {
  return followed(
    lazyIssueTrackerService(async () => {
      const api = await loadGithubChangeRequests()
      return api.createIssueTrackerService(await options(api))
    }),
  )
}

let configured: LazyIssueTrackerService | null = null

export function issueTrackerService() {
  configured ??= STANDALONE_CHANGE_REQUESTS
    ? lazyIssueTrackerService(standaloneRefusal)
    : serviceFrom(async (api) => ({ drivers: await liveIssueDrivers(api) }))
  return configured
}

export function configureIssueTrackerDrivers(
  drivers: readonly IssueTrackerDriver[] | null,
  options: { readonly ttlMs?: number } = {},
) {
  configured = drivers === null ? null : serviceFrom(async () => ({ ...options, drivers }))
}
