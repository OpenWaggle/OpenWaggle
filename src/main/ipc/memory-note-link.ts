/**
 * "Open where it is kept" in the window (Q53): the Session Host reads the note and decides, then
 * the window checks the link again and opens its normalised `href` with the system. The renderer
 * names a note, never a link, so a page cannot make the window open anything a provider did not
 * give. The window's check needs no manifest and no Allow: the link's shape, the SDK's refusals
 * and its allow list. The declaration, the Allow and the note's current link are the Host's checks.
 */
import { memoryNoteLinkDecisionSchema } from '@shared/schemas/memory-notes-page'
import { safeDecodeUnknown } from '@shared/schema'
import type { MemoryNoteLinkRequest, MemoryNoteLinkResult } from '@shared/types/memory-notes-page'
import { noteLinkScheme, openableNoteLinkHref } from '../domain/memory/note-link'
import { AutomationDesktopUiError } from '../desktop-automation-policy'
import { createLogger } from '../logger'
import { GuiSessionHostNotAttachedError } from './gui-session-host-not-attached-error'

const logger = createLogger('memory')

const HOST_CHANNEL = 'memory:resolve-note-link'
const NOT_OPENED_MESSAGE = 'The note’s link could not be opened. No app on this computer opened it.'
const UNREADABLE_DECISION_MESSAGE = 'The note’s link was not opened: the answer was not readable.'
const REFUSED_SCHEME_MESSAGE = 'OpenWaggle does not open this kind of link.'

export interface MemoryNoteLinkOpener {
  /** Asks the Session Host; `handled: false` when this window is not attached to it. */
  readonly resolve: (
    request: MemoryNoteLinkRequest,
  ) => Promise<{ readonly handled: boolean; readonly result?: unknown }>
  readonly open: (url: string) => Promise<void>
  /** The Host saved an Allow: Settings changed, whether or not the link then opens. */
  readonly saved: () => void
}

function refused(message: string) {
  return { kind: 'refused', message } satisfies MemoryNoteLinkResult
}

/** Opens the note's link when the Session Host and the window's own check both allow it. */
export async function openMemoryNoteLink(
  request: MemoryNoteLinkRequest,
  opener: MemoryNoteLinkOpener,
) {
  const remote = await opener.resolve(request)
  if (!remote.handled) throw new GuiSessionHostNotAttachedError(HOST_CHANNEL)
  const decoded = safeDecodeUnknown(memoryNoteLinkDecisionSchema, remote.result)
  if (!decoded.success) {
    logger.warn('The Session Host answered a note link with a shape the window cannot read', {
      issues: decoded.issues,
    })
    return refused(UNREADABLE_DECISION_MESSAGE)
  }
  const decision = decoded.data
  if (decision.kind !== 'open') return decision
  if (decision.allowed === true) opener.saved()
  // The Host checked the extension's declaration and the person's Allow; the window still never
  // opens a link the SDK's rule refuses, whoever asks, and opens only its normalised form.
  const href = openableNoteLinkHref(decision.url)
  if (href === null) {
    logger.warn('The window refused a note link the Session Host allowed', {
      scheme: noteLinkScheme(decision.url) ?? 'not a URL',
    })
    return refused(REFUSED_SCHEME_MESSAGE)
  }
  try {
    await opener.open(href)
  } catch (cause) {
    if (cause instanceof AutomationDesktopUiError) throw cause
    logger.warn('The system did not open a note link', {
      scheme: noteLinkScheme(decision.url) ?? 'not a URL',
      reason: cause instanceof Error ? cause.message : String(cause),
    })
    throw new Error(NOT_OPENED_MESSAGE, { cause })
  }
  return {
    kind: 'opened',
    ...(decision.allowed ? { allowed: true } : {}),
  } satisfies MemoryNoteLinkResult
}
