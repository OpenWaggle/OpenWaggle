/**
 * Linked change requests (glossary: Linked change request): which change requests belong to which
 * Session's work, many to many. A row is keyed by the Session and the request's key
 * (`linkedChangeRequestKey`), the same key in every Session linked to the request, so a snapshot is
 * written to every link of one request by that key. Identity fields the URL did not give (a URL
 * of no known shape) are null, and so is `provider` for a GitHub-shaped URL on a host nobody said
 * is GitHub. `dismissed_at` marks a link the person removed: a branch
 * lookup does not bring it back. `provider` and `source` have no CHECK, so a later provider or source
 * needs no table rebuild; the Host decodes both.
 */
export const SESSION_CHANGE_REQUEST_LINK_SCHEMA_STATEMENTS = [
  `
  CREATE TABLE session_change_request_links (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    request_key TEXT NOT NULL,
    provider TEXT,
    host TEXT,
    owner TEXT,
    repository TEXT,
    number INTEGER,
    url TEXT NOT NULL,
    source TEXT NOT NULL,
    linked_at INTEGER NOT NULL,
    dismissed_at INTEGER,
    snapshot_json TEXT,
    PRIMARY KEY (session_id, request_key)
  )
  `,
  `
  CREATE INDEX idx_session_change_request_links_request
  ON session_change_request_links (request_key)
  `,
] as const
