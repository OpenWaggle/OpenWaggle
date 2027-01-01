import { Schema, type SchemaType } from '@shared/schema'
import type {
  ChangeRequestHostRepositoriesInput,
  HostRepositorySummary,
} from '../../../ports/change-request-driver'
import type { GitlabApi } from './gitlab-api-client'
import { ok } from './gitlab-driver-context'

/*
 * Lists GitLab projects the signed-in account belongs to via `glab api` REST v4
 * (`GET projects?membership=true&order_by=last_activity_at&sort=desc&per_page=...`, with optional
 * `search`), supporting nested group namespaces (#702 story 67).
 */

const DEFAULT_LIMIT = 100
const MAX_LIMIT = 100

const GitlabProjectSchema = Schema.Struct({
  path_with_namespace: Schema.String,
  path: Schema.String,
  description: Schema.optionalKey(Schema.NullOr(Schema.String)),
  visibility: Schema.optionalKey(Schema.NullOr(Schema.String)),
  default_branch: Schema.optionalKey(Schema.NullOr(Schema.String)),
  last_activity_at: Schema.optionalKey(Schema.NullOr(Schema.String)),
})

const GitlabProjectsSchema = Schema.Array(GitlabProjectSchema)
type GitlabProject = SchemaType<typeof GitlabProjectSchema>

function splitNamespacePath(fullPath: string, fallbackRepo: string) {
  const segments = fullPath.split('/').filter(Boolean)
  const repository = segments.at(-1) ?? fallbackRepo
  const owner = segments.slice(0, -1).join('/')
  return owner.length > 0 && repository.length > 0 ? { owner, repository } : null
}

function toSummary(host: string, project: GitlabProject) {
  const split = splitNamespacePath(project.path_with_namespace, project.path)
  if (split === null) return null
  const description = project.description?.trim() ?? ''
  const summary: HostRepositorySummary = {
    owner: split.owner,
    repository: split.repository,
    fullName: `${split.owner}/${split.repository}`,
    description: description.length > 0 ? description : null,
    isPrivate: project.visibility !== 'public',
    defaultBranch: project.default_branch ?? null,
    updatedAt: project.last_activity_at ?? null,
    cloneUrl: `https://${host}/${split.owner}/${split.repository}.git`,
  }
  return summary
}

/** Lists accessible GitLab projects for the signed-in glab account on `api.host`. */
export async function readHostRepositories(
  api: GitlabApi,
  input: ChangeRequestHostRepositoriesInput,
) {
  const perPage = Math.min(Math.max(1, Math.trunc(input.limit ?? DEFAULT_LIMIT)), MAX_LIMIT)
  const search = input.query?.trim() ?? ''
  const reply = await api.rest(
    {
      path: 'projects',
      query: {
        membership: true,
        order_by: 'last_activity_at',
        sort: 'desc',
        per_page: perPage,
        ...(search.length === 0 ? {} : { search }),
      },
    },
    GitlabProjectsSchema,
  )
  if (!reply.ok) return reply
  const repositories: HostRepositorySummary[] = []
  for (const project of reply.value) {
    const summary = toSummary(api.host, project)
    if (summary !== null) repositories.push(summary)
  }
  return ok(repositories)
}
