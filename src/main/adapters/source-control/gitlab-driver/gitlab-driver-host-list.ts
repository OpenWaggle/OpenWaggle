import { Schema } from '@shared/schema'
import type {
  ChangeRequestFailure,
  ChangeRequestListFilters,
} from '@shared/types/change-request-driver'
import type {
  ChangeRequestInvolvement,
  ChangeRequestPage,
} from '@shared/types/change-request-hosted'
import type { JsonValue } from '@shared/types/json'
import type { ChangeRequestHostListInput } from '../../../ports/change-request-driver'
import type { GitlabApi } from './gitlab-api-client'
import { gitlabFailure, glabSignedOut } from './gitlab-api-failure'
import { ok } from './gitlab-driver-context'
import {
  type HostListStream,
  mergeStreams,
  readListCursor,
  writeListCursor,
} from './gitlab-driver-host-list-merge'
import { SUMMARY, SummarySchema, toSummary } from './gitlab-driver-merge-request'
import { LIST_STATES, pageSize } from './gitlab-driver-reads'
import { PageInfoSchema, repositoryOfPath } from './gitlab-driver-schemas'

/*
 * The requests that involve the signed-in person anywhere on the host, from `currentUser`'s own
 * lists, newest-updated first:
 * - `authored`: authoredMergeRequests; `assigned`: assignedMergeRequests;
 * - `mine`: authoredMergeRequests with `includeAssigned`, one call;
 * - `review-requested`: reviewRequestedMergeRequests whose review by the person is still due
 *   (UNREVIEWED, REVIEW_STARTED, UNAPPROVED: GitLab sets UNAPPROVED when new commits reset an
 *   approval), one call;
 * - `involved`: `mine` and every request that has the person as reviewer, in any review state,
 *   merged, two calls. GitLab cannot list the requests that only mention the person or that they
 *   only commented on, so "involved" leaves those out; GitHub's `involves:@me` has them.
 *
 * `reviewStates` came in GitLab 17.0 and its `REVIEW_STARTED` value in 17.3, `labelName` (in
 * place of `labels`) in 17.2 and `includeAssigned` in 17.11, read from each tag's resolvers,
 * enums and GraphQL reference. An older self-managed host answers a GraphQL error naming the
 * argument, as missing or, for `reviewStates` from 17.0 to 17.2, as having an invalid value; the
 * list is then asked again without it, and the host is remembered so later lists skip it. Without
 * `includeAssigned` "mine" is the authored requests only; without `reviewStates` "review-requested"
 * is every request that names the person as reviewer, reviewed or not; without `labelName` the Host
 * applies the label filter to the rows. Draft and labels are the filters GitLab applies here;
 * `currentUser`'s lists take no author for authored requests, one project at most and no pipeline
 * status, so the Host applies those filters.
 */

/** An argument an older host may not know. */
type OptionalArgument = 'includeAssigned' | 'reviewStates' | 'labelName'

const OPTIONAL_ARGUMENTS: readonly OptionalArgument[] = [
  'includeAssigned',
  'reviewStates',
  'labelName',
]

/** Per host, the arguments it answered a schema error for. */
export type HostListForms = Map<string, Set<OptionalArgument>>

export function createHostListForms() {
  const forms: HostListForms = new Map()
  return forms
}

interface StreamSpec {
  readonly field: string
  readonly argument?: OptionalArgument
}

const MINE: StreamSpec = { field: 'authoredMergeRequests', argument: 'includeAssigned' }

const INVOLVEMENT_STREAMS: Readonly<Record<ChangeRequestInvolvement, readonly StreamSpec[]>> = {
  authored: [{ field: 'authoredMergeRequests' }],
  assigned: [{ field: 'assignedMergeRequests' }],
  mine: [MINE],
  'review-requested': [{ field: 'reviewRequestedMergeRequests', argument: 'reviewStates' }],
  involved: [MINE, { field: 'reviewRequestedMergeRequests' }],
}

const ARGUMENT_TEXT: Readonly<Record<OptionalArgument, string>> = {
  includeAssigned: 'includeAssigned: true',
  reviewStates: 'reviewStates: [UNREVIEWED, REVIEW_STARTED, UNAPPROVED]',
  labelName: 'labelName: $labels',
}

const RowSchema = Schema.Struct({
  ...SummarySchema.fields,
  project: Schema.Struct({ fullPath: Schema.String }),
})

const ListReply = Schema.Struct({
  currentUser: Schema.NullOr(
    Schema.Struct({
      list: Schema.NullOr(
        Schema.Struct({
          count: Schema.optionalKey(Schema.NullOr(Schema.Number)),
          pageInfo: PageInfoSchema,
          edges: Schema.NullOr(
            Schema.Array(
              Schema.NullOr(
                Schema.Struct({ cursor: Schema.String, node: Schema.NullOr(RowSchema) }),
              ),
            ),
          ),
        }),
      ),
    }),
  ),
})

