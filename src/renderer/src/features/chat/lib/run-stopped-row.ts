import { matchBy } from '@diegogbrisa/ts-match'
import type { UIMessage } from '@shared/types/chat-ui'
import type { SessionRunStopper } from '@shared/types/session-run-activity'
import type { ChatRow } from './types-chat-row'

/** What the line under an interrupted turn says (#667). Host loss keeps its own notice. */
export function runStoppedLabel(stopper: SessionRunStopper) {
  return matchBy(stopper, 'kind')
    .with('user', () => 'Stopped by you')
    .with('app-update', () => 'Stopped by the app update')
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
 * The stop lines of the transcript's interrupted turns, by the index of the message each follows:
 * the turn's last assistant message, which its turn checkpoint is anchored to.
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
      rows.set(index, { type: 'run-stopped', id: `run-stopped:${message.id}`, stopper })
    }
  }
  return rows
}
