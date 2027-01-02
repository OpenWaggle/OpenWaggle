import { Schema } from '@shared/schema'
import type {
  ChangeRequestHostList,
  ChangeRequestListCapabilities,
  ChangeRequestPageRow,
} from '@shared/types/change-request-page'
import type { ChangeRequestListState } from '@shared/types/change-request-hosted'

/*
 * Persisted Pull requests list snapshot schema (issue #702). Uses only the Schema members already
 * handed to the pull request tools' lazy module so startup keeps no extra Effect Schema surface.
 * Holds only the sanitized summary rows the window renders: never tokens, headers or credentials.
 */

const PROVIDERS = ['github', 'gitlab', 'tanstack-source'] as const
const SCOPES = ['host', 'projects'] as const
const STATES = ['open', 'merged', 'closed', 'draft'] as const
const LIST_STATES = [
  'open',
  'closed',
  'merged',
  'all',
] as const satisfies readonly ChangeRequestListState[]
const LIST_FILTERS = ['repositories', 'draft', 'labels', 'author', 'checks'] as const
const REVIEW_DECISIONS = [
  'approved',
  'changes-requested',
  'review-required',
  'none',
  'unknown',
] as const
const MERGEABILITIES = ['mergeable', 'conflicting', 'blocked', 'unknown'] as const
const CHECKS_STATES = ['passing', 'failing', 'pending', 'none', 'unknown'] as const

const labelSchema = Schema.Struct({
  name: Schema.String,
  color: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.String),
})

const checksCountsSchema = Schema.Struct({
  passed: Schema.Number,
  failed: Schema.Number,
  pending: Schema.Number,
  total: Schema.Number,
})

const repositorySchema = Schema.Struct({
  provider: Schema.Literals(PROVIDERS),
  host: Schema.String,
  owner: Schema.String,
  repository: Schema.String,
})

const pageRowSchema = Schema.Struct({
  title: Schema.String,
  url: Schema.String,
  baseRef: Schema.String,
  headRef: Schema.String,
  state: Schema.Literals(STATES),
  repository: repositorySchema,
  number: Schema.Number,
  headCommit: Schema.NullOr(Schema.String),
  author: Schema.NullOr(Schema.String),
  reviewDecision: Schema.Literals(REVIEW_DECISIONS),
  mergeability: Schema.Literals(MERGEABILITIES),
  checksState: Schema.Literals(CHECKS_STATES),
  checksCounts: Schema.optionalKey(checksCountsSchema),
  commentCount: Schema.optionalKey(Schema.Number),
  updatedAt: Schema.NullOr(Schema.String),
  labels: Schema.optionalKey(Schema.Array(labelSchema)),
  projectPath: Schema.NullOr(Schema.String),
  projectMatchedByOrigin: Schema.optionalKey(Schema.Boolean),
})

const capabilitiesSchema = Schema.Struct({
  listStates: Schema.Array(Schema.Literals(LIST_STATES)),
  hostWideList: Schema.Boolean,
  hostListFilters: Schema.Array(Schema.Literals(LIST_FILTERS)),
  checks: Schema.Boolean,
  draftRequests: Schema.Boolean,
  labels: Schema.Boolean,
})

const hostListSchema = Schema.Struct({
  provider: Schema.Literals(PROVIDERS),
  host: Schema.String,
  scope: Schema.Literals(SCOPES),
  capabilities: Schema.NullOr(capabilitiesSchema),
  outcome: Schema.Struct({
    ok: Schema.Literal(true),
    value: Schema.Struct({
      items: Schema.Array(pageRowSchema),
      nextCursor: Schema.NullOr(Schema.String),
    }),
  }),
})

export const SNAPSHOT_FILE_VERSION = 1

export const persistedSnapshotEntrySchema = Schema.Struct({
  key: Schema.String,
  savedAt: Schema.Number,
  part: hostListSchema,
})

export const persistedSnapshotFileSchema = Schema.Struct({
  version: Schema.Literal(SNAPSHOT_FILE_VERSION),
  entries: Schema.Array(persistedSnapshotEntrySchema),
})

/** Re-types a decoded row as `ChangeRequestPageRow` with exact optional fields. */
export function toPageRow(row: typeof pageRowSchema.Type) {
  const value: ChangeRequestPageRow = row
  return value
}

/** Re-types a decoded host part as `ChangeRequestHostList`. */
export function toHostList(part: typeof hostListSchema.Type) {
  const capabilities: ChangeRequestListCapabilities | null = part.capabilities
  const value: ChangeRequestHostList = {
    provider: part.provider,
    host: part.host,
    scope: part.scope,
    capabilities,
    outcome: {
      ok: true,
      value: {
        items: part.outcome.value.items.map(toPageRow),
        nextCursor: part.outcome.value.nextCursor,
      },
    },
  }
  return value
}
