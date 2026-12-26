/**
 * `change-requests:review-draft`'s operation (issue #702 story 41, ADR 0108), as
 * `ChangeRequestReviewDraftOperation` types it. The Host decodes a window's operation with it.
 */
import { Schema, SchemaCheck } from '@shared/schema'
import { MAX_REVIEW_DRAFT_TEXT_LENGTH } from '@shared/types/change-request-review-draft'

const MAX_ID_LENGTH = 256
const MAX_PATH_LENGTH = 4096

const headCommit = Schema.NullOr(
  Schema.String.pipe(Schema.check(SchemaCheck.pattern(/^[0-9a-f]{7,64}$/u))),
)
const pinned = Schema.String.pipe(Schema.check(SchemaCheck.pattern(/^[0-9a-f]{7,64}$/u)))
const id = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1), SchemaCheck.maxLength(MAX_ID_LENGTH)),
)
const line = Schema.Number.pipe(Schema.check(SchemaCheck.int(), SchemaCheck.positive()))
/** The Host refuses an over-long text with a sentence; this bound only stops an absurd argument. */
const MAX_ARGUMENT_TEXT_LENGTH = MAX_REVIEW_DRAFT_TEXT_LENGTH + MAX_REVIEW_DRAFT_TEXT_LENGTH
const text = Schema.String.pipe(Schema.check(SchemaCheck.maxLength(MAX_ARGUMENT_TEXT_LENGTH)))

export const changeRequestReviewDraftOperationSchema = Schema.Union([
  Schema.Struct({ op: Schema.Literal('read'), headCommit }),
  Schema.Struct({
    op: Schema.Literal('save-comment'),
    comment: Schema.Struct({
      id: Schema.optionalKey(id),
      path: Schema.String.pipe(
        Schema.check(SchemaCheck.minLength(1), SchemaCheck.maxLength(MAX_PATH_LENGTH)),
      ),
      line,
      side: Schema.Literals(['left', 'right']),
      startLine: Schema.optionalKey(line),
      body: text,
      headCommit: pinned,
    }),
    headCommit,
  }),
  Schema.Struct({ op: Schema.Literal('delete-comment'), id, headCommit }),
  Schema.Struct({ op: Schema.Literal('set-body'), body: text, headCommit }),
  Schema.Struct({ op: Schema.Literal('clear') }),
])
