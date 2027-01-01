import { Schema, type SchemaType } from '@shared/schema'
import type {
  ChangeRequestHostRepositoriesInput,
  HostRepositorySummary,
} from '../../../ports/change-request-driver'
import { type GithubSession, ok } from './github-driver-context'
import { nodesOf } from './github-driver-schemas'

/*
 * Lists repositories accessible to the signed-in GitHub viewer (own, collaborator, and
 * organization memberships, ordered by UPDATED_AT DESC), with search support for both
 * `owner/repo` lookups and scoped viewer/organization queries when the viewer has more than one
 * page of repositories (#702 story 67).
 */

const DEFAULT_LIMIT = 100
const MAX_LIMIT = 100
const MAX_ORG_QUALIFIERS = 20
const SEARCH_LIMIT = 50

const RepoNodeSchema = Schema.Struct({
  name: Schema.String,
  nameWithOwner: Schema.String,
  owner: Schema.Struct({ login: Schema.String }),
  description: Schema.NullOr(Schema.String),
  isPrivate: Schema.Boolean,
  updatedAt: Schema.String,
  defaultBranchRef: Schema.NullOr(Schema.Struct({ name: Schema.String })),
})
type RepoNode = SchemaType<typeof RepoNodeSchema>

const ViewerRepositoriesReply = Schema.Struct({
  viewer: Schema.Struct({
    login: Schema.String,
    organizations: Schema.optionalKey(
      Schema.NullOr(
        Schema.Struct({
          nodes: Schema.NullOr(
            Schema.Array(Schema.NullOr(Schema.Struct({ login: Schema.String }))),
          ),
        }),
      ),
    ),
    repositories: Schema.Struct({
      pageInfo: Schema.Struct({ hasNextPage: Schema.Boolean }),
      nodes: Schema.NullOr(Schema.Array(Schema.NullOr(RepoNodeSchema))),
    }),
  }),
})

const SearchNodeSchema = Schema.Union([
  RepoNodeSchema,
  Schema.Struct({ __typename: Schema.String }),
])

const SearchRepositoriesReply = Schema.Struct({
  search: Schema.Struct({
    nodes: Schema.NullOr(Schema.Array(Schema.NullOr(SearchNodeSchema))),
  }),
})

const REPO_FIELDS = `
  name
  nameWithOwner
  owner { login }
  description
  isPrivate
  updatedAt
  defaultBranchRef { name }
`

function toSummary(host: string, node: RepoNode) {
  const description = node.description?.trim() ?? ''
  const summary: HostRepositorySummary = {
    owner: node.owner.login,
    repository: node.name,
    fullName: node.nameWithOwner,
    description: description.length > 0 ? description : null,
    isPrivate: node.isPrivate,
    defaultBranch: node.defaultBranchRef?.name ?? null,
    updatedAt: node.updatedAt,
    cloneUrl: `https://${host}/${node.owner.login}/${node.name}.git`,
  }
  return summary
}

function isRepoNode(node: SchemaType<typeof SearchNodeSchema>): node is RepoNode {
  return 'nameWithOwner' in node
}

function matchesQuery(item: HostRepositorySummary, lowerQuery: string) {
  return (
    item.fullName.toLowerCase().includes(lowerQuery) ||
    (item.description?.toLowerCase().includes(lowerQuery) ?? false)
  )
}

function sanitizeSearchTerm(raw: string) {
  return raw.replaceAll('"', '').replace(/\s+/gu, ' ').trim()
}

function mergeRepositories(
  primary: readonly HostRepositorySummary[],
  secondary: readonly HostRepositorySummary[],
  limit: number,
) {
  const seen = new Set<string>()
  const merged: HostRepositorySummary[] = []
  for (const item of [...primary, ...secondary]) {
    const key = item.fullName.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(item)
  }
  merged.sort((left, right) => (right.updatedAt ?? '').localeCompare(left.updatedAt ?? ''))
  return merged.slice(0, limit)
}

/** Lists repositories accessible to the viewer on `input.target.host`. */
export async function readHostRepositories(
  session: GithubSession,
  input: ChangeRequestHostRepositoriesInput,
) {
  const limit = Math.min(Math.max(1, Math.trunc(input.limit ?? DEFAULT_LIMIT)), MAX_LIMIT)
  const query = sanitizeSearchTerm(input.query ?? '')
  const reply = await session.query({
    name: 'ViewerRepositories',
    query: `query ViewerRepositories($first: Int!) {
      viewer {
        login
        organizations(first: ${MAX_ORG_QUALIFIERS}) { nodes { login } }
        repositories(
          first: $first
          affiliations: [OWNER, COLLABORATOR, ORGANIZATION_MEMBER]
          ownerAffiliations: [OWNER, COLLABORATOR, ORGANIZATION_MEMBER]
          orderBy: { field: UPDATED_AT, direction: DESC }
        ) {
          pageInfo { hasNextPage }
          nodes { ${REPO_FIELDS} }
        }
      }
    }`,
    variables: { first: MAX_LIMIT },
    schema: ViewerRepositoriesReply,
  })
  if (!reply.ok) return reply
  const { viewer } = reply.value
  const viewerRepos = nodesOf(viewer.repositories).map((node) => toSummary(session.host, node))
  if (query.length === 0) return ok(viewerRepos.slice(0, limit))

  const lowerQuery = query.toLowerCase()
  const filteredViewer = viewerRepos.filter((item) => matchesQuery(item, lowerQuery))
  const needsSearch = query.includes('/') || viewer.repositories.pageInfo.hasNextPage
  if (!needsSearch) return ok(filteredViewer.slice(0, limit))

  const orgLogins = (viewer.organizations?.nodes ?? [])
    .flatMap((org) => (org === null ? [] : [org.login]))
    .slice(0, MAX_ORG_QUALIFIERS)
  const scopeQualifiers = [`user:${viewer.login}`, ...orgLogins.map((org) => `org:${org}`)].join(
    ' ',
  )
  const searchQueryText = query.includes('/')
    ? `${query} in:name fork:true sort:updated-desc`
    : `${query} in:name,description fork:true ${scopeQualifiers} sort:updated-desc`

  const searchReply = await session.query({
    name: 'SearchRepositories',
    query: `query SearchRepositories($q: String!, $first: Int!) {
      search(query: $q, type: REPOSITORY, first: $first) {
        nodes { __typename ... on Repository { ${REPO_FIELDS} } }
      }
    }`,
    variables: { q: searchQueryText, first: Math.min(limit, SEARCH_LIMIT) },
    schema: SearchRepositoriesReply,
  })
  if (!searchReply.ok) return ok(filteredViewer.slice(0, limit))
  const searched = (searchReply.value.search.nodes ?? [])
    .filter((node): node is RepoNode => node !== null && isRepoNode(node))
    .map((node) => toSummary(session.host, node))
  return ok(mergeRepositories(filteredViewer, searched, limit))
}
