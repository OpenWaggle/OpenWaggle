/**
 * Issue watches (glossary: Change request watch, extended to issues by #702): a Session's standing
 * follow of one Linked issue, read by the same poller as a request's watch. A watch belongs to one
 * link, so its key is the link's and it goes with the link: deleting the Session deletes its links
 * and their watches. The columns are those of `session_change_request_watches` (see
 * `session-host-change-request-watch-schema.ts`), without the end condition and the checks flag an
 * issue has none of, and with `last_read_at`, the time of the last read that reached the host.
 * `change_request_watch_wakes` serves both kinds: a wake names its watch by idempotency key.
 */
export const SESSION_ISSUE_WATCH_SCHEMA_STATEMENTS = [
  `
  CREATE TABLE session_issue_watches (
    session_id TEXT NOT NULL,
    issue_key TEXT NOT NULL,
    started_by TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    state_json TEXT,
    pending_json TEXT,
    ending TEXT,
    comment_only_wakes INTEGER NOT NULL DEFAULT 0,
    failed_reads INTEGER NOT NULL DEFAULT 0,
    next_read_at INTEGER NOT NULL,
    last_read_at INTEGER,
    delivering_key TEXT,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (session_id, issue_key),
    FOREIGN KEY (session_id, issue_key)
      REFERENCES session_issue_links (session_id, issue_key) ON DELETE CASCADE
  )
  `,
  `
  CREATE INDEX idx_session_issue_watches_issue
  ON session_issue_watches (issue_key)
  `,
] as const
