import { parseJsonUnknown, safeDecodeUnknown } from '@shared/schema'
import { messageChangeRequestWatchOriginSchema } from '@shared/schemas/change-request-watch'

/*
 * The Change request watch whose wake sent a Run's request, from the Host's own record of the
 * wake (`change_request_watch_wakes`, selected as `change_request_watch_json`), never from the
 * message text, so a prompt cannot claim to be one.
 */

function changeRequestWatchOrigin(value: string | null | undefined) {
  if (typeof value !== 'string') return undefined
  let parsed: unknown
  try {
    parsed = parseJsonUnknown(value)
  } catch {
    return undefined
  }
  const decoded = safeDecodeUnknown(messageChangeRequestWatchOriginSchema, parsed)
  return decoded.success ? decoded.data : undefined
}

/** The watch the Run's prompt message records, for its transcript row. */
export function watchMessageOrigin(value: string | null | undefined) {
  const origin = changeRequestWatchOrigin(value)
  return origin ? { changeRequestWatch: origin } : {}
}

/** The watch as the model sees it in the Run's identity: its message came from the Host. */
export function watchRunIdentity(value: string | null | undefined) {
  const origin = changeRequestWatchOrigin(value)
  if (!origin) return {}
  return {
    changeRequestWatch: {
      url: origin.url,
      note: 'This Run was started by a Change request watch, not typed by a person. Its prompt is the message the Host wrote.',
    },
  }
}
