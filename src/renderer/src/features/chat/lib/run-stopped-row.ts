import { matchBy } from '@openwaggle/ts-match'
import type { UIMessage } from '@shared/types/chat-ui'
import type { SessionRunStopper } from '@shared/types/session-run-activity'
import { isToolResultOnlyMessage } from './chat-message-row-model'
import type { ChatRow } from './types-chat-row'

/** What the line under an interrupted turn says (#667). Host loss keeps its own notice. */
export function runStoppedLabel(stopper: SessionRunStopper) {
  return matchBy(stopper, 'kind')
    .with('user', () => 'Stopped by you')
    .with('app-update', () => 'Stopped by the app update')
    .with('host-restart', () => 'Stopped by the Session Host restart')
    .with('queen', () => 'Interrupted by the Queen')
    .with('session', ({ title }) =>
      title?.trim() ? `Interrupted by ${title.trim()}` : 'Interrupted by another session',
    )
    .with('client', ({ name }) =>
      name?.trim() ? `Interrupted by ${name.trim()}` : 'Interrupted by a CLI or MCP client',
    )
    .exhaustive()
}

/**
 * The message a stop line follows: the anchor, or the tool results after it. A row between a call
 * and its result would keep the result from nesting into the call.
 */
function afterToolResults(messages: readonly UIMessage[], anchorIndex: number) {
  let index = anchorIndex
  while (index + 1 < messages.length) {
    const next = messages[index + 1]
    if (!next || !isToolResultOnlyMessage(next)) break
    index += 1
  }
  return index
}

/**
 * The stop lines of the transcript's interrupted turns, by the index of the message each follows:
 * the turn's last assistant message, which its turn checkpoint is anchored to, or the tool
 * results that answer it.
 */
export function runStoppedRowsByMessageIndex(
  messages: readonly UIMessage[],
  stoppers: ReadonlyMap<string, SessionRunStopper> | undefined,
) {
  const rows = new Map<number, ChatRow>()
  if (!stoppers || stoppers.size === 0) return rows
  for (const [index, message] of messages.entries()) {
    const stopper = stoppers.get(message.id)
    if (stopper) {
      rows.set(afterToolResults(messages, index), {
        type: 'run-stopped',
        id: `run-stopped:${message.id}`,
        stopper,
      })
    }
  }
  return rows
}
