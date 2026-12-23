/**
 * Change request watches (glossary: Change request watch). A watch belongs to one Linked change
 * request of one Session, so its key is the link's and it goes with the link: deleting the Session
 * deletes its links and their watches.
 *
 * `state_json` is what the Host last read of the request as far as the watch has reported it,
 * `pending_json` the changes found since the last delivered wake; both are read only by the watch's
 * own code, which loads on first use. `ending` names why the watch stops once its pending message is
 * delivered. `delivering_key` is the idempotency key of a wake being started: a Host that stops
 * between starting the Run and recording it reads it back from `session_runs` on its next tick.
 *
 * `change_request_watch_wakes` names the watch behind each wake's Session Control request, by its
 * idempotency key, so the Run's message is recorded as the Host's, not the person's. Session
 * Control scopes idempotency by caller, so a wake also keeps `caller_id`, the caller its start
 * request is sent as, written before the request goes out: a Run matches the wake only when both
 * agree, and a wake with no caller matches no Run.
 */
export const SESSION_CHANGE_REQUEST_WATCH_SCHEMA_STATEMENTS = [
  `
  CREATE TABLE session_change_request_watches (
    session_id TEXT NOT NULL,
    request_key TEXT NOT NULL,
    until_condition TEXT NOT NULL,
    started_by TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    checks_running INTEGER NOT NULL DEFAULT 0 CHECK (checks_running IN (0, 1)),
    state_json TEXT,
    pending_json TEXT,
    ending TEXT,
    comment_only_wakes INTEGER NOT NULL DEFAULT 0,
    failed_reads INTEGER NOT NULL DEFAULT 0,
    next_read_at INTEGER NOT NULL,
    delivering_key TEXT,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (session_id, request_key),
    FOREIGN KEY (session_id, request_key)
      REFERENCES session_change_request_links (session_id, request_key) ON DELETE CASCADE
  )
  `,
  `
  CREATE INDEX idx_session_change_request_watches_request
  ON session_change_request_watches (request_key)
  `,
  `
  CREATE TABLE change_request_watch_wakes (
    idempotency_key TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    origin_json TEXT NOT NULL,
    caller_id TEXT,
    created_at INTEGER NOT NULL
  )
  `,
  `
  CREATE INDEX idx_change_request_watch_wakes_session
  ON change_request_watch_wakes (session_id)
  `,
] as const
