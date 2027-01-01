import { Schema, type SchemaType } from '@shared/schema'
import type {
  ChangeRequestHostRepositoriesInput,
  HostRepositorySummary,
} from '../../../ports/change-request-driver'
import { ok, type SourceSession } from './source-driver-context'
import { UserSchema } from './source-driver-schemas'

/*
 * Lists repositories on TanStack Source (#702 story 67):
 * - With a search query: `GET /api/v1/search/repos?q=...&limit=...`
 * - Without a search query: viewer (`GET /api/v1/user`) + organizations (`GET /api/v1/user/orgs`),
 *   then `GET /api/v1/repos?owner=...` per owner, merged and sorted by most recently pushed/created.
 */

const DEFAULT_LIMIT = 100
const MAX_LIMIT = 100
const OWNER_CONCURRENCY = 4

const OrgSchema = Schema.Struct({
  name: Schema.String,
})
const OrgsSchema = Schema.Array(OrgSchema)

const SourceRepoSchema = Schema.Struct({
  owner: Schema.String,
  name: Schema.String,
  description: Schema.optionalKey(Schema.NullOr(Schema.String)),
  visibility: Schema.String,
  defaultBranch: Schema.optionalKey(Schema.NullOr(Schema.String)),
  pushedAt: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  createdAt: Schema.optionalKey(Schema.NullOr(Schema.Number)),
})
type SourceRepo = SchemaType<typeof SourceRepoSchema>

const OwnerReposSchema = Schema.Array(SourceRepoSchema)

const SearchReposReplySchema = Schema.Struct({
  items: Schema.Array(SourceRepoSchema),
  next: Schema.NullOr(Schema.String),
})

function epochToIso(timestamp: number | null | undefined) {
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp <= 0) return null
  return new Date(timestamp).toISOString()
}

function toSummary(host: string, repo: SourceRepo) {
  const description = repo.description?.trim() ?? ''
  const summary: HostRepositorySummary = {
    owner: repo.owner,
    repository: repo.name,
    fullName: `${repo.owner}/${repo.name}`,
    description: description.length > 0 ? description : null,
    isPrivate: repo.visibility !== 'public',
    defaultBranch: repo.defaultBranch ?? null,
    updatedAt: epochToIso(repo.pushedAt ?? repo.createdAt ?? null),
    cloneUrl: `https://${host}/@${repo.owner}/${repo.name}.git`,
  }
  return summary
}

function dedupeAndSort(items: readonly HostRepositorySummary[], limit: number) {
  const seen = new Set<string>()
  const unique: HostRepositorySummary[] = []
  for (const item of items) {
    const key = item.fullName.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(item)
  }
  unique.sort((left, right) => (right.updatedAt ?? '').localeCompare(left.updatedAt ?? ''))
  return unique.slice(0, limit)
}

async function collectOwnersRepositories(session: SourceSession, owners: readonly string[]) {
  const collected: HostRepositorySummary[] = []
  for (let start = 0; start < owners.length; start += OWNER_CONCURRENCY) {
    const batch = owners.slice(start, start + OWNER_CONCURRENCY)
    const answers = await Promise.all(
      batch.map((owner) =>
        session.json({
          path: '/repos',
          query: { owner },
          schema: OwnerReposSchema,
        }),
      ),
    )
    for (const [index, answer] of answers.entries()) {
      if (!answer.ok) {
        if (start === 0 && index === 0) return answer
        continue
      }
      for (const repo of answer.value) collected.push(toSummary(session.host, repo))
    }
  }
  return ok(collected)
}

/** Lists repositories accessible to the signed-in account on TanStack Source. */
export async function readHostRepositories(
  session: SourceSession,
  input: ChangeRequestHostRepositoriesInput,
) {
  const limit = Math.min(Math.max(1, Math.trunc(input.limit ?? DEFAULT_LIMIT)), MAX_LIMIT)
  const query = input.query?.trim() ?? ''
  if (query.length > 0) {
    const searchReply = await session.json({
      path: '/search/repos',
      query: { q: query, limit },
      schema: SearchReposReplySchema,
    })
    if (!searchReply.ok) return searchReply
    const mapped = searchReply.value.items.map((repo) => toSummary(session.host, repo))
    return ok(dedupeAndSort(mapped, limit))
  }

  const [viewerReply, orgsReply] = await Promise.all([
    session.json({ path: '/user', schema: UserSchema }),
    session.json({ path: '/user/orgs', schema: OrgsSchema }),
  ])
  if (!viewerReply.ok) return viewerReply
  const orgNames = orgsReply.ok
    ? orgsReply.value.map((org) => org.name).filter((name) => name.trim().length > 0)
    : []
  const owners = [...new Set([viewerReply.value.username, ...orgNames])]
  const collected = await collectOwnersRepositories(session, owners)
  if (!collected.ok) return collected
  return ok(dedupeAndSort(collected.value, limit))
}
