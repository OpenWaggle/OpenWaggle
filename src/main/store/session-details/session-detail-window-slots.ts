import type { Message } from '@shared/types/agent'
import type { SessionDetail } from '@shared/types/session'
import type { SessionDetailCursor } from '@shared/types/session-transcript-window'
import { MESSAGE_ENTRY_TYPE, TOOL_RESULT_KIND } from './constants'
import { hydrateStructuralSessionMessage } from './message-hydration'
import type { SessionNodeRow } from './types'

export interface WindowCandidateRow extends Omit<SessionNodeRow, 'content_json' | 'metadata_json'> {
  readonly content_json: string | null
  readonly metadata_json: string | null
}

export type DetailMessageSlot =
  | {
      readonly kind: 'structural'
      readonly id: string
      readonly role: Message['role']
      readonly message: Message
    }
  | {
      readonly kind: 'node'
      readonly id: string
      readonly role: Message['role']
      readonly row: WindowCandidateRow
    }

export interface DetailSlotSlice {
  readonly selected: readonly DetailMessageSlot[]
  readonly messagesDelta?: SessionDetail['messagesDelta']
  readonly messagesWindow?: SessionDetail['messagesWindow']
}

function isStructuralKind(kind: WindowCandidateRow['kind']) {
  return kind === 'branch_summary' || kind === 'compaction_summary' || kind === 'custom'
}

function isMessageRow(row: WindowCandidateRow) {
  return (
    row.pi_entry_type === MESSAGE_ENTRY_TYPE ||
    row.kind === 'user_message' ||
    row.kind === 'assistant_message'
  )
}

function slotForActivePathRow(row: WindowCandidateRow) {
  if (isStructuralKind(row.kind)) {
    const structural = hydrateStructuralSessionMessage({
      ...row,
      content_json: row.content_json ?? '',
      metadata_json: row.metadata_json ?? '',
    })
    if (!structural) return null
    const slot: DetailMessageSlot = {
      kind: 'structural',
      id: String(structural.id),
      role: structural.role,
      message: structural,
    }
    return slot
  }
  if (row.kind === TOOL_RESULT_KIND) {
    const slot: DetailMessageSlot = { kind: 'node', id: row.id, role: row.role ?? 'assistant', row }
    return slot
  }
  if (!isMessageRow(row) || row.role === null) return null
  const slot: DetailMessageSlot = { kind: 'node', id: row.id, role: row.role, row }
  return slot
}

function isUnavailableMemorySlot(slot: DetailMessageSlot | undefined) {
  return slot?.kind === 'structural' && slot.message.metadata?.memory?.kind === 'unavailable'
}

/**
 * Builds the exact ordered message slots along the active path without hydrating message bodies,
 * applying the same "Memory unavailable" swap as `unavailableWarningsAfterTheirPrompt`.
 */
export function collectActiveMessageSlots(activePathRows: readonly WindowCandidateRow[]) {
  const slots: DetailMessageSlot[] = []
  for (const row of activePathRows) {
    const slot = slotForActivePathRow(row)
    if (slot) slots.push(slot)
  }
  for (let index = 0; index < slots.length - 1; index += 1) {
    const slot = slots[index]
    const next = slots[index + 1]
    if (isUnavailableMemorySlot(slot) && next?.role === 'user' && slot) {
      slots[index] = next
      slots[index + 1] = slot
      index += 1
    }
  }
  return slots
}

function cursorContinuesSlots(
  slots: readonly DetailMessageSlot[],
  cursor: SessionDetailCursor,
  revision: number | null,
) {
  if (revision === null || cursor.nodeMutationRevision !== revision) return false
  if (slots.length < cursor.messageCount) return false
  if (cursor.messageCount === 0) return cursor.lastMessageId === null
  return slots[cursor.messageCount - 1]?.id === cursor.lastMessageId
}

/** Slices active-path message slots to match `sessionDetailView` for a cursor/window request. */
export function sliceSlotsForCursor(
  slots: readonly DetailMessageSlot[],
  cursor: SessionDetailCursor,
  revision: number | null,
) {
  const pathLength = slots.length
  if (cursorContinuesSlots(slots, cursor, revision)) {
    const appendedCount = pathLength - cursor.messageCount
    if (cursor.maxMessages !== undefined && appendedCount > cursor.maxMessages) {
      const startIndex = Math.max(0, pathLength - cursor.maxMessages)
      const slice: DetailSlotSlice = {
        selected: slots.slice(startIndex),
        messagesWindow: { startIndex, pathLength },
      }
      return slice
    }
    const slice: DetailSlotSlice = {
      selected: slots.slice(cursor.messageCount),
      messagesDelta: { baseMessageCount: cursor.messageCount },
      ...(cursor.maxMessages === undefined
        ? {}
        : { messagesWindow: { startIndex: cursor.messageCount, pathLength } }),
    }
    return slice
  }
  if (cursor.maxMessages !== undefined) {
    const startIndex = Math.max(0, pathLength - cursor.maxMessages)
    const slice: DetailSlotSlice = {
      selected: slots.slice(startIndex),
      messagesWindow: { startIndex, pathLength },
    }
    return slice
  }
  const slice: DetailSlotSlice = { selected: slots }
  return slice
}
