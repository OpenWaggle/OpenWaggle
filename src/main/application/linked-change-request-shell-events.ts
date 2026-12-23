import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import { isRecord } from '@shared/utils/validation'

/** Pi's shell tool: the agent's commands run through it. */
const SHELL_TOOL_NAME = 'bash'

function textOf(result: unknown) {
  if (!isRecord(result) || !Array.isArray(result.content)) return ''
  return result.content
    .flatMap((part: unknown) =>
      isRecord(part) && part.type === 'text' && typeof part.text === 'string' ? [part.text] : [],
    )
    .join('\n')
}

/**
 * The command and output of a shell tool call that finished without error, from a Host event, or
 * null for any other event. A failed command (`gh pr create` refusing because a request already
 * exists) created nothing.
 */
export function finishedShellCommand(payload: SessionHostEventPayload) {
  const transport =
    payload.kind === 'session-transport' || payload.kind === 'session-waggle-transport'
  if (!transport) return null
  const { event } = payload
  if (event.type !== 'tool_execution_end' || event.toolName !== SHELL_TOOL_NAME || event.isError) {
    return null
  }
  const command = isRecord(event.args) ? event.args.command : undefined
  if (typeof command !== 'string' || command.length === 0) return null
  return { sessionId: payload.sessionId, command, output: textOf(event.result) }
}
