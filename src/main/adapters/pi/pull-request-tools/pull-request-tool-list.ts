import type { PullRequestToolEnv } from './pull-request-tool-context'
import { answered, fitted, PULL_REQUEST_SECTIONS_BYTES } from './pull-request-tool-result'
import { summaryRow } from './pull-request-tool-sections'
import { resolveRepository } from './pull-request-tool-target'
import type { PullRequestListParameters } from './pull-request-tools-parameters'

/*
 * `pull_request_list`: one repository's requests by state, or, with `involving`, the requests of
 * the signed-in account across the remote's host where the driver can (`listInvolvingViewer`).
 */

const DEFAULT_LIMIT = 30

/** What to ask for when rows of the page were left out: a limit whose page fits. */
function cutNote(omitted: number, kept: number, cursor: string | undefined) {
  const sameCursor = cursor === undefined ? '' : ' and the same cursor'
  return `${String(omitted)} requests of this page were left out to keep the answer under 32 KB. Ask again with limit ${String(kept)}${sameCursor}, and page on from that answer.`
}

export async function listPullRequests(env: PullRequestToolEnv, params: PullRequestListParameters) {
  const repository = await resolveRepository(env, params.repository)
  if (!repository.ok) return repository
  const state = params.state ?? 'open'
  const limit = params.limit ?? DEFAULT_LIMIT
  const cursor = params.cursor === undefined ? {} : { cursor: params.cursor }
  const { involving } = params
  const page = await env.service((service) =>
    involving === undefined
      ? service.list({
          target: { repository: repository.value, workingPath: env.workingPath },
          state,
          limit,
          ...cursor,
        })
      : service.listInvolvingViewer({
          target: {
            provider: repository.value.provider,
            host: repository.value.host,
            workingPath: env.workingPath,
          },
          involvement: involving,
          state,
          limit,
          ...cursor,
        }),
  )
  if (!page.ok) return page
  const rows = page.value.items.map((item) => summaryRow(item, involving !== undefined))
  const { kept, omitted } = fitted(rows, PULL_REQUEST_SECTIONS_BYTES)
  return answered({
    ...(involving === undefined
      ? { repository: `${repository.value.owner}/${repository.value.repository}` }
      : { host: repository.value.host, involving }),
    provider: repository.value.provider,
    state,
    requests: kept,
    // A cursor would page past the rows left out, so it comes only with the whole page.
    ...(omitted > 0
      ? { cut: cutNote(omitted, kept.length, params.cursor) }
      : { nextCursor: page.value.nextCursor }),
  })
}
