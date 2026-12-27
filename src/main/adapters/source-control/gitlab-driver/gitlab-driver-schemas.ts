import { Schema, type SchemaType } from '@shared/schema'
import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { ChangeRequestActor, ChangeRequestLabel } from '@shared/types/change-request-hosted'
import { httpsLink } from '../change-request-driver-support'

/* Decoding schemas, GraphQL selections and small mappings several GitLab reads share. */

export const PAGE_INFO = 'pageInfo { hasNextPage endCursor }'

export const PageInfoSchema = Schema.Struct({
  hasNextPage: Schema.Boolean,
  endCursor: Schema.NullOr(Schema.String),
})

/** A connection's nodes; GitLab sends null for a list it withheld. */
export function connectionSchema<S extends Schema.Top>(node: S) {
  return Schema.Struct({ nodes: Schema.NullOr(Schema.Array(Schema.NullOr(node))) })
}

export function nodesOf<T>(connection: { readonly nodes: readonly (T | null)[] | null } | null) {
  return (connection?.nodes ?? []).flatMap((node) => (node === null ? [] : [node]))
}

export const ACTOR = 'username name avatarUrl bot'

export const ActorSchema = Schema.Struct({
  username: Schema.String,
  name: Schema.optionalKey(Schema.NullOr(Schema.String)),
  avatarUrl: Schema.optionalKey(Schema.NullOr(Schema.String)),
  bot: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
})

export type GitlabActor = SchemaType<typeof ActorSchema>

/**
 * An address GitLab gave, whole: a path on the host (an uploaded avatar, a job) gets the host, and
 * any other address is kept only when it is `https:`. The window hands a link to the operating
 * system, so a `javascript:` or `file:` address GitLab passed on must not reach it.
 */
export function absoluteUrl(host: string, url: string | null | undefined) {
  if (url === null || url === undefined) return null
  return url.startsWith('/') && !url.startsWith('//') ? `https://${host}${url}` : httpsLink(url)
}

export function toActor(host: string, actor: GitlabActor | null | undefined) {
  if (actor === null || actor === undefined) return null
  const avatarUrl = absoluteUrl(host, actor.avatarUrl)
  const value: ChangeRequestActor = {
    login: actor.username,
    ...(actor.name === undefined || actor.name === null || actor.name === ''
      ? {}
      : { name: actor.name }),
    ...(avatarUrl === null ? {} : { avatarUrl }),
    ...(actor.bot === undefined || actor.bot === null ? {} : { isBot: actor.bot }),
  }
  return value
}

export const LABEL = 'title color description'

export const LabelSchema = Schema.Struct({
  title: Schema.String,
  color: Schema.optionalKey(Schema.NullOr(Schema.String)),
  description: Schema.optionalKey(Schema.NullOr(Schema.String)),
})

/** GitLab writes a colour as `#rrggbb`; the contract keeps the hex digits only. */
export function toLabel(label: SchemaType<typeof LabelSchema>) {
  const color = label.color?.replace(/^#/u, '')
  const value: ChangeRequestLabel = {
    name: label.title,
    ...(color === undefined || color === '' ? {} : { color }),
    ...(label.description === undefined || label.description === null || label.description === ''
      ? {}
      : { description: label.description }),
  }
  return value
}

/** The number at the end of a GitLab global id (`gid://gitlab/Project/42` gives 42). */
export function idNumber(globalId: string) {
  const tail = globalId.slice(globalId.lastIndexOf('/') + 1)
  return /^\d+$/u.test(tail) ? Number(tail) : null
}

/** The `fullPath` GraphQL takes for a project: nested groups included. */
export function fullPathOf(repository: SourceControlRepositoryIdentity) {
  return `${repository.owner}/${repository.repository}`
}

/** A project path as the contract names repositories: the last segment is the name. */
export function repositoryOfPath(host: string, fullPath: string) {
  const segments = fullPath.split('/').filter((segment) => segment !== '')
  const name = segments.at(-1)
  const owner = segments.slice(0, -1).join('/')
  if (name === undefined || owner === '') return null
  const repository: SourceControlRepositoryIdentity = {
    provider: 'gitlab',
    host,
    owner,
    repository: name,
  }
  return repository
}

export function sameProjectPath(left: string, right: string) {
  return left.toLowerCase() === right.toLowerCase()
}
