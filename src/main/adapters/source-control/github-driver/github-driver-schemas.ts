import { Schema, type SchemaType } from '@shared/schema'
import type { ChangeRequestActor, ChangeRequestLabel } from '@shared/types/change-request-hosted'

/* Decoding schemas and selections several GitHub reads share. */

/** The body of a REST write whose answer the driver does not read (a re-run, a label). */
export const IgnoredBody = Schema.Unknown

export const PageInfoSchema = Schema.Struct({
  hasNextPage: Schema.Boolean,
  endCursor: Schema.NullOr(Schema.String),
})

export const PAGE_INFO = 'pageInfo { hasNextPage endCursor }'

/** A person, bot, team or mannequin; GitHub answers null for a deleted account ("ghost"). */
export const ActorSchema = Schema.NullOr(
  Schema.Struct({
    __typename: Schema.optionalKey(Schema.String),
    login: Schema.String,
    avatarUrl: Schema.optionalKey(Schema.NullOr(Schema.String)),
    name: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
)

export const ACTOR = '__typename login avatarUrl ... on User { name }'

export type GithubActor = SchemaType<typeof ActorSchema>

export function toActor(actor: GithubActor) {
  if (actor === null) return null
  const value: ChangeRequestActor = {
    login: actor.login,
    ...(actor.name === undefined || actor.name === null || actor.name === ''
      ? {}
      : { name: actor.name }),
    ...(actor.avatarUrl === undefined || actor.avatarUrl === null
      ? {}
      : { avatarUrl: actor.avatarUrl }),
    ...(actor.__typename === undefined ? {} : { isBot: actor.__typename === 'Bot' }),
  }
  return value
}

export const LabelSchema = Schema.Struct({
  name: Schema.String,
  color: Schema.optionalKey(Schema.NullOr(Schema.String)),
  description: Schema.optionalKey(Schema.NullOr(Schema.String)),
})

export const LABEL = 'name color description'

export function toLabel(label: SchemaType<typeof LabelSchema>) {
  const value: ChangeRequestLabel = {
    name: label.name,
    ...(label.color === undefined || label.color === null ? {} : { color: label.color }),
    ...(label.description === undefined || label.description === null || label.description === ''
      ? {}
      : { description: label.description }),
  }
  return value
}

/** A connection's nodes, without the nulls GitHub leaves for nodes it withheld. */
export function nodesOf<T>(connection: { readonly nodes: readonly (T | null)[] | null } | null) {
  return (connection?.nodes ?? []).flatMap((node) => (node === null ? [] : [node]))
}

/** A connection of `node`, with nullable nodes as GitHub sends them. */
export function connectionSchema<S extends Schema.Top>(node: S) {
  return Schema.Struct({ nodes: Schema.NullOr(Schema.Array(Schema.NullOr(node))) })
}
