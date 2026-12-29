import { isTextPart, type AgentSendReport, type Message } from '@shared/types/agent'
import { SessionId } from '@shared/types/brand'
import { DEFAULT_MODEL_REF } from '@shared/types/settings'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'

/**
 * What became of a send from a stuck Worker's card: a Run started (`sent`); the Host kept it as a
 * Follow-up because the Worker's queue is paused or busy, so no Run started (`queued`); or it was
 * not delivered, with the reason (`failed`).
 */
export type StuckWorkerSendResult =
  | { readonly status: 'sent' }
  | { readonly status: 'queued' }
  | { readonly status: 'failed'; readonly reason: string }

/**
 * The text a Retry sends again: the last user message's text parts, joined as the chat's Retry
 * joins them (`retryableLastUserMessage`). A Hive wake row and a Change request watch's row hold
 * the Host's message, not a request, so neither is sent again: a watch's message sent as the
 * person's would start a Run that does not know it quotes strangers (ADR 0101).
 */
export function lastUserMessageText(messages: readonly Message[]) {
  const last = [...messages].reverse().find((message) => message.role === 'user')
  if (last === undefined) return null
  if (
    last.metadata?.hiveWake === true ||
    last.metadata?.changeRequestWatch !== undefined ||
    last.metadata?.visualizationCheck !== undefined
  ) {
    return null
  }
  const text = last.parts
    .filter(isTextPart)
    .map((part) => part.text)
    .join('\n')
  return text === '' ? null : text
}

function sendResult(report: AgentSendReport) {
  const outcome = report.outcome
  const result: StuckWorkerSendResult =
    outcome === 'refused'
      ? {
          status: 'failed',
          reason: report.message ?? report.code ?? 'The Session Host refused it.',
        }
      : outcome === 'cancelled'
        ? { status: 'failed', reason: 'The run was stopped before it answered.' }
        : outcome === 'queued'
          ? { status: 'queued' }
          : { status: 'sent' }
  return result
}

/**
 * Sends `text` to the Worker as the person in the desktop app, which answers its help request or
 * starts its next Run (ADR 0059). The Host runs the Session's own model for a message and ignores
 * the one the IPC names.
 */
async function sendAsPerson(sessionId: SessionId, text: string) {
  try {
    return sendResult(
      await api.sendMessage(sessionId, { text, attachments: [] }, DEFAULT_MODEL_REF),
    )
  } catch (error) {
    const result: StuckWorkerSendResult = {
      status: 'failed',
      reason: ipcFailureMessage(error, 'The message could not be sent.'),
    }
    return result
  }
}

/** The person's answer to a Worker's request for help, typed in its Hive panel row. */
export function answerStuckWorker(workerId: string, text: string) {
  return sendAsPerson(SessionId(workerId), text)
}

/** Sends the Worker's last user message again, as the chat's Retry does after a failed Run. */
export async function retryStuckWorker(workerId: string) {
  const sessionId = SessionId(workerId)
  try {
    const detail = await api.getSessionDetail(sessionId)
    const text = detail === null ? null : lastUserMessageText(detail.messages)
    if (text !== null) return await sendAsPerson(sessionId, text)
    const nothing: StuckWorkerSendResult = {
      status: 'failed',
      reason: 'It has no message to send again. Open it to continue.',
    }
    return nothing
  } catch (error) {
    const failed: StuckWorkerSendResult = {
      status: 'failed',
      reason: ipcFailureMessage(error, 'Its last message could not be read.'),
    }
    return failed
  }
}
