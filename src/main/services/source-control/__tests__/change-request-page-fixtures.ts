import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { ChangeRequestSummary } from '@shared/types/change-request-hosted'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import type { ChangeRequestDriver } from '../../../ports/change-request-driver'
import {
  type ChangeRequestPageBackend,
  type ChangeRequestPageHost,
  type ChangeRequestProjectRepository,
  projectPathOf,
} from '../change-request-page-backend'
import { createChangeRequestService } from '../change-request-service'
import { detail } from './change-request-service-fixtures'

/* A Pull requests page backend over a real change-request service with fake drivers. */

export function pageBackend(
  drivers: readonly ChangeRequestDriver[],
  options: {
    readonly hosts?: readonly ChangeRequestPageHost[]
    readonly projects?: readonly ChangeRequestProjectRepository[]
    /** How long the service caches a read; 0, the default, reads the driver every time. */
    readonly ttlMs?: number
  } = {},
) {
  const service = createChangeRequestService({ drivers, ttlMs: options.ttlMs ?? 0 })
  const backend: ChangeRequestPageBackend = {
    service: () => ({ use: (run) => run(service) }),
    access: () => ({ read: async () => DEFAULT_SETTINGS, patch: async () => undefined }),
    hosts: async () => options.hosts ?? [{ provider: 'github', host: 'github.com' }],
    projects: async () => options.projects ?? [],
    projectOf: async (repository) => projectPathOf(options.projects ?? [], repository),
  }
  return { backend, service }
}

/** A list row of `repository`. */
export function row(
  number: number,
  repository: SourceControlRepositoryIdentity,
  overrides: Partial<ChangeRequestSummary> = {},
) {
  const { owner, repository: name, host } = repository
  const summary: ChangeRequestSummary = {
    ...detail(),
    repository,
    number,
    url: `https://${host}/${owner}/${name}/pull/${String(number)}`,
    updatedAt: `2027-01-0${String(number)}T10:00:00Z`,
    labels: [],
    ...overrides,
  }
  return summary
}
