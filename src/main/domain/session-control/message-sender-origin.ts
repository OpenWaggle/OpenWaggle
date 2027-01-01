import { MAX_MESSAGE_SENDER_LABEL_LENGTH } from '@shared/schemas/message-sender-origin'
import type { MessageSenderOrigin } from '@shared/types/agent'
import {
  APP_UPDATE_CALLER_ID,
  callerProfileId,
  HOST_RESTART_CALLER_ID,
  HOST_SHUTDOWN_CALLER_ID,
  isTransientMcpCallerId,
  parseSessionAgentCallerId,
} from './root-session-project-reach'

const DESKTOP_USER_CALLER_ID = 'gui:local-user'
const LOCAL_USER_CALLER_PREFIX = 'local-user:'
// Host-internal `local-user:*` callers that never represent a person running the CLI.
// Extend this set whenever a new internal Host caller uses the `local-user:` prefix.
const INTERNAL_LOCAL_USER_CALLER_IDS = new Set<string>([
  APP_UPDATE_CALLER_ID,
  HOST_RESTART_CALLER_ID,
  HOST_SHUTDOWN_CALLER_ID,
  'local-user:cutover',
])

export interface ResolveMessageSenderOriginInput {
  readonly callerId: string | null | undefined
  readonly targetHiveRootSessionId?: string | null
  readonly senderSession?: {
    readonly title: string | null
    readonly isWorker: boolean
  }
  readonly profileName?: string | null
}

function trimmedLabel(value: string | null | undefined) {
  const trimmed = value?.trim()
  if (!trimmed || trimmed.length === 0) return undefined
  return trimmed.length > MAX_MESSAGE_SENDER_LABEL_LENGTH
    ? trimmed.slice(0, MAX_MESSAGE_SENDER_LABEL_LENGTH)
    : trimmed
}

function resolveSessionAgentSender(sessionId: string, input: ResolveMessageSenderOriginInput) {
  if (input.targetHiveRootSessionId && sessionId === input.targetHiveRootSessionId) {
    const queen: MessageSenderOrigin = { kind: 'queen', sessionId }
    return queen
  }
  const label = trimmedLabel(input.senderSession?.title)
  const kind = input.senderSession?.isWorker ? 'worker' : 'session'
  const sender: MessageSenderOrigin = {
    kind,
    sessionId,
    ...(label === undefined ? {} : { label }),
  }
  return sender
}

function isCliCallerId(callerId: string) {
  return (
    callerId.startsWith(LOCAL_USER_CALLER_PREFIX) && !INTERNAL_LOCAL_USER_CALLER_IDS.has(callerId)
  )
}

/**
 * Classifies a user message's caller into display provenance, or `undefined` for ordinary desktop
 * composer messages (`gui:local-user`) and internal Host callers, which carry no sender badge.
 */
export function resolveMessageSenderOrigin(input: ResolveMessageSenderOriginInput) {
  const callerId = input.callerId?.trim()
  if (!callerId || callerId === DESKTOP_USER_CALLER_ID) return undefined

  const agent = parseSessionAgentCallerId(callerId)
  if (agent) return resolveSessionAgentSender(agent.sessionId, input)

  const profileId = callerProfileId(callerId)
  if (profileId !== undefined) {
    const label = trimmedLabel(input.profileName)
    const profile: MessageSenderOrigin = {
      kind: 'cli-profile',
      ...(label === undefined ? {} : { label }),
    }
    return profile
  }

  if (isTransientMcpCallerId(callerId)) {
    const mcp: MessageSenderOrigin = { kind: 'mcp' }
    return mcp
  }

  if (isCliCallerId(callerId)) {
    const cli: MessageSenderOrigin = { kind: 'cli' }
    return cli
  }

  return undefined
}
