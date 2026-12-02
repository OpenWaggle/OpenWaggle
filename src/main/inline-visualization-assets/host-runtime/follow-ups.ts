import type { InlineVisualizationFrame, PostToHost } from './frame'
import type { PendingFollowUps } from './host-messages'

const FOLLOW_UP_TIMEOUT_MS = 120000

/** A string message is the prompt; an object or function message carries it as `prompt`. */
function followUpPrompt(message: unknown) {
  if (typeof message === 'string') return message
  if ((typeof message !== 'object' && typeof message !== 'function') || message === null) {
    return undefined
  }
  const prompt = 'prompt' in message ? message.prompt : undefined
  return typeof prompt === 'string' ? prompt : undefined
}

function followUpTitle(message: unknown) {
  if (typeof message !== 'object' || message === null) return undefined
  const title = 'title' in message ? message.title : undefined
  return typeof title === 'string' ? title : undefined
}

/**
 * `window.openai.sendFollowUpMessage`: asks the host to send a follow-up, only while the frame
 * dispatches a trusted click and no other follow-up is waiting. Resolves with the host's answer, or
 * false after two minutes without one.
 */
export function followUpSender(
  frame: InlineVisualizationFrame,
  options: {
    readonly post: PostToHost
    readonly pendingFollowUps: PendingFollowUps
    readonly hasCurrentTrustedClick: () => boolean
    readonly flushVisualizationState: () => void
  },
) {
  const { pendingFollowUps, post } = options
  return (message: unknown) => {
    const prompt = followUpPrompt(message)
    if (prompt === undefined || prompt.trim().length === 0 || !options.hasCurrentTrustedClick()) {
      return Promise.resolve(false)
    }
    if (pendingFollowUps.size > 0) return Promise.resolve(false)
    options.flushVisualizationState()
    const title = followUpTitle(message)
    const requestId = frame.crypto.randomUUID()
    return new Promise<boolean>((resolve) => {
      const timeout = frame.setTimeout(() => {
        pendingFollowUps.delete(requestId)
        resolve(false)
      }, FOLLOW_UP_TIMEOUT_MS)
      pendingFollowUps.set(requestId, (accepted) => {
        frame.clearTimeout(timeout)
        resolve(accepted)
      })
      post('openwaggle:inline-visualization:follow-up', {
        requestId,
        prompt,
        ...(title ? { title } : {}),
      })
    })
  }
}
