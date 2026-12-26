/**
 * Review drafts (issue #702 story 41, ADR 0108): a review's body and line comments for one change
 * request, kept until the review is submitted. A draft belongs to the request, keyed as
 * `linkedChangeRequestKey` writes it, not to a Session or a window, so it outlives both. The
 * request's address is kept beside the key so a draft can be named without parsing it.
 *
 * A comment's `line` and `start_line` belong to the diff of `head_commit`, the request's head when
 * the comment was written or last edited. Deleting a draft deletes its comments.
 */
export const CHANGE_REQUEST_REVIEW_DRAFT_SCHEMA_STATEMENTS = [
  `
  CREATE TABLE change_request_review_drafts (
    request_key TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    host TEXT NOT NULL,
    owner TEXT NOT NULL,
    repository TEXT NOT NULL,
    number INTEGER NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL
  )
  `,
  `
  CREATE TABLE change_request_review_draft_comments (
    id TEXT PRIMARY KEY,
    request_key TEXT NOT NULL
      REFERENCES change_request_review_drafts (request_key) ON DELETE CASCADE,
    path TEXT NOT NULL,
    line INTEGER NOT NULL,
    side TEXT NOT NULL CHECK (side IN ('left', 'right')),
    start_line INTEGER,
    body TEXT NOT NULL,
    head_commit TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )
  `,
  `
  CREATE INDEX idx_change_request_review_draft_comments_draft
  ON change_request_review_draft_comments (request_key, created_at)
  `,
] as const
