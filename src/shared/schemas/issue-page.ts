/**
 * Inputs of the Issues page and window issue channels (issue #702, stories 63-66).
 * Decoded in the pull request tools' lazy module so startup keeps none of these schemas.
 */
import { Schema, SchemaCheck } from '@shared/schema'
import type { IssueListState, IssueState } from '@shared/types/issue-tracker'

export const ISSUE_LIST_VIEWS = ['assigned', 'authored', 'involved', 'all'] as const
export const ISSUE_LIST_STATES = [
  'open',
  'closed',
  'all',
] as const satisfies readonly IssueListState[]
export const ISSUE_STATES = ['open', 'closed'] as const satisfies readonly IssueState[]
export const ISSUE_STATE_REASONS = ['completed', 'not-planned', 'reopened'] as const

export const ISSUE_REACTION_CONTENTS = [
  'thumbs-up',
  'thumbs-down',
  'laugh',
  'hooray',
  'confused',
  'heart',
  'rocket',
  'eyes',
] as const

export const ISSUE_PAGE_LIST_LIMIT = 100

const MAX_FILTER_VALUES = 20
const MAX_NAME_LENGTH = 256
const MAX_PATH_LENGTH = 4096
const MAX_CURSOR_LENGTH = 4096
const MAX_TEXT_LENGTH = 65_536
const MAX_TITLE_LENGTH = 1024
const MAX_ITEMS = 100

function bounded(max: number) {
  return Schema.String.pipe(Schema.check(SchemaCheck.minLength(1), SchemaCheck.maxLength(max)))
}

const hostName = Schema.String.pipe(
  Schema.check(SchemaCheck.maxLength(MAX_NAME_LENGTH), SchemaCheck.pattern(/^[a-z0-9.-]+(:\d+)?$/)),
)
const trackerId = bounded(MAX_NAME_LENGTH)
const repositoryName = bounded(MAX_NAME_LENGTH)
const labelName = bounded(MAX_NAME_LENGTH).pipe(Schema.check(SchemaCheck.pattern(/^[^"\r\n\t]+$/)))
const login = bounded(MAX_NAME_LENGTH).pipe(
  Schema.check(SchemaCheck.pattern(/^[A-Za-z0-9][A-Za-z0-9._\-[\]/]*$/)),
)

function values<S extends Schema.Top>(value: S, max = MAX_FILTER_VALUES) {
  return Schema.Array(value).pipe(Schema.check(SchemaCheck.maxItems(max)))
}

export const issueListFiltersSchema = Schema.Struct({
  repositories: Schema.optionalKey(values(repositoryName)),
  labels: Schema.optionalKey(values(labelName)),
  author: Schema.optionalKey(login),
  assignee: Schema.optionalKey(login),
  search: Schema.optionalKey(bounded(MAX_NAME_LENGTH)),
})

export const issueListQuerySchema = Schema.Struct({
  view: Schema.Literals(ISSUE_LIST_VIEWS),
  state: Schema.Literals(ISSUE_LIST_STATES),
  host: Schema.optionalKey(hostName),
  filters: Schema.optionalKey(issueListFiltersSchema),
  page: Schema.optionalKey(
    Schema.Struct({
      host: hostName,
      tracker: trackerId,
      cursor: bounded(MAX_CURSOR_LENGTH),
    }),
  ),
  limit: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(SchemaCheck.int(), SchemaCheck.between(1, ISSUE_PAGE_LIST_LIMIT)),
    ),
  ),
})

const ISSUE_PLAIN_SECTIONS = ['detail', 'label-candidates', 'assignee-candidates'] as const

export const issueSectionRequestSchema = Schema.Union([
  Schema.Literals(ISSUE_PLAIN_SECTIONS),
  Schema.Struct({
    section: Schema.Literal('comments'),
    cursor: Schema.optionalKey(Schema.NullOr(bounded(MAX_CURSOR_LENGTH))),
  }),
  Schema.Struct({
    section: Schema.Literal('image'),
    source: bounded(MAX_PATH_LENGTH).pipe(Schema.check(SchemaCheck.pattern(/^https:\/\//u))),
    subjectId: Schema.NullOr(bounded(MAX_NAME_LENGTH)),
  }),
])

export const issueRepositoryReadTargetSchema = Schema.Struct({
  tracker: trackerId,
  host: hostName,
  repository: repositoryName,
  projectPath: Schema.optionalKey(bounded(MAX_PATH_LENGTH)),
})

const bodyText = bounded(MAX_TEXT_LENGTH)

export const issueWriteSchema = Schema.Union([
  Schema.Struct({ action: Schema.Literal('comment'), body: bodyText }),
  Schema.Struct({
    action: Schema.Literal('edit-comment'),
    commentId: bounded(MAX_NAME_LENGTH),
    body: bodyText,
  }),
  Schema.Struct({
    action: Schema.Literal('update'),
    title: Schema.optionalKey(bounded(MAX_TITLE_LENGTH)),
    body: Schema.optionalKey(
      Schema.String.pipe(Schema.check(SchemaCheck.maxLength(MAX_TEXT_LENGTH))),
    ),
  }),
  Schema.Struct({
    action: Schema.Literal('set-state'),
    state: Schema.Literals(ISSUE_STATES),
    stateReason: Schema.optionalKey(Schema.Literals(ISSUE_STATE_REASONS)),
  }),
  Schema.Struct({
    action: Schema.Literal('set-labels'),
    labels: values(labelName, MAX_ITEMS),
    applied: Schema.Boolean,
  }),
  Schema.Struct({
    action: Schema.Literal('set-assignees'),
    assignees: values(login, MAX_ITEMS),
    assigned: Schema.Boolean,
  }),
  Schema.Struct({
    action: Schema.Literal('react'),
    subjectId: Schema.optionalKey(bounded(MAX_NAME_LENGTH)),
    content: Schema.Literals(ISSUE_REACTION_CONTENTS),
    reacted: Schema.Boolean,
  }),
])

const httpsUrl = bounded(MAX_PATH_LENGTH).pipe(
  Schema.check(SchemaCheck.pattern(/^https:\/\/[a-z0-9.-]+(?::\d+)?(?:\/[^\s]*)?$/iu)),
)

export const issueContactLinkSchema = Schema.Struct({
  name: bounded(MAX_NAME_LENGTH),
  url: httpsUrl,
  about: Schema.String.pipe(Schema.check(SchemaCheck.maxLength(MAX_TITLE_LENGTH))),
})

export const issueCreateRequestSchema = Schema.Struct({
  target: issueRepositoryReadTargetSchema,
  title: bounded(MAX_TITLE_LENGTH),
  body: Schema.optionalKey(
    Schema.String.pipe(Schema.check(SchemaCheck.maxLength(MAX_TEXT_LENGTH))),
  ),
  labels: Schema.optionalKey(values(labelName, MAX_ITEMS)),
  assignees: Schema.optionalKey(values(login, MAX_ITEMS)),
  linkToSessionId: Schema.optionalKey(bounded(MAX_NAME_LENGTH)),
})
