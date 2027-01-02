/** The column lists a read of a Linked issue and of its watch share (`session_issue_links`). */

export const ISSUE_LINK_COLUMNS = [
  'session_id',
  'issue_key',
  'tracker',
  'host',
  'owner',
  'repository',
  'number',
  'url',
  'source',
  'linked_at',
  'dismissed_at',
  'snapshot_json',
] as const

/** The watch columns an issue link reads beside it (`watch_`-prefixed, null: no watch). */
export const ISSUE_WATCH_SUMMARY_COLUMNS = [
  'watch.started_by AS watch_started_by',
  'watch.started_at AS watch_started_at',
  'watch.last_read_at AS watch_last_read_at',
].join(', ')
