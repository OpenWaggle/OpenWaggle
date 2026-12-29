/**
 * Linked issues (issue #702, story 64): many-to-many links between Sessions and issues.
 * `session_id` leads the composite primary key so the foreign key into `sessions(id)` is indexed,
 * and `idx_session_issue_links_issue` indexes lookups by `issue_key` (snapshot updates and
 * `issues:linked-sessions`).
 */
export const SESSION_ISSUE_LINK_SCHEMA_STATEMENTS = [
  `
  CREATE TABLE session_issue_links (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    issue_key TEXT NOT NULL,
    tracker TEXT,
    host TEXT,
    owner TEXT,
    repository TEXT,
    number INTEGER,
    url TEXT NOT NULL,
    source TEXT NOT NULL,
    linked_at INTEGER NOT NULL,
    dismissed_at INTEGER,
    snapshot_json TEXT,
    PRIMARY KEY (session_id, issue_key)
  )
  `,
  `
  CREATE INDEX idx_session_issue_links_issue
  ON session_issue_links (issue_key)
  `,
] as const
