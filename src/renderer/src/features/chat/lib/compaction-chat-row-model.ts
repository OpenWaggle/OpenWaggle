import type { UIMessage } from '@shared/types/chat-ui'
import type { AgentCompactionStatus } from '../hooks/useAgentChat.types'
import { acknowledgeCompactionStatus } from './compaction-lifecycle'
import type { ChatRow } from './types-chat-row'

type CompactionStatusRow = Extract<ChatRow, { type: 'compaction-status' }>

/**
 * The displayed messages a compaction row follows.
 *
 * A compaction's anchor counts the messages the chat held when it started (`anchorMessages`), but
 * the transcript shows a window of the Session's path plus the live tail (ADR 0036), which starts
 * elsewhere: in a long Session the count ran past the window's end, so a running `/compact` showed
 * no row until its durable marker loaded. The row goes after the same message in the window, or
 * the nearest one before it the window shows. `null`: the transcript shows another branch, which
 * holds neither that message nor the chat's latest, so the compaction is not on it.
 */
function createDisplayedAnchor(
  anchorMessages: readonly UIMessage[],
  displayedMessages: readonly UIMessage[],
) {
  if (anchorMessages === displayedMessages) {
    return (anchor: number) => Math.min(Math.max(anchor, 0), displayedMessages.length)
  }
  const displayedIndexById = new Map(displayedMessages.map((message, index) => [message.id, index]))
  const sharesMessages = anchorMessages.some((message) => displayedIndexById.has(message.id))
  const latestId = anchorMessages.at(-1)?.id
  const showsHead = latestId !== undefined && displayedIndexById.has(latestId)
  return (anchor: number) => {
    // No held message is displayed (another id space): the count is all there is to go on.
    if (!sharesMessages) return Math.min(Math.max(anchor, 0), displayedMessages.length)
    const anchorId =
      anchor > 0 ? anchorMessages[Math.min(anchor, anchorMessages.length) - 1]?.id : undefined
    if (!showsHead && anchorId !== undefined && !displayedIndexById.has(anchorId)) return null
    for (let index = Math.min(anchor, anchorMessages.length) - 1; index >= 0; index -= 1) {
      const message = anchorMessages[index]
      const displayedIndex = message ? displayedIndexById.get(message.id) : undefined
      if (displayedIndex !== undefined) return displayedIndex + 1
    }
    // The compaction followed messages above the window: it opens the window.
    return 0
  }
}

export function createCompactionStatusRows(
  status: AgentCompactionStatus | null | undefined,
  displayedMessages: readonly UIMessage[],
  anchorMessages: readonly UIMessage[] = displayedMessages,
) {
  if (!status) return [] satisfies CompactionStatusRow[]
  const durableSummaryIds = displayedMessages.flatMap((message) =>
    message.metadata?.compactionSummary === undefined ? [] : [message.id],
  )
  const acknowledgedStatus = acknowledgeCompactionStatus(status, durableSummaryIds)
  const timelineStatus =
    acknowledgedStatus?.type === 'retrying'
      ? acknowledgedStatus.previousCompactionStatus
      : acknowledgedStatus
  if (!timelineStatus) return [] satisfies CompactionStatusRow[]
  const displayedAnchor = createDisplayedAnchor(anchorMessages, displayedMessages)
  let previousAnchor = 0
  return timelineStatus.timeline.flatMap((item, index) => {
    const automatic = item.reason !== 'manual'
    const displayed = displayedAnchor(item.messageCountAtStart)
    if (displayed === null) return []
    // Rows keep their timeline order, which the appender relies on.
    const anchorMessageCount = Math.max(previousAnchor, displayed)
    previousAnchor = anchorMessageCount
    return {
      type: 'compaction-status',
      id: item.id,
      anchorMessageCount,
      announce:
        !timelineStatus.suppressAnnouncement && index === timelineStatus.timeline.length - 1,
      state: `${automatic ? 'automatic' : 'manual'}-${item.phase === 'running' ? 'running' : 'complete'}`,
    }
  }) satisfies CompactionStatusRow[]
}

export function createCompactionRowAppender(target: ChatRow[], rows: CompactionStatusRow[]) {
  let nextRow = 0
  return (messageCount: number) => {
    let row = rows[nextRow]
    while (row !== undefined && row.anchorMessageCount <= messageCount) {
      target.push(row)
      nextRow += 1
      row = rows[nextRow]
    }
  }
}
