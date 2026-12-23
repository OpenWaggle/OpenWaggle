/**
 * Change request watches (glossary: Change request watch): the Host's standing follow of one
 * Linked change request for one Session. Each schema is the one source of its type in
 * `@shared/types/change-request-watch`; the Host decodes window requests and its own stored rows
 * with them.
 */
import { Schema, SchemaCheck } from '@shared/schema'

/** How long a watch lasts: until the checks of the request's head finish, or until it closes. */
export const CHANGE_REQUEST_WATCH_UNTIL = ['checks', 'closed'] as const

/** Who started a watch: the person in a window, or the Session's agent through its tools. */
export const CHANGE_REQUEST_WATCH_STARTERS = ['person', 'agent-tool'] as const

export const changeRequestWatchUntilSchema = Schema.Literals(CHANGE_REQUEST_WATCH_UNTIL)
export const changeRequestWatchStarterSchema = Schema.Literals(CHANGE_REQUEST_WATCH_STARTERS)

/**
 * `MessageChangeRequestWatchOrigin`: the watch whose wake delivered a message. The Host records it
 * from its own wake record when the Run starts, never from the message text.
 */
export const messageChangeRequestWatchOriginSchema = Schema.Struct({
  url: Schema.String.pipe(Schema.check(SchemaCheck.minLength(1))),
  number: Schema.NullOr(Schema.Number),
  title: Schema.NullOr(Schema.String),
})
