import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import { LOCAL_SESSION_HOST_RESTART_REVISION } from '@shared/types/local-session-protocol-revisions'

/** `local-host-v1`'s `status` and the restart stop ship with stale Host detection (ADR 0109). */
export function isHostRestartCommand(payload: LocalSessionCommandPayload) {
  return (
    payload.contract === 'local-host-v1' &&
    (payload.request.operation === 'status' || payload.request.purpose === 'restart')
  )
}

/** The revision a restart command needs, or undefined for any other command. */
export function hostRestartCommandRevision(payload: LocalSessionCommandPayload) {
  return isHostRestartCommand(payload) ? LOCAL_SESSION_HOST_RESTART_REVISION : undefined
}
