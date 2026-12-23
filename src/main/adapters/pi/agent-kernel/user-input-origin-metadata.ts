import { parseJsonUnknown } from '@shared/schema'
import { isObjectValue } from '@shared/utils/object-shape'
import type { UserInputOrigin } from './user-input-projection'

/**
 * Adds to a user message's metadata the Scheduled task or Change request watch whose wake sent
 * it, as the Host recorded it with the message, so the transcript marks it Host-written.
 */
export function mergeMetadataJsonWithUserInputOrigin(
  rawMetadataJson: string,
  origin: { readonly [K in keyof UserInputOrigin]-?: UserInputOrigin[K] | null } | null,
) {
  const scheduledTask = origin?.scheduledTask ?? null
  const changeRequestWatch = origin?.changeRequestWatch ?? null
  if (!scheduledTask && !changeRequestWatch) return rawMetadataJson
  const parsed = parseJsonUnknown(rawMetadataJson)
  return JSON.stringify({
    ...(isObjectValue(parsed) ? parsed : {}),
    ...(scheduledTask ? { scheduledTask } : {}),
    ...(changeRequestWatch ? { changeRequestWatch } : {}),
  })
}
