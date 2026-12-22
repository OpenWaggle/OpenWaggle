import { ATTACHMENT, BYTES_PER_KIBIBYTE } from '@shared/constants/resource-limits'
import type { PreparedAttachment } from '@shared/types/agent'
import type { SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import { attachmentMaxSizeBytes, countsTowardsDocumentTotal } from '@shared/utils/attachment-limits'
import * as Effect from 'effect/Effect'
import { buildDeterministicTitle } from '../agent/title-generator'
import { SessionProjectionRepository } from '../ports/session-projection-repository'
import { hydrateAttachmentSources } from '../utils/attachment-hydration'
import { requestInitialSessionTitle } from './session-title-scheduler'

const MEBIBYTE = BYTES_PER_KIBIBYTE * BYTES_PER_KIBIBYTE

function validatePreparedAttachments(attachments: readonly PreparedAttachment[]) {
  if (attachments.length > ATTACHMENT.MAX_COUNT) {
    throw new Error(
      `A maximum of ${String(ATTACHMENT.MAX_COUNT)} attachments is supported per message.`,
    )
  }

  const capabilityIds = new Set<string>()
  let totalSizeBytes = 0
  for (const attachment of attachments) {
    if (capabilityIds.has(attachment.id)) {
      throw new Error(`Duplicate prepared attachment capability: ${attachment.name}`)
    }
    capabilityIds.add(attachment.id)
    // Images (resized by Pi) and copy-only files (passed by disk path) have their own per-file
    // crash guards and do not count towards the 20 MiB document total (ADR 0068 / ADR 0076).
    const maxSizeBytes = attachmentMaxSizeBytes(attachment.kind)
    if (
      !Number.isSafeInteger(attachment.sizeBytes) ||
      attachment.sizeBytes < 0 ||
      attachment.sizeBytes > maxSizeBytes
    ) {
      throw new Error(
        `Attachment exceeds ${String(maxSizeBytes / MEBIBYTE)} MB: ${attachment.name}`,
      )
    }
    if (!countsTowardsDocumentTotal(attachment.kind)) continue
    if (totalSizeBytes > ATTACHMENT.MAX_TOTAL_SIZE_BYTES - attachment.sizeBytes) {
      throw new Error(
        `Total document size exceeds ${String(ATTACHMENT.MAX_TOTAL_SIZE_BYTES / MEBIBYTE)} MB.`,
      )
    }
    totalSizeBytes += attachment.sizeBytes
  }
}

/** Hydrate attachment binary sources from prepared attachment records. */
export async function hydratePayloadAttachments(attachments: readonly PreparedAttachment[]) {
  validatePreparedAttachments(attachments)
  return hydrateAttachmentSources(attachments)
}

/**
 * Whether a Session is still owed its title from the user's request: its title is the default
 * one, or a Worker's Provisional title before its first message. Messages alone do not say so:
 * an extension command can write a turn without titling the Session. Without a known source,
 * only a Session with no messages is.
 */
export function sessionTitleOwed(session: SessionDetail) {
  if (session.titleSource === 'default') return true
  if (session.titleSource === 'provisional' || session.titleSource === undefined) {
    return session.messages.length === 0
  }
  return false
}

/**
 * On a Session's first message, writes its Provisional title and asks the Session Host to generate
 * the real one in the background. Only the local write happens on the Run's path; returns the
 * Provisional title when this call assigned it.
 */
export function assignSessionTitleFromUserText(
  sessionId: SessionId,
  session: SessionDetail,
  payload: {
    readonly text: string
    readonly attachments: readonly PreparedAttachment[]
    readonly model: SupportedModelId
  },
) {
  return Effect.gen(function* () {
    if (!sessionTitleOwed(session)) return null
    const trimmed = payload.text.trim()
    const assigned = trimmed
      ? yield* (yield* SessionProjectionRepository).assignProvisionalTitle(
          sessionId,
          buildDeterministicTitle(trimmed),
        )
      : false
    // A Worker already has its Provisional title, so it is asked for a generated one as well.
    requestInitialSessionTitle({
      sessionId,
      text: trimmed,
      model: payload.model,
      attachments: payload.attachments.map(({ id, name, mimeType }) => ({ id, name, mimeType })),
    })
    return assigned ? buildDeterministicTitle(trimmed) : null
  })
}
