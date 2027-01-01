import { parseJsonUnknown } from '@shared/schema'
import { isObjectValue } from '@shared/utils/object-shape'
import type { UserInputOrigin } from './user-input-projection'

type NullableUserInputOrigin = {
  readonly [K in keyof UserInputOrigin]-?: UserInputOrigin[K] | null
}

function presentOriginFields(origin: NullableUserInputOrigin | null) {
  if (!origin) return null
  const fields: Partial<UserInputOrigin> = {
    ...(origin.scheduledTask ? { scheduledTask: origin.scheduledTask } : {}),
    ...(origin.changeRequestWatch ? { changeRequestWatch: origin.changeRequestWatch } : {}),
    ...(origin.visualizationCheck ? { visualizationCheck: origin.visualizationCheck } : {}),
    ...(origin.sender ? { sender: origin.sender } : {}),
  }
  return Object.keys(fields).length > 0 ? fields : null
}

/**
 * Adds to a user message's metadata the Host-recorded origin (Scheduled task, Change request
 * watch, failed Visualization check, or non-desktop sender) so the transcript shows who sent it.
 */
export function mergeMetadataJsonWithUserInputOrigin(
  rawMetadataJson: string,
  origin: NullableUserInputOrigin | null,
) {
  const fields = presentOriginFields(origin)
  if (!fields) return rawMetadataJson
  const parsed = parseJsonUnknown(rawMetadataJson)
  return JSON.stringify({
    ...(isObjectValue(parsed) ? parsed : {}),
    ...fields,
  })
}
