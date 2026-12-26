import type { AppMigration } from './database-migrations'
import { TANSTACK_SOURCE_REQUEST_KEY_MIGRATION_ID } from './session-host-schema-identity'

/*
 * TanStack Source ignores the case of owner and repository names, so `linkedChangeRequestKey`
 * lower-cases a Source key from #702 PR 5 on, as it does a GitHub one. Keys stored before kept
 * the case of the URL they came from, and no lookup would find them again: this lower-cases them
 * once, in the links, their watches and the review drafts. A row whose lower-cased key is already
 * there (one request linked under two spellings) gives way to that row; a draft's comments join
 * it. Each row moves by a copy under the new key and a delete of the old one, since the watches
 * and the draft comments refer to their parent's key.
 */

/** A Source key with an upper-case letter. `tanstack-source:` is 16 characters. */
const MIXED_CASE_SOURCE_KEY = `substr(request_key, 1, 16) = 'tanstack-source:' AND request_key <> lower(request_key)`

const STATEMENTS = [
  `
  INSERT OR IGNORE INTO session_change_request_links (
    session_id, request_key, provider, host, owner, repository, number, url, source,
    linked_at, dismissed_at, snapshot_json
  )
  SELECT session_id, lower(request_key), provider, host, owner, repository, number, url, source,
    linked_at, dismissed_at, snapshot_json
  FROM session_change_request_links WHERE ${MIXED_CASE_SOURCE_KEY}
  `,
  `
  INSERT OR IGNORE INTO session_change_request_watches (
    session_id, request_key, until_condition, started_by, started_at, checks_running, state_json,
    pending_json, ending, comment_only_wakes, failed_reads, next_read_at, delivering_key, updated_at
  )
  SELECT session_id, lower(request_key), until_condition, started_by, started_at, checks_running,
    state_json, pending_json, ending, comment_only_wakes, failed_reads, next_read_at,
    delivering_key, updated_at
  FROM session_change_request_watches WHERE ${MIXED_CASE_SOURCE_KEY}
  `,
  `DELETE FROM session_change_request_watches WHERE ${MIXED_CASE_SOURCE_KEY}`,
  `DELETE FROM session_change_request_links WHERE ${MIXED_CASE_SOURCE_KEY}`,
  `
  INSERT OR IGNORE INTO change_request_review_drafts (
    request_key, provider, host, owner, repository, number, body, updated_at
  )
  SELECT lower(request_key), provider, host, owner, repository, number, body, updated_at
  FROM change_request_review_drafts WHERE ${MIXED_CASE_SOURCE_KEY}
  `,
  `
  UPDATE change_request_review_draft_comments SET request_key = lower(request_key)
  WHERE ${MIXED_CASE_SOURCE_KEY}
  `,
  `DELETE FROM change_request_review_drafts WHERE ${MIXED_CASE_SOURCE_KEY}`,
] as const

export const TANSTACK_SOURCE_REQUEST_KEY_MIGRATION = {
  id: TANSTACK_SOURCE_REQUEST_KEY_MIGRATION_ID,
  name: 'tanstack-source-request-key-case',
  statements: STATEMENTS,
} satisfies AppMigration
