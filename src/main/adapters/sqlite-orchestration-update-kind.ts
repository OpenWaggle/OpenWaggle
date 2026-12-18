import {
  ORCHESTRATION_UPDATE_KINDS,
  type OrchestrationUpdateKind,
} from '@shared/types/orchestration-update'

function isOrchestrationUpdateKind(value: string): value is OrchestrationUpdateKind {
  return ORCHESTRATION_UPDATE_KINDS.some((kind) => kind === value)
}

/**
 * Reads `session_orchestration_updates.kind`. A row from before migration 97 has none; the
 * column's CHECK admits only the known kinds, so anything else is corrupt.
 */
export function decodeOrchestrationUpdateKind(value: string | null) {
  if (value === null) return undefined
  if (isOrchestrationUpdateKind(value)) return value
  throw new Error(`Invalid orchestration update kind: ${value}.`)
}
