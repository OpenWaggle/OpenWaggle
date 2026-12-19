import { Schema } from '@shared/schema'
import type {
  LocalSessionCommandPayload,
  LocalSessionCommandResult,
} from '@shared/types/local-session-protocol'
import {
  SESSION_QUERY_CONTRACT_VERSION,
  SESSION_QUERY_TRANSCRIPT_LIMIT,
} from '@shared/types/session-query'
import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import type { RunTarget } from './run-cli-settlement'

/** Pages of the Run's transcript read for its final message; a Run has rarely more than one. */
const FINAL_REPLY_PAGE_LIMIT = 20

const assistantContentSchema = Schema.Struct({ parts: Schema.Array(Schema.Unknown) })
const textPartSchema = Schema.Struct({ type: Schema.Literal('text'), text: Schema.String })

function runItemsQuery(target: RunTarget, afterCreatedOrder: number | undefined) {
  return {
    contract: 'session-query-v2',
    request: {
      contractVersion: SESSION_QUERY_CONTRACT_VERSION,
      requestId: globalThis.crypto.randomUUID(),
      query: {
        operation: 'items',
        sessionId: target.sessionId,
        runId: target.runId,
        limit: SESSION_QUERY_TRANSCRIPT_LIMIT,
        ...(afterCreatedOrder === undefined ? {} : { afterCreatedOrder }),
      },
    },
  } satisfies LocalSessionCommandPayload
}

/** The text of an assistant message item; its tool calls and thinking are not reply text. */
function assistantText(content: unknown) {
  if (!Schema.is(assistantContentSchema)(content)) return ''
  return content.parts
    .flatMap((part) => (Schema.is(textPartSchema)(part) ? [part.text] : []))
    .join('')
}

/**
 * The text of the Run's last assistant message with any, from the Session's transcript: what
 * the agent ended the Run with, for when the event stream did not deliver it.
 */
export async function readFinalReply(
  execute: (payload: LocalSessionCommandPayload) => Promise<LocalSessionCommandResult>,
  target: RunTarget,
) {
  let afterCreatedOrder: number | undefined
  let reply: string | undefined
  for (let page = 0; page < FINAL_REPLY_PAGE_LIMIT; page += 1) {
    const result = await execute(runItemsQuery(target, afterCreatedOrder))
    const outcome = result.contract === 'session-query-v2' ? result.response.outcome : undefined
    if (outcome?.operation !== 'items' || !('items' in outcome)) return reply
    for (const item of outcome.items) {
      if (item.kind !== 'assistant_message' || item.runId !== target.runId) continue
      const text = assistantText(item.content)
      if (text.trim().length > 0) reply = text
    }
    if (outcome.nextCreatedOrder === undefined) return reply
    afterCreatedOrder = outcome.nextCreatedOrder
  }
  return reply
}

/**
 * Whether part of the Run's reply may not have reached this command: events were dropped, or a
 * stream ended or started over since. An assistant message that starts afterwards arrives whole,
 * and so do the ones after it.
 */
export class RunCliReplyGap {
  private open = false
  /**
   * {@link open} before the first stream that dropped since the last replay, which a stream that
   * replays it restores. A resume that fails and drops again leaves it as it was.
   */
  private openBeforeLoss = false
  private lostSinceReplay = false

  /** Events of the Run were dropped. */
  lost() {
    this.open = true
  }

  /** The stream ended first; a Run whose final `agent_end` arrived sent its whole reply before. */
  streamLost(input: { readonly replyComplete: boolean }) {
    if (!this.lostSinceReplay) this.openBeforeLoss = this.open
    this.lostSinceReplay = true
    if (!input.replyComplete) this.open = true
  }

  /** A new stream replays every event since the last one seen. */
  replayed() {
    this.open = this.openBeforeLoss
    this.lostSinceReplay = false
  }

  /**
   * A new stream starts from now, with no replay (`resync-required`). What the lost streams
   * missed stays missed, and the next loss counts from this stream, so a later replay restores
   * what this stream saw rather than the state before the first loss.
   */
  startedWithoutReplay() {
    this.lostSinceReplay = false
  }

  observe(payload: SessionHostEventPayload) {
    const event = payload.kind === 'session-transport' ? payload.event : undefined
    if (event?.type === 'message_start' && event.role === 'assistant') this.open = false
  }

  missed() {
    return this.open
  }
}
