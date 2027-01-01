import { Schema } from '@shared/schema'
import type { ChangeRequestOutcome } from '@shared/types/change-request-driver'
import type {
  CreatedRepository,
  CreateRepositoryInput,
  RepositoryOwner,
} from '@shared/types/repository-publish'
import { httpsLink, invalidOwnerKind, invalidSegmentName } from '../change-request-driver-support'
import { ok, type SourceSession } from './source-driver-context'
import { UserSchema } from './source-driver-schemas'

/*
 * Listing repository owners and creating a new repository on TanStack Source (#702 story 68).
 * Verified against the `src` CLI (`GET /api/v1/user`, `GET /api/v1/user/orgs`, `POST /api/v1/repos`).
 */

const OrgsSchema = Schema.Array(
  Schema.Struct({
    name: Schema.String,
    role: Schema.optionalKey(Schema.String),
  }),
)

const CreatedRepositorySchema = Schema.Struct({
  owner: Schema.String,
  name: Schema.String,
  visibility: Schema.Literals(['public', 'private']),
  cloneUrl: Schema.String,
  htmlUrl: Schema.String,
})

function ownerLabel(username: string, displayName: string | null | undefined) {
  const trimmed = displayName?.trim() ?? ''
  return trimmed === '' || trimmed.toLowerCase() === username.toLowerCase()
    ? username
    : `${username} (${trimmed})`
}

/** Personal account plus organizations for the signed-in TanStack Source user. */
export async function listSourceRepositoryOwners(session: SourceSession) {
  const [userReply, orgsReply] = await Promise.all([
    session.json({ path: '/user', schema: UserSchema }),
    session.json({ path: '/user/orgs', schema: OrgsSchema }),
  ])
  if (!userReply.ok) return userReply
  if (
    !orgsReply.ok &&
    (orgsReply.code === 'not-authenticated' || orgsReply.code === 'rate-limited')
  ) {
    return orgsReply
  }
  const user = userReply.value
  const personal: RepositoryOwner = {
    login: user.username,
    label: ownerLabel(user.username, user.displayName),
    kind: 'personal',
  }
  const orgs: RepositoryOwner[] = orgsReply.ok
    ? [...orgsReply.value]
        .filter((org) => org.name.toLowerCase() !== user.username.toLowerCase())
        .sort((left, right) => left.name.localeCompare(right.name))
        .map((org) => ({
          login: org.name,
          label: org.name,
          kind: 'organization' as const,
        }))
    : []
  const outcome: ChangeRequestOutcome<readonly RepositoryOwner[]> = ok([personal, ...orgs])
  return outcome
}

/** Creates an empty repository under the personal account or an organization on TanStack Source. */
export async function createSourceRepository(session: SourceSession, input: CreateRepositoryInput) {
  const nameFailure = invalidSegmentName('repository', input.name)
  if (nameFailure !== null) return nameFailure
  const kindFailure = invalidOwnerKind(
    'TanStack Source',
    ['personal', 'organization'],
    input.ownerKind,
  )
  if (kindFailure !== null) return kindFailure
  if (input.ownerKind === 'organization') {
    const ownerFailure = invalidSegmentName('organization', input.owner)
    if (ownerFailure !== null) return ownerFailure
  }
  const description = input.description?.trim() ?? ''
  const reply = await session.json({
    method: 'POST',
    path: '/repos',
    body: {
      ...(input.ownerKind === 'organization' ? { owner: input.owner } : {}),
      name: input.name,
      visibility: input.visibility,
      ...(description === '' ? {} : { description }),
    },
    schema: CreatedRepositorySchema,
  })
  if (!reply.ok) return reply
  const data = reply.value
  // The repository exists now. An unusable URL is reported on the created value, not as a failure.
  const created: CreatedRepository = {
    repository: {
      provider: 'tanstack-source',
      host: session.host,
      owner: data.owner,
      repository: data.name,
    },
    cloneUrl: httpsLink(data.cloneUrl),
    webUrl: httpsLink(data.htmlUrl),
    visibility: data.visibility,
  }
  const outcome: ChangeRequestOutcome<CreatedRepository> = ok(created)
  return outcome
}
