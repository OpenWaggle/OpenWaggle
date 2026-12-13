import { ATTACHMENT } from './constants/resource-limits'
import { SESSION_INPUT_LIMITS } from './session-input-limits'

/**
 * What one Session's drafts may hold together as they cross to its pop-out and back
 * (`docs/specs/session-pop-out.md`, "Popping out, returning and closing"), on top of each field's own bound: the main process
 * keeps the latest until a window takes them.
 */
export const SESSION_DRAFT_HANDOVER_LIMITS = {
  /** Every draft's text together: what one message may hold. */
  textBytes: SESSION_INPUT_LIMITS.persistedTextBytes,
  /** Every draft's attachments together. */
  attachments: 256,
  /** Every image preview's bytes together: one image of the largest size the app reads. */
  previewBytes: ATTACHMENT.MAX_IMAGE_SIZE_BYTES,
} as const

interface HandoverSize {
  readonly drafts: readonly {
    readonly input: string
    readonly attachments: readonly unknown[]
  }[]
  readonly previews: readonly { readonly bytes: Uint8Array }[]
}

const encoder = new TextEncoder()

function previewBytes(previews: HandoverSize['previews']) {
  return previews.reduce((total, preview) => total + preview.bytes.byteLength, 0)
}

/** Why a handover is over its limits together, or `null` when it is within them. */
export function sessionDraftHandoverOverLimit(handover: HandoverSize) {
  const attachments = handover.drafts.reduce((total, draft) => total + draft.attachments.length, 0)
  if (attachments > SESSION_DRAFT_HANDOVER_LIMITS.attachments) {
    return `A Session's drafts must not hold more than ${String(SESSION_DRAFT_HANDOVER_LIMITS.attachments)} attachments.`
  }
  if (previewBytes(handover.previews) > SESSION_DRAFT_HANDOVER_LIMITS.previewBytes) {
    return `A Session's draft previews must not exceed ${String(SESSION_DRAFT_HANDOVER_LIMITS.previewBytes)} bytes.`
  }
  let textBytes = 0
  for (const draft of handover.drafts) {
    textBytes += encoder.encode(draft.input).byteLength
    if (textBytes > SESSION_DRAFT_HANDOVER_LIMITS.textBytes) {
      return `A Session's drafts must not exceed ${String(SESSION_DRAFT_HANDOVER_LIMITS.textBytes)} UTF-8 bytes of text.`
    }
  }
  return null
}

/**
 * The previews, in order, that fit the handover's preview bytes. An image past them crosses
 * without its preview: it still sends, and only its thumbnail in the sent message is missing.
 */
export function previewsWithinLimit<Preview extends { readonly bytes: Uint8Array }>(
  previews: readonly Preview[],
) {
  const kept: Preview[] = []
  let total = 0
  for (const preview of previews) {
    if (total + preview.bytes.byteLength > SESSION_DRAFT_HANDOVER_LIMITS.previewBytes) continue
    total += preview.bytes.byteLength
    kept.push(preview)
  }
  return kept
}
