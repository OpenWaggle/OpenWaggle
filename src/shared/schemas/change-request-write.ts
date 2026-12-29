/**
 * The Pull requests page's writes (issue #702 stories 28 to 44, ADR 0108): one input per action,
 * told apart by `action`. The Host builds and decodes it in the pull request tools' module, as it
 * does the page's read schemas (change-request-page.ts).
 */
import { Schema, SchemaCheck } from '@shared/schema'

const MAX_TEXT_LENGTH = 65_536
const MAX_TITLE_LENGTH = 1024
const MAX_ID_LENGTH = 256
const MAX_PATH_LENGTH = 4096
const MAX_ITEMS = 100
const MAX_FILES = 3000
/** The most line comments one review carries, as a draft holds them. */
const MAX_REVIEW_COMMENTS = 200

function text(max: number) {
  return Schema.String.pipe(Schema.check(SchemaCheck.minLength(1), SchemaCheck.maxLength(max)))
}

function list<S extends Schema.Top>(item: S, max = MAX_ITEMS) {
  return Schema.Array(item).pipe(Schema.check(SchemaCheck.maxItems(max)))
}

const id = text(MAX_ID_LENGTH)
const body = text(MAX_TEXT_LENGTH)
/** A head commit named by 7 to 64 hex characters, so a prefix of nothing cannot match every head. */
const headCommit = Schema.String.pipe(Schema.check(SchemaCheck.pattern(/^[0-9a-f]{7,64}$/u)))
const mergeMethod = Schema.Literals(['merge', 'squash', 'rebase'])
const line = Schema.Number.pipe(Schema.check(SchemaCheck.int(), SchemaCheck.positive()))

/**
 * A line comment. A range is one-sided by contract: `startLine` is on `side`, as `line` is, so
 * there is no `startSide`. The window collapses a selection that crosses sides to its end line.
 */
const reviewComment = Schema.Struct({
  path: text(MAX_PATH_LENGTH),
  line,
  side: Schema.Literals(['left', 'right']),
  startLine: Schema.optionalKey(line),
  body,
})

export const changeRequestWriteSchema = Schema.Union([
  Schema.Struct({ action: Schema.Literal('comment'), body }),
  Schema.Struct({
    action: Schema.Literal('edit-comment'),
    commentId: id,
    kind: Schema.Literals(['comment', 'review', 'review-comment']),
    body,
  }),
  Schema.Struct({ action: Schema.Literal('reply'), threadId: id, body }),
  Schema.Struct({
    action: Schema.Literal('resolve-thread'),
    threadId: id,
    resolved: Schema.Boolean,
  }),
  Schema.Struct({
    action: Schema.Literal('react'),
    subjectId: Schema.optionalKey(id),
    content: Schema.Literals([
      'thumbs-up',
      'thumbs-down',
      'laugh',
      'hooray',
      'confused',
      'heart',
      'rocket',
      'eyes',
    ]),
    reacted: Schema.Boolean,
  }),
  Schema.Struct({
    action: Schema.Literal('update'),
    title: Schema.optionalKey(text(MAX_TITLE_LENGTH)),
    body: Schema.optionalKey(
      Schema.String.pipe(Schema.check(SchemaCheck.maxLength(MAX_TEXT_LENGTH))),
    ),
    baseRef: Schema.optionalKey(id),
  }),
  Schema.Struct({
    action: Schema.Literal('set-labels'),
    labels: list(id),
    applied: Schema.Boolean,
  }),
  Schema.Struct({
    action: Schema.Literal('set-reviewers'),
    reviewers: list(Schema.Struct({ id, kind: Schema.Literals(['user', 'team']) })),
    requested: Schema.Boolean,
  }),
  // One member per action, so each narrows on its own `action`.
  Schema.Struct({ action: Schema.Literal('ready') }),
  Schema.Struct({ action: Schema.Literal('draft') }),
  Schema.Struct({ action: Schema.Literal('close') }),
  Schema.Struct({ action: Schema.Literal('reopen') }),
  Schema.Struct({ action: Schema.Literal('delete-branch') }),
  Schema.Struct({ action: Schema.Literal('disable-auto-merge') }),
  Schema.Struct({
    action: Schema.Literal('update-branch'),
    method: Schema.optionalKey(Schema.Literals(['merge', 'rebase'])),
  }),
  Schema.Struct({
    action: Schema.Literal('merge'),
    method: mergeMethod,
    expectedHeadCommit: headCommit,
  }),
  Schema.Struct({
    action: Schema.Literal('enable-auto-merge'),
    method: mergeMethod,
    expectedHeadCommit: headCommit,
  }),
  Schema.Struct({ action: Schema.Literal('rerun-checks'), checkIds: list(id) }),
  // The head's workflow runs that wait for a maintainer; only a person sends it, from a window.
  Schema.Struct({
    action: Schema.Literal('approve-workflow-runs'),
    expectedHeadCommit: headCommit,
  }),
  Schema.Struct({
    action: Schema.Literal('set-viewed-files'),
    files: list(Schema.Struct({ path: text(MAX_PATH_LENGTH), viewed: Schema.Boolean }), MAX_FILES),
  }),
  Schema.Struct({
    action: Schema.Literal('submit-review'),
    verdict: Schema.Literals(['comment', 'approve', 'request-changes']),
    body: Schema.String.pipe(Schema.check(SchemaCheck.maxLength(MAX_TEXT_LENGTH))),
    comments: list(reviewComment, MAX_REVIEW_COMMENTS),
    expectedHeadCommit: headCommit,
  }),
])
