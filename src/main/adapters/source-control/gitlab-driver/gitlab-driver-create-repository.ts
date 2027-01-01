import { Schema } from '@shared/schema'
import type { ChangeRequestOutcome } from '@shared/types/change-request-driver'
import type {
  CreatedRepository,
  CreateRepositoryInput,
  RepositoryOwner,
  RepositoryPublishVisibility,
} from '@shared/types/repository-publish'
import {
  driverFailure,
  httpsLink,
  invalidOwnerKind,
  invalidSegmentName,
} from '../change-request-driver-support'
import type { GitlabApi } from './gitlab-api-client'
import { ok } from './gitlab-driver-context'

/* Listing repository namespaces and creating a new project on GitLab via glab api (#702 story 68). */

/** GitLab access level 30 = Developer (minimum level that can create projects in a group). */
const GITLAB_DEVELOPER_ACCESS_LEVEL = 30
const MAX_GROUPS_PER_PAGE = 100

const UserSchema = Schema.Struct({
  username: Schema.String,
  name: Schema.optionalKey(Schema.NullOr(Schema.String)),
})

const GroupsSchema = Schema.Array(
  Schema.Struct({
    id: Schema.Number,
    full_path: Schema.String,
    name: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
)

const CreatedProjectSchema = Schema.Struct({
  path: Schema.String,
  path_with_namespace: Schema.String,
  web_url: Schema.String,
  http_url_to_repo: Schema.String,
  visibility: Schema.optionalKey(Schema.NullOr(Schema.String)),
})

function ownerLabel(username: string, name: string | null | undefined) {
  const trimmed = name?.trim() ?? ''
  return trimmed === '' || trimmed.toLowerCase() === username.toLowerCase()
    ? username
    : `${username} (${trimmed})`
}

/** What GitLab applied, which an instance can change from the request; `internal` is not private. */
function createdVisibility(
  reported: string | null | undefined,
  requested: RepositoryPublishVisibility,
) {
  return reported === 'public' || reported === 'internal' || reported === 'private'
    ? reported
    : requested
}

function ownerFromFullPath(pathWithNamespace: string, fallbackOwner: string) {
  const slash = pathWithNamespace.lastIndexOf('/')
  return slash > 0 ? pathWithNamespace.slice(0, slash) : fallbackOwner
}

/** Personal namespace plus groups where the signed-in account has at least Developer access. */
export async function listGitlabRepositoryOwners(api: GitlabApi) {
  const [userReply, groupsReply] = await Promise.all([
    api.rest({ path: 'user' }, UserSchema),
    api.rest(
      {
        path: 'groups',
        query: {
          min_access_level: GITLAB_DEVELOPER_ACCESS_LEVEL,
          per_page: MAX_GROUPS_PER_PAGE,
        },
      },
      GroupsSchema,
    ),
  ])
  if (!userReply.ok) return userReply
  if (
    !groupsReply.ok &&
    (groupsReply.code === 'not-authenticated' || groupsReply.code === 'rate-limited')
  ) {
    return groupsReply
  }
  const user = userReply.value
  const personal: RepositoryOwner = {
    login: user.username,
    label: ownerLabel(user.username, user.name),
    kind: 'personal',
  }
  const groups: RepositoryOwner[] = groupsReply.ok
    ? [...groupsReply.value]
        .sort((left, right) => left.full_path.localeCompare(right.full_path))
        .map((group) => ({
          login: group.full_path,
          label: group.full_path,
          kind: 'group' as const,
          namespaceId: group.id,
        }))
    : []
  const outcome: ChangeRequestOutcome<readonly RepositoryOwner[]> = ok([personal, ...groups])
  return outcome
}

/** Creates an empty project in the personal namespace or a group on GitLab. */
export async function createGitlabRepository(api: GitlabApi, input: CreateRepositoryInput) {
  const nameFailure = invalidSegmentName('repository', input.name)
  if (nameFailure !== null) return nameFailure
  const kindFailure = invalidOwnerKind('GitLab', ['personal', 'group'], input.ownerKind)
  if (kindFailure !== null) return kindFailure
  if (input.ownerKind === 'group' && input.namespaceId === undefined) {
    return driverFailure(
      'invalid-target',
      'A GitLab group namespace ID is required to create a project in a group.',
    )
  }
  const description = input.description?.trim() ?? ''
  const reply = await api.rest(
    {
      method: 'POST',
      path: 'projects',
      body: {
        name: input.name,
        path: input.name,
        visibility: input.visibility,
        ...(input.ownerKind === 'group' && input.namespaceId !== undefined
          ? { namespace_id: input.namespaceId }
          : {}),
        ...(description === '' ? {} : { description }),
      },
    },
    CreatedProjectSchema,
  )
  if (!reply.ok) return reply
  const data = reply.value
  // The project exists now. An unusable URL is reported on the created value, not as a failure.
  const created: CreatedRepository = {
    repository: {
      provider: 'gitlab',
      host: api.host,
      owner: ownerFromFullPath(data.path_with_namespace, input.owner),
      repository: data.path,
    },
    cloneUrl: httpsLink(data.http_url_to_repo),
    webUrl: httpsLink(data.web_url),
    visibility: createdVisibility(data.visibility, input.visibility),
  }
  const outcome: ChangeRequestOutcome<CreatedRepository> = ok(created)
  return outcome
}
