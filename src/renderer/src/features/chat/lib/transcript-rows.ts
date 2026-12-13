import { isShownToolCallPart } from './sessions-tool-visibility'
import type { TranscriptRowIndex } from './transcript-sent-turn'
import type { ChatRow, MessageChatRow } from './types-chat-row'

/** Whether the turn from the sent row with this key on is doing work: tool calls or a Waggle turn. */
export function turnHasWork(rows: readonly ChatRow[], keys: readonly string[], sentKey: string) {
  const start = keys.indexOf(sentKey)
  if (start < 0) return false
  return rows.slice(start + 1).some((row) => {
    if (row.type === 'waggle-turn') return true
    if (row.type !== 'message' || row.message.role === 'user') return false
    return row.message.parts.some((part) => isShownToolCallPart(part, row.message.parts))
  })
}

/** The rows as the viewport controller reads them after a commit; `keys` align with `rows`. */
export function transcriptRowIndex(rows: readonly ChatRow[], keys: readonly string[]) {
  return {
    keys,
    isUserRow: (key) => {
      const row = rows[keys.indexOf(key)]
      return row?.type === 'message' && row.message.role === 'user'
    },
    hasWorkAfter: (key) => turnHasWork(rows, keys, key),
  } satisfies TranscriptRowIndex
}

/** Session-node ids of the mounted message rows, for resource discovery. */
export function visibleMessageNodeIds(rows: readonly ChatRow[]) {
  const nodeIds: string[] = []
  for (const row of rows) {
    if (row.type === 'message') {
      nodeIds.push(row.message.metadata?.sessionNodeId ?? row.message.id)
      continue
    }
    if (row.type !== 'waggle-turn') continue
    for (const nested of row.messages) {
      nodeIds.push(nested.message.metadata?.sessionNodeId ?? nested.message.id)
    }
  }
  return nodeIds
}

/** Whether a row is a prompt the user wrote; the Host's Hive wake notice is a user row too. */
export function isPromptRow(row: ChatRow): row is MessageChatRow {
  return row.type === 'message' && row.message.role === 'user' && !row.message.metadata?.hiveWake
}

/** Whether the rows hold at least `count` prompts, without reading past the last one needed. */
export function hasPrompts(rows: readonly ChatRow[], count: number) {
  let found = 0
  for (const row of rows) {
    if (!isPromptRow(row)) continue
    found += 1
    if (found >= count) return true
  }
  return false
}
