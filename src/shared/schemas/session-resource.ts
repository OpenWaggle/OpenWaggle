import { Schema, SchemaCheck } from '../schema'
import { sessionInputIdSchema } from './session-input'

const MAX_ID_LENGTH = 256
const MAX_TITLE_LENGTH = 512
const MAX_URL_LENGTH = 4096
const MAX_CATALOG_CURSOR_LENGTH = 8192
const MAX_CATALOG_PAGE_SIZE = 100
const MAX_TARGET_NODE_IDS = 512
/** A prefixed node id is a Session id and an entry id. */
const MAX_NODE_ID_PARTS = 2

function isTrimmedNonEmpty(value: string) {
  return value.trim() === value && value.length > 0
}

function isSafeOpaqueId(value: string) {
  return isTrimmedNonEmpty(value) && /^[a-z0-9][a-z0-9._:-]*$/iu.test(value)
}

function isSupportedChangeRequestUrl(value: string) {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password) return false
    return (
      /\/pull\/\d+\/?$/u.test(url.pathname) || /\/-\/merge_requests\/\d+\/?$/u.test(url.pathname)
    )
  } catch {
    return false
  }
}

export const sessionResourceSessionIdSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1)),
  Schema.check(SchemaCheck.maxLength(MAX_ID_LENGTH)),
  Schema.check(Schema.makeFilter(isSafeOpaqueId)),
)

export const sessionResourceIdSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1)),
  Schema.check(SchemaCheck.maxLength(MAX_ID_LENGTH)),
  Schema.check(Schema.makeFilter(isSafeOpaqueId)),
)

export const sessionResourceCatalogViewSchema = Schema.Literals([
  'all',
  'sources',
  'outputs',
  'images',
  'change-requests',
])

/**
 * A Session node or branch id: an opaque id, or one under a discovered Pi session's prefix,
 * `<sessionId>/<entryId>` (ADR 0051). Each part is an opaque id, so `..` and empty parts stay out.
 */
function isSessionNodeOrBranchId(value: string) {
  const parts = value.split('/')
  return parts.length <= MAX_NODE_ID_PARTS && parts.every(isSafeOpaqueId)
}

export const sessionResourceNodeIdSchema = sessionInputIdSchema.pipe(
  Schema.check(Schema.makeFilter(isSessionNodeOrBranchId)),
)

export const sessionResourceNodeIdsSchema = Schema.Array(sessionResourceNodeIdSchema).pipe(
  Schema.check(SchemaCheck.maxItems(MAX_TARGET_NODE_IDS)),
)

/** The Session workspace path currently rendered in chat. */
export const sessionResourceRouteSelectionSchema = Schema.Struct({
  branchId: Schema.NullOr(sessionResourceNodeIdSchema),
  pathNodeIds: sessionResourceNodeIdsSchema,
})

export const sessionResourceCatalogPageRequestSchema = Schema.Struct({
  view: sessionResourceCatalogViewSchema,
  cursor: Schema.optionalKey(
    Schema.NullOr(
      Schema.String.pipe(Schema.check(SchemaCheck.maxLength(MAX_CATALOG_CURSOR_LENGTH))),
    ),
  ),
  limit: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.greaterThanOrEqualTo(1)),
    Schema.check(SchemaCheck.lessThanOrEqualTo(MAX_CATALOG_PAGE_SIZE)),
  ),
  selection: Schema.optionalKey(Schema.NullOr(sessionResourceRouteSelectionSchema)),
})

export const sessionResourceKindSchema = Schema.Literals([
  'image',
  'file',
  'link',
  'tool',
  'web-search',
  'site',
  'commit',
  'change-request',
])

export const sessionResourceKindOrNullSchema = Schema.NullOr(sessionResourceKindSchema)

export const sessionResourceTargetLimitSchema = Schema.Number.pipe(
  Schema.check(SchemaCheck.int()),
  Schema.check(SchemaCheck.greaterThanOrEqualTo(1)),
  Schema.check(SchemaCheck.lessThanOrEqualTo(MAX_TARGET_NODE_IDS)),
)

export const sessionResourceNodePageRequestSchema = Schema.Struct({
  nodeIds: sessionResourceNodeIdsSchema,
  kind: sessionResourceKindOrNullSchema,
  cursor: Schema.optionalKey(
    Schema.NullOr(
      Schema.String.pipe(Schema.check(SchemaCheck.maxLength(MAX_CATALOG_CURSOR_LENGTH))),
    ),
  ),
  limit: sessionResourceTargetLimitSchema,
})

export const recordSessionChangeRequestInputSchema = Schema.Struct({
  title: Schema.String.pipe(
    Schema.check(SchemaCheck.minLength(1)),
    Schema.check(SchemaCheck.maxLength(MAX_TITLE_LENGTH)),
    Schema.check(Schema.makeFilter(isTrimmedNonEmpty)),
  ),
  url: Schema.String.pipe(
    Schema.check(SchemaCheck.maxLength(MAX_URL_LENGTH)),
    Schema.check(Schema.makeFilter(isSupportedChangeRequestUrl)),
  ),
})