function queryOf(
  spec: StreamSpec,
  sent: readonly OptionalArgument[],
  filters: ChangeRequestListFilters,
) {
  // GraphQL refuses a declared variable the query does not use, so each is declared with its use.
  const declarations = ['$state: MergeRequestState', '$first: Int!', '$after: String']
  const parts = ['state: $state', 'sort: UPDATED_DESC', 'first: $first', 'after: $after']
  if (filters.draft !== undefined) {
    declarations.push('$draft: Boolean')
    parts.push('draft: $draft')
  }
  if (sent.includes('labelName')) declarations.push('$labels: [String]')
  for (const argument of sent) parts.push(ARGUMENT_TEXT[argument])
  return `query InvolvingViewer(${declarations.join(', ')}) {
  currentUser {
    list: ${spec.field}(${parts.join(', ')}) {
      count pageInfo { hasNextPage endCursor }
      edges { cursor node { ${SUMMARY} project { fullPath } } }
    }
  }
}`
}

function variablesOf(
  input: ChangeRequestHostListInput,
  after: string | null,
  sent: readonly OptionalArgument[],
) {
  const filters = input.filters ?? {}
  const variables: Record<string, JsonValue> = {
    state: LIST_STATES[input.state],
    first: pageSize(input.limit),
    after,
  }
  if (filters.draft !== undefined) variables.draft = filters.draft
  if (sent.includes('labelName')) variables.labels = [...(filters.labels ?? [])]
  return variables
}

/** The optional arguments one stream sends to this host. */
function argumentsFor(
  spec: StreamSpec,
  filters: ChangeRequestListFilters,
  skipped: ReadonlySet<OptionalArgument>,
) {
  const wanted: OptionalArgument[] = []
  if (spec.argument !== undefined) wanted.push(spec.argument)
  if (filters.labels !== undefined && filters.labels.length > 0) wanted.push('labelName')
  return wanted.filter((argument) => !skipped.has(argument))
}

/**
 * The argument a GraphQL schema error refuses, when it is one this list may drop. GitLab says
 * "Field 'list' doesn't accept argument 'includeAssigned'" for an unknown argument and "Argument
 * 'reviewStates' on Field 'list' has an invalid value" for an enum value it lacks; a "Did you
 * mean" hint names another argument in backquotes, which does not match.
 */
function refusedArgument(failure: ChangeRequestFailure, sent: readonly OptionalArgument[]) {
  if (failure.code !== 'unknown') return null
  return sent.find((argument) => failure.message.includes(`rgument '${argument}'`)) ?? null
}

interface StreamRead {
  readonly api: GitlabApi
  readonly forms: HostListForms
  readonly input: ChangeRequestHostListInput
  readonly after: string | null
}

async function readStream(spec: StreamSpec, read: StreamRead) {
  const { api, forms, input } = read
  const filters = input.filters ?? {}
  const hostKey = api.host.toLowerCase()
  const skipped = forms.get(hostKey) ?? new Set<OptionalArgument>()
  // Each pass drops at most one argument, so the loop runs at most once per optional argument.
  for (let pass = 0; pass <= OPTIONAL_ARGUMENTS.length; pass += 1) {
    const sent = argumentsFor(spec, filters, skipped)
    const reply = await api.graphql({
      query: queryOf(spec, sent, filters),
      variables: variablesOf(input, read.after, sent),
      schema: ListReply,
    })
    if (reply.ok) return streamPage(api.host, reply.value)
    const refused = refusedArgument(reply, sent)
    if (refused === null) return reply
    skipped.add(refused)
    forms.set(hostKey, skipped)
  }
  return gitlabFailure('unknown', `GitLab at ${api.host} refused every form of the list.`)
}

function streamPage(host: string, value: typeof ListReply.Type) {
  if (value.currentUser === null) return glabSignedOut(host)
  const list = value.currentUser.list
  const edges = (list?.edges ?? []).flatMap((edge) => {
    const node = edge?.node ?? null
    const repository = node === null ? null : repositoryOfPath(host, node.project.fullPath)
    if (edge === null || node === null || repository === null) return []
    return [{ cursor: edge.cursor, summary: toSummary(repository, node) }]
  })
  const stream: HostListStream = {
    edges,
    endCursor: list?.pageInfo.endCursor ?? null,
    hasNextPage: list?.pageInfo.hasNextPage === true,
    count: list?.count ?? null,
  }
  return ok(stream)
}

export async function readInvolvingViewer(
  api: GitlabApi,
  forms: HostListForms,
  input: ChangeRequestHostListInput,
) {
  const specs = INVOLVEMENT_STREAMS[input.involvement]
  const positions = readListCursor(input.cursor, specs.length)
  if (positions === null) {
    return gitlabFailure('invalid-target', 'The list cursor is not one this list gave out.')
  }
  const streams: (HostListStream | null)[] = []
  for (const [index, spec] of specs.entries()) {
    const position = positions[index]
    if (position === undefined || position.done) {
      streams.push(null)
      continue
    }
    const read = await readStream(spec, { api, forms, input, after: position.after })
    if (!read.ok) return read
    streams.push(read.value)
  }
  const merged = mergeStreams(streams, positions, pageSize(input.limit))
  // One list's count is the answer's; two lists overlap, so their sum is not.
  const total = specs.length === 1 ? (streams[0]?.count ?? null) : null
  const page: ChangeRequestPage = {
    items: merged.items,
    nextCursor: writeListCursor(merged.positions),
    ...(total === null ? {} : { totalCount: total }),
  }
  return ok(page)
}
