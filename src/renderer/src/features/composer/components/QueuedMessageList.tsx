import type { DragEvent, RefObject } from 'react'
import type { SessionFollowUpQueueItem } from '@/features/chat/hooks'
import type { QueuedMessageEdit } from '../state/queued-message-edit-store'
import { QueuedMessageRow } from './QueuedMessageRow'
import type { QueuedMessageRowActions } from './queued-message-row-types'

/** What each row shows beyond its message: the dock's state that the rows share. */
export interface QueuedMessageRowsState {
  readonly expandedId: string | null
  readonly isStreaming: boolean
  readonly adoptingId: string | null
  readonly sendsNowIds: ReadonlySet<string>
  readonly canBeginEdit: boolean
  readonly edit: QueuedMessageEdit | null
}

/** The queued messages, each a row with its own actions, in the order they are delivered. */
export function QueuedMessageList({
  queue,
  listRef,
  dragHandlers,
  rows,
  actions,
}: {
  readonly queue: readonly SessionFollowUpQueueItem[]
  readonly listRef: RefObject<HTMLUListElement | null>
  readonly dragHandlers: {
    readonly onDragOver: (event: DragEvent<HTMLUListElement>) => void
    readonly onDragLeave: (event: DragEvent<HTMLUListElement>) => void
    readonly onDrop: (event: DragEvent<HTMLUListElement>) => void
  }
  readonly rows: QueuedMessageRowsState
  readonly actions: QueuedMessageRowActions
}) {
  return (
    <ul
      ref={listRef}
      onDragOver={dragHandlers.onDragOver}
      onDragLeave={dragHandlers.onDragLeave}
      onDrop={dragHandlers.onDrop}
      aria-label="Queued messages"
      className="flex flex-col gap-1 pointer-coarse:gap-3"
    >
      {queue.map((item, index) => (
        <QueuedMessageRow
          key={item.id}
          item={item}
          neighbours={{
            previousId: queue[index - 1]?.id ?? null,
            nextId: queue[index + 1]?.id ?? null,
          }}
          display={{
            reorderable: queue.length > 1,
            expanded: rows.expandedId === item.id,
          }}
          isStreaming={rows.isStreaming}
          sendAsMe={{
            inFlight: rows.adoptingId === item.id,
            sendsNow: rows.sendsNowIds.has(item.id),
          }}
          edit={{
            canBegin: rows.canBeginEdit,
            phase: rows.edit?.followUpId === item.id ? rows.edit.phase : null,
          }}
          actions={actions}
        />
      ))}
    </ul>
  )
}
