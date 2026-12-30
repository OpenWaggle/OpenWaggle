/**
 * Length limits for collapsing user messages into a single-line expandable header.
 * Keeps ordinary short prompts open while folding long specs, stack traces, and delegated briefs.
 */
export const USER_MESSAGE_COLLAPSE_CHAR_THRESHOLD = 320
export const USER_MESSAGE_COLLAPSE_LINE_THRESHOLD = 14
const MAX_REMEMBERED_MESSAGE_KEYS = 200

const expandedMessageKeys = new Set<string>()
const fullHeightMessageKeys = new Set<string>()

function rememberKey(set: Set<string>, key: string, active: boolean) {
  if (!active) {
    set.delete(key)
    return
  }
  set.delete(key)
  set.add(key)
  if (set.size > MAX_REMEMBERED_MESSAGE_KEYS) {
    const oldest = set.values().next().value
    if (oldest !== undefined) set.delete(oldest)
  }
}

export function isUserMessageExpanded(key: string) {
  return expandedMessageKeys.has(key)
}

export function setUserMessageExpanded(key: string, expanded: boolean) {
  rememberKey(expandedMessageKeys, key, expanded)
}

export function isUserMessageFullHeight(key: string) {
  return fullHeightMessageKeys.has(key)
}

export function setUserMessageFullHeight(key: string, fullHeight: boolean) {
  rememberKey(fullHeightMessageKeys, key, fullHeight)
}

export function shouldCollapseUserMessage(text: string) {
  const trimmed = text.trim()
  if (trimmed.length >= USER_MESSAGE_COLLAPSE_CHAR_THRESHOLD) return true
  return trimmed.split('\n').length >= USER_MESSAGE_COLLAPSE_LINE_THRESHOLD
}

export function userMessageCollapsedPreview(text: string) {
  return text.replace(/\s+/gu, ' ').trim()
}
