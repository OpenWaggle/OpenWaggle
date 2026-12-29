import { Schema } from '@shared/schema'
import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type {
  ChangeRequestFailure,
  ChangeRequestOutcome,
  ChangeRequestRepositoryTarget,
  ChangeRequestTarget,
} from '@shared/types/change-request-driver'
import { createLogger } from '../../../logger'
import { createGitlabApi, type GlabRun } from './gitlab-api-client'
import { accessFailure, gitlabFailure } from './gitlab-api-failure'
import type { HostFields } from './gitlab-api-fields'
import { fullPathOf } from './gitlab-driver-schemas'

/* What every driver call shares: the host's `glab api` calls, and the failures a read names. */

const logger = createLogger('gitlab-change-request-driver')

export interface GitlabChangeRequestsOptions {
  /** The Host's glab runner (source-control CLI environment, 60 s timeout). */
  readonly glab: GlabRun
  /** Epoch milliseconds now, for a rate limit's retry time and a rebase's deadline. */
  readonly now?: () => number
  /** The later fields each host lacks; the driver keeps one for the life of the process. */
  readonly hostFields?: HostFields
  /** Waits between two reads of a rebase still running; tests pass one that does not wait. */
  readonly pause?: (ms: number) => Promise<void>
}

export function ok<T>(value: T) {
  const outcome: ChangeRequestOutcome<T> = { ok: true, value }
  return outcome
}

export function apiFor(
  options: GitlabChangeRequestsOptions,
  target: ChangeRequestRepositoryTarget,
) {
  return createGitlabApi(options.glab, target.repository.host, options.now, options.hostFields)
}

export function projectNotFound(repository: SourceControlRepositoryIdentity) {
  return accessFailure(
    gitlabFailure(
      'not-found',
      `GitLab at ${repository.host} has no project ${fullPathOf(repository)}, or the account cannot see it.`,
    ),
  )
}

export function mergeRequestNotFound(repository: SourceControlRepositoryIdentity, number: number) {
  return gitlabFailure(
    'no-change-request',
    `Merge request !${number} does not exist in ${fullPathOf(repository)}.`,
  )
}

/** A REST 404 on a request's own path names the request, not a bare "not found". */
export function onRequest<T extends { readonly ok: true }>(
  target: ChangeRequestTarget,
  outcome: T | ChangeRequestFailure,
) {
  return !outcome.ok && outcome.code === 'not-found'
    ? mergeRequestNotFound(target.repository, target.number)
    : outcome
}

/** The `project { mergeRequest { … } }` envelope of a read of one request. */
export function mergeRequestReply<S extends Schema.Top>(mergeRequest: S) {
  return Schema.Struct({
    project: Schema.NullOr(Schema.Struct({ mergeRequest: Schema.NullOr(mergeRequest) })),
  })
}

/** A query of one request; `declarations` declares any variable beyond `$fullPath` and `$iid`. */
export function mergeRequestQuery(selection: string, declarations = '') {
  return `query MergeRequest($fullPath: ID!, $iid: String!${declarations}) {
    project(fullPath: $fullPath) { mergeRequest(iid: $iid) { ${selection} } }
  }`
}

export function mergeRequestVariables(target: ChangeRequestTarget) {
  return { fullPath: fullPathOf(target.repository), iid: String(target.number) }
}

/** The merge request of a read, or the failure that names what is missing. */
export function mergeRequestOf<M>(
  target: ChangeRequestTarget,
  data: { readonly project: { readonly mergeRequest: M | null } | null },
) {
  if (data.project === null) return projectNotFound(target.repository)
  if (data.project.mergeRequest === null) {
    return mergeRequestNotFound(target.repository, target.number)
  }
  return ok(data.project.mergeRequest)
}

/** A driver method never throws (ADR 0098): anything that escapes becomes an `unknown` failure. */
export function guarded<A extends unknown[], T>(
  name: string,
  run: (...args: A) => Promise<ChangeRequestOutcome<T>>,
) {
  return async (...args: A) => {
    try {
      return await run(...args)
    } catch (error) {
      logger.warn('GitLab change-request call threw', {
        method: name,
        error: error instanceof Error ? error.message : String(error),
      })
      return gitlabFailure('unknown', `The GitLab driver failed in ${name}.`)
    }
  }
}
