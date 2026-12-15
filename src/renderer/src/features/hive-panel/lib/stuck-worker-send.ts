import { getMessageText, type Message } from '@shared/types/agent'
import type { AgentSendReport } from '@shared/types/agent'
import { SessionId } from '@shared/types/brand'
import { useChatStore } from '@/features/chat/state'
import { usePreferencesStore } from '@/features/settings/state'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'

/** What became of a send from a stuck Worker's row: sent, or why it was not. */
export type StuckWorkerSendResult =
  | { readonly sent: true }
  | { readonly sent: false; readonly reason: string }

/**
 * The text a Retry sends again: the last user message, as the chat's Retry sends it. A Hive wake
 * row holds the Host's notice, not a request, so it is never sent again.
 */
export function lastUserMessageText(messages: readonly Message[]) {
  const last = [...messages].reverse().find((message) => message.role === 'user')
  if (last === undefined || last.metadata?.hiveWake === true) return null
  const text = getMessageText(last)
  return text.trim() === '' ? null : text
}

function sendResult(report: AgentSendReport) {
  const result: StuckWorkerSendResult =
    report.outcome === 'refused'
      ? { sent: false, reason: report.message ?? report.code ?? 'The Session Host refused it.' }
      : { sent: true }
  return result
}

/**
 * Sends `text` to the Worker as the person in the desktop app, which answers its help request or
 * starts its next Run (ADR 0059). The Host keeps the Session's own model for a message; the IPC
 * still names one, the Worker's when this window has read it.
 */
async function sendAsPerson(
  sessionId: SessionId,
  text: string,
  model = useChatStore.getState().sessionById.get(sessionId)?.executionModel,
) {
  try {
    const report = await api.sendMessage(
      sessionId,
      { text, attachments: [] },
      model ?? usePreferencesStore.getState().settings.selectedModel,
    )
    return sendResult(report)
  } catch (error) {
    const result: StuckWorkerSendResult = {
      sent: false,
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
    if (detail !== null && text !== null) {
      return await sendAsPerson(sessionId, text, detail.executionModel)
    }
    const nothing: StuckWorkerSendResult = {
      sent: false,
      reason: 'It has no message to send again. Open it to continue.',
    }
    return nothing
  } catch (error) {
    const failed: StuckWorkerSendResult = {
      sent: false,
      reason: ipcFailureMessage(error, 'Its last message could not be read.'),
    }
    return failed
  }
}
