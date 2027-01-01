import { Schema } from '@shared/schema'
import type { ChangeRequestOutcome } from '@shared/types/change-request-driver'
import type {
  CreatedRepository,
  CreateRepositoryInput,
  RepositoryOwner,
} from '@shared/types/repository-publish'
import { httpsLink, invalidOwnerKind, invalidSegmentName } from '../change-request-driver-support'
import { type GithubSession, ok } from './github-driver-context'

/* Listing repository owners and creating a new repository on GitHub (#702 story 68). */

const MAX_OWNERS_PER_PAGE = 100

const UserSchema = Schema.Struct({
  login: Schema.String,
  name: Schema.optionalKey(Schema.NullOr(Schema.String)),
})

const OrgsSchema = Schema.Array(
  Schema.Struct({
    login: Schema.String,
  }),
)

const CreatedRepositorySchema = Schema.Struct({
  name: Schema.String,
  owner: Schema.Struct({ login: Schema.String }),
  html_url: Schema.String,
  clone_url: Schema.String,
  private: Schema.Boolean,
})

function ownerLabel(login: string, name: string | null | undefined) {
  const trimmed = name?.trim() ?? ''
  return trimmed === '' || trimmed.toLowerCase() === login.toLowerCase()
    ? login
    : `${login} (${trimmed})`
}

/** Personal account plus organizations the signed-in GitHub account belongs to. */
export async function listGithubRepositoryOwners(session: GithubSession) {
  const [userReply, orgsReply] = await Promise.all([
    session.rest({ path: '/user', schema: UserSchema }),
    session.rest({
      path: '/user/orgs',
      query: { per_page: MAX_OWNERS_PER_PAGE },
      schema: OrgsSchema,
    }),
  ])
  if (!userReply.ok) return userReply
  if (
    !orgsReply.ok &&
    (orgsReply.code === 'not-authenticated' || orgsReply.code === 'rate-limited')
  ) {
    return orgsReply
  }
  const user = userReply.value.data
  const personal: RepositoryOwner = {
    login: user.login,
    label: ownerLabel(user.login, user.name),
    kind: 'personal',
  }
  const orgs: RepositoryOwner[] = orgsReply.ok
    ? [...orgsReply.value.data]
        .filter((org) => org.login.toLowerCase() !== user.login.toLowerCase())
        .sort((left, right) => left.login.localeCompare(right.login))
        .map((org) => ({
          login: org.login,
          label: org.login,
          kind: 'organization' as const,
        }))
    : []
  const outcome: ChangeRequestOutcome<readonly RepositoryOwner[]> = ok([personal, ...orgs])
  return outcome
}

/** Creates an empty repository under the personal account or an organization on GitHub. */
export async function createGithubRepository(session: GithubSession, input: CreateRepositoryInput) {
  const nameFailure = invalidSegmentName('repository', input.name)
  if (nameFailure !== null) return nameFailure
  const kindFailure = invalidOwnerKind('GitHub', ['personal', 'organization'], input.ownerKind)
  if (kindFailure !== null) return kindFailure
  if (input.ownerKind === 'organization') {
    const ownerFailure = invalidSegmentName('organization', input.owner)
    if (ownerFailure !== null) return ownerFailure
  }
  const path =
    input.ownerKind === 'organization'
      ? `/orgs/${encodeURIComponent(input.owner)}/repos`
      : '/user/repos'
  const description = input.description?.trim() ?? ''
  const reply = await session.rest({
    method: 'POST',
    path,
    body: {
      name: input.name,
      private: input.visibility === 'private',
      ...(description === '' ? {} : { description }),
    },
    schema: CreatedRepositorySchema,
  })
  if (!reply.ok) return reply
  const data = reply.value.data
  // The repository exists now. An unusable URL is reported on the created value, not as a failure.
  const created: CreatedRepository = {
    repository: {
      provider: 'github',
      host: session.host,
      owner: data.owner.login,
      repository: data.name,
    },
    cloneUrl: httpsLink(data.clone_url),
    webUrl: httpsLink(data.html_url),
    visibility: data.private ? 'private' : 'public',
  }
  const outcome: ChangeRequestOutcome<CreatedRepository> = ok(created)
  return outcome
}
