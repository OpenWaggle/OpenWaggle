import type { SessionRunStarter } from '@shared/types/session-run-activity'
import {
  APP_UPDATE_CALLER_ID,
  callerProfileId,
  isLocalUserCallerId,
  isProfileCallerId,
  isTransientMcpCallerId,
  parseSessionAgentCallerId,
} from './root-session-project-reach'

/** A Run whose intent names no caller was started by the desktop app. */
const DESKTOP_CALLER_ID = 'gui:local-user'

/**
 * Who started a Run, from its intent: whoever wrote the work (`authorCallerId`, kept when the
 * person adopts a queued Follow-up) or else its caller, as desktop notifications read it (#667).
 */
export function runStarterOf(intent: {
  readonly callerId: string | null
  readonly authorCallerId: string | null
  readonly hiveWake: boolean
}) {
  const callerId = intent.authorCallerId ?? intent.callerId ?? DESKTOP_CALLER_ID
  const agent = parseSessionAgentCallerId(callerId)
  const starter: SessionRunStarter = isLocalUserCallerId(callerId)
    ? { kind: 'user', callerId }
    : agent
      ? { kind: 'session-agent', callerId, sessionId: agent.sessionId }
      : isProfileCallerId(callerId) || isTransientMcpCallerId(callerId)
        ? { kind: 'client', callerId }
        : { kind: 'other', callerId }
  return intent.hiveWake ? { ...starter, hiveWake: true as const } : starter
}

/** The caller that stopped a Run, as far as its id tells; names are looked up from it (#667). */
export type RunStopperCaller =
  | { readonly kind: 'user' }
  | { readonly kind: 'app-update' }
  | { readonly kind: 'session-agent'; readonly sessionId: string }
  | { readonly kind: 'profile'; readonly profileId: string }
  | { readonly kind: 'mcp-client' }

/**
 * Who a stored `interrupted_by_caller_id` names, or undefined for a caller the transcript cannot
 * name. The Host's own shutdown stop is never stored, so it is not here.
 */
export function runStopperCallerOf(callerId: string) {
  const agent = parseSessionAgentCallerId(callerId)
  const profileId = callerProfileId(callerId)
  const caller: RunStopperCaller | undefined =
    callerId === APP_UPDATE_CALLER_ID
      ? { kind: 'app-update' }
      : isLocalUserCallerId(callerId)
        ? { kind: 'user' }
        : agent
          ? { kind: 'session-agent', sessionId: agent.sessionId }
          : profileId !== undefined
            ? { kind: 'profile', profileId }
            : isTransientMcpCallerId(callerId)
              ? { kind: 'mcp-client' }
              : undefined
  return caller
}
